package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"time"
)

const sessionLifetime = 30 * 24 * time.Hour
const accountColumns = "id, email, role, needs_email, needs_approval, needs_password, blocked"
const activeAccount = "needs_email = 0 AND needs_approval = 0 AND needs_password = 0 AND blocked = 0"

func moveLocalProjects(ctx context.Context, dir, email string) error {
	email, ok := normalizeEmail(email)
	if !ok {
		return errors.New("enter an existing account email address")
	}
	s, err := openStore(ctx, dir)
	if err != nil {
		return err
	}
	defer s.db.Close()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM accounts WHERE email = ? AND `+activeAccount, email).Scan(&id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("the target account does not exist or cannot sign in")
		}
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE folders SET owner_id = ? WHERE owner_id = ?`, id, localProjectOwner); err != nil {
		return err
	}
	return tx.Commit()
}

type account struct {
	ID            string `json:"id"`
	Email         string `json:"email"`
	Role          string `json:"role"`
	NeedsEmail    bool   `json:"needs_email"`
	NeedsApproval bool   `json:"needs_approval"`
	NeedsPassword bool   `json:"needs_password"`
	Blocked       bool   `json:"blocked"`
}

func (a *account) scanArgs() []any {
	return []any{&a.ID, &a.Email, &a.Role, &a.NeedsEmail, &a.NeedsApproval, &a.NeedsPassword, &a.Blocked}
}

func newAccountToken() (string, error) {
	var raw [32]byte
	_, err := rand.Read(raw[:])
	return base64.RawURLEncoding.EncodeToString(raw[:]), err
}

func tokenDigest(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (s *store) startSession(ctx context.Context, email string, password []byte) (account, string, error) {
	// Hash the supplied password even for unknown or pending users.
	var a account
	salt, hash := make([]byte, passwordSaltSize), make([]byte, 32)
	err := s.db.QueryRowContext(ctx, `SELECT `+accountColumns+`, password_salt, password_hash
		FROM accounts WHERE email = ?`, email).Scan(append(a.scanArgs(), &salt, &hash)...)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return a, "", err
	}
	given := passwordKey(password, salt)
	matches := subtle.ConstantTimeCompare(given, hash) == 1
	clear(given)
	if !matches || err != nil {
		return a, "", sql.ErrNoRows
	}
	token, err := newAccountToken()
	if err != nil {
		return a, "", err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return a, "", err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE expires <= unixepoch()`); err != nil {
		return a, "", err
	}
	// A concurrent reset or block can invalidate the credentials during the hash.
	var id string
	if err := tx.QueryRowContext(ctx, `INSERT INTO sessions (digest, account_id, expires)
		SELECT ?, id, unixepoch() + ? FROM accounts WHERE id = ? AND password_hash = ? AND `+activeAccount+
		` RETURNING account_id`, tokenDigest(token), int64(sessionLifetime/time.Second), a.ID, hash).Scan(&id); err != nil {
		return a, "", err
	}
	return a, token, tx.Commit()
}

func (s *store) session(ctx context.Context, token string) (account, error) {
	var a account
	err := s.db.QueryRowContext(ctx, `SELECT `+accountColumns+` FROM accounts WHERE `+activeAccount+
		` AND id = (SELECT account_id FROM sessions WHERE digest = ? AND expires > unixepoch())`, tokenDigest(token)).
		Scan(a.scanArgs()...)
	return a, err
}

func (s *store) endSession(ctx context.Context, token string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE digest = ?`, tokenDigest(token))
	return err
}

func (s *store) register(ctx context.Context, email string, password []byte, emailApproval, adminApproval bool) (bool, error) {
	id, err := newID()
	if err != nil {
		return false, err
	}
	var salt [passwordSaltSize]byte
	if _, err := rand.Read(salt[:]); err != nil {
		return false, err
	}
	hash := passwordKey(password, salt[:])
	defer clear(hash)
	result, err := s.db.ExecContext(ctx, `INSERT INTO accounts
		(id, email, role, password_salt, password_hash, needs_email, needs_approval)
		VALUES (?, ?, 'user', ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING`, id, email, salt[:], hash, emailApproval, adminApproval)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count == 1, err
}

