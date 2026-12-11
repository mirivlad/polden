package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestProjectOwnersAreIsolated(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t, t.TempDir())
	owner, err := s.createFolder(ctx, "first", "Private folder")
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.createProject(ctx, "first", owner.ID, "Private model", []byte("original"))
	if err != nil {
		t.Fatal(err)
	}
	c := ownerConfig(t, t.TempDir(), nil)
	for _, ownerID := range []string{"second", localProjectOwner} {
		a := projectAPI{store: s, ownerID: ownerID}.routes(c, nil)
		if folders := decode[[]folder](t, request(t, a, "GET", "/folders", "", 200)); len(folders) != 0 {
			t.Fatalf("folders exposed to owner %q: %+v", ownerID, folders)
		}
		path := "/folders/" + owner.ID + "/projects"
		if projects := decode[[]project](t, request(t, a, "GET", path, "", 200)); len(projects) != 0 {
			t.Fatalf("projects exposed to owner %q: %+v", ownerID, projects)
		}
		const model = `{"format":"freeshape","features":[]}`
		request(t, a, "POST", path+"?name=Other", model, 404)
		path = "/projects/" + p.ID
		request(t, a, "GET", path+"/versions", "", 404)
		request(t, a, "GET", path+"/versions/1", "", 404)
		request(t, a, "POST", path+"/versions", model, 404)
		request(t, a, "DELETE", path, "", 404)
		request(t, a, "POST", path+"/restore", "", 404)
	}
	if _, data, err := s.readVersion(ctx, "first", p.ID, 1); err != nil || string(data) != "original" {
		t.Fatalf("owner lost original model: %q, %v", data, err)
	}
	if _, _, err := s.readVersion(ctx, "first", p.ID, 2); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("unexpected second version: %v", err)
	}
	if err := s.requireLocalProjects(ctx); err == nil {
		t.Fatal("account-owned projects must prevent starting in disabled")
	}
}

func TestVersionOneBackupRestoresLocalProjectsAfterMigration(t *testing.T) {
	ctx := context.Background()
	source := filepath.Join(t.TempDir(), "version-one.sqlite")
	if err := os.WriteFile(source, nil, 0600); err != nil {
		t.Fatal(err)
	}
	dsn, err := sqliteURI(source, "rw")
	if err != nil {
		t.Fatal(err)
	}
	legacy, err := sql.Open("sqlite", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer legacy.Close()
	if _, err := legacy.ExecContext(ctx, projectsMigration); err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.ExecContext(ctx, fmt.Sprintf("PRAGMA application_id = %d; PRAGMA user_version = 1", applicationID)); err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.ExecContext(ctx, `
		INSERT INTO folders (id, name) VALUES ('f', 'Legacy folder');
		INSERT INTO projects (id, folder_id, name, latest, deleted) VALUES ('p', 'f', 'Legacy model', 2, 1);
		INSERT INTO versions VALUES ('p', 1, '2026-01-01T00:00:00Z', X'000AFE'), ('p', 2, '2026-01-01T00:00:01Z', X'000BFE');
	`); err != nil {
		t.Fatal(err)
	}
	backup := filepath.Join(t.TempDir(), "backup.sqlite")
	if err := snapshotDatabase(ctx, source, backup); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := restoreDatabase(ctx, backup, dir); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	if err := s.requireLocalProjects(ctx); err != nil {
		t.Fatal(err)
	}
	saved, err := s.projects(ctx, localProjectOwner, "f")
	if err != nil || len(saved) != 1 || saved[0].Latest != 2 || !saved[0].Deleted {
		t.Fatalf("legacy trash and history: %+v, %v", saved, err)
	}
	if err := s.setDeleted(ctx, localProjectOwner, "p", false); err != nil {
		t.Fatal(err)
	}
	for revision := int64(1); revision <= 2; revision++ {
		name, data, err := s.readVersion(ctx, localProjectOwner, "p", revision)
		want := string([]byte{0, byte(9 + revision), 254})
		if err != nil || name != "Legacy model" || string(data) != want {
			t.Fatalf("revision %d after restore: %q %x, %v", revision, name, data, err)
		}
	}
}
