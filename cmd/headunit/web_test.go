package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func seedTestWebDir(t *testing.T) string {
	t.Helper()

	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatalf("os.MkdirAll(assets): %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><html><body><div id=\"app\"></div></body></html>\n"), 0o644); err != nil {
		t.Fatalf("os.WriteFile(index.html): %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app-abc.js"), []byte("console.log('headunit');\n"), 0o644); err != nil {
		t.Fatalf("os.WriteFile(app-abc.js): %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "robots.txt"), []byte("User-agent: *\nDisallow:\n"), 0o644); err != nil {
		t.Fatalf("os.WriteFile(robots.txt): %v", err)
	}
	return dir
}

func assertWebSecurityHeaders(t *testing.T, hdr http.Header) {
	t.Helper()

	wants := map[string]string{
		"X-Content-Type-Options": "nosniff",
		"Referrer-Policy":        "no-referrer",
		"X-Frame-Options":        "SAMEORIGIN",
	}
	for k, want := range wants {
		if got := hdr.Get(k); got != want {
			t.Errorf("header %s = %q, want %q", k, got, want)
		}
	}
}

func TestNewWebHandlerAndClose(t *testing.T) {
	t.Run("rejects invalid directories", func(t *testing.T) {
		missingDir := filepath.Join(t.TempDir(), "missing")
		emptyDir := t.TempDir()

		dirWithIndexDir := t.TempDir()
		if err := os.Mkdir(filepath.Join(dirWithIndexDir, "index.html"), 0o755); err != nil {
			t.Fatalf("os.Mkdir(index.html): %v", err)
		}

		outsideSecret := filepath.Join(t.TempDir(), "outside.html")
		if err := os.WriteFile(outsideSecret, []byte("secret"), 0o644); err != nil {
			t.Fatalf("os.WriteFile(outside.html): %v", err)
		}
		dirWithEscapingIndex := t.TempDir()
		if err := os.Symlink(outsideSecret, filepath.Join(dirWithEscapingIndex, "index.html")); err != nil {
			t.Fatalf("os.Symlink(index.html): %v", err)
		}

		tests := []struct {
			name string
			dir  string
		}{
			{name: "blank path", dir: "   "},
			{name: "missing dir", dir: missingDir},
			{name: "missing index.html", dir: emptyDir},
			{name: "index.html is directory", dir: dirWithIndexDir},
			{name: "index.html is escaping symlink", dir: dirWithEscapingIndex},
		}

		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				wh, err := newWebHandler(tc.dir)
				if err == nil {
					_ = wh.Close()
					t.Fatalf("newWebHandler(%q) error = nil, want non-nil", tc.dir)
				}
				if wh != nil {
					t.Fatalf("newWebHandler(%q) handler = %+v, want nil", tc.dir, wh)
				}
			})
		}
	})

	t.Run("Close is nil-safe and idempotent", func(t *testing.T) {
		var nilHandler *webHandler
		if err := nilHandler.Close(); err != nil {
			t.Fatalf("(*webHandler)(nil).Close() = %v, want nil", err)
		}

		wh, err := newWebHandler(seedTestWebDir(t))
		if err != nil {
			t.Fatalf("newWebHandler() unexpected error: %v", err)
		}
		if err := wh.Close(); err != nil {
			t.Fatalf("first wh.Close() = %v, want nil", err)
		}
		if err := wh.Close(); err != nil {
			t.Fatalf("second wh.Close() = %v, want nil", err)
		}
	})
}

func TestAppHandler_WebDisabledPassthrough(t *testing.T) {
	subsonicCalls := 0
	subsonicSpy := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		subsonicCalls++
		http.NotFound(w, r)
	})

	app := newAppHandler(subsonicSpy, nil)
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	app.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Errorf("GET / status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if subsonicCalls != 1 {
		t.Errorf("subsonicCalls = %d, want 1", subsonicCalls)
	}
}

func TestAppHandler_HTMLAndSPARouting(t *testing.T) {
	webDir := seedTestWebDir(t)
	wh, err := newWebHandler(webDir)
	if err != nil {
		t.Fatalf("newWebHandler() unexpected error: %v", err)
	}
	t.Cleanup(func() { _ = wh.Close() })

	subsonicCalls := 0
	subsonicSpy := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		subsonicCalls++
		w.WriteHeader(http.StatusTeapot)
	})
	app := newAppHandler(subsonicSpy, wh)

	tests := []struct {
		name   string
		method string
		target string
	}{
		{name: "GET root", method: http.MethodGet, target: "/"},
		{name: "HEAD root", method: http.MethodHead, target: "/"},
		{name: "GET index.html", method: http.MethodGet, target: "/index.html"},
		{name: "GET extensionless SPA route", method: http.MethodGet, target: "/albums/123"},
		{name: "HEAD extensionless SPA route", method: http.MethodHead, target: "/albums/123"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.target, nil)
			rec := httptest.NewRecorder()
			app.ServeHTTP(rec, req)

			if got, want := rec.Code, http.StatusOK; got != want {
				t.Fatalf("%s %s status = %d, want %d", tc.method, tc.target, got, want)
			}
			assertWebSecurityHeaders(t, rec.Header())
			if got, want := rec.Header().Get("Content-Type"), "text/html; charset=utf-8"; got != want {
				t.Errorf("%s %s Content-Type = %q, want %q", tc.method, tc.target, got, want)
			}
			if got, want := rec.Header().Get("Cache-Control"), "no-cache"; got != want {
				t.Errorf("%s %s Cache-Control = %q, want %q", tc.method, tc.target, got, want)
			}
			if tc.method == http.MethodHead {
				if rec.Body.Len() != 0 {
					t.Errorf("HEAD %s body len = %d, want 0", tc.target, rec.Body.Len())
				}
			} else if !strings.Contains(rec.Body.String(), `<div id="app"></div>`) {
				t.Errorf("GET %s body = %q, want <div id=\"app\"></div>", tc.target, rec.Body.String())
			}
		})
	}

	if subsonicCalls != 0 {
		t.Errorf("subsonicCalls = %d, want 0", subsonicCalls)
	}
}

