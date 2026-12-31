package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestContrastDefaultsAndLegacyConfig(t *testing.T) {
	if got := protocol.DefaultPreferences().Contrast; got != "default" {
		t.Fatalf("default contrast = %q", got)
	}
	root := t.TempDir()
	file := filepath.Join(root, "config.json")
	for _, tc := range []struct{ prefs, want string }{
		{`{"theme":"dark"}`, "default"},
		{`{"theme":"dark","contrast":"unexpected"}`, "default"},
		{`{"theme":"dark","contrast":"high"}`, "high"},
	} {
		cfg := map[string]any{"device_id": "dev", "archive_root": root, "preferences": json.RawMessage(tc.prefs)}
		if err := WriteJSONAtomic(file, cfg, 0600); err != nil {
			t.Fatal(err)
		}
		loaded, err := Load(file)
		if err != nil {
			t.Fatal(err)
		}
		if loaded.Preferences.Contrast != tc.want || loaded.Preferences.Theme != "dark" || !loaded.Preferences.MinimizeToTray {
			t.Fatalf("preferences for %s: %+v", tc.prefs, loaded.Preferences)
		}
	}
}

func TestNormalizeArchiveRootNestingEmptyParent(t *testing.T) {
	dir := t.TempDir()
	cfg := protocol.Config{ArchiveRoot: filepath.Join(dir, "tmp")}
	changed, err := NormalizeArchiveRootNesting(&cfg)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if !changed {
		t.Fatalf("expected a change for an empty flat root")
	}
	want := filepath.Join(dir, "tmp", "SessionAtlasArchive")
	if cfg.ArchiveRoot != want {
		t.Fatalf("archive root = %q, want %q", cfg.ArchiveRoot, want)
	}
	if st, err := os.Stat(cfg.ArchiveRoot); err != nil || !st.IsDir() {
		t.Fatalf("subdirectory was not created: %v", err)
	}
}

func TestNormalizeArchiveRootNestingKeepsAlignedRoot(t *testing.T) {
	dir := t.TempDir()
	cfg := protocol.Config{ArchiveRoot: filepath.Join(dir, "SessionAtlasArchive")}
	changed, err := NormalizeArchiveRootNesting(&cfg)
	if err != nil || changed {
		t.Fatalf("aligned root must stay untouched (changed=%v err=%v)", changed, err)
	}
}

func TestNormalizeArchiveRootNestingLeavesFlatDataForGuidedMigration(t *testing.T) {
	dir := t.TempDir()
	flat := filepath.Join(dir, "tmp")
	latest := filepath.Join(flat, "latest", "peer-device", "pi-sessions")
	if err := os.MkdirAll(latest, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(latest, "session.jsonl"), []byte("{}"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	cfg := protocol.Config{ArchiveRoot: flat}
	changed, err := NormalizeArchiveRootNesting(&cfg)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if changed || cfg.ArchiveRoot != flat {
		t.Fatalf("flat root with backups must not be moved silently (changed=%v root=%q)", changed, cfg.ArchiveRoot)
	}
	suggested, needs := ArchiveNeedsSubdir(flat)
	if !needs || suggested != filepath.Join(flat, "SessionAtlasArchive") {
		t.Fatalf("needs=%v suggested=%q", needs, suggested)
	}
	result := Inspect(cfg)
	if !result.ArchiveNeedsSubdir || result.ArchiveSuggestedRoot != suggested {
		t.Fatalf("inspect did not report the guided migration: %+v", result)
	}
}

func TestArchiveNeedsSubdirIgnoresEmptyPlaceholders(t *testing.T) {
	dir := t.TempDir()
	flat := filepath.Join(dir, "tmp")
	if err := os.MkdirAll(filepath.Join(flat, "latest"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if _, needs := ArchiveNeedsSubdir(flat); needs {
		t.Fatalf("an empty latest/ placeholder must not be treated as backup data")
	}
	cfg := protocol.Config{ArchiveRoot: flat}
	changed, err := NormalizeArchiveRootNesting(&cfg)
	if err != nil || !changed {
		t.Fatalf("empty placeholder root should normalize (changed=%v err=%v)", changed, err)
	}
}

func TestAntigravityHomeFallsBackToCLI(t *testing.T) {
	home := t.TempDir()
	cli := filepath.Join(home, ".gemini", "antigravity-cli")
	if err := os.MkdirAll(cli, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if got := antigravityHome(home); got != cli {
		t.Fatalf("antigravityHome = %q, want %q", got, cli)
	}
}

func TestAntigravityHomeDoesNotCreateMissingDirectories(t *testing.T) {
	home := t.TempDir()
	got := antigravityHome(home)
	want := filepath.Join(home, ".gemini", "antigravity")
	if got != want {
		t.Fatalf("antigravityHome = %q, want %q", got, want)
	}
	if _, err := os.Stat(got); !os.IsNotExist(err) {
		t.Fatalf("discovery helper must not create %q (err=%v)", got, err)
	}
}
