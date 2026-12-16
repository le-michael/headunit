//go:build e2e

package e2e

import (
	"net/http"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"headunit/internal/subsonic"
)

func TestSystem(t *testing.T) {
	h := newHarness(t)

	t.Run("Healthz", func(t *testing.T) {
		h.assertHealthz(t)
	})

	t.Run("PingXML", func(t *testing.T) {
		xmlEnv, _ := h.getXML(t, h.withTokenAuth(t, "/rest/ping"))
		assertXMLResponseEnvelope(t, xmlEnv, "ok")
		if xmlEnv.Error != nil {
			t.Errorf("GET /rest/ping error = %+v, want nil", xmlEnv.Error)
		}
	})

	t.Run("PingJSON", func(t *testing.T) {
		jsonEnv, _ := h.getJSON(t, h.withAPIKeyAuth(t, "/rest/ping.view?f=json"))
		assertJSONResponseEnvelope(t, jsonEnv, "ok")
	})

	t.Run("OpenSubsonicExtensions", func(t *testing.T) {
		extEnv, _ := h.getJSON(t, "/rest/getOpenSubsonicExtensions.view?f=json")
		assertJSONResponseEnvelope(t, extEnv, "ok")
		assertAPIKeyExtension(t, extEnv)
	})

	t.Run("TokenInfo", func(t *testing.T) {
		tokEnv, _ := h.getJSON(t, h.withAPIKeyAuth(t, "/rest/tokenInfo?f=json"))
		assertJSONResponseEnvelope(t, tokEnv, "ok")
		if tokEnv.TokenInfo == nil || tokEnv.TokenInfo.Username != h.username {
			t.Errorf("getTokenInfo = %+v, want username %q", tokEnv.TokenInfo, h.username)
		}
	})

	t.Run("MusicFolders", func(t *testing.T) {
		foldersEnv, _ := h.getJSON(t, h.withDefaultAuth(t, "/rest/getMusicFolders?f=json"))
		assertJSONResponseEnvelope(t, foldersEnv, "ok")
		if foldersEnv.MusicFolders == nil {
			t.Fatalf("getMusicFolders MusicFolders = nil, want non-nil")
		}
		want := []subsonic.MusicFolder{{ID: 1, Name: "Music"}}
		if got := foldersEnv.MusicFolders.MusicFolder; !slices.Equal(got, want) {
			t.Errorf("getMusicFolders = %+v, want %+v", got, want)
		}
	})

	t.Run("ScanStatusBaseline", func(t *testing.T) {
		status := h.pollScanStatus(t, func(s subsonic.ScanStatus) bool {
			return !s.Scanning && s.LastScan != ""
		})
		if got, want := status.Count, int64(0); got != want {
			t.Errorf("scanStatus.Count = %d, want %d", got, want)
		}
		if _, err := time.Parse(time.RFC3339, status.LastScan); err != nil {
			t.Errorf("scanStatus.LastScan = %q, want valid RFC3339 timestamp: %v", status.LastScan, err)
		}
	})

	t.Run("WebUI", func(t *testing.T) {
		assertSecurityHeaders := func(hdr http.Header) {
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

		// 1. Root index.html: 200 + no-cache + security headers
		rootResp, rootBody := h.doRequest(t, http.MethodGet, "/", nil, nil)
		if got, want := rootResp.StatusCode, http.StatusOK; got != want {
			t.Fatalf("GET / status = %d, want %d", got, want)
		}
		assertSecurityHeaders(rootResp.Header)
		if got := rootResp.Header.Get("Cache-Control"); got != "no-cache" {
			t.Errorf("GET / Cache-Control = %q, want no-cache", got)
		}
		if ct := rootResp.Header.Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Errorf("GET / Content-Type = %q, want text/html", ct)
		}
		if !strings.Contains(string(rootBody), `<div id="app"></div>`) {
			t.Fatalf("GET / body missing <div id=\"app\"></div>")
		}

		// 2. Hashed JS asset under /assets/: 200 + immutable + security headers
		assetPath := regexp.MustCompile(`/assets/[^"]+\.js`).FindString(string(rootBody))
		if assetPath == "" {
			t.Fatalf("GET / HTML did not reference a hashed /assets/*.js bundle: %s", string(rootBody))
		}
		assetResp, _ := h.doRequest(t, http.MethodGet, assetPath, nil, nil)
		if got, want := assetResp.StatusCode, http.StatusOK; got != want {
			t.Fatalf("GET %s status = %d, want %d", assetPath, got, want)
		}
		assertSecurityHeaders(assetResp.Header)
		if cc := assetResp.Header.Get("Cache-Control"); !strings.Contains(strings.ToLower(cc), "immutable") {
			t.Errorf("GET %s Cache-Control = %q, want immutable", assetPath, cc)
		}

		// 3. Extensionless SPA route fallback: 200 + no-cache + security headers
		spaResp, spaBody := h.doRequest(t, http.MethodGet, "/albums/123", nil, nil)
		if got, want := spaResp.StatusCode, http.StatusOK; got != want {
			t.Fatalf("GET /albums/123 status = %d, want %d", got, want)
		}
		assertSecurityHeaders(spaResp.Header)
		if got := spaResp.Header.Get("Cache-Control"); got != "no-cache" {
			t.Errorf("GET /albums/123 Cache-Control = %q, want no-cache", got)
		}
		if !strings.Contains(string(spaBody), `<div id="app"></div>`) {
			t.Errorf("GET /albums/123 body missing <div id=\"app\"></div>")
		}

		// 4. Missing asset under /assets/: 404 + security headers + NO immutable Cache-Control
		missingResp, _ := h.doRequest(t, http.MethodGet, "/assets/nonexistent.js", nil, nil)
		if got, want := missingResp.StatusCode, http.StatusNotFound; got != want {
			t.Fatalf("GET /assets/nonexistent.js status = %d, want %d", got, want)
		}
		assertSecurityHeaders(missingResp.Header)
		if cc := missingResp.Header.Get("Cache-Control"); strings.Contains(strings.ToLower(cc), "immutable") {
			t.Errorf("GET /assets/nonexistent.js Cache-Control = %q, must not include immutable", cc)
		}
	})
}
