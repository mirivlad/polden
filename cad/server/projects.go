package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const modelLimit = 100 * 1024 * 1024

type projectAPI struct {
	store   *store
	ownerID string
}

func ownerOrigin(c config, r *http.Request) bool {
	if !strings.EqualFold(r.Host, c.owner.Host) {
		return false
	}
	if c.editorRequest(r) {
		return true
	}
	site := r.Header.Get("Sec-Fetch-Site")
	if site != "" && site != "same-origin" && site != "none" {
		return false
	}
	origin := r.Header.Get("Origin")
	if origin != "" {
		return origin == c.owner.String()
	}
	return r.Method == http.MethodGet || r.Method == http.MethodHead
}

func (a projectAPI) owner(r *http.Request) string {
	if owner, ok := r.Context().Value(accountContextKey{}).(string); ok {
		return owner
	}
	return a.ownerID
}

func (a projectAPI) routes(c config, protect func(http.Handler) http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/folders", a.listFolders)
	mux.HandleFunc("POST /api/v1/folders", a.createFolder)
	mux.HandleFunc("GET /api/v1/folders/{folder}/projects", a.listProjects)
	mux.HandleFunc("POST /api/v1/folders/{folder}/projects", a.createProject)
	mux.HandleFunc("GET /api/v1/projects/{project}/versions", a.listVersions)
	mux.HandleFunc("POST /api/v1/projects/{project}/versions", a.appendVersion)
	mux.HandleFunc("GET /api/v1/projects/{project}/versions/{revision}", a.readVersion)
	mux.HandleFunc("DELETE /api/v1/projects/{project}", a.deleteProject)
	mux.HandleFunc("POST /api/v1/projects/{project}/restore", a.restoreProject)
	var projects http.Handler = mux
	if protect != nil {
		mux.HandleFunc("GET /api/v1/shared", a.listShared)
		mux.HandleFunc("GET /api/v1/projects/{project}/sharing", a.sharing)
		mux.HandleFunc("PUT /api/v1/projects/{project}/members", a.grant)
		mux.HandleFunc("DELETE /api/v1/projects/{project}/members/{account}", a.revoke)
		mux.HandleFunc("PUT /api/v1/projects/{project}/publication/{revision}", a.publish)
		mux.HandleFunc("DELETE /api/v1/projects/{project}/publication", a.unpublish)
		projects = protect(projects)
	}
	return projectOrigin(c, projects)
}

func projectOrigin(c config, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !ownerOrigin(c, r) {
			replyError(w, http.StatusForbidden, "Use the configured Polden address")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func replyError(w http.ResponseWriter, status int, message string) {
	reply(w, status, map[string]string{"error": message})
}

func databaseError(w http.ResponseWriter, err error) {
	if errors.Is(err, sql.ErrNoRows) {
		replyError(w, http.StatusNotFound, "Resource not found")
		return
	}
	log.Printf("Projects database operation: %v", err)
	replyError(w, http.StatusInternalServerError, "Database operation failed")
}

func validName(name string) bool {
	return utf8.ValidString(name) && name != "" && utf8.RuneCountInString(name) <= 128 && strings.IndexFunc(name, unicode.IsControl) < 0
}

func requestBody(w http.ResponseWriter, r *http.Request, limit int64) ([]byte, bool) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			replyError(w, http.StatusRequestEntityTooLarge, "Request body is too large")
		} else {
			replyError(w, http.StatusBadRequest, "Cannot read the request body")
		}
		return nil, false
	}
	return data, true
}

func modelBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	data, ok := requestBody(w, r, modelLimit)
	if !ok {
		return nil, false
	}
	var model struct {
		Format   string          `json:"format"`
		Features json.RawMessage `json:"features"`
	}
	if !utf8.Valid(data) || json.Unmarshal(data, &model) != nil || model.Format != "freeshape" || len(model.Features) == 0 || model.Features[0] != '[' {
		replyError(w, http.StatusBadRequest, "Expected a FreeShape Part Studio (.fshape)")
		return nil, false
	}
	return data, true
}

