package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

func snapshotDatabase(ctx context.Context, source, destination string) error {
	destination, err := filepath.Abs(destination)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(destination); err == nil {
		return fmt.Errorf("destination already exists: %s", destination)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	dsn, err := sqliteURI(source, "ro")
	if err != nil {
		return err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	var app, schema int
	if err := db.QueryRowContext(ctx, "PRAGMA application_id").Scan(&app); err != nil {
		return err
	}
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&schema); err != nil {
		return err
	}
	if !supportedDatabase(app, schema) {
		return errors.New("source is not a supported Polden database")
	}
	var check string
	if err := db.QueryRowContext(ctx, "PRAGMA quick_check").Scan(&check); err != nil {
		return err
	}
	if check != "ok" {
		return fmt.Errorf("database integrity check failed: %s", check)
	}
	file, err := os.CreateTemp(filepath.Dir(destination), ".polden-snapshot-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if err := file.Close(); err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, "VACUUM INTO ?", file.Name()); err != nil {
		return err
	}
	if err := stripSnapshotSessions(ctx, file.Name()); err != nil {
		return err
	}
	// Publish a completed snapshot without replacing any file created concurrently.
	return os.Link(file.Name(), destination)
}

func stripSnapshotSessions(ctx context.Context, path string) (err error) {
	dsn, err := sqliteURI(path, "rw")
	if err != nil {
		return err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, db.Close()) }()
	var schema int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&schema); err != nil || schema < 4 {
		return err
	}
	// Copy accounts and projects without reviving old cookies or links on restore.
	_, err = db.ExecContext(ctx, `PRAGMA journal_mode = DELETE;
		BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM account_tokens; COMMIT;`)
	return err
}

func restoreDatabase(ctx context.Context, source, dir string) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	destination := filepath.Join(dir, databaseName)
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if _, err := os.Lstat(destination + suffix); err == nil {
			return errors.New("restore requires a fresh data directory")
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	if source == "-" {
		file, err := os.CreateTemp("", ".polden-restore-*")
		if err != nil {
			return err
		}
		defer os.Remove(file.Name())
		_, copyErr := io.Copy(file, os.Stdin)
		if err := errors.Join(copyErr, file.Close()); err != nil {
			return err
		}
		source = file.Name()
	}
	return snapshotDatabase(ctx, source, destination)
}
