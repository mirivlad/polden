package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

const databaseName = "polden.sqlite"
const applicationID = 0x504f4c44 // POLD
const schemaVersion = 7
const localProjectOwner = ""

//go:embed migrations/001_projects.sql
var projectsMigration string

//go:embed migrations/002_project_owners.sql
var projectOwnersMigration string

//go:embed migrations/003_accounts.sql
var accountsMigration string

//go:embed migrations/004_account_access.sql
var accountAccessMigration string

//go:embed migrations/005_version_sync.sql
var versionSyncMigration string

//go:embed migrations/006_installation_identity.sql
var installationMigration string

//go:embed migrations/007_project_sharing.sql
var sharingMigration string

var migrations = [schemaVersion]string{projectsMigration, projectOwnersMigration, accountsMigration, accountAccessMigration, versionSyncMigration, installationMigration, sharingMigration}

var errSyncBaseMissing = errors.New("base revision is unavailable")
var errSyncKeyReused = errors.New("sync key already used for a different version")

type store struct {
	db           *sql.DB
	installation string
}

type folder struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type project struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Latest  int64  `json:"latest"`
	Deleted bool   `json:"deleted"`
}

type version struct {
	Revision     int64  `json:"revision"`
	CreatedAt    string `json:"created_at"`
	BaseRevision int64  `json:"base_revision,omitempty"`
	Conflict     bool   `json:"conflict,omitempty"`
}

type versionSync struct {
	baseRevision int64
	key          string
}

func sqliteURI(path, mode string) (string, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	q := url.Values{"mode": {mode}, "_pragma": {"busy_timeout(5000)", "foreign_keys(1)"}}
	if mode == "rw" {
		q.Set("_txlock", "immediate")
	}
	return (&url.URL{Scheme: "file", Path: absolute, RawQuery: q.Encode()}).String(), nil
}

func openStore(ctx context.Context, dir string) (*store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, databaseName)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	dsn, err := sqliteURI(path, "rw")
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := migrate(ctx, db); err != nil {
		db.Close()
		return nil, err
	}
	if _, err := db.ExecContext(ctx, "PRAGMA journal_mode = WAL"); err != nil {
		db.Close()
		return nil, err
	}
	result := &store{db: db}
	if err := db.QueryRowContext(ctx, `SELECT id FROM installation`).Scan(&result.installation); err != nil {
		db.Close()
		return nil, err
	}
	return result, nil
}

func migrate(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var app, schema int
	if err := tx.QueryRowContext(ctx, "PRAGMA application_id").Scan(&app); err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&schema); err != nil {
		return err
	}
	if app == 0 && schema == 0 {
		var objects int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_schema`).Scan(&objects); err != nil {
			return err
		}
		if objects != 0 {
			return errors.New("database already contains a different schema")
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA application_id = %d", applicationID)); err != nil {
			return err
		}
	} else if !supportedDatabase(app, schema) {
		return fmt.Errorf("unsupported Polden database format (application %d, schema %d)", app, schema)
	}
	for index := schema; index < schemaVersion; index++ {
		if _, err := tx.ExecContext(ctx, migrations[index]); err != nil {
			return fmt.Errorf("migrate database to version %d: %w", index+1, err)
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", index+1)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func supportedDatabase(app, schema int) bool {
	return app == applicationID && schema >= 1 && schema <= schemaVersion
}

func (s *store) requireLocalProjects(ctx context.Context) error {
	var hasAccounts bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM accounts)
		OR EXISTS (SELECT 1 FROM folders WHERE owner_id <> ?)`, localProjectOwner).Scan(&hasAccounts)
	if err != nil {
		return err
	}
	if hasAccounts {
		return errors.New("REGISTRATION_MODE=disabled cannot open a database containing accounts or account-owned projects")
	}
	return nil
}

func newID() (string, error) {
	var bytes [16]byte
	_, err := rand.Read(bytes[:])
	return hex.EncodeToString(bytes[:]), err
}

func (s *store) folders(ctx context.Context, ownerID string) ([]folder, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name FROM folders WHERE owner_id = ? ORDER BY name, id`, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []folder{}
	for rows.Next() {
		var f folder
		if err := rows.Scan(&f.ID, &f.Name); err != nil {
			return nil, err
		}
		result = append(result, f)
	}
	return result, rows.Err()
}

func (s *store) createFolder(ctx context.Context, ownerID, name string) (folder, error) {
	id, err := newID()
	if err != nil {
		return folder{}, err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO folders (id, name, owner_id) VALUES (?, ?, ?)`, id, name, ownerID)
	return folder{ID: id, Name: name}, err
}

