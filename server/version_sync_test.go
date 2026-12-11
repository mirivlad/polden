package main

import (
	"context"
	"database/sql"
	"errors"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
)

func TestOfflineAppendKeepsBothVersionsAndDeduplicatesRetries(t *testing.T) {
	dir := t.TempDir()
	c := ownerConfig(t, dir, nil)
	s := openTestStore(t, dir)
	h := handler(c, s, fstest.MapFS{})
	f := decode[folder](t, request(t, h, "POST", "/folders", `{"name":"Parts"}`, 201))
	const original = `{"format":"freeshape","features":[],"name":"original"}`
	const remote = `{"format":"freeshape","features":[],"name":"remote"}`
	const offline = `{"format":"freeshape","features":[],"name":"offline"}`
	folderPath := "/folders/" + f.ID + "/projects"
	project := decode[project](t, request(t, h, "POST", folderPath+"?name=Bracket", original, 201))
	path := "/projects/" + project.ID + "/versions"
	appendFrom := func(base, key, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("POST", testOrigin+"/api/v1"+path+base, strings.NewReader(body))
		r.Header.Set("Origin", testOrigin)
		r.Header.Set("Idempotency-Key", key)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("append %s key %q: got %d, want %d: %s", base, key, w.Code, status, w.Body)
		}
		return w
	}
	appendFrom("?base_revision=1", "", offline, 400)
	appendFrom("", "offline-draft", offline, 400)
	appendFrom("?base_revision=1", "invalid key", offline, 400)
	r := decode[version](t, appendFrom("?base_revision=1", "remote-draft", remote, 201))
	d := decode[version](t, appendFrom("?base_revision=1", "offline-draft", offline, 201))
	if r.Revision != 2 || r.BaseRevision != 1 || r.Conflict || d.Revision != 3 || d.BaseRevision != 1 || !d.Conflict {
		t.Fatalf("wrong sync result: remote %+v, offline %+v", r, d)
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	h = handler(c, openTestStore(t, dir), fstest.MapFS{})
	retried := decode[version](t, appendFrom("?base_revision=1", "offline-draft", offline, 201))
	if retried != d {
		t.Fatalf("retry changed version: %+v vs %+v", retried, d)
	}
	appendFrom("?base_revision=1", "offline-draft", remote, 409)
	appendFrom("?base_revision=2", "offline-draft", offline, 409)
	appendFrom("?base_revision=100", "missing-base", offline, 409)
	list := decode[[]version](t, request(t, h, "GET", path, "", 200))
	if len(list) != 3 || list[0] != r || list[1] != d || list[2].Revision != 1 {
		t.Fatalf("wrong order or duplicate versions: %+v", list)
	}
	if w := request(t, h, "GET", path+"/2", "", 200); w.Body.String() != remote {
		t.Fatalf("remote content changed: %q", w.Body.String())
	}
	if w := request(t, h, "GET", path+"/3", "", 200); w.Body.String() != offline {
		t.Fatalf("offline content changed: %q", w.Body.String())
	}
	merged := decode[version](t, request(t, h, "POST", path, offline, 201))
	if merged.Conflict || merged.Revision != 4 || merged.BaseRevision != 2 {
		t.Fatalf("normal save after conflict: %+v", merged)
	}
}

func TestConcurrentConditionalSavesKeepOneHead(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	first, second := openTestStore(t, dir), openTestStore(t, dir)
	f, err := first.createFolder(ctx, localProjectOwner, "Folder")
	if err != nil {
		t.Fatal(err)
	}
	p, err := first.createProject(ctx, localProjectOwner, f.ID, "Model", []byte("base"))
	if err != nil {
		t.Fatal(err)
	}
	var tasks sync.WaitGroup
	for index, s := range []*store{first, second} {
		tasks.Go(func() {
			key := []string{"first", "second"}[index]
			if _, err := s.appendVersion(ctx, localProjectOwner, p.ID, []byte(key), versionSync{baseRevision: 1, key: key}); err != nil {
				t.Error(err)
			}
		})
	}
	tasks.Wait()
	versions, err := first.versions(ctx, localProjectOwner, p.ID)
	if err != nil || len(versions) != 3 || versions[0].Revision != 2 || versions[0].Conflict ||
		versions[1].Revision != 3 || !versions[1].Conflict {
		t.Fatalf("concurrent saves: %+v, %v", versions, err)
	}
	if _, err := first.appendVersion(ctx, "another-owner", p.ID, []byte("other"), versionSync{baseRevision: 1, key: "first"}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("conditional save escaped project scope: %v", err)
	}
}

func TestInstallationIdentitySurvivesReopenAndRestore(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := openTestStore(t, dir)
	c := ownerConfig(t, dir, nil)
	status := decode[struct{ Installation string }](t, request(t, handler(c, s, fstest.MapFS{}), "GET", "/status", "", 200))
	if status.Installation != s.installation || len(s.installation) != 32 {
		t.Fatalf("unexpected installation identity %q", status.Installation)
	}
	if next := openTestStore(t, dir); next.installation != s.installation {
		t.Fatal("reopening the database changed its identity")
	}
	backup := filepath.Join(t.TempDir(), "backup.sqlite")
	if err := snapshotDatabase(ctx, filepath.Join(dir, databaseName), backup); err != nil {
		t.Fatal(err)
	}
	recovered := t.TempDir()
	if err := restoreDatabase(ctx, backup, recovered); err != nil {
		t.Fatal(err)
	}
	if restored := openTestStore(t, recovered); restored.installation != s.installation {
		t.Fatal("restoring a backup changed its installation identity")
	}
	if newDB := openTestStore(t, t.TempDir()); newDB.installation == s.installation {
		t.Fatal("independent databases share the same identity")
	}
}
