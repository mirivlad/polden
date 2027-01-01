package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"path"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Independent, additive storage. Older CAD builds can still open the same schema-7
// database and their SQLite snapshots retain this table, even on rollback.
func (s *store) enableDevices(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS devices_v1 (
 owner TEXT NOT NULL REFERENCES accounts(id),
 id TEXT NOT NULL, title TEXT NOT NULL,
 generation INTEGER NOT NULL CHECK(generation>0),
 archive BLOB NOT NULL,
 PRIMARY KEY(owner,id)
 )`)
	return err
}

const deviceLimit = 160 * 1024 * 1024

var deviceID = regexp.MustCompile("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
var devicePCB = regexp.MustCompile(`^polden\.pcb/[1-9][0-9]*$`)

type deviceInfo struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	Generation int64  `json:"generation"`
}
type deviceArchive struct {
	Format    string           `json:"format"`
	ID        string           `json:"id"`
	Title     string           `json:"title"`
	Revisions []deviceRevision `json:"revisions"`
}
type deviceRevision struct {
	ID       string   `json:"id"`
	Document string   `json:"document"`
	Parents  []string `json:"parents"`
	Sources  []string `json:"sources"`
	Author   string   `json:"author"`
	Time     int64    `json:"time"`
	Name     string   `json:"name"`
	Format   string   `json:"format"`
	Digest   string   `json:"sha256"`
	Data     []byte   `json:"data"`
}

func validRevisionLinks(refs []string, doc string, known map[string]string, parents bool) bool {
	if refs == nil || len(refs) > 1024 {
		return false
	}
	seen := make(map[string]bool)
	for _, ref := range refs {
		if seen[ref] || known[ref] == "" || (known[ref] == doc) != parents {
			return false
		}
		seen[ref] = true
	}
	return true
}

func archiveLabel(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= 240 && strings.IndexFunc(s, unicode.IsControl) < 0
}

func validNativeDocument(ext string, v deviceRevision) bool {
	var doc struct {
		Format                             string
		SchemaVersion                      int64
		Version                            *int64
		Components, Wires, Parts, Features json.RawMessage
	}
	data := bytes.TrimPrefix(v.Data, []byte{0xef, 0xbb, 0xbf})
	if json.Unmarshal(data, &doc) != nil {
		return false
	}
	array := func(data json.RawMessage) bool { return len(data) > 0 && data[0] == '[' }
	switch ext {
	case ".psim":
		return doc.SchemaVersion > 0 && array(doc.Components) && array(doc.Wires) && v.Format == "psim/"+strconv.FormatInt(doc.SchemaVersion, 10)
	case ".ppcb":
		return devicePCB.MatchString(doc.Format) && doc.Format == v.Format && array(doc.Parts)
	case ".fshape":
		version := int64(1)
		if doc.Version != nil {
			version = *doc.Version
		}
		return doc.Format == "freeshape" && array(doc.Features) && v.Format == "fshape/"+strconv.FormatInt(version, 10)
	}
	return false
}

func parseDevice(data []byte, id string) (deviceArchive, bool) {
	var d deviceArchive
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if !utf8.Valid(data) || !json.Valid(data) || decoder.Decode(&d) != nil || d.ID != id || d.Format != "polden.device/1" ||
		!archiveLabel(d.Title) || d.Revisions == nil || len(d.Revisions) > 1024 {
		return d, false
	}
	known := map[string]string{}
	docs := map[string]string{}
	for _, v := range d.Revisions {
		ext := strings.ToLower(path.Ext(v.Name))
		if !deviceID.MatchString(v.ID) || !deviceID.MatchString(v.Document) || known[v.ID] != "" ||
			!archiveLabel(v.Author) || !archiveLabel(v.Name) || strings.ContainsAny(v.Name, "\\/:*?\"<>|") ||
			!archiveLabel(v.Format) || len(v.Data) == 0 || v.Time < 0 || v.Time > 8640000000000000 ||
			!validRevisionLinks(v.Parents, v.Document, known, true) || !validRevisionLinks(v.Sources, v.Document, known, false) {
			return d, false
		}
		if previous, exists := docs[v.Document]; exists != (len(v.Parents) > 0) || exists && previous != ext {
			return d, false
		}
		switch ext {
		case ".psim", ".ppcb", ".fshape":
			if !validNativeDocument(ext, v) {
				return d, false
			}
		case ".bin", ".rom", ".hex", ".elf":
			if v.Format != ext[1:] {
				return d, false
			}
		default:
			return d, false
		}
		sum := sha256.Sum256(v.Data)
		if hex.EncodeToString(sum[:]) != v.Digest {
			return d, false
		}
		docs[v.Document] = ext
		known[v.ID] = v.Document
	}
	return d, true
}

func (a *accountAPI) deviceRequests(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Origin, Sec-Fetch-Site")
	origin := r.Header.Get("Origin")
	if r.Host != a.config.owner.Host || !a.config.devices[origin] || r.Header.Get("Sec-Fetch-Site") != "same-site" {
		replyError(w, 403, "Use the configured device workspace")
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Access-Control-Allow-Credentials", "true")
	w.Header().Set("Access-Control-Expose-Headers", "X-Polden-Generation")
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Polden-Account")
		w.Header().Set("Access-Control-Allow-Methods", "GET, PUT")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	user, ok := a.authorize(w, r)
	if !ok {
		return
	}
	// Do not upload one person's open editor into a different session.
	if user.ID != r.Header.Get("X-Polden-Account") {
		replyError(w, 403, "Account changed")
		return
	}
	id := r.PathValue("device")
	if id == "" && r.Method == http.MethodGet {
		a.listDevices(w, r, user.ID)
		return
	}
	if !deviceID.MatchString(id) {
		replyError(w, 400, "Invalid device ID")
		return
	}
	switch r.Method {
	case http.MethodGet:
		var generation int64
		var data []byte
		if err := a.store.db.QueryRowContext(r.Context(), "SELECT generation,archive FROM devices_v1 WHERE owner=? AND id=?", user.ID, id).Scan(&generation, &data); err != nil {
			databaseError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Polden-Generation", strconv.FormatInt(generation, 10))
		w.Write(data)
	case http.MethodPut:
		a.saveDevice(w, r, user.ID, id)
	default:
		replyError(w, 405, "Expected GET or PUT")
	}
}

func (a *accountAPI) listDevices(w http.ResponseWriter, r *http.Request, owner string) {
	rows, err := a.store.db.QueryContext(r.Context(), "SELECT id,title,generation FROM devices_v1 WHERE owner=? ORDER BY title,id", owner)
	if err != nil {
		databaseError(w, err)
		return
	}
	defer rows.Close()
	list := []deviceInfo{}
	for rows.Next() {
		var item deviceInfo
		if err := rows.Scan(&item.ID, &item.Title, &item.Generation); err != nil {
			databaseError(w, err)
			return
		}
		list = append(list, item)
	}
	if err := rows.Err(); err != nil {
		databaseError(w, err)
		return
	}
	reply(w, 200, list)
}

func (a *accountAPI) saveDevice(w http.ResponseWriter, r *http.Request, owner, id string) {
	base, err := strconv.ParseInt(r.URL.Query().Get("base"), 10, 64)
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || base < 0 || media != "application/json" {
		replyError(w, 400, "Expected JSON and a base generation")
		return
	}
	data, ok := requestBody(w, r, deviceLimit)
	if !ok {
		return
	}
	next, ok := parseDevice(data, id)
	if !ok {
		replyError(w, 400, "Invalid device archive")
		return
	}
	ctx := r.Context()
	tx, err := a.store.db.BeginTx(ctx, nil)
	if err != nil {
		databaseError(w, err)
		return
	}
	defer tx.Rollback()
	var current int64
	var archive []byte
	err = tx.QueryRowContext(ctx, "SELECT generation,archive FROM devices_v1 WHERE owner=? AND id=?", owner, id).Scan(&current, &archive)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		databaseError(w, err)
		return
	}
	if bytes.Equal(archive, data) {
		reply(w, 200, deviceInfo{id, next.Title, current})
		return
	}
	if current != base {
		replyError(w, 409, "Another copy was saved")
		return
	}
	if current > 0 {
		var previous deviceArchive
		if err := json.Unmarshal(archive, &previous); err != nil {
			databaseError(w, err)
			return
		}
		if previous.Title != next.Title || !preservesHistory(previous.Revisions, next.Revisions) {
			replyError(w, 409, "Cannot replace earlier revisions")
			return
		}
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO devices_v1(owner,id,title,generation,archive) VALUES(?,?,?,?,?)
 ON CONFLICT(owner,id) DO UPDATE SET generation=excluded.generation,archive=excluded.archive`, owner, id, next.Title, base+1, data)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	reply(w, 200, deviceInfo{id, next.Title, base + 1})
}
func preservesHistory(old, next []deviceRevision) bool {
	byID := make(map[string]deviceRevision, len(next))
	for _, rev := range next {
		byID[rev.ID] = rev
	}
	for _, rev := range old {
		item, ok := byID[rev.ID]
		if !ok {
			return false
		}
		// Data has already been checked against the digest in parseDevice.
		rev.Data, item.Data = nil, nil
		if !reflect.DeepEqual(rev, item) {
			return false
		}
	}
	return true
}
