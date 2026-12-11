package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
)

const testToken = "local-test-token-0123456789-abcdefghij"
const testOrigin = "http://127.0.0.1:8086"

func ownerConfig(t *testing.T, dir string, overrides map[string]string) config {
	t.Helper()
	values := map[string]string{"POLDEN_DATA_DIR": dir, "POLDEN_OWNER_ORIGIN": testOrigin, "POLDEN_OWNER_TOKEN": testToken}
	for key, value := range overrides {
		values[key] = value
	}
	c, err := configFromEnv(func(key string) string { return values[key] })
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func openTestStore(t *testing.T, dir string) *store {
	t.Helper()
	s, err := openStore(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Close() })
	return s
}

func request(t *testing.T, h http.Handler, method, path, body string, status int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, testOrigin+"/api/v1"+path, strings.NewReader(body))
	r.Header.Set("Origin", testOrigin)
	r.Header.Set("Authorization", "Bearer "+testToken)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, status, w.Body)
	}
	return w
}

func decode[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestProjectsVersionsAndRestore(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	c := ownerConfig(t, dir, nil)
	s := openTestStore(t, dir)
	h := handler(c, s, fstest.MapFS{})
	folder := decode[folder](t, request(t, h, "POST", "/folders", `{"name":"Детали"}`, 201))
	if folders := decode[[]struct{ Name string }](t, request(t, h, "GET", "/folders", "", 200)); len(folders) != 1 || folders[0].Name != folder.Name {
		t.Fatalf("folders: %+v", folders)
	}
	const first = "{\n  \"format\": \"freeshape\", \"features\": []\n}\n"
	const second = `{"format":"freeshape","features":[],"name":"Вторая версия"}`
	path := "/folders/" + folder.ID + "/projects"
	request(t, h, "POST", path+"?name=Sample", `{"format":"other","features":[]}`, 400)
	p := decode[project](t, request(t, h, "POST", path+"?name=Sample", first, 201))
	versions := "/projects/" + p.ID + "/versions"
	if v := decode[version](t, request(t, h, "POST", versions, second, 201)); v.Revision != 2 {
		t.Fatalf("unexpected revision %+v", v)
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	h = handler(c, openTestStore(t, dir), fstest.MapFS{})
	if list := decode[[]version](t, request(t, h, "GET", versions, "", 200)); len(list) != 2 || list[0].Revision != 2 || list[1].Revision != 1 {
		t.Fatalf("version history: %+v", list)
	}
	for revision, content := range []string{first, second} {
		w := request(t, h, "GET", versions+"/"+strconv.Itoa(revision+1), "", 200)
		if w.Body.String() != content || !strings.Contains(w.Header().Get("Content-Disposition"), "Sample.fshape") {
			t.Fatalf("version %d did not preserve the file bytes and filename", revision+1)
		}
	}
	request(t, h, "DELETE", "/projects/"+p.ID, "", 204)
	request(t, h, "GET", versions+"/2", "", 404)
	request(t, h, "POST", versions, second, 404)
	if list := decode[[]project](t, request(t, h, "GET", path, "", 200)); len(list) != 1 || !list[0].Deleted {
		t.Fatalf("trash: %+v", list)
	}
	request(t, h, "POST", "/projects/"+p.ID+"/restore", "", 204)
	backup := filepath.Join(t.TempDir(), "projects.sqlite")
	if err := snapshotDatabase(ctx, filepath.Join(dir, databaseName), backup); err != nil {
		t.Fatal(err)
	}
	if err := snapshotDatabase(ctx, filepath.Join(dir, databaseName), backup); err == nil {
		t.Fatal("backup replaced an existing file")
	}
	request(t, h, "POST", versions, second, 201)
	restored := t.TempDir()
	if err := restoreDatabase(ctx, backup, restored); err != nil {
		t.Fatal(err)
	}
	if err := restoreDatabase(ctx, backup, restored); err == nil {
		t.Fatal("restore replaced an existing database")
	}
	h = handler(c, openTestStore(t, restored), fstest.MapFS{})
	if data := request(t, h, "GET", versions+"/1", "", 200); data.Body.String() != first {
		t.Fatal("restored source bytes differ")
	}
	request(t, h, "GET", versions+"/2", "", 200)
	request(t, h, "GET", versions+"/3", "", 404)
}

func TestProjectAccessBoundary(t *testing.T) {
	c := ownerConfig(t, t.TempDir(), nil)
	h := handler(c, openTestStore(t, c.dataDir), fstest.MapFS{})
	for _, tc := range []struct {
		name, host, origin, token string
		status                    int
	}{
		{"owner", "127.0.0.1:8086", testOrigin, testToken, 200},
		{"absent token", "127.0.0.1:8086", testOrigin, "", 401},
		{"wrong token", "127.0.0.1:8086", testOrigin, "wrong", 401},
		{"wrong host", "remote.example", testOrigin, testToken, 403},
		{"wrong origin", "127.0.0.1:8086", "http://other.example", testToken, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", testOrigin+"/api/v1/folders", nil)
			r.Host = tc.host
			r.Header.Set("Origin", tc.origin)
			r.Header.Set("Authorization", "Bearer "+tc.token)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != tc.status || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("status %d, headers %+v", w.Code, w.Header())
			}
		})
	}
	for key, value := range map[string]string{"POLDEN_BIND": "0.0.0.0", "REGISTRATION_MODE": "open", "POLDEN_OWNER_ORIGIN": "http://other.example", "POLDEN_OWNER_TOKEN": ""} {
		values := map[string]string{"POLDEN_DATA_DIR": c.dataDir, "POLDEN_OWNER_ORIGIN": testOrigin, "POLDEN_OWNER_TOKEN": testToken}
		values[key] = value
		if _, err := configFromEnv(func(key string) string { return values[key] }); err == nil {
			t.Fatalf("unsafe configuration accepted: %s", key)
		}
	}
	const index = "<html>editor</html>"
	assets := t.TempDir()
	if err := os.WriteFile(filepath.Join(assets, "index.html"), []byte(index), 0600); err != nil {
		t.Fatal(err)
	}
	static := handler(config{}, nil, os.DirFS(assets))
	w := httptest.NewRecorder()
	static.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 200 || w.Body.String() != index || w.Header().Get("Cross-Origin-Embedder-Policy") != "require-corp" {
		t.Fatalf("static response %d %q %+v", w.Code, w.Body, w.Header())
	}
	request(t, static, "GET", "/folders", "", 404)
}