func TestAppHandler_StaticAssetsAndNotFound(t *testing.T) {
	webDir := seedTestWebDir(t)
	wh, err := newWebHandler(webDir)
	if err != nil {
		t.Fatalf("newWebHandler() unexpected error: %v", err)
	}
	t.Cleanup(func() { _ = wh.Close() })

	app := newAppHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unexpected subsonic call for %s", r.URL.Path)
	}), wh)

	t.Run("existing hashed asset GET and HEAD", func(t *testing.T) {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			req := httptest.NewRequest(method, "/assets/app-abc.js", nil)
			rec := httptest.NewRecorder()
			app.ServeHTTP(rec, req)

			if got, want := rec.Code, http.StatusOK; got != want {
				t.Fatalf("%s /assets/app-abc.js status = %d, want %d", method, got, want)
			}
			assertWebSecurityHeaders(t, rec.Header())
			if got, want := rec.Header().Get("Cache-Control"), "public, max-age=31536000, immutable"; got != want {
				t.Errorf("%s /assets/app-abc.js Cache-Control = %q, want %q", method, got, want)
			}
			if method == http.MethodHead {
				if rec.Body.Len() != 0 {
					t.Errorf("HEAD /assets/app-abc.js body len = %d, want 0", rec.Body.Len())
				}
			} else if !strings.Contains(rec.Body.String(), "console.log('headunit');") {
				t.Errorf("GET /assets/app-abc.js body = %q, want JS payload", rec.Body.String())
			}
		}
	})

	t.Run("existing root static file gets no-cache", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/robots.txt", nil)
		rec := httptest.NewRecorder()
		app.ServeHTTP(rec, req)

		if got, want := rec.Code, http.StatusOK; got != want {
			t.Fatalf("GET /robots.txt status = %d, want %d", got, want)
		}
		assertWebSecurityHeaders(t, rec.Header())
		if got, want := rec.Header().Get("Cache-Control"), "no-cache"; got != want {
			t.Errorf("GET /robots.txt Cache-Control = %q, want %q", got, want)
		}
	})

	t.Run("missing assets, directories, and extensions return 404 without immutable", func(t *testing.T) {
		paths := []string{
			"/assets/missing.js",
			"/assets",
			"/assets/",
			"/missing.ico",
			"/.env",
			"/nested/missing.map",
		}
		for _, target := range paths {
			t.Run(target, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodGet, target, nil)
				rec := httptest.NewRecorder()
				app.ServeHTTP(rec, req)

				if got, want := rec.Code, http.StatusNotFound; got != want {
					t.Fatalf("GET %s status = %d, want %d", target, got, want)
				}
				assertWebSecurityHeaders(t, rec.Header())
				if cc := rec.Header().Get("Cache-Control"); strings.Contains(strings.ToLower(cc), "immutable") {
					t.Errorf("GET %s Cache-Control = %q, must not include immutable on 404", target, cc)
				}
			})
		}
	})
}

