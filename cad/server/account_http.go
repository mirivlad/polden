package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"sync"
	"time"
)

const sessionCookie = "__Host-polden_session"

type accountContextKey struct{}

type accountAPI struct {
	store   *store
	config  config
	mail    func(to, subject, link string) error
	deliver chan struct{}
	work    chan struct{}
	limit   accountRateLimit
}

type accountRateLimit struct {
	sync.Mutex
	window time.Time
	total  int
	byIP   map[string]int
}

func (l *accountRateLimit) allow(address string) bool {
	if host, _, err := net.SplitHostPort(address); err == nil {
		address = host
	}
	l.Lock()
	defer l.Unlock()
	now := time.Now()
	if !now.Before(l.window) {
		l.window = now.Add(time.Minute)
		l.total = 0
		l.byIP = make(map[string]int)
	}
	if l.total >= 180 || l.byIP[address] >= 20 {
		return false
	}
	l.total++
	l.byIP[address]++
	return true
}

func newAccountAPI(c config, s *store) *accountAPI {
	a := &accountAPI{store: s, config: c, deliver: make(chan struct{}, 8), work: make(chan struct{}, 3)}
	if c.accounts.smtp.host != "" {
		a.mail = c.accounts.smtp.send
	}
	return a
}

func (a *accountAPI) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/account/status", a.status)
	mux.HandleFunc("POST /api/v1/account/login", a.limitWork(a.login))
	mux.HandleFunc("POST /api/v1/account/logout", a.logout)
	mux.HandleFunc("POST /api/v1/account/register", a.limitWork(a.register))
	mux.HandleFunc("POST /api/v1/account/request-link", a.limitWork(a.requestLink))
	mux.HandleFunc("POST /api/v1/account/consume-link", a.limitWork(a.consumeLink))
	mux.HandleFunc("GET /api/v1/account/admin/accounts", a.requireAdmin(a.accounts))
	mux.HandleFunc("POST /api/v1/account/admin/accounts", a.requireAdmin(a.invite))
	mux.HandleFunc("POST /api/v1/account/admin/accounts/{id}/{action}", a.requireAdmin(a.accountAction))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !ownerOrigin(a.config, r) {
			replyError(w, http.StatusForbidden, "Use the configured Polden address")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (a *accountAPI) limitWork(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.limit.allow(r.RemoteAddr) {
			select {
			case a.work <- struct{}{}:
				defer func() { <-a.work }()
				_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Second))
				next(w, r)
				return
			default:
			}
		}
		w.Header().Set("Retry-After", "60")
		replyError(w, http.StatusTooManyRequests, "Try again later")
	}
}

func requestAccountToken(r *http.Request) string {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil || len(cookie.Value) != 43 {
		return ""
	}
	return cookie.Value
}

func (a *accountAPI) current(r *http.Request) (account, error) {
	token := requestAccountToken(r)
	if token == "" {
		return account{}, sql.ErrNoRows
	}
	return a.store.session(r.Context(), token)
}

func (a *accountAPI) authorize(w http.ResponseWriter, r *http.Request) (account, bool) {
	user, err := a.current(r)
	if errors.Is(err, sql.ErrNoRows) {
		replyError(w, http.StatusUnauthorized, "Sign in to open projects")
		return account{}, false
	}
	if err != nil {
		databaseError(w, err)
		return account{}, false
	}
	return user, true
}

func (a *accountAPI) projectScope(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := a.authorize(w, r)
		if ok {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), accountContextKey{}, user.ID)))
		}
	})
}

func (a *accountAPI) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, ok := a.authorize(w, r)
		if !ok {
			return
		}
		if user.Role != "admin" {
			replyError(w, http.StatusForbidden, "Administrator access required")
			return
		}
		next(w, r)
	}
}

// Only this read-only endpoint can be shared with the other workspace origins.
// The sign-in form, session cookie and all account mutations stay on the owner host.
func (a *accountAPI) workspaceSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Origin, Sec-Fetch-Site")
	origin := r.Header.Get("Origin")
	if r.Host != a.config.owner.Host || !a.config.workspace[origin] || r.Header.Get("Sec-Fetch-Site") != "same-site" {
		replyError(w, http.StatusForbidden, "Use a configured workspace origin")
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Access-Control-Allow-Credentials", "true")
	user, err := a.current(r)
	if errors.Is(err, sql.ErrNoRows) {
		reply(w, http.StatusOK, nil)
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"id": user.ID, "email": user.Email})
}

func (a *accountAPI) status(w http.ResponseWriter, r *http.Request) {
	value := struct {
		Mode          string   `json:"mode"`
		EmailApproval bool     `json:"email_approval"`
		AdminApproval bool     `json:"admin_approval"`
		Mail          bool     `json:"mail"`
		User          *account `json:"user"`
	}{Mode: a.config.accounts.mode, EmailApproval: a.config.accounts.emailApproval, AdminApproval: a.config.accounts.adminApproval, Mail: a.mail != nil}
	user, err := a.current(r)
	if err == nil {
		value.User = &user
	} else if !errors.Is(err, sql.ErrNoRows) {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, value)
}

type accountForm struct {
	Email, Password, Purpose, Token string
}

func readAccountForm(w http.ResponseWriter, r *http.Request) (accountForm, bool) {
	var form accountForm
	data, ok := requestBody(w, r, 8192)
	if !ok {
		return form, false
	}
	defer clear(data)
	if err := json.Unmarshal(data, &form); err != nil {
		replyError(w, http.StatusBadRequest, "Invalid account form")
		return form, false
	}
	return form, true
}

func writeSession(w http.ResponseWriter, token string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
}

