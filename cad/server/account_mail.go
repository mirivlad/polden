package main

import (
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/smtp"
	"strings"
	"time"
)

type smtpConfig struct {
	host, port, user, password, from string
}

func readSMTP(getenv func(string) string, required bool) (smtpConfig, error) {
	c := smtpConfig{getenv("SMTP_HOST"), getenv("SMTP_PORT"), getenv("SMTP_USER"), getenv("SMTP_PASSWORD"), getenv("SMTP_FROM")}
	if !required && c == (smtpConfig{}) {
		return c, nil
	}
	if !validHost(c.host) || !validPort(c.port) || (c.user == "") != (c.password == "") {
		return c, errors.New("configure SMTP_HOST, SMTP_PORT, SMTP_FROM and both credentials when required")
	}
	from, ok := normalizeEmail(c.from)
	if !ok {
		return c, errors.New("SMTP_FROM must be a mailbox address")
	}
	c.from = from
	return c, nil
}

func (c smtpConfig) send(to, subject, link string) error {
	address := net.JoinHostPort(c.host, c.port)
	conn, err := net.DialTimeout("tcp", address, 5*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(10 * time.Second)); err != nil {
		return err
	}
	tlsConfig := &tls.Config{ServerName: c.host, MinVersion: tls.VersionTLS12}
	if c.port == "465" {
		conn = tls.Client(conn, tlsConfig)
	}
	client, err := smtp.NewClient(conn, c.host)
	if err != nil {
		return err
	}
	defer client.Close()
	if c.port != "465" {
		if err := client.StartTLS(tlsConfig); err != nil {
			return err
		}
	}
	if c.user != "" {
		if err := client.Auth(smtp.PlainAuth("", c.user, c.password, c.host)); err != nil {
			return err
		}
	}
	if err := client.Mail(c.from); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	message := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n",
		c.from, to, mime.QEncoding.Encode("UTF-8", subject), strings.TrimSpace(link))
	if _, err := data.Write([]byte(message)); err != nil {
		return err
	}
	return data.Close()
}