func (s *store) accountLink(ctx context.Context, email, purpose string, lifetime time.Duration) (string, error) {
	token, err := newAccountToken()
	if err != nil {
		return "", err
	}
	var id string
	err = s.db.QueryRowContext(ctx, `INSERT INTO account_tokens (digest, account_id, purpose, expires)
		SELECT ?, id, ?, unixepoch() + ? FROM accounts WHERE email = ? AND blocked = 0
		AND (? = 'reset' OR needs_email = 1)
		ON CONFLICT (account_id, purpose) DO UPDATE SET digest = excluded.digest, expires = excluded.expires
		RETURNING account_id`, tokenDigest(token), purpose, int64(lifetime/time.Second), email, purpose).Scan(&id)
	return token, err
}

func (s *store) useAccountLink(ctx context.Context, token, purpose string, password []byte) error {
	var salt [passwordSaltSize]byte
	var hash []byte
	if purpose == "reset" {
		// Avoid hashing a password for tokens with invalid shape or unknown digest.
		var found int
		if err := s.db.QueryRowContext(ctx, `SELECT 1 FROM account_tokens
			WHERE digest = ? AND purpose = 'reset' AND expires > unixepoch()`, tokenDigest(token)).Scan(&found); err != nil {
			return err
		}
		if _, err := rand.Read(salt[:]); err != nil {
			return err
		}
		hash = passwordKey(password, salt[:])
		defer clear(hash)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	err = tx.QueryRowContext(ctx, `DELETE FROM account_tokens WHERE digest = ? AND purpose = ? AND expires > unixepoch()
		AND account_id IN (SELECT id FROM accounts WHERE blocked = 0)
		RETURNING account_id`, tokenDigest(token), purpose).Scan(&id)
	if err != nil {
		return err
	}
	if purpose == "verify" {
		_, err = tx.ExecContext(ctx, `UPDATE accounts SET needs_email = 0 WHERE id = ?`, id)
	} else {
		if _, err = tx.ExecContext(ctx, `UPDATE accounts SET password_salt = ?, password_hash = ?, needs_password = 0 WHERE id = ?`, salt[:], hash, id); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE account_id = ?`, id)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *store) inviteAccount(ctx context.Context, email string) (string, error) {
	id, err := newID()
	if err != nil {
		return "", err
	}
	token, err := newAccountToken()
	if err != nil {
		return "", err
	}
	var salt [passwordSaltSize]byte
	var hash [32]byte
	if _, err := rand.Read(salt[:]); err != nil {
		return "", err
	}
	if _, err := rand.Read(hash[:]); err != nil {
		return "", err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var inserted string
	if err := tx.QueryRowContext(ctx, `INSERT INTO accounts
		(id, email, role, password_salt, password_hash, needs_password)
		VALUES (?, ?, 'user', ?, ?, 1) ON CONFLICT(email) DO NOTHING RETURNING id`, id, email, salt[:], hash[:]).Scan(&inserted); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO account_tokens (digest, account_id, purpose, expires)
		VALUES (?, ?, 'reset', unixepoch() + 86400)`, tokenDigest(token), id); err != nil {
		return "", err
	}
	return token, tx.Commit()
}

func (s *store) accountList(ctx context.Context) ([]account, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+accountColumns+` FROM accounts ORDER BY email`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []account{}
	for rows.Next() {
		var a account
		if err := rows.Scan(a.scanArgs()...); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (s *store) changeAccount(ctx context.Context, id, action string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var changed string
	switch action {
	case "approve":
		err = tx.QueryRowContext(ctx, `UPDATE accounts SET needs_approval = 0 WHERE id = ? AND role = 'user' RETURNING id`, id).Scan(&changed)
	case "block", "unblock":
		err = tx.QueryRowContext(ctx, `UPDATE accounts SET blocked = ? WHERE id = ? AND role = 'user' RETURNING id`, action == "block", id).Scan(&changed)
	case "revoke":
		err = tx.QueryRowContext(ctx, `SELECT id FROM accounts WHERE id = ? AND role = 'user'`, id).Scan(&changed)
	default:
		return sql.ErrNoRows
	}
	if err != nil {
		return err
	}
	if action == "block" || action == "revoke" {
		if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE account_id = ?`, id); err != nil {
			return err
		}
	}
	if action == "block" {
		if _, err := tx.ExecContext(ctx, `DELETE FROM account_tokens WHERE account_id = ?`, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