func (a *accountAPI) login(w http.ResponseWriter, r *http.Request) {
	form, ok := readAccountForm(w, r)
	if !ok {
		return
	}
	email, valid := normalizeEmail(form.Email)
	if !valid || len(form.Password) > passwordLimit {
		replyError(w, http.StatusUnauthorized, "Sign-in failed")
		return
	}
	password := []byte(form.Password)
	defer clear(password)
	user, token, err := a.store.startSession(r.Context(), email, password)
	if errors.Is(err, sql.ErrNoRows) {
		replyError(w, http.StatusUnauthorized, "Sign-in failed")
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	if previous := requestAccountToken(r); previous != "" {
		if err := a.store.endSession(r.Context(), previous); err != nil {
			databaseError(w, err)
			return
		}
	}
	writeSession(w, token, int(sessionLifetime/time.Second))
	reply(w, http.StatusOK, user)
}

func (a *accountAPI) logout(w http.ResponseWriter, r *http.Request) {
	if token := requestAccountToken(r); token != "" {
		if err := a.store.endSession(r.Context(), token); err != nil {
			databaseError(w, err)
			return
		}
	}
	writeSession(w, "", -1)
	w.WriteHeader(http.StatusNoContent)
}

func (a *accountAPI) register(w http.ResponseWriter, r *http.Request) {
	c := a.config.accounts
	if c.mode == "closed" {
		replyError(w, http.StatusForbidden, "Public registration is closed")
		return
	}
	form, ok := readAccountForm(w, r)
	if !ok {
		return
	}
	email, valid := normalizeEmail(form.Email)
	password := []byte(form.Password)
	defer clear(password)
	if !valid || !validPassword(password) {
		replyError(w, http.StatusBadRequest, "Enter a valid email address and a password of at least 12 characters")
		return
	}
	created, err := a.store.register(r.Context(), email, password, c.emailApproval, c.adminApproval)
	if err != nil {
		databaseError(w, err)
		return
	}
	if created && c.emailApproval {
		a.sendLink(email, "verify")
	}
	w.WriteHeader(http.StatusAccepted)
}

func (a *accountAPI) link(token, purpose string) string {
	return a.config.owner.String() + "/#account-" + purpose + "=" + token
}

func (a *accountAPI) sendLink(email, purpose string) {
	if a.mail == nil {
		return
	}
	select {
	case a.deliver <- struct{}{}:
	default:
		log.Print("Polden email delivery is busy; the user can request another link")
		return
	}
	go func() {
		defer func() { <-a.deliver }()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		lifetime, subject := time.Hour, "Полдень-САПР · Смена пароля"
		if purpose == "verify" {
			lifetime, subject = 24*time.Hour, "Полдень-САПР · Подтверждение почты"
		}
		token, err := a.store.accountLink(ctx, email, purpose, lifetime)
		if errors.Is(err, sql.ErrNoRows) {
			return
		}
		if err != nil || a.mail(email, subject, a.link(token, purpose)) != nil {
			log.Print("Polden could not send an account email")
		}
	}()
}

func (a *accountAPI) requestLink(w http.ResponseWriter, r *http.Request) {
	form, ok := readAccountForm(w, r)
	if !ok {
		return
	}
	if form.Purpose != "verify" && form.Purpose != "reset" {
		replyError(w, http.StatusBadRequest, "Invalid link purpose")
		return
	}
	if email, valid := normalizeEmail(form.Email); valid {
		a.sendLink(email, form.Purpose)
	}
	w.WriteHeader(http.StatusAccepted)
}

func (a *accountAPI) consumeLink(w http.ResponseWriter, r *http.Request) {
	form, ok := readAccountForm(w, r)
	if !ok {
		return
	}
	password := []byte(form.Password)
	defer clear(password)
	if len(form.Token) != 43 || (form.Purpose != "verify" && form.Purpose != "reset") ||
		(form.Purpose == "reset" && !validPassword(password)) {
		replyError(w, http.StatusBadRequest, "Invalid password or link")
		return
	}
	err := a.store.useAccountLink(r.Context(), form.Token, form.Purpose, password)
	if errors.Is(err, sql.ErrNoRows) {
		replyError(w, http.StatusBadRequest, "The link is invalid, expired or already used")
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *accountAPI) accounts(w http.ResponseWriter, r *http.Request) {
	list, err := a.store.accountList(r.Context())
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, list)
}

func (a *accountAPI) invite(w http.ResponseWriter, r *http.Request) {
	form, ok := readAccountForm(w, r)
	if !ok {
		return
	}
	email, valid := normalizeEmail(form.Email)
	if !valid {
		replyError(w, http.StatusBadRequest, "Invalid email address")
		return
	}
	token, err := a.store.inviteAccount(r.Context(), email)
	if errors.Is(err, sql.ErrNoRows) {
		replyError(w, http.StatusConflict, "An account already uses this email")
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, map[string]string{"link": a.link(token, "reset")})
}

func (a *accountAPI) accountAction(w http.ResponseWriter, r *http.Request) {
	id, action := r.PathValue("id"), r.PathValue("action")
	if action == "reset" {
		if a.mail == nil {
			replyError(w, http.StatusForbidden, "Configure SMTP to send password reset links")
			return
		}
		var email string
		if err := a.store.db.QueryRowContext(r.Context(), `SELECT email FROM accounts WHERE id = ? AND role = 'user' AND blocked = 0`, id).Scan(&email); err != nil {
			databaseError(w, err)
			return
		}
		a.sendLink(email, "reset")
		w.WriteHeader(http.StatusAccepted)
		return
	}
	if err := a.store.changeAccount(r.Context(), id, action); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
