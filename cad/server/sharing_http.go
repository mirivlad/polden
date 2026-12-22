package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

func (a projectAPI) listShared(w http.ResponseWriter, r *http.Request) {
	list, err := a.store.sharedProjects(r.Context(), a.owner(r))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, list)
}

func (a projectAPI) sharing(w http.ResponseWriter, r *http.Request) {
	info, err := a.store.sharing(r.Context(), a.owner(r), r.PathValue("project"))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, info)
}

func (a projectAPI) grant(w http.ResponseWriter, r *http.Request) {
	data, ok := requestBody(w, r, 1024)
	if !ok {
		return
	}
	var form struct{ Email, Role string }
	if err := json.Unmarshal(data, &form); err != nil {
		replyError(w, http.StatusBadRequest, "Invalid project member")
		return
	}
	email, ok := normalizeEmail(form.Email)
	if !ok || (form.Role != "reader" && form.Role != "editor") {
		replyError(w, http.StatusBadRequest, "Supply the account email and its project role")
		return
	}
	if err := a.store.grantProject(r.Context(), a.owner(r), r.PathValue("project"), email, form.Role); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a projectAPI) revoke(w http.ResponseWriter, r *http.Request) {
	if err := a.store.revokeProject(r.Context(), a.owner(r), r.PathValue("project"), r.PathValue("account")); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a projectAPI) publish(w http.ResponseWriter, r *http.Request) {
	revision, err := strconv.ParseInt(r.PathValue("revision"), 10, 64)
	if err != nil || revision < 1 {
		replyError(w, http.StatusBadRequest, "Invalid revision")
		return
	}
	item, err := a.store.publishVersion(r.Context(), a.owner(r), r.PathValue("project"), revision)
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, item)
}

func (a projectAPI) unpublish(w http.ResponseWriter, r *http.Request) {
	if err := a.store.unpublishVersion(r.Context(), a.owner(r), r.PathValue("project")); err != nil {
		databaseError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a projectAPI) publicRoutes(c config, protect func(http.Handler) http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/public/{token}", a.publicInfo)
	mux.HandleFunc("GET /api/v1/public/{token}/file", a.publicDownload)
	mux.Handle("POST /api/v1/public/{token}/copy", protect(http.HandlerFunc(a.publicCopy)))
	return projectOrigin(c, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	}))
}

func (a projectAPI) publicInfo(w http.ResponseWriter, r *http.Request) {
	info, err := a.store.publicInfo(r.Context(), r.PathValue("token"))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusOK, info)
}

func (a projectAPI) publicDownload(w http.ResponseWriter, r *http.Request) {
	name, file, err := a.store.publicFile(r.Context(), r.PathValue("token"))
	if err != nil {
		databaseError(w, err)
		return
	}
	sendModel(w, name, file)
}

func (a projectAPI) publicCopy(w http.ResponseWriter, r *http.Request) {
	data, ok := requestBody(w, r, 1024)
	if !ok {
		return
	}
	var form struct{ Folder string }
	if err := json.Unmarshal(data, &form); err != nil || strings.TrimSpace(form.Folder) == "" {
		replyError(w, http.StatusBadRequest, "Choose a destination folder")
		return
	}
	copy, err := a.store.copyPublication(r.Context(), a.owner(r), form.Folder, r.PathValue("token"))
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, http.StatusCreated, copy)
}
