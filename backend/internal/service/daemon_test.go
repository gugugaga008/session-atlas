package service

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
	"sessionatlas/internal/syncthing"
)

func TestLogLevelOfSupportsSessionAtlasAndSyncthingFormats(t *testing.T) {
	cases := []struct {
		line string
		want string
	}{
		{"2026-12-16T13:33:19Z [INFO] SessionAtlas: Sync started", "INFO"},
		{"2026-12-16T13:33:19Z [ERROR] SessionAtlas: Sync failed", "ERROR"},
		{"2026-12-16 21:33:19.123 WRN watcher: folder unavailable", "WARN"},
		{"2026-12-16 21:33:19 ERR backend: connection refused", "ERROR"},
		{"2026-12-16 21:33:19 INF ready", "INFO"},
		{"plain message without a level", "UNKNOWN"},
	}
	for _, tc := range cases {
		if got := logLevelOf(tc.line); got != tc.want {
			t.Errorf("logLevelOf(%q) = %q, want %q", tc.line, got, tc.want)
		}
	}
}

func TestNormalizeArchiveDirectory(t *testing.T) {
	cases := []struct {
		name  string
		input func(root string) string
		want  func(root string) string
		setup func(t *testing.T, root string)
	}{
		{
			name:  "generic folder gets the dedicated subdirectory",
			input: func(root string) string { return filepath.Join(root, "tmp") },
			want:  func(root string) string { return filepath.Join(root, "tmp", "SessionAtlasArchive") },
		},
		{
			name:  "already aligned folder stays",
			input: func(root string) string { return filepath.Join(root, "SessionAtlasArchive") },
			want:  func(root string) string { return filepath.Join(root, "SessionAtlasArchive") },
		},
		{
			name:  "case-insensitive aligned folder stays",
			input: func(root string) string { return filepath.Join(root, "sessionatlasarchive") },
			want:  func(root string) string { return filepath.Join(root, "sessionatlasarchive") },
		},
		{
			name:  "folder with latest data stays flat",
			input: func(root string) string { return filepath.Join(root, "tmp") },
			want:  func(root string) string { return filepath.Join(root, "tmp") },
			setup: func(t *testing.T, root string) {
				if err := os.MkdirAll(filepath.Join(root, "tmp", "latest"), 0o755); err != nil {
					t.Fatalf("mkdir: %v", err)
				}
			},
		},
		{
			name:  "folder with recovered data stays flat",
			input: func(root string) string { return filepath.Join(root, "tmp") },
			want:  func(root string) string { return filepath.Join(root, "tmp") },
			setup: func(t *testing.T, root string) {
				if err := os.MkdirAll(filepath.Join(root, "tmp", "recovered"), 0o755); err != nil {
					t.Fatalf("mkdir: %v", err)
				}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			if tc.setup != nil {
				tc.setup(t, root)
			}
			got := NormalizeArchiveDirectory(tc.input(root))
			want := tc.want(root)
			if got != want {
				t.Fatalf("NormalizeArchiveDirectory = %q, want %q", got, want)
			}
		})
	}
}

