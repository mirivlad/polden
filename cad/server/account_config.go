package main

import (
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"
)

type accountConfig struct {
	mode          string
	emailApproval bool
	adminApproval bool
	smtp          smtpConfig
}

func publicOrigin(value string) (*url.URL, error) {
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "https" || !validHost(u.Hostname()) || u.User != nil || u.Path != "" ||
		u.ForceQuery || u.RawQuery != "" || u.Fragment != "" || strings.Contains(value, "#") || strings.HasSuffix(u.Host, ":") ||
		(strings.Contains(u.Host, ":") && u.Port() == "" && net.ParseIP(u.Hostname()) == nil) {
		return nil, errors.New("set POLDEN_PUBLIC_URL to an exact HTTPS origin, for example https://polden.example.org")
	}
	if port := u.Port(); port != "" && (!validPort(port) || port == "443") {
		return nil, errors.New("POLDEN_PUBLIC_URL requires a valid port; omit the default HTTPS port")
	}
	u.Host = strings.ToLower(u.Host)
	return u, nil
}

func validPort(value string) bool {
	n, err := strconv.Atoi(value)
	return err == nil && strconv.Itoa(n) == value && n > 0 && n <= 65535
}

func validHost(host string) bool {
	if net.ParseIP(host) != nil {
		return true
	}
	if host == "" || len(host) > 253 {
		return false
	}
	for _, part := range strings.Split(strings.ToLower(host), ".") {
		if len(part) == 0 || len(part) > 63 || part[0] == '-' || part[len(part)-1] == '-' {
			return false
		}
		if strings.IndexFunc(part, func(r rune) bool { return (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' }) >= 0 {
			return false
		}
	}
	return true
}

func readAccountConfig(mode string, getenv func(string) string) (accountConfig, error) {
	c := accountConfig{mode: mode}
	switch mode {
	case "open", "closed":
	case "approval":
		switch getenv("REGISTRATION_APPROVAL") {
		case "email":
			c.emailApproval = true
		case "admin":
			c.adminApproval = true
		case "both":
			c.emailApproval, c.adminApproval = true, true
		default:
			return c, errors.New("set REGISTRATION_APPROVAL=email, admin, or both")
		}
	default:
		return c, errors.New("set REGISTRATION_MODE=disabled, open, approval, or closed")
	}
	var err error
	c.smtp, err = readSMTP(getenv, c.emailApproval)
	return c, err
}
