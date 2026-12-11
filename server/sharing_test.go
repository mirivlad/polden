package main

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
)

func TestProjectSharingRolesAndPublishedCopy(t *testing.T) {
	dir := t.TempDir()
	if err := bootstrapAdmin(context.Background(), dir, "admin@example.org", strings.NewReader("administrator test password")); err != nil {
		t.Fatal(err)
	}
	s := openTestStore(t, dir)
	h := handler(testAccountConfig(t, dir, "open", ""), s, fstest.MapFS{})
	request := func(method, path, body string, cookie *http.Cookie, status int) string {
		t.Helper()
		return accountRequest(t, h, method, path, body, cookie, publicTestOrigin, status).Body.String()
	}
	request("POST", "/account/register", testCredentials, nil, 202)
	request("POST", "/account/register", secondCredentials, nil, 202)
	owner, reader, admin := signIn(t, h, testCredentials), signIn(t, h, secondCredentials), signIn(t, h, adminCredentials)
	makeFolder := func(cookie *http.Cookie, name string) folder {
		w := accountRequest(t, h, "POST", "/folders", fmt.Sprintf(`{"name":%q}`, name), cookie, publicTestOrigin, 201)
		return decode[folder](t, w)
	}
	source := makeFolder(owner, "Private source")
	target := makeFolder(reader, "My copies")
	const v1 = `{"format":"freeshape","features":[],"name":"published"}`
	const v2 = `{"format":"freeshape","features":[],"name":"private edit"}`
	const v3 = `{"format":"freeshape","features":[],"name":"copy edit"}`
	sourcePath := "/folders/" + source.ID + "/projects"
	p := decode[project](t, accountRequest(t, h, "POST", sourcePath+"?name=Model", v1, owner, publicTestOrigin, 201))
	path := "/projects/" + p.ID
	const readerRole = `{"email":"second@example.org","role":"reader"}`
	const editorRole = `{"email":"second@example.org","role":"editor"}`
	request("GET", path+"/versions/1", "", reader, 404)
	request("GET", path+"/versions/1", "", admin, 404)
	request("PUT", path+"/members", readerRole, reader, 404)
	request("PUT", path+"/members", `{"email":"second@example.org","role":"owner"}`, owner, 400)
	request("PUT", path+"/members", readerRole, owner, 204)
	shared := decode[[]sharedProject](t, accountRequest(t, h, "GET", "/shared", "", reader, publicTestOrigin, 200))
	if len(shared) != 1 || shared[0].ID != p.ID || shared[0].Role != "reader" {
		t.Fatalf("shared projects: %+v", shared)
	}
	if data := request("GET", sourcePath, "", reader, 200); strings.TrimSpace(data) != "[]" {
		t.Fatalf("grant disclosed the source folder: %s", data)
	}
	if data := request("GET", path+"/versions/1", "", reader, 200); data != v1 {
		t.Fatalf("reader got wrong bytes: %q", data)
	}
	request("POST", path+"/versions", v2, reader, 404)
	request("GET", path+"/sharing", "", reader, 404)
	request("PUT", path+"/members", editorRole, owner, 204)
	request("POST", path+"/versions", v2, reader, 201)
	request("DELETE", path, "", reader, 404)
	request("PUT", path+"/publication/2", "", reader, 404)
	metadata := decode[projectSharing](t, accountRequest(t, h, "GET", path+"/sharing", "", owner, publicTestOrigin, 200))
	if len(metadata.Members) != 1 || metadata.Members[0].Role != "editor" {
		t.Fatalf("updated role: %+v", metadata)
	}
	request("DELETE", path+"/members/"+metadata.Members[0].Account, "", owner, 204)
	request("GET", path+"/versions/2", "", reader, 404)
	request("POST", path+"/versions", v3, reader, 404)

	published := decode[publication](t, accountRequest(t, h, "PUT", path+"/publication/1", "", owner, publicTestOrigin, 201))
	publicPath := "/public/" + published.Token
	info := decode[publicProject](t, accountRequest(t, h, "GET", publicPath, "", nil, publicTestOrigin, 200))
	if info.Name != "Model" || info.Revision != 1 {
		t.Fatalf("public metadata: %+v", info)
	}
	if data := request("GET", publicPath+"/file", "", nil, 200); data != v1 {
		t.Fatalf("publication exposed another revision: %q", data)
	}
	request("GET", path+"/versions/2", "", nil, 401)
	destination := fmt.Sprintf(`{"folder":%q}`, target.ID)
	request("POST", publicPath+"/copy", destination, nil, 401)
	request("POST", publicPath+"/copy", fmt.Sprintf(`{"folder":%q}`, source.ID), reader, 404)
	copied := decode[project](t, accountRequest(t, h, "POST", publicPath+"/copy", destination, reader, publicTestOrigin, 201))
	if copied.ID == p.ID || copied.Latest != 1 || copied.Name != p.Name {
		t.Fatalf("copy identity: %+v", copied)
	}
	copyPath := "/projects/" + copied.ID
	if data := request("GET", copyPath+"/versions/1", "", reader, 200); data != v1 {
		t.Fatalf("copy bytes: %q", data)
	}
	request("GET", copyPath+"/versions/2", "", reader, 404)
	request("POST", copyPath+"/versions", v3, reader, 201)
	request("GET", copyPath+"/versions/1", "", owner, 404)
	if data := request("GET", path+"/versions/2", "", owner, 200); data != v2 {
		t.Fatalf("copy edit changed the source: %q", data)
	}
	request("DELETE", path+"/publication", "", owner, 204)
	request("GET", publicPath+"/file", "", nil, 404)
	newPublication := decode[publication](t, accountRequest(t, h, "PUT", path+"/publication/2", "", owner, publicTestOrigin, 201))
	if newPublication.Token == published.Token {
		t.Fatal("republishing reused a revoked link")
	}
	request("DELETE", path, "", owner, 204)
	request("POST", path+"/restore", "", owner, 204)
	request("GET", "/public/"+newPublication.Token+"/file", "", nil, 404)
	request("GET", copyPath+"/versions/2", "", reader, 200)
}