func (a projectAPI) listFolders(w http.ResponseWriter, r *http.Request) {
	folders, err := a.store.folders(r.Context(), a.owner(r))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, folders)
}

func (a projectAPI) createFolder(w http.ResponseWriter, r *http.Request) {
	data, ok := requestBody(w, r, 4096)
	if !ok {
		return
	}
	var form struct{ Name string }
	if !utf8.Valid(data) || json.Unmarshal(data, &form) != nil || !validName(strings.TrimSpace(form.Name)) {
		replyError(w, http.StatusBadRequest, "Enter a folder name up to 128 characters")
		return
	}
	f, err := a.store.createFolder(r.Context(), a.owner(r), strings.TrimSpace(form.Name))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, f)
}

func (a projectAPI) listProjects(w http.ResponseWriter, r *http.Request) {
	projects, err := a.store.projects(r.Context(), a.owner(r), r.PathValue("folder"))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, projects)
}

func (a projectAPI) createProject(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if !validName(name) {
		replyError(w, http.StatusBadRequest, "Enter a project name up to 128 characters")
		return
	}
	data, ok := modelBody(w, r)
	if !ok {
		return
	}
	p, err := a.store.createProject(r.Context(), a.owner(r), r.PathValue("folder"), name, data)
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, p)
}

func (a projectAPI) listVersions(w http.ResponseWriter, r *http.Request) {
	versions, err := a.store.versions(r.Context(), a.owner(r), r.PathValue("project"))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, versions)
}

func (a projectAPI) appendVersion(w http.ResponseWriter, r *http.Request) {
	var sync versionSync
	query := r.URL.Query()
	if sync.key = r.Header.Get("Idempotency-Key"); query.Has("base_revision") || sync.key != "" {
		base, err := strconv.ParseInt(query.Get("base_revision"), 10, 64)
		if err != nil || base < 1 || len(sync.key) == 0 || len(sync.key) > 80 || strings.IndexFunc(sync.key, func(ch rune) bool {
			return (ch < 'a' || ch > 'z') && (ch < 'A' || ch > 'Z') && (ch < '0' || ch > '9') && ch != '-' && ch != '_'
		}) >= 0 {
			replyError(w, http.StatusBadRequest, "Supply a base revision and a valid Idempotency-Key together")
			return
		}
		sync.baseRevision = base
	}
	data, ok := modelBody(w, r)
	if !ok {
		return
	}
	v, err := a.store.appendVersion(r.Context(), a.owner(r), r.PathValue("project"), data, sync)
	if errors.Is(err, errSyncBaseMissing) || errors.Is(err, errSyncKeyReused) {
		replyError(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, v)
}

func (a projectAPI) readVersion(w http.ResponseWriter, r *http.Request) {
	revision, err := strconv.ParseInt(r.PathValue("revision"), 10, 64)
	if err != nil || revision < 1 {
		replyError(w, http.StatusBadRequest, "Invalid revision")
		return
	}
	name, data, err := a.store.readVersion(r.Context(), a.owner(r), r.PathValue("project"), revision)
	if err != nil {
		databaseError(w, err)
		return
	}
	sendModel(w, name, data)
}

func sendModel(w http.ResponseWriter, name string, data []byte) {
	filename := strings.NewReplacer("/", "_", "\\", "_").Replace(name) + ".fshape"
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filename}))
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}

func (a projectAPI) deleteProject(w http.ResponseWriter, r *http.Request) {
	if err := a.store.setDeleted(r.Context(), a.owner(r), r.PathValue("project"), true); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a projectAPI) restoreProject(w http.ResponseWriter, r *http.Request) {
	if err := a.store.setDeleted(r.Context(), a.owner(r), r.PathValue("project"), false); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
