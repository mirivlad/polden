package main

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/argon2"
)

func TestBootstrapAdminCreatesTheFirstAccountOnce(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	const password = "temporary admin password"
	if err := bootstrapAdmin(ctx, dir, "Administrator@EXAMPLE.test", strings.NewReader(password+"\r\n")); err != nil {
		t.Fatal(err)
	}
	if err := bootstrapAdmin(ctx, dir, "second@example.test", strings.NewReader("a different temporary password")); err == nil {
		t.Fatal("second bootstrap replaced or added an administrator")
	}
	s := openTestStore(t, dir)
	var email, role string
	var salt, hash []byte
	if err := s.db.QueryRowContext(ctx, `SELECT email, role, password_salt, password_hash FROM accounts`).Scan(&email, &role, &salt, &hash); err != nil {
		t.Fatal(err)
	}
	if email != "administrator@example.test" || role != "admin" {
		t.Fatalf("unexpected identity: %q, %q", email, role)
	}
	if len(salt) != 16 || !bytes.Equal(hash, argon2.IDKey([]byte(password), salt, 3, 64*1024, 4, 32)) {
		t.Fatal("password was not stored as the expected salted Argon2id hash")
	}
	raw, err := os.ReadFile(filepath.Join(dir, databaseName))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, []byte(password)) {
		t.Fatal("plaintext password stored in SQLite")
	}
}

func TestBootstrapAdminRejectsInvalidInputBeforeCreatingDatabase(t *testing.T) {
	dir := t.TempDir()
	for _, parameters := range [][2]string{
		{"Administrator <admin@example.test>", "temporary admin password"},
		{"admin@example.test", "short"},
		{"admin@example.test", strings.Repeat("x", passwordLimit+1)},
	} {
		if err := bootstrapAdmin(context.Background(), dir, parameters[0], strings.NewReader(parameters[1])); err == nil {
			t.Fatalf("invalid bootstrap accepted for %q", parameters[0])
		}
	}
	if _, err := os.Stat(filepath.Join(dir, databaseName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("invalid bootstrap touched the database: %v", err)
	}
}
