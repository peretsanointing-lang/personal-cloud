// Command api runs the Personal Cloud control-plane HTTP API,
// fronting it with the desktop web UI when a web directory is set.
package main

import (
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// apiPath reports whether p belongs to the control-plane API: the ops
// health check, the /v1/* routes (REST, exec WebSocket, events
// stream), and the legacy /terminal/* page. Everything else is a
// desktop UI path when web serving is enabled.
func apiPath(p string) bool {
	if p == "/healthz" {
		return true
	}
	return strings.HasPrefix(p, "/v1/") || strings.HasPrefix(p, "/terminal/")
}

// newRootHandler routes API paths to the control plane and every other
// GET/HEAD path to the desktop UI static files under webDir. An empty
// webDir disables the UI (unknown paths answer 404).
func newRootHandler(apiHandler http.Handler, webDir string) http.Handler {
	var web http.Handler
	if webDir != "" {
		web = webHandler(webDir)
	} else {
		web = http.NotFoundHandler()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if apiPath(r.URL.Path) {
			apiHandler.ServeHTTP(w, r)
			return
		}
		web.ServeHTTP(w, r)
	})
}

// webHandler serves the desktop UI: files under dir, with single-page
// fallback to index.html for unknown paths so deep links reopen the
// desktop. Only GET and HEAD are served; paths escaping dir answer 404.
func webHandler(dir string) http.Handler {
	root, err := filepath.Abs(dir)
	if err != nil {
		root = dir
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		cleaned := path.Clean("/" + strings.TrimPrefix(r.URL.Path, "/"))
		target := filepath.Join(root, filepath.FromSlash(cleaned))
		if !withinRoot(root, target) {
			http.NotFound(w, r)
			return
		}
		if info, err := os.Stat(target); err == nil && info.IsDir() {
			target = filepath.Join(target, "index.html")
		}
		if _, err := os.Stat(target); err != nil {
			target = filepath.Join(root, "index.html")
		}
		// The entry point must never be cached: it references
		// versioned assets, and a stale shell breaks upgrades.
		if filepath.Base(target) == "index.html" {
			w.Header().Set("Cache-Control", "no-store")
		}
		http.ServeFile(w, r, target)
	})
}

// withinRoot reports whether target stays inside root after cleaning,
// so "/../" tricks cannot escape the web directory.
func withinRoot(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
