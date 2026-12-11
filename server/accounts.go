package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net/mail"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

const passwordLimit = 1024
const passwordSaltSize = 16

func passwordKey(password, salt []byte) []byte {
	return argon2.IDKey(password, salt, 3, 64*1024, 4, 32)
}

func normalizeEmail(email string) (string, bool) {
	email = strings.ToLower(strings.TrimSpace(email))
	if len(email) > 254 || strings.IndexFunc(email, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return "", false
	}
	address, err := mail.ParseAddress(email)
	return email, err == nil && address.Name == "" && address.Address == email
}

func validPassword(password []byte) bool {
	return len(password) <= passwordLimit && utf8.Valid(password) && utf8.RuneCount(password) >= 12
}

func bootstrapAdmin(ctx context.Context, dir, email string, input io.Reader) error {
	email, ok := normalizeEmail(email)
	if !ok {
		return errors.New("enter an email address without a display name")
	}
	password, err := io.ReadAll(io.LimitReader(input, passwordLimit+3))
	if err != nil {
		return err
	}
	defer clear(password)
	if bytes.HasSuffix(password, []byte("\n")) {
		password = bytes.TrimSuffix(password[:len(password)-1], []byte("\r"))
	}
	if !validPassword(password) {
		return errors.New("provide a password of at least 12 characters and at most 1024 bytes on standard input")
	}
	var salt [passwordSaltSize]byte
	if _, err := rand.Read(salt[:]); err != nil {
		return err
	}
	hash := passwordKey(password, salt[:])
	defer clear(hash)
	id, err := newID()
	if err != nil {
		return err
	}
	s, err := openStore(ctx, dir)
	if err != nil {
		return err
	}
	defer s.db.Close()
	result, err := s.db.ExecContext(ctx, `INSERT INTO accounts (id, email, role, password_salt, password_hash)
		SELECT ?, ?, 'admin', ?, ? WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE role = 'admin')`,
		id, email, salt[:], hash)
	if err != nil {
		return err
	}
	inserted, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if inserted == 0 {
		return errors.New("the initial administrator already exists")
	}
	return nil
}
