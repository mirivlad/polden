package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

const publicTestOrigin = "https://cad.example.org"
const adminCredentials = `{"email":"admin@example.org","password":"administrator test password"}`
const testCredentials = `{"email":"first@example.org","password":"first account password"}`
const secondCredentials = `{"email":"second@example.org","password":"second account password"}`

func testAccountConfig(t *testing.T, dir, mode, approval string) config {
	t.Helper()
	values := map[string]string{
		"POLDEN_DATA_DIR": dir, "POLDEN_PUBLIC_URL": publicTestOrigin,
		"REGISTRATION_MODE": mode, "REGISTRATION_APPROVAL": approval,
	}
	if approval == "email" || approval == "both" {
		values["SMTP_HOST"], values["SMTP_PORT"], values["SMTP_FROM"] = "mail.example.org", "587", "polden@example.org"
	}
	c, err := configFromEnv(func(key string) string { return values[key] })
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func accountRequest(t *testing.T, h http.Handler, method, path, body string, cookie *http.Cookie, origin string, status int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, publicTestOrigin+"/api/v1"+path, strings.NewReader(body))
	r.Header.Set("Origin", origin)
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, status, w.Body)
	}
	return w
}

func signIn(t *testing.T, h http.Handler, body string) *http.Cookie {
	t.Helper()
	w := accountRequest(t, h, "POST", "/account/login", body, nil, publicTestOrigin, 200)
	cookies := w.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("unexpected cookies: %+v", cookies)
	}
	c := cookies[0]
	if c.Name != sessionCookie || !c.Secure || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Path != "/" ||
		c.Domain != "" || c.MaxAge != int(sessionLifetime/time.Second) {
		t.Fatalf("unexpected session attributes: %+v", c)
	}
	return c
}

func TestAccountAuthenticationOwnsProjectsAndSurvivesModeChanges(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	if err := bootstrapAdmin(ctx, dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	c := testAccountConfig(t, dir, "open", "")
	h := handler(c, s, fstest.MapFS{})
	request := func(method, path, body string, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
		t.Helper()
		return accountRequest(t, h, method, path, body, cookie, publicTestOrigin, status)
	}
	request("GET", "/folders", "", nil, 401)
	request("POST", "/account/register", testCredentials, nil, 202)
	request("POST", "/account/register", testCredentials, nil, 202)
	request("POST", "/account/register", secondCredentials, nil, 202)
	first, second, admin := signIn(t, h, testCredentials), signIn(t, h, secondCredentials), signIn(t, h, adminCredentials)
	accountRequest(t, h, "POST", "/account/logout", "", first, "https://other.example.org", 403)
	accountRequest(t, h, "POST", "/folders", `{"name":"Forged"}`, first, "", 403)
	f := decode[folder](t, request("POST", "/folders", `{"name":"Private"}`, first, 201))
	p := decode[project](t, request("POST", "/folders/"+f.ID+"/projects?name=Model", `{"format":"freeshape","features":[]}`, first, 201))
	versionPath := "/projects/" + p.ID + "/versions/1"
	for _, cookie := range []*http.Cookie{second, admin} {
		if folders := decode[[]folder](t, request("GET", "/folders", "", cookie, 200)); len(folders) != 0 {
			t.Fatalf("private folders leaked: %+v", folders)
		}
		request("GET", versionPath, "", cookie, 404)
		request("DELETE", "/projects/"+p.ID, "", cookie, 404)
	}
	request("GET", "/account/admin/accounts", "", second, 403)
	var privateAccountID string
	if err := s.db.QueryRowContext(ctx, `SELECT id FROM accounts WHERE email = 'first@example.org'`).Scan(&privateAccountID); err != nil {
		t.Fatal(err)
	}
	c = testAccountConfig(t, dir, "closed", "")
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = openTestStore(t, dir)
	h = handler(c, s, fstest.MapFS{})
	request("POST", "/account/register", testCredentials, nil, 403)
	request("GET", versionPath, "", first, 200)
	path := "/account/admin/accounts/" + privateAccountID
	request("POST", path+"/block", "", admin, 204)
	request("GET", versionPath, "", first, 401)
	request("POST", "/account/login", testCredentials, nil, 401)
	request("POST", path+"/unblock", "", admin, 204)
	request("GET", versionPath, "", first, 401)
	first = signIn(t, h, testCredentials)
	request("POST", path+"/revoke", "", admin, 204)
	request("GET", versionPath, "", first, 401)
	first = signIn(t, h, testCredentials)
	if _, err := s.db.ExecContext(ctx, `UPDATE sessions SET expires = 0 WHERE digest = ?`, tokenDigest(first.Value)); err != nil {
		t.Fatal(err)
	}
	request("GET", versionPath, "", first, 401)
	first = signIn(t, h, testCredentials)
	request("POST", "/account/logout", "", first, 204)
	request("GET", versionPath, "", first, 401)
	if err := s.requireLocalProjects(ctx); err == nil {
		t.Fatal("account data allowed in disabled mode")
	}
}

func TestApprovalRequiresConfiguredConfirmations(t *testing.T) {
	for _, mode := range []string{"email", "admin", "both"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			dir := t.TempDir()
			if err := bootstrapAdmin(ctx, dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
				t.Fatal(err)
			}
			s := openTestStore(t, dir)
			a := newAccountAPI(testAccountConfig(t, dir, "approval", mode), s)
			mail := make(chan string, 1)
			a.mail = func(_, _, link string) error { mail <- link; return nil }
			h := a.routes()
			request := func(method, path, body string, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
				t.Helper()
				return accountRequest(t, h, method, "/account"+path, body, cookie, publicTestOrigin, status)
			}
			request("POST", "/register", testCredentials, nil, 202)
			request("POST", "/login", testCredentials, nil, 401)
			if mode != "admin" {
				select {
				case link := <-mail:
					if !strings.HasPrefix(link, publicTestOrigin+"/#account-verify=") {
						t.Fatalf("bad verification URL: %q", link)
					}
					_, token, _ := strings.Cut(link, "=")
					body, _ := json.Marshal(accountForm{Token: token, Purpose: "verify"})
					request("POST", "/consume-link", string(body), nil, 204)
					request("POST", "/consume-link", string(body), nil, 400)
				case <-time.After(4 * time.Second):
					t.Fatal("verification email not sent")
				}
			}
			if mode != "email" {
				request("POST", "/login", testCredentials, nil, 401)
				admin := signIn(t, h, adminCredentials)
				var id string
				if err := s.db.QueryRowContext(ctx, `SELECT id FROM accounts WHERE email = 'first@example.org'`).Scan(&id); err != nil {
					t.Fatal(err)
				}
				request("POST", "/admin/accounts/"+id+"/approve", "", admin, 204)
			}
			signIn(t, h, testCredentials)
		})
	}
}

