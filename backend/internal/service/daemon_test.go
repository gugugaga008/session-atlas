package service

import (
	"bytes"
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
