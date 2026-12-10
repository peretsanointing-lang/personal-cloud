package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// TestRootHandlerServesUIDelegatesAPI pins the single-server routing:
// API paths reach the control plane, UI paths serve static files with
// single-page fallback, and traversal or wrong methods fail closed.
func TestRootHandlerServesUIDelegatesAPI(t *testing.T) {
	web := t.TempDir()
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte("<h1>desktop</h1>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(web, "app.js"), []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("api:" + r.URL.Path))
	})
	srv := httptest.NewServer(newRootHandler(api, web))
	defer srv.Close()

	get := func(path string) (int, string, http.Header) {
		t.Helper()
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(raw), resp.Header
	}

	if code, body, _ := get("/v1/workspaces"); code != 200 || body != "api:/v1/workspaces" {
		t.Fatalf("API route: got %d %q, want delegation", code, body)
	}
	if code, body, _ := get("/healthz"); code != 200 || body != "api:/healthz" {
		t.Fatalf("healthz: got %d %q, want delegation", code, body)
	}
	if code, body, hdr := get("/"); code != 200 || body != "<h1>desktop</h1>" {
		t.Fatalf("GET /: got %d %q, want index.html", code, body)
	} else if cc := hdr.Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("index Cache-Control = %q, want no-store", cc)
	}
	if code, body, _ := get("/app.js"); code != 200 || body != "console.log(1)" {
		t.Fatalf("GET /app.js: got %d %q, want file", code, body)
	}
	if code, body, _ := get("/deep/link"); code != 200 || body != "<h1>desktop</h1>" {
		t.Fatalf("deep link: got %d %q, want SPA fallback", code, body)
	}

	// Traversal over the wire is rejected by net/http itself (400)
	// before reaching the handler: escaping is impossible.
	if code, _, _ := get("/..%2f..%2fetc%2fhostname"); code != http.StatusBadRequest {
		t.Fatalf("traversal: got %d, want 400", code)
	}
	// Belt and braces: the handler's own containment check refuses
	// anything outside the root even if net/http ever let it through.
	if !withinRoot(web, filepath.Join(web, "index.html")) {
		t.Fatal("withinRoot rejects a file inside the root")
	}
	if withinRoot(web, filepath.Join(web, "..", "outside")) {
		t.Fatal("withinRoot accepts a path escaping the root")
	}
	if withinRoot(web, "/etc/hostname") {
		t.Fatal("withinRoot accepts an absolute escape")
	}
	// UI paths reject mutations.
	resp, err := http.Post(srv.URL+"/", "text/plain", nil)
	if err != nil {
		t.Fatalf("POST /: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("POST /: got %d, want 405", resp.StatusCode)
	}
}

func TestRootHandlerWithoutWebDir(t *testing.T) {
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("api"))
	})
	srv := httptest.NewServer(newRootHandler(api, ""))
	defer srv.Close()

	resp, err := http.Get(srv.URL + "/")
	if err != nil {
		t.Fatalf("GET /: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("GET / without web dir: got %d, want 404", resp.StatusCode)
	}
}
