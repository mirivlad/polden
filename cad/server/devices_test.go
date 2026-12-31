package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestDeviceHistoryAndOwners(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	const origin = "https://work.example.org"
	const guest = "https://sim.example.org"
	env := map[string]string{"POLDEN_DATA_DIR": dir, "POLDEN_PUBLIC_URL": publicTestOrigin, "REGISTRATION_MODE": "open", "POLDEN_DEVICE_ORIGINS": origin}
	get := func(key string) string { return env[key] }
	if _, err := configFromEnv(get); err == nil {
		t.Fatal("device permissions granted outside the session allowlist")
	}
	env["POLDEN_WORKSPACE_ORIGINS"] = origin + " " + guest
	c, err := configFromEnv(get)
	if err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	if err := s.enableDevices(ctx); err != nil {
		t.Fatal(err)
	}
	h := handler(c, s, fstest.MapFS{})
	type client struct {
		cookie *http.Cookie
		id     string
	}
	register := func(body string) client {
		accountRequest(t, h, "POST", "/account/register", body, nil, publicTestOrigin, 202)
		cookie := signIn(t, h, body)
		user, err := s.session(ctx, cookie.Value)
		if err != nil {
			t.Fatal(err)
		}
		return client{cookie, user.ID}
	}
	first := register(testCredentials)
	second := register(secondCredentials)
	const id = "84d591fe-b3b3-4f85-87a2-123456789012"
	const device = "/" + id
	request := func(user client, from, method, path string, body []byte, code int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, publicTestOrigin+"/api/v1/workspace/devices"+path, bytes.NewReader(body))
		if user.cookie != nil {
			r.AddCookie(user.cookie)
		}
		r.Header.Set("Origin", from)
		r.Header.Set("Sec-Fetch-Site", "same-site")
		r.Header.Set("X-Polden-Account", user.id)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != code || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s got %d, want %d: %.100s", method, path, w.Code, code, w.Body.String())
		}
		return w
	}
	request(client{}, origin, "OPTIONS", device, nil, 204)
	request(client{}, origin, "GET", "", nil, 401)
	request(first, guest, "GET", "", nil, 403)
	request(client{second.cookie, first.id}, origin, "GET", "", nil, 403)
	data := []byte{0xff, 0, 1, 2}
	sum := sha256.Sum256(data)
	v := deviceRevision{ID: "324cd768-abcd-4202-8df0-9e9877ad86ec", Document: "442cbacb-6e77-4f45-83ef-811bf94d5671", Name: "U1.bin", Author: "Инженер", Format: "bin", Data: data, Digest: hex.EncodeToString(sum[:]), Parents: []string{}, Sources: []string{}}
	project := deviceArchive{ID: id, Format: "polden.device/1", Title: "Test", Revisions: []deviceRevision{v}}
	raw, err := json.Marshal(project)
	if err != nil {
		t.Fatal(err)
	}
	request(first, origin, "PUT", device+"?base=0", raw, 200)
	request(first, origin, "PUT", device+"?base=0", raw, 200)
	request(second, origin, "GET", device, nil, 404)
	if got := request(second, origin, "GET", "", nil, 200); got.Body.String() != "[]\n" {
		t.Fatal("owner leak")
	}
	changed := v
	changed.ID = "eecc1f68-df87-4a60-bbcc-1338b8dc3ac7"
	changed.Parents = []string{v.ID}
	project.Revisions = append(project.Revisions, changed)
	updated, _ := json.Marshal(project)
	request(first, origin, "PUT", device+"?base=0", updated, 409)
	request(first, origin, "PUT", device+"?base=1", updated, 200)
	request(first, origin, "PUT", device+"?base=2", raw, 409)
	project.Revisions[0].Author = "Подмена"
	altered, _ := json.Marshal(project)
	request(first, origin, "PUT", device+"?base=2", altered, 409)
	project.Revisions[0].Data = []byte("bad")
	altered, _ = json.Marshal(project)
	request(first, origin, "PUT", device+"?base=2", altered, 400)
	got := request(first, origin, "GET", device, nil, 200)
	if !bytes.Equal(got.Body.Bytes(), updated) || got.Header().Get("X-Polden-Generation") != "2" {
		t.Fatal("changed archive")
	}
	backup := filepath.Join(t.TempDir(), "copy.sqlite")
	if err := snapshotDatabase(ctx, filepath.Join(dir, databaseName), backup); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	if err := restoreDatabase(ctx, backup, fresh); err != nil {
		t.Fatal(err)
	}
	restored := openTestStore(t, fresh)
	h = handler(c, restored, fstest.MapFS{})
	request(first, origin, "GET", device, nil, 401)
	first.cookie = signIn(t, h, testCredentials)
	if !bytes.Equal(request(first, origin, "GET", device, nil, 200).Body.Bytes(), updated) {
		t.Fatal("lost backup")
	}
}

func TestDeviceNativeArchive(t *testing.T) {
	file := os.Getenv("POLDEN_TEST_ARCHIVE")
	if file == "" {
		t.Skip("external device archive not selected")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var header struct{ ID string }
	if err = json.Unmarshal(data, &header); err != nil {
		t.Fatal(err)
	}
	if _, ok := parseDevice(data, header.ID); !ok {
		t.Fatal("archive rejected")
	}
}