func TestArchiveTreeStats(t *testing.T) {
	root := t.TempDir()
	sub := filepath.Join(root, "latest")
	if err := os.MkdirAll(filepath.Join(sub, "dev", "src"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(sub, "dev", "src", "a.jsonl"), []byte("12345"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	if err := os.WriteFile(filepath.Join(sub, "dev", "b.md"), []byte("abc"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	files, bytes, ok := archiveTreeStats(sub)
	if !ok || files != 2 || bytes != 8 {
		t.Fatalf("stats = %d files / %d bytes / ok=%v", files, bytes, ok)
	}
	if _, _, ok := archiveTreeStats(filepath.Join(root, "missing")); ok {
		t.Fatalf("missing directory must report ok=false")
	}
}

func TestReadOnlyActionsDoNotBlockOnIndexingOrOpLock(t *testing.T) {
	root := t.TempDir()
	stateDir := filepath.Join(root, ".sync")
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	d := &daemon{
		c: protocol.Config{
			DeviceID:    "dev-local",
			DeviceLabel: "测试机",
			ArchiveRoot: filepath.Join(root, "archive"),
		},
		stateDir: stateDir,
		engine:   syncthing.NewEngine(stateDir),
	}
	// Simulate an active long-running index/collect holding both opMu and indexMu.
	d.opMu.Lock()
	d.indexMu.Lock()
	defer d.opMu.Unlock()
	defer d.indexMu.Unlock()

	done := make(chan error, 1)
	go func() {
		_, err := d.action(protocol.ActionStatus, nil)
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("status failed: %v", err)
		}
	case <-time.After(1 * time.Second):
		t.Fatalf("status blocked on opMu/indexMu")
	}
}

type pausedWalk struct {
	context.Context
	started chan struct{}
	resume  chan struct{}
}

func (walk *pausedWalk) Err() error {
	select {
	case <-walk.started:
	default:
		close(walk.started)
	}
	<-walk.resume
	return walk.Context.Err()
}

func TestContrastSettingsPatch(t *testing.T) {
	root := t.TempDir()
	d := &daemon{
		c:          protocol.Config{DeviceID: "dev", ArchiveRoot: root, Preferences: protocol.DefaultPreferences()},
		configPath: filepath.Join(root, "config.json"),
	}
	for _, tc := range []struct {
		patch, want string
		invalid     bool
	}{
		{`{"contrast":"high"}`, "high", false},
		{`{"theme":"dark"}`, "high", false},
		{`{"contrast":"HIGH","theme":"light"}`, "high", true},
		{`{"contrast":""}`, "high", true},
		{`{"contrast":"default"}`, "default", false},
	} {
		before := d.c.Preferences
		result, err := d.action(protocol.ActionUpdateSettings, []byte(tc.patch))
		if (err != nil) != tc.invalid {
			t.Fatalf("patch %s: %v", tc.patch, err)
		}
		if tc.invalid && d.c.Preferences != before {
			t.Fatalf("invalid patch changed preferences: %+v", d.c.Preferences)
		}
		if !tc.invalid && result.Preferences.Contrast != tc.want {
			t.Fatalf("patch %s returned contrast %q", tc.patch, result.Preferences.Contrast)
		}
		saved, err := config.Load(d.configPath)
		if err != nil || saved.Preferences != d.c.Preferences || saved.Preferences.Contrast != tc.want {
			t.Fatalf("patch %s persisted %+v: %v", tc.patch, saved.Preferences, err)
		}
	}
}

func TestDiscoverAndSettingsDuringIndexWalk(t *testing.T) {
	root := t.TempDir()
	for _, key := range []string{"PI_CODING_AGENT_DIR", "CODEX_HOME", "DSH_HOME", "CLAUDE_CONFIG_DIR", "ANTIGRAVITY_HOME"} {
		t.Setenv(key, filepath.Join(root, key))
	}
	for _, dir := range []string{"source", "CODEX_HOME/sessions"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	walk := &pausedWalk{context.Background(), make(chan struct{}), make(chan struct{})}
	state := filepath.Join(root, ".sync")
	worker := &daemon{
		c: protocol.Config{DeviceID: "local", ArchiveRoot: filepath.Join(root, "archive"),
			Sources: []protocol.Source{{ID: "existing", Agent: "pi", Path: filepath.Join(root, "source")}}},
		stateDir: state, configPath: filepath.Join(root, "config.json"), engine: syncthing.NewEngine(state), indexContext: walk,
	}
	indexed := make(chan error, 1)
	go func() { indexed <- worker.refreshFileIndex() }()
	select {
	case <-walk.started:
	case err := <-indexed:
		t.Fatalf("walk never started: %v", err)
	case <-time.After(3 * time.Second):
		close(walk.resume)
		t.Fatal("walk timed out")
	}
	done := make(chan error, 2)
	for _, action := range []string{protocol.ActionDiscover, protocol.ActionUpdateSettings} {
		go func() {
			_, err := worker.action(action, []byte(`{"theme":"dark"}`))
			done <- err
		}()
	}
	for range 2 {
		select {
		case err := <-done:
			if err != nil {
				t.Error(err)
			}
		case <-time.After(time.Second):
			t.Error("configuration blocked by index walk")
		}
	}
	close(walk.resume)
	if err := <-indexed; err != nil {
		t.Fatal(err)
	}
	saved, err := config.Load(worker.configPath)
	if err != nil || saved.Index == nil || len(saved.Sources) != 2 || saved.Preferences.Theme != "dark" {
		t.Fatalf("lost concurrent writes: %+v, %v", saved, err)
	}
}

func TestForwardActionDistinguishesTimeoutFromUnreachable(t *testing.T) {
	root := t.TempDir()
	cfgPath := filepath.Join(root, "config.json")
	stateDir := config.StateDirectory(cfgPath)
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(350 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	controlPath := config.ControlFilePath(cfgPath)
	if err := config.WriteJSONAtomic(controlPath, protocol.ControlInfo{
		URL:   srv.URL,
		Token: "tok",
	}, 0o600); err != nil {
		t.Fatalf("write control: %v", err)
	}

	var out bytes.Buffer
	forwarded, err := forwardActionWithTimeout(cfgPath, protocol.ActionStatus, nil, &out, 100*time.Millisecond)
	if !forwarded || err == nil || !strings.Contains(err.Error(), "超时") {
		t.Fatalf("expected (true, timeout error), got forwarded=%v err=%v", forwarded, err)
	}

	srv.Close()
	forwarded, err = forwardActionWithTimeout(cfgPath, protocol.ActionStatus, nil, &out, 100*time.Millisecond)
	if forwarded || err != nil {
		t.Fatalf("expected (false, nil) for closed server, got forwarded=%v err=%v", forwarded, err)
	}
}
