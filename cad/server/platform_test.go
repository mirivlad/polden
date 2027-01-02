package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestPlatformAccountOrigin(t *testing.T) {
	const home = "https://polden.example.org"
	const cad = "https://cad.polden.example.org"
	const sim = "https://sim.polden.example.org"
	dir := t.TempDir()
	env := map[string]string{"POLDEN_DATA_DIR": dir, "POLDEN_PUBLIC_URL": home, "CAD_PUBLIC_URL": cad,
		"SIM_PUBLIC_URL": sim, "PCB_PUBLIC_URL": "https://pcb.polden.example.org", "POLDEN_WORKSPACE_ORIGINS": sim, "POLDEN_PLATFORM": "1"}
	read := func(k string) string { return env[k] }
	cfg, err := configFromEnv(read)
	if err != nil {
		t.Fatal(err)
	}
	if err := bootstrapAdmin(context.Background(), dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	if err := s.enableDevices(context.Background()); err != nil {
		t.Fatal(err)
	}
	h := handler(cfg, s, fstest.MapFS{})
	var cookie *http.Cookie
	call := func(method, path, origin, site, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, home+"/api/v1/"+path, strings.NewReader(body))
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if method == "OPTIONS" {
			r.Header.Set("Access-Control-Request-Method", "POST")
		}
		r.Header.Set("Sec-Fetch-Site", site)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s %s got %d want %d: %s", origin, method, path, w.Code, status, w.Body.String())
		}
		if origin == cad && site == "same-site" && !strings.HasPrefix(path, "workspace/") {
			if w.Header().Get("Access-Control-Allow-Origin") != cad || w.Header().Get("Access-Control-Allow-Credentials") != "true" {
				t.Fatal(w.Header())
			}
		} else if status == 403 && w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatal(w.Header())
		}
		return w
	}
	call("OPTIONS", "folders", cad, "same-site", "", 204)
	call("GET", "status", cad, "same-site", "", 200)
	res := call("POST", "account/login", home, "same-origin", adminCredentials, 200)
	cookie = res.Result().Cookies()[0]
	if cookie.Domain != "" || !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatal("session cookie should remain host-only")
	}
	call("GET", "workspace/session", "", "same-origin", "", 200)
	call("GET", "workspace/session", sim, "same-site", "", 200)
	call("GET", "workspace/devices", "", "same-origin", "", 403) // no X-Polden-Account
	call("GET", "workspace/devices", cad, "same-site", "", 403)
	call("POST", "folders", cad, "same-site", `{"name":"Example"}`, 201)
	call("GET", "folders", home, "same-origin", "", 200)
	for _, origin := range []string{sim, cad + ":8443", cad + ".invalid", "null", ""} {
		call("GET", "folders", origin, "same-site", "", 403)
		call("POST", "account/logout", origin, "same-site", "", 403)
		call("OPTIONS", "folders", origin, "same-site", "", 403)
	}
	call("GET", "folders", cad, "cross-site", "", 403)
	call("POST", "account/logout", "", "same-origin", "", 403)
	call("POST", "account/logout", cad, "same-site", "", 204)
	call("GET", "folders", cad, "same-site", "", 401)
	if got := newAccountAPI(cfg, s).link("test", "reset"); got != cad+"/#account-reset=test" {
		t.Fatal(got)
	}
	for _, bad := range []string{home, home + ":443", "http://cad.example.org", cad + "/path", sim, home + ":9000", ""} {
		env["CAD_PUBLIC_URL"] = bad
		if _, err := configFromEnv(read); err == nil {
			t.Errorf("accepted CAD %q", bad)
		}
	}
}