func TestClosedInvitationResetAndRateLimit(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	if err := bootstrapAdmin(ctx, dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	c := testAccountConfig(t, dir, "closed", "")
	a := newAccountAPI(c, s)
	mail := make(chan string, 1)
	a.mail = func(_, _, link string) error { mail <- link; return nil }
	h := http.NewServeMux()
	h.Handle("/api/v1/account/", a.routes())
	h.Handle("/", handler(c, s, fstest.MapFS{}))
	admin := signIn(t, h, adminCredentials)
	request := func(method, path, body string, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
		t.Helper()
		return accountRequest(t, h, method, "/account"+path, body, cookie, publicTestOrigin, status)
	}
	const email = `{"email":"first@example.org"}`
	w := request("POST", "/admin/accounts", email, admin, 201)
	_, token, _ := strings.Cut(decode[map[string]string](t, w)["link"], "=")
	request("POST", "/login", testCredentials, nil, 401)
	reset, _ := json.Marshal(accountForm{Token: token, Purpose: "reset", Password: "first account password"})
	request("POST", "/consume-link", string(reset), nil, 204)
	request("POST", "/consume-link", string(reset), nil, 400)
	user := signIn(t, h, testCredentials)
	var id string
	if err := s.db.QueryRowContext(ctx, `SELECT id FROM accounts WHERE email = 'first@example.org'`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	requestReset := func() string {
		t.Helper()
		if w := request("POST", "/admin/accounts/"+id+"/reset", "", admin, 202); w.Body.Len() != 0 {
			t.Fatal("administrator received someone else's reset link")
		}
		select {
		case link := <-mail:
			_, token, _ := strings.Cut(link, "=")
			return token
		case <-time.After(4 * time.Second):
			t.Fatal("reset mail not sent")
			return ""
		}
	}
	token = requestReset()
	reset, _ = json.Marshal(accountForm{Token: token, Purpose: "reset", Password: "new account password"})
	if _, err := s.db.ExecContext(ctx, `UPDATE account_tokens SET expires = 0 WHERE digest = ?`, tokenDigest(token)); err != nil {
		t.Fatal(err)
	}
	request("POST", "/consume-link", string(reset), nil, 400)
	token = requestReset()
	reset, _ = json.Marshal(accountForm{Token: token, Purpose: "reset", Password: "new account password"})
	request("POST", "/consume-link", string(reset), nil, 204)
	accountRequest(t, h, "GET", "/folders", "", user, publicTestOrigin, 401)
	request("POST", "/login", testCredentials, nil, 401)
	signIn(t, h, `{"email":"first@example.org","password":"new account password"}`)
	for i := 9; i < 20; i++ {
		request("POST", "/login", "not-json", nil, 400)
	}
	w = request("POST", "/login", "not-json", nil, 429)
	if w.Header().Get("Retry-After") == "" {
		t.Fatal("missing rate limit delay")
	}
}

func TestRejectsUnsafeAccountConfiguration(t *testing.T) {
	for _, changes := range []map[string]string{
		{"POLDEN_PUBLIC_URL": "http://cad.example.org"},
		{"POLDEN_PUBLIC_URL": "https://bad+host.example.org"},
		{"POLDEN_PUBLIC_URL": "https://cad.example.org/x"},
		{"POLDEN_PUBLIC_URL": "https://127.0.0.1:"},
		{"POLDEN_OWNER_ORIGIN": "http://127.0.0.1"},
		{"POLDEN_BIND": "0.0.0.0"},
		{"POLDEN_DATA_DIR": ""},
		{"REGISTRATION_MODE": "approval"},
		{"REGISTRATION_MODE": "approval", "REGISTRATION_APPROVAL": "email"},
		{"SMTP_HOST": "mail.example.org", "SMTP_PORT": "70000", "SMTP_FROM": "polden@example.org"},
		{"SMTP_HOST": "mail.example.org", "SMTP_PORT": "587", "SMTP_FROM": "polden@example.org", "SMTP_USER": "secret-user"},
		{"SMTP_HOST": "mail.example.org", "SMTP_PORT": "587", "SMTP_FROM": "invalid sender"},
	} {
		env := map[string]string{"REGISTRATION_MODE": "open", "POLDEN_PUBLIC_URL": publicTestOrigin, "POLDEN_DATA_DIR": t.TempDir()}
		for key, value := range changes {
			env[key] = value
		}
		if _, err := configFromEnv(func(key string) string { return env[key] }); err == nil {
			t.Fatalf("accepted unsafe config: %+v", changes)
		}
	}
	if c := testAccountConfig(t, t.TempDir(), "", ""); c.accounts.mode != "closed" {
		t.Fatalf("unsafe default network mode: %s", c.accounts.mode)
	}
}

func TestLocalProjectsMoveAndAccountBackup(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := openTestStore(t, dir)
	f, err := s.createFolder(ctx, localProjectOwner, "Local")
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.createProject(ctx, localProjectOwner, f.ID, "Model", []byte("first bytes"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.appendVersion(ctx, localProjectOwner, p.ID, []byte("second bytes"), versionSync{}); err != nil {
		t.Fatal(err)
	}
	const email, password = "admin@example.org", "administrator test password"
	if err := bootstrapAdmin(ctx, dir, email, strings.NewReader(password)); err != nil {
		t.Fatal(err)
	}
	a, session, err := s.startSession(ctx, email, []byte(password))
	if err != nil {
		t.Fatal(err)
	}
	reset, err := s.accountLink(ctx, email, "reset", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if err := moveLocalProjects(ctx, dir, email); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.readVersion(ctx, localProjectOwner, p.ID, 1); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("local owner still has access: %v", err)
	}
	backup := filepath.Join(t.TempDir(), "backup.sqlite")
	if err := snapshotDatabase(ctx, filepath.Join(dir, databaseName), backup); err != nil {
		t.Fatal(err)
	}
	if _, err := s.session(ctx, session); err != nil {
		t.Fatalf("backup changed the live account: %v", err)
	}
	restoredDir := t.TempDir()
	if err := restoreDatabase(ctx, backup, restoredDir); err != nil {
		t.Fatal(err)
	}
	restored := openTestStore(t, restoredDir)
	if _, err := restored.session(ctx, session); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("restored a session from backup: %v", err)
	}
	if err := restored.useAccountLink(ctx, reset, "reset", []byte("new account password")); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("restored a reset link from backup: %v", err)
	}
	if _, _, err := restored.startSession(ctx, email, []byte(password)); err != nil {
		t.Fatal(err)
	}
	for i, expected := range []string{"first bytes", "second bytes"} {
		if _, data, err := restored.readVersion(ctx, a.ID, p.ID, int64(i+1)); err != nil || string(data) != expected {
			t.Fatalf("version %d after restore: %q, %v", i+1, data, err)
		}
	}
}
