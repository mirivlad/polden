package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestWorkspaceSession(t *testing.T) {
	dir := t.TempDir()
	const home = "https://work.example.org"
	const sim = "https://sim.example.org"
	const pcb = "https://pcb.example.org"
	values := map[string]string{"POLDEN_DATA_DIR": dir, "POLDEN_PUBLIC_URL": publicTestOrigin}
	env := func(k string) string { return values[k] }
	for _, bad := range []string{"*", "null", "https://*.example.org", "https://cad.example.org:8888", "http://work.example.org", home + "/files", home + " https://bad@work.example.org"} {
		values["POLDEN_WORKSPACE_ORIGINS"] = bad
		if _, err := configFromEnv(env); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	if err := bootstrapAdmin(context.Background(), dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	assets := fstest.MapFS{}
	values["POLDEN_WORKSPACE_ORIGINS"] = home + " " + sim + " " + pcb
	cfg, err := configFromEnv(env)
	if err != nil {
		t.Fatal(err)
	}
	h := handler(cfg, s, assets)
	cookie := signIn(t, h, adminCredentials)
	const session = "/workspace/session"
	request := func(origin, site, host, path, method string, code int) string {
		t.Helper()
		r := httptest.NewRequest(method, "https://"+host+"/api/v1"+path, nil)
		r.Header.Set("Origin", origin)
		r.Header.Set("Sec-Fetch-Site", site)
		r.AddCookie(cookie)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatalf("%s %s from %s: %d want %d", method, path, origin, w.Code, code)
		}
		headers := w.Header()
		if code == 200 {
			if headers.Get("Access-Control-Allow-Origin") != origin || headers.Get("Access-Control-Allow-Credentials") != "true" || headers.Get("Cache-Control") != "no-store" || headers.Get("Set-Cookie") != "" {
				t.Fatal(headers)
			}
		} else if headers.Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("unexpected CORS permission")
		}
		return strings.TrimSpace(w.Body.String())
	}
	for _, origin := range []string{"", "null", "https://other.example.org", sim + ":8080", sim + ".test"} {
		request(origin, "same-site", cfg.owner.Host, session, "GET", 403)
	}
	request(sim, "cross-site", cfg.owner.Host, session, "GET", 403)
	request(sim, "same-site", "wrong.example.org", session, "GET", 403)
	request(sim, "same-site", cfg.owner.Host, session, "POST", 403)
	request(sim, "same-site", cfg.owner.Host, "/account/logout", "POST", 403)
	request(sim, "same-site", cfg.owner.Host, "/account/status", "GET", 403)
	request(sim, "same-site", cfg.owner.Host, "/folders", "GET", 403)
	for _, origin := range []string{sim, home, pcb} {
		body := request(origin, "same-site", cfg.owner.Host, session, "GET", 200)
		var user map[string]string
		if json.Unmarshal([]byte(body), &user) != nil || len(user) != 2 || user["email"] != "admin@example.org" || user["id"] == "" {
			t.Fatalf("unexpected identity %s", body)
		}
	}
	accountRequest(t, h, "POST", "/account/logout", "{}", cookie, publicTestOrigin, 204)
	if request(home, "same-site", cfg.owner.Host, session, "GET", 200) != "null" {
		t.Fatal("session survived sign-out")
	}
	delete(values, "POLDEN_WORKSPACE_ORIGINS")
	cfg, err = configFromEnv(env)
	if err != nil {
		t.Fatal(err)
	}
	h = handler(cfg, s, assets)
	request(home, "same-site", cfg.owner.Host, session, "GET", http.StatusForbidden)
}