func (s *store) projects(ctx context.Context, ownerID, folderID string) ([]project, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT p.id, p.name, p.latest, p.deleted FROM projects p
		JOIN folders f ON f.id = p.folder_id WHERE f.id = ? AND f.owner_id = ? ORDER BY p.deleted, p.name, p.id`, folderID, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []project{}
	for rows.Next() {
		var p project
		if err := rows.Scan(&p.ID, &p.Name, &p.Latest, &p.Deleted); err != nil {
			return nil, err
		}
		result = append(result, p)
	}
	return result, rows.Err()
}

func (s *store) createProject(ctx context.Context, ownerID, folderID, name string, content []byte) (project, error) {
	id, err := newID()
	if err != nil {
		return project{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return project{}, err
	}
	defer tx.Rollback()
	var inserted string
	if err := tx.QueryRowContext(ctx, `INSERT INTO projects (id, folder_id, name, latest)
		SELECT ?, id, ?, 1 FROM folders WHERE id = ? AND owner_id = ? RETURNING id`, id, name, folderID, ownerID).Scan(&inserted); err != nil {
		return project{}, err
	}
	if _, err := addVersion(ctx, tx, id, version{Revision: 1}, "", content); err != nil {
		return project{}, err
	}
	return project{ID: id, Name: name, Latest: 1}, tx.Commit()
}

func (s *store) appendVersion(ctx context.Context, ownerID, projectID string, content []byte, sync versionSync) (version, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return version{}, err
	}
	defer tx.Rollback()
	var latest, next int64
	if err := tx.QueryRowContext(ctx, `SELECT p.latest,
		(SELECT max(v.revision) + 1 FROM versions v WHERE v.project_id = p.id)
		FROM projects p JOIN folders f ON f.id = p.folder_id
		LEFT JOIN project_members m ON m.project_id = p.id AND m.account_id = ? AND m.role = 'editor'
		WHERE p.id = ? AND p.deleted = 0 AND (f.owner_id = ? OR m.account_id IS NOT NULL)`, ownerID, projectID, ownerID).Scan(&latest, &next); err != nil {
		return version{}, err
	}
	metadata := version{Revision: next, BaseRevision: latest}
	if sync.key != "" {
		var saved version
		var sameContent bool
		err := tx.QueryRowContext(ctx, `SELECT revision, created_at, base_revision, conflict, content = ?
			FROM versions WHERE project_id = ? AND sync_key = ?`, content, projectID, sync.key).
			Scan(&saved.Revision, &saved.CreatedAt, &saved.BaseRevision, &saved.Conflict, &sameContent)
		if err == nil {
			if !sameContent || saved.BaseRevision != sync.baseRevision {
				return version{}, errSyncKeyReused
			}
			return saved, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return version{}, err
		}
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM versions WHERE project_id = ? AND revision = ?)`,
			projectID, sync.baseRevision).Scan(&exists); err != nil {
			return version{}, err
		}
		if !exists {
			return version{}, errSyncBaseMissing
		}
		metadata.BaseRevision = sync.baseRevision
		metadata.Conflict = sync.baseRevision != latest
	}
	v, err := addVersion(ctx, tx, projectID, metadata, sync.key, content)
	if err != nil {
		return version{}, err
	}
	if !v.Conflict {
		if _, err := tx.ExecContext(ctx, `UPDATE projects SET latest = ? WHERE id = ?`, v.Revision, projectID); err != nil {
			return version{}, err
		}
	}
	return v, tx.Commit()
}

func addVersion(ctx context.Context, tx *sql.Tx, id string, v version, syncKey string, content []byte) (version, error) {
	v.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	_, err := tx.ExecContext(ctx, `INSERT INTO versions
		(project_id, revision, created_at, content, base_revision, conflict, sync_key)
		VALUES (?, ?, ?, ?, ?, ?, NULLIF(?, ''))`, id, v.Revision, v.CreatedAt, content, v.BaseRevision, v.Conflict, syncKey)
	return v, err
}

func (s *store) versions(ctx context.Context, ownerID, projectID string) ([]version, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT v.revision, v.created_at, v.base_revision, v.conflict FROM versions v
		JOIN projects p ON p.id = v.project_id JOIN folders f ON f.id = p.folder_id
		LEFT JOIN project_members m ON m.project_id = p.id AND m.account_id = ?
		WHERE p.id = ? AND p.deleted = 0 AND (f.owner_id = ? OR m.account_id IS NOT NULL)
		ORDER BY (v.revision = p.latest) DESC, v.revision DESC`, ownerID, projectID, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []version{}
	for rows.Next() {
		var v version
		if err := rows.Scan(&v.Revision, &v.CreatedAt, &v.BaseRevision, &v.Conflict); err != nil {
			return nil, err
		}
		result = append(result, v)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(result) == 0 {
		return nil, sql.ErrNoRows
	}
	return result, nil
}

func (s *store) readVersion(ctx context.Context, ownerID, projectID string, revision int64) (name string, content []byte, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT p.name, v.content FROM versions v JOIN projects p ON p.id = v.project_id
		JOIN folders f ON f.id = p.folder_id LEFT JOIN project_members m ON m.project_id = p.id AND m.account_id = ?
		WHERE p.id = ? AND p.deleted = 0 AND v.revision = ? AND (f.owner_id = ? OR m.account_id IS NOT NULL)`,
		ownerID, projectID, revision, ownerID).Scan(&name, &content)
	return name, content, err
}

func (s *store) setDeleted(ctx context.Context, ownerID, id string, deleted bool) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var updated string
	if err := tx.QueryRowContext(ctx, `UPDATE projects SET deleted = ?
		WHERE id = ? AND EXISTS (SELECT 1 FROM folders WHERE id = projects.folder_id AND owner_id = ?)
		RETURNING id`, deleted, id, ownerID).Scan(&updated); err != nil {
		return err
	}
	if deleted {
		if _, err := tx.ExecContext(ctx, `DELETE FROM project_publications WHERE project_id = ?`, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
