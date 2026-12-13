package config

import (
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestInspectCachedUsesScanCountsInsteadOfWalking(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "new-session.jsonl"), []byte("new session"), 0600); err != nil {
		t.Fatal(err)
	}
	cfg := protocol.Config{DeviceID: "dev", ArchiveRoot: filepath.Join(root, "SessionAtlasArchive"), Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source}}}
	cold := InspectCached(cfg)
	if !cold.Sources[0].Exists || cold.Sources[0].Files != 0 {
		t.Fatalf("poll before first index must not walk: %+v", cold.Sources)
	}
	cfg.Index = &protocol.FileIndexInfo{Sources: []protocol.IndexSource{{DeviceID: "dev", SourceID: "pi-sessions", Path: source, Local: true, Files: 17, Bytes: 12345}}}
	for i := 0; i < 3; i++ {
		result := InspectCached(cfg)
		if result.Sources[0].Files != 17 || result.Sources[0].Bytes != 12345 {
			t.Fatalf("poll recounted source instead of using snapshot: %+v", result.Sources)
		}
	}
	// Foreground standalone inspection retains its counting behavior.
	if result := Inspect(cfg); result.Sources[0].Files != 1 {
		t.Fatalf("standalone inspection: %+v", result.Sources)
	}
}
