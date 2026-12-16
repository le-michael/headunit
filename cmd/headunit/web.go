package main

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
)

type webHandler struct {
	root      *os.Root
	closeOnce sync.Once
	closeErr  error
}

func newWebHandler(webDir string) (*webHandler, error) {
	trimmed := strings.TrimSpace(webDir)
	if trimmed == "" {
		return nil, errors.New("web: directory must not be empty")
	}

	absDir, err := filepath.Abs(trimmed)
	if err != nil {
		return nil, fmt.Errorf("web: resolve directory %q: %w", trimmed, err)
	}

	root, err := os.OpenRoot(absDir)
	if err != nil {
		return nil, fmt.Errorf("web: open root %q: %w", absDir, err)
	}

	info, err := root.Stat("index.html")
	if err != nil {
		return nil, errors.Join(
			fmt.Errorf("web: stat index.html in %q: %w", absDir, err),
			root.Close(),
		)
	}
	if !info.Mode().IsRegular() {
		return nil, errors.Join(
			fmt.Errorf("web: index.html in %q is not a regular file", absDir),
			root.Close(),
		)
	}

	return &webHandler{root: root}, nil
}

func (h *webHandler) Close() error {
	if h == nil || h.root == nil {
		return nil
	}
	h.closeOnce.Do(func() {
		h.closeErr = h.root.Close()
	})
	return h.closeErr
}

func (h *webHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hdr := w.Header()
	hdr.Set("X-Content-Type-Options", "nosniff")
	hdr.Set("Referrer-Policy", "no-referrer")
	hdr.Set("X-Frame-Options", "SAMEORIGIN")

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		hdr.Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}

	if hasUnsafePath(r.URL.Path) || (r.URL.RawPath != "" && hasUnsafePath(r.URL.RawPath)) {
		http.NotFound(w, r)
		return
	}

	relPath := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")

	if relPath == "" || relPath == "index.html" {
		h.serveIndex(w, r)
		return
	}

	if relPath == "assets" || strings.HasPrefix(relPath, "assets/") {
		if !fs.ValidPath(relPath) {
			http.NotFound(w, r)
			return
		}
		f, info, err := h.openRegularFile(relPath)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()

		hdr.Set("Cache-Control", "public, max-age=31536000, immutable")
		http.ServeContent(w, r, path.Base(relPath), info.ModTime(), f)
		return
	}

	if fs.ValidPath(relPath) {
		if f, info, err := h.openRegularFile(relPath); err == nil {
			defer f.Close()
			hdr.Set("Cache-Control", "no-cache")
			http.ServeContent(w, r, path.Base(relPath), info.ModTime(), f)
			return
		}
	}

	if path.Ext(path.Base(relPath)) != "" {
		http.NotFound(w, r)
		return
	}

	h.serveIndex(w, r)
}

func (h *webHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	f, info, err := h.openRegularFile("index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()

	hdr := w.Header()
	hdr.Set("Content-Type", "text/html; charset=utf-8")
	hdr.Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, "index.html", info.ModTime(), f)
}

func (h *webHandler) openRegularFile(relPath string) (*os.File, os.FileInfo, error) {
	if h == nil || h.root == nil {
		return nil, nil, os.ErrClosed
	}
	preInfo, err := h.root.Stat(relPath)
	if err != nil {
		return nil, nil, err
	}
	if !preInfo.Mode().IsRegular() {
		return nil, nil, os.ErrNotExist
	}
	f, err := h.root.Open(relPath)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		_ = f.Close()
		return nil, nil, os.ErrNotExist
	}
	return f, info, nil
}

func hasUnsafePath(raw string) bool {
	if raw == "" {
		return false
	}
	if strings.ContainsRune(raw, '\x00') || strings.ContainsRune(raw, '\\') {
		return true
	}
	for _, seg := range strings.Split(raw, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

// newAppHandler dispatches /healthz and safe /rest* requests to subsonicHandler
// and routes all remaining paths to web when configured. It deliberately avoids
// an outer http.ServeMux so path-traversal targets reach webHandler directly
// without ServeMux 301 path-cleaning redirects.
func newAppHandler(subsonicHandler http.Handler, web http.Handler) http.Handler {
	if web == nil {
		return subsonicHandler
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" ||
			r.URL.Path == "/rest" ||
			(strings.HasPrefix(r.URL.Path, "/rest/") && !hasUnsafePath(r.URL.Path) && !hasUnsafePath(r.URL.RawPath)) {
			subsonicHandler.ServeHTTP(w, r)
			return
		}
		web.ServeHTTP(w, r)
	})
}