func TestAppHandler_TraversalSymlinkAndMethods(t *testing.T) {
	parentDir := t.TempDir()
	outsideFile := filepath.Join(parentDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret\n"), 0o644); err != nil {
		t.Fatalf("os.WriteFile(secret.txt): %v", err)
	}

	webDir := seedTestWebDir(t)
	if err := os.Symlink(outsideFile, filepath.Join(webDir, "escape.txt")); err != nil {
		t.Fatalf("os.Symlink(escape.txt): %v", err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(webDir, "assets", "escape.js")); err != nil {
		t.Fatalf("os.Symlink(assets/escape.js): %v", err)
	}

	wh, err := newWebHandler(webDir)
	if err != nil {
		t.Fatalf("newWebHandler() unexpected error: %v", err)
	}
	t.Cleanup(func() { _ = wh.Close() })

	subsonicCalls := 0
	app := newAppHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		subsonicCalls++
		w.WriteHeader(http.StatusOK)
	}), wh)

	t.Run("traversal and escaping symlinks return 404 with security headers", func(t *testing.T) {
		traversalRequests := []struct {
			name    string
			path    string
			rawPath string
		}{
			{name: "dotdot root", path: "/../secret.txt"},
			{name: "percent encoded dotdot", path: "/%2e%2e/secret.txt"},
			{name: "percent encoded dotdot slash", path: "/%2e%2e%2fsecret.txt"},
			{name: "assets dotdot", path: "/assets/../../etc/passwd"},
			{name: "rest dotdot", path: "/rest/../../etc/passwd"},
			{name: "backslash", path: `/foo\bar`},
			{name: "nul byte", path: "/foo%00bar"},
			{name: "rawPath dotdot", path: "/safe", rawPath: "/../secret.txt"},
			{name: "rawPath backslash", path: "/safe", rawPath: `/foo\bar`},
			{name: "escaping symlink root", path: "/escape.txt"},
			{name: "escaping symlink assets", path: "/assets/escape.js"},
		}

		for _, tc := range traversalRequests {
			t.Run(tc.name, func(t *testing.T) {
				var req *http.Request
				if tc.rawPath != "" {
					req = httptest.NewRequest(http.MethodGet, tc.path, nil)
					req.URL = &url.URL{Path: tc.path, RawPath: tc.rawPath}
				} else {
					req = httptest.NewRequest(http.MethodGet, tc.path, nil)
				}
				rec := httptest.NewRecorder()
				app.ServeHTTP(rec, req)

				if got, want := rec.Code, http.StatusNotFound; got != want {
					t.Fatalf("GET %s (raw=%s) status = %d, want %d (location=%q)", tc.path, tc.rawPath, got, want, rec.Header().Get("Location"))
				}
				assertWebSecurityHeaders(t, rec.Header())
				if strings.Contains(rec.Body.String(), `<div id="app"></div>`) {
					t.Errorf("traversal %s must not fall back to index.html", tc.path)
				}
				if strings.Contains(rec.Body.String(), "top-secret") {
					t.Errorf("traversal %s leaked secret file content", tc.path)
				}
				if cc := rec.Header().Get("Cache-Control"); strings.Contains(strings.ToLower(cc), "immutable") {
					t.Errorf("traversal %s Cache-Control = %q, must not include immutable", tc.path, cc)
				}
			})
		}

		if subsonicCalls != 0 {
			t.Errorf("subsonicCalls = %d, want 0 (traversal under /rest/ must not reach subsonic)", subsonicCalls)
		}
	})

	t.Run("disallowed methods return 405 with Allow and security headers", func(t *testing.T) {
		methods := []string{http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodPatch}
		for _, method := range methods {
			req := httptest.NewRequest(method, "/", nil)
			rec := httptest.NewRecorder()
			app.ServeHTTP(rec, req)

			if got, want := rec.Code, http.StatusMethodNotAllowed; got != want {
				t.Fatalf("%s / status = %d, want %d", method, got, want)
			}
			assertWebSecurityHeaders(t, rec.Header())
			if got, want := rec.Header().Get("Allow"), "GET, HEAD"; got != want {
				t.Errorf("%s / Allow = %q, want %q", method, got, want)
			}
		}
	})
}

func TestAppHandler_SubsonicRoutesIsolated(t *testing.T) {
	wh, err := newWebHandler(seedTestWebDir(t))
	if err != nil {
		t.Fatalf("newWebHandler() unexpected error: %v", err)
	}
	t.Cleanup(func() { _ = wh.Close() })

	var gotPaths []string
	subsonicSpy := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPaths = append(gotPaths, r.Method+" "+r.URL.Path)
		w.Header().Set("X-Subsonic-Spy", "1")
		w.WriteHeader(http.StatusAccepted)
	})
	app := newAppHandler(subsonicSpy, wh)

	requests := []struct {
		method string
		target string
	}{
		{method: http.MethodGet, target: "/healthz"},
		{method: http.MethodGet, target: "/rest"},
		{method: http.MethodGet, target: "/rest/ping"},
		{method: http.MethodPost, target: "/rest/getUser.view"},
		{method: http.MethodOptions, target: "/rest/ping"},
	}

	for _, tc := range requests {
		req := httptest.NewRequest(tc.method, tc.target, nil)
		rec := httptest.NewRecorder()
		app.ServeHTTP(rec, req)

		if got, want := rec.Code, http.StatusAccepted; got != want {
			t.Fatalf("%s %s status = %d, want %d", tc.method, tc.target, got, want)
		}
		if got := rec.Header().Get("X-Subsonic-Spy"); got != "1" {
			t.Errorf("%s %s did not reach subsonicSpy", tc.method, tc.target)
		}
		if got := rec.Header().Get("X-Frame-Options"); got != "" {
			t.Errorf("%s %s unexpectedly set web security header X-Frame-Options=%q", tc.method, tc.target, got)
		}
	}

	if got, want := len(gotPaths), len(requests); got != want {
		t.Errorf("subsonic call count = %d, want %d", got, want)
	}
}
