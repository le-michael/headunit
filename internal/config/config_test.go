package config_test

import (
	"os"
	"strings"
	"testing"
	"time"

	"headunit/internal/config"
)

const defaultUploadMaxFileBytes = int64(256 << 20)

func clearConfigEnv(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		"PORT",
		"MUSIC_DIR",
		"DATA_DIR",
		"WEB_DIR",
		"SCAN_INTERVAL",
		"AUTH_SECRET_KEY",
		"BOOTSTRAP_ADMIN_USER",
		"BOOTSTRAP_ADMIN_PASSWORD",
		"UPLOADS_ENABLED",
		"UPLOAD_MAX_FILE_BYTES",
	} {
		t.Setenv(key, "")
		if err := os.Unsetenv(key); err != nil {
			t.Fatalf("os.Unsetenv(%q): %v", key, err)
		}
	}
}

func TestLoad_Valid(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want config.Config
	}{
		{
			name: "defaults when unset",
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "empty and whitespace fall back to defaults",
			env: map[string]string{
				"PORT":                     "   ",
				"MUSIC_DIR":                "",
				"DATA_DIR":                 "\t\n ",
				"WEB_DIR":                  " \t\n ",
				"SCAN_INTERVAL":            "  ",
				"AUTH_SECRET_KEY":          " \t\n ",
				"BOOTSTRAP_ADMIN_USER":     " \t\n ",
				"BOOTSTRAP_ADMIN_PASSWORD": "",
				"UPLOADS_ENABLED":          " \t ",
				"UPLOAD_MAX_FILE_BYTES":    " \n ",
			},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "custom overrides with trailing slashes cleaned",
			env: map[string]string{
				"PORT":          "8080",
				"MUSIC_DIR":     " /mnt/audio/// ",
				"DATA_DIR":      "/var/lib/headunit/",
				"SCAN_INTERVAL": "15m",
			},
			want: config.Config{
				Port:               "8080",
				MusicDir:           "/mnt/audio",
				DataDir:            "/var/lib/headunit",
				UploadsDir:         "/var/lib/headunit/uploads",
				ScanInterval:       15 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "port lower bound",
			env:  map[string]string{"PORT": "1"},
			want: config.Config{
				Port:               "1",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "port upper bound",
			env:  map[string]string{"PORT": "65535"},
			want: config.Config{
				Port:               "65535",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "port trimmed and normalized",
			env:  map[string]string{"PORT": " 4533 "},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "port leading zeros normalized",
			env:  map[string]string{"PORT": "04533"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "scan interval zero disables polling",
			env:  map[string]string{"SCAN_INTERVAL": "0"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       0,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "scan interval 0s disables polling",
			env:  map[string]string{"SCAN_INTERVAL": "0s"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       0,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "auth secret key valid 64 lowercase hex",
			env: map[string]string{
				"AUTH_SECRET_KEY": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
			},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				AuthSecretKey:      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "auth secret key uppercase and mixed-case with whitespace normalized to lowercase",
			env: map[string]string{
				"AUTH_SECRET_KEY": "  0123456789ABCDEF0123456789abcdef0123456789ABCDEF0123456789AbCdEf\n ",
			},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				AuthSecretKey:      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "uploads disabled with false",
			env:  map[string]string{"UPLOADS_ENABLED": "false"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     false,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "uploads disabled with 0 and whitespace",
			env:  map[string]string{"UPLOADS_ENABLED": " 0 "},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     false,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "uploads enabled with true",
			env:  map[string]string{"UPLOADS_ENABLED": "true"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "uploads enabled with 1",
			env:  map[string]string{"UPLOADS_ENABLED": "1"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: defaultUploadMaxFileBytes,
			},
		},
		{
			name: "upload max file bytes lower bound",
			env:  map[string]string{"UPLOAD_MAX_FILE_BYTES": "1"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: 1,
			},
		},
		{
			name: "upload max file bytes custom trimmed",
			env:  map[string]string{"UPLOAD_MAX_FILE_BYTES": " 1048576 "},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: 1048576,
			},
		},
		{
			name: "upload max file bytes max int64",
			env:  map[string]string{"UPLOAD_MAX_FILE_BYTES": "9223372036854775807"},
			want: config.Config{
				Port:               "4533",
				MusicDir:           "/music",
				DataDir:            "/data",
				UploadsDir:         "/data/uploads",
				ScanInterval:       5 * time.Minute,
				UploadsEnabled:     true,
				UploadMaxFileBytes: 9223372036854775807,
			},
		},
		{
			name: "web dir cleaned and bootstrap admin trimmed user with verbatim password",
			env: map[string]string{
				"WEB_DIR":                  " /usr/share/headunit/web/// ",
				"BOOTSTRAP_ADMIN_USER":     " admin ",
				"BOOTSTRAP_ADMIN_PASSWORD": " pass with spaces ",
			},
			want: config.Config{
				Port:                   "4533",
				MusicDir:               "/music",
				DataDir:                "/data",
				UploadsDir:             "/data/uploads",
				WebDir:                 "/usr/share/headunit/web",
				ScanInterval:           5 * time.Minute,
				BootstrapAdminUser:     "admin",
				BootstrapAdminPassword: " pass with spaces ",
				UploadsEnabled:         true,
				UploadMaxFileBytes:     defaultUploadMaxFileBytes,
			},
		},
		{
			name: "bootstrap admin spaces-only password preserved verbatim",
			env: map[string]string{
				"BOOTSTRAP_ADMIN_USER":     "admin",
				"BOOTSTRAP_ADMIN_PASSWORD": "   ",
			},
			want: config.Config{
				Port:                   "4533",
				MusicDir:               "/music",
				DataDir:                "/data",
				UploadsDir:             "/data/uploads",
				ScanInterval:           5 * time.Minute,
				BootstrapAdminUser:     "admin",
				BootstrapAdminPassword: "   ",
				UploadsEnabled:         true,
				UploadMaxFileBytes:     defaultUploadMaxFileBytes,
			},
		},
		{
			name: "bootstrap admin password exact 64 KiB boundary",
			env: map[string]string{
				"BOOTSTRAP_ADMIN_USER":     "admin",
				"BOOTSTRAP_ADMIN_PASSWORD": strings.Repeat("p", 64*1024),
			},
			want: config.Config{
				Port:                   "4533",
				MusicDir:               "/music",
				DataDir:                "/data",
				UploadsDir:             "/data/uploads",
				ScanInterval:           5 * time.Minute,
				BootstrapAdminUser:     "admin",
				BootstrapAdminPassword: strings.Repeat("p", 64*1024),
				UploadsEnabled:         true,
				UploadMaxFileBytes:     defaultUploadMaxFileBytes,
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			clearConfigEnv(t)
			for k, v := range tc.env {
				t.Setenv(k, v)
			}

			got, err := config.Load()
			if err != nil {
				t.Fatalf("Load() unexpected error: %v", err)
			}
			if got != tc.want {
				t.Errorf("Load() = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestLoad_Invalid(t *testing.T) {
	tests := []struct {
		name           string
		envKey         string
		envVal         string
		extraEnv       map[string]string
		wantContain    string
		wantNotContain []string
	}{
		{name: "port zero", envKey: "PORT", envVal: "0", wantContain: "PORT"},
		{name: "port negative", envKey: "PORT", envVal: "-1", wantContain: "PORT"},
		{name: "port plus prefix", envKey: "PORT", envVal: "+4533", wantContain: "PORT"},
		{name: "port overflow", envKey: "PORT", envVal: "65536", wantContain: "PORT"},
		{name: "port non-numeric", envKey: "PORT", envVal: "abc", wantContain: "PORT"},
		{name: "port colon prefix", envKey: "PORT", envVal: ":4533", wantContain: "PORT"},
		{name: "scan interval negative seconds", envKey: "SCAN_INTERVAL", envVal: "-1s", wantContain: "SCAN_INTERVAL"},
		{name: "scan interval negative minutes", envKey: "SCAN_INTERVAL", envVal: "-5m", wantContain: "SCAN_INTERVAL"},
		{name: "scan interval missing unit", envKey: "SCAN_INTERVAL", envVal: "5", wantContain: "SCAN_INTERVAL"},
		{name: "scan interval invalid string", envKey: "SCAN_INTERVAL", envVal: "not-a-duration", wantContain: "SCAN_INTERVAL"},
		{
			name:           "auth secret key too short",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "deadbeef" + strings.Repeat("a", 54),
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"deadbeef", strings.Repeat("a", 54)},
		},
		{
			name:           "auth secret key too long",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "cafebabe" + strings.Repeat("b", 58),
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"cafebabe", strings.Repeat("b", 58)},
		},
		{
			name:           "auth secret key odd length",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "feedface" + strings.Repeat("c", 55),
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"feedface", strings.Repeat("c", 55)},
		},
		{
			name:           "auth secret key 0x prefix 64 chars",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "0x" + "deadbeef" + strings.Repeat("d", 54),
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"0x", "deadbeef"},
		},
		{
			name:           "auth secret key 0x prefix 66 chars",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "0x" + "cafebabe" + strings.Repeat("e", 56),
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"0x", "cafebabe"},
		},
		{
			name:           "auth secret key non-hex char",
			envKey:         "AUTH_SECRET_KEY",
			envVal:         "deadbeef" + strings.Repeat("f", 55) + "Z",
			wantContain:    "AUTH_SECRET_KEY",
			wantNotContain: []string{"deadbeef", "Z"},
		},
		{name: "uploads enabled yes", envKey: "UPLOADS_ENABLED", envVal: "yes", wantContain: "UPLOADS_ENABLED"},
		{name: "uploads enabled non-bool", envKey: "UPLOADS_ENABLED", envVal: "abc", wantContain: "UPLOADS_ENABLED"},
		{name: "upload max file bytes zero", envKey: "UPLOAD_MAX_FILE_BYTES", envVal: "0", wantContain: "UPLOAD_MAX_FILE_BYTES"},
		{name: "upload max file bytes negative", envKey: "UPLOAD_MAX_FILE_BYTES", envVal: "-1", wantContain: "UPLOAD_MAX_FILE_BYTES"},
		{name: "upload max file bytes plus prefix", envKey: "UPLOAD_MAX_FILE_BYTES", envVal: "+100", wantContain: "UPLOAD_MAX_FILE_BYTES"},
		{name: "upload max file bytes non-numeric", envKey: "UPLOAD_MAX_FILE_BYTES", envVal: "abc", wantContain: "UPLOAD_MAX_FILE_BYTES"},
		{name: "upload max file bytes overflow int64", envKey: "UPLOAD_MAX_FILE_BYTES", envVal: "9223372036854775808", wantContain: "UPLOAD_MAX_FILE_BYTES"},
		{
			name:        "bootstrap admin user without password",
			envKey:      "BOOTSTRAP_ADMIN_USER",
			envVal:      "admin",
			wantContain: "BOOTSTRAP_ADMIN_USER",
		},
		{
			name:           "bootstrap admin password without user",
			envKey:         "BOOTSTRAP_ADMIN_PASSWORD",
			envVal:         "super-secret-bootstrap-pass",
			wantContain:    "BOOTSTRAP_ADMIN_PASSWORD",
			wantNotContain: []string{"super-secret-bootstrap-pass"},
		},
		{
			name:           "bootstrap admin spaces-only password without user",
			envKey:         "BOOTSTRAP_ADMIN_PASSWORD",
			envVal:         "   ",
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"   "},
		},
		{
			name:           "bootstrap admin user with internal space",
			envKey:         "BOOTSTRAP_ADMIN_USER",
			envVal:         "ad min",
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_PASSWORD": "secret-pw"},
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"secret-pw"},
		},
		{
			name:           "bootstrap admin user with tab",
			envKey:         "BOOTSTRAP_ADMIN_USER",
			envVal:         "ad\tmin",
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_PASSWORD": "secret-pw"},
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"secret-pw"},
		},
		{
			name:           "bootstrap admin user with control char",
			envKey:         "BOOTSTRAP_ADMIN_USER",
			envVal:         "ad\x01min",
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_PASSWORD": "secret-pw"},
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"secret-pw"},
		},
		{
			name:           "bootstrap admin user with del control char",
			envKey:         "BOOTSTRAP_ADMIN_USER",
			envVal:         "ad\x7fmin",
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_PASSWORD": "secret-pw"},
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"secret-pw"},
		},
		{
			name:           "bootstrap admin user with unicode space",
			envKey:         "BOOTSTRAP_ADMIN_USER",
			envVal:         "ad\u00a0min",
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_PASSWORD": "secret-pw"},
			wantContain:    "BOOTSTRAP_ADMIN_USER",
			wantNotContain: []string{"secret-pw"},
		},
		{
			name:           "bootstrap admin password exceeds 64 KiB",
			envKey:         "BOOTSTRAP_ADMIN_PASSWORD",
			envVal:         strings.Repeat("x", 64*1024+1),
			extraEnv:       map[string]string{"BOOTSTRAP_ADMIN_USER": "admin"},
			wantContain:    "BOOTSTRAP_ADMIN_PASSWORD",
			wantNotContain: []string{strings.Repeat("x", 16)},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			clearConfigEnv(t)
			for k, v := range tc.extraEnv {
				t.Setenv(k, v)
			}
			t.Setenv(tc.envKey, tc.envVal)

			got, err := config.Load()
			if err == nil {
				t.Fatalf("Load() with %s=%q succeeded with %+v, want error", tc.envKey, tc.envVal, got)
			}
			if !strings.Contains(err.Error(), tc.wantContain) {
				t.Errorf("Load() error = %q, want substring %q", err.Error(), tc.wantContain)
			}
			if tc.envKey == "AUTH_SECRET_KEY" && strings.Contains(err.Error(), strings.TrimSpace(tc.envVal)) {
				t.Errorf("Load() error = %q leaked raw AUTH_SECRET_KEY value", err.Error())
			}
			for _, forbidden := range tc.wantNotContain {
				if strings.Contains(err.Error(), forbidden) {
					t.Errorf("Load() error = %q leaked forbidden substring %q", err.Error(), forbidden)
				}
			}
		})
	}
}
