package main

import (
	"errors"
	"net/http"
	"strings"
)

// Only the platform process uses this configuration. Standalone CAD and previous
// installations continue to use their own origin and the same database format.
func (c *config) configurePlatform(getenv func(string) string) error {
	if c.accounts.mode == "" {
		return errors.New("platform requires POLDEN_PUBLIC_URL and accounts")
	}
	seen := map[string]bool{c.owner.Hostname(): true}
	for _, key := range []string{"CAD_PUBLIC_URL", "SIM_PUBLIC_URL", "PCB_PUBLIC_URL"} {
		u, err := publicOrigin(getenv(key))
		if err != nil || seen[u.Hostname()] {
			return errors.New(key + " must be a distinct HTTPS site")
		}
		seen[u.Hostname()] = true
		c.frames += " " + u.String()
		if key == "CAD_PUBLIC_URL" {
			c.cad = u.String()
		}
	}
	c.workspace[c.owner.String()] = true
	c.devices[c.owner.String()] = true
	return nil
}

// The editor is a trusted client of the account and project APIs. Session
// observers and device clients have separate, narrower permissions.
func (c config) editorRequest(r *http.Request) bool {
	return c.cad != "" && r.Host == c.owner.Host && r.Header.Get("Sec-Fetch-Site") == "same-site" &&
		r.Header.Get("Origin") == c.cad && strings.HasPrefix(r.URL.Path, "/api/v1/") &&
		!strings.HasPrefix(r.URL.Path, "/api/v1/workspace/")
}

func (c config) platformHeaders(w http.ResponseWriter, r *http.Request) bool {
	h := w.Header()
	h.Set("Cache-Control", "no-cache")
	h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'self'"+c.frames+"; frame-ancestors 'self'")
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return true
	}
	h.Set("Cache-Control", "no-store")
	h.Set("Vary", "Origin, Sec-Fetch-Site")
	if !c.editorRequest(r) {
		return true
	}
	h.Set("Access-Control-Allow-Origin", c.cad)
	h.Set("Access-Control-Allow-Credentials", "true")
	if r.Method != http.MethodOptions {
		return true
	}
	h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE")
	h.Set("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key")
	w.WriteHeader(http.StatusNoContent)
	return false
}

func (c config) workspaceRequest(r *http.Request, allowed map[string]bool) bool {
	origin := r.Header.Get("Origin")
	if c.cad != "" && r.Header.Get("Sec-Fetch-Site") == "same-origin" {
		return allowed[c.owner.String()] && ownerOrigin(c, r)
	}
	return r.Host == c.owner.Host && allowed[origin] && r.Header.Get("Sec-Fetch-Site") == "same-site"
}