func TestConcurrentSavesKeepBothRevisions(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t, t.TempDir())
	f, err := s.createFolder(ctx, "Cad")
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.createProject(ctx, f.ID, "Model", []byte("initial"))
	if err != nil {
		t.Fatal(err)
	}
	var saves sync.WaitGroup
	for _, text := range []string{"from A", "from B"} {
		saves.Go(func() {
			if _, err := s.appendVersion(ctx, p.ID, []byte(text)); err != nil {
				t.Error(err)
			}
		})
	}
	saves.Wait()
	seen := map[string]bool{}
	for _, revision := range []int64{2, 3} {
		_, data, err := s.readVersion(ctx, p.ID, revision)
		if err != nil {
			t.Fatal(err)
		}
		seen[string(data)] = true
	}
	if !seen["from A"] || !seen["from B"] {
		t.Fatalf("revisions: %+v", seen)
	}
}

func TestPublicAssetsCannotExposeTheDataDirectory(t *testing.T) {
	assets, private := t.TempDir(), t.TempDir()
	if err := checkDataPath(assets, private); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(assets, "models")
	if err := checkDataPath(assets, inside); err == nil {
		t.Fatal("an app asset directory could contain the private database")
	}
	alias := filepath.Join(private, "linked-models")
	if err := os.Symlink(inside, alias); err != nil {
		t.Fatal(err)
	}
	if err := checkDataPath(assets, alias); err == nil {
		t.Fatal("a symlink points the private database into the asset directory")
	}
	source := filepath.Join(private, "private.sqlite")
	if err := os.WriteFile(source, []byte("private bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(source, filepath.Join(assets, "linked.sqlite")); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(assets)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	w := httptest.NewRecorder()
	handler(config{}, nil, root.FS()).ServeHTTP(w, httptest.NewRequest("GET", "/linked.sqlite", nil))
	if w.Code == 200 || strings.Contains(w.Body.String(), "private bytes") {
		t.Fatalf("static request exposed an external file: %d %q", w.Code, w.Body)
	}
}
