package service

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
	"sessionatlas/internal/syncthing"
)

func TestEngineOutagePreservesRemoteIndexSources(t *testing.T) {
	for _, alias := range []bool{false, true} {
		name := "direct"
		if alias {
			name = "archive-alias"
		}
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			archive := filepath.Join(root, "SessionAtlasArchive")
			remotePath := filepath.Join(archive, "latest", "remote-device", "pi-sessions")
			if err := os.MkdirAll(remotePath, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(remotePath, "s.jsonl"), []byte("{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n"), 0600); err != nil {
				t.Fatal(err)
			}
			if alias {
				aliasPath := filepath.Join(root, "archive-alias")
				if runtime.GOOS == "windows" {
					// Junctions do not require the symlink privilege on Windows CI.
					// Enable Go's junction-as-symlink behavior for this alias fixture.
					t.Setenv("GODEBUG", os.Getenv("GODEBUG")+",winsymlink=0")
					if output, err := exec.Command("cmd", "/c", "mklink", "/J", aliasPath, archive).CombinedOutput(); err != nil {
						t.Fatalf("create archive junction: %v: %s", err, output)
					}
				} else if err := os.Symlink(archive, aliasPath); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := os.Remove(aliasPath); err != nil {
						t.Errorf("remove archive alias: %v", err)
					}
				})
				archive = aliasPath
			}
			state := filepath.Join(root, "state")
			cfg := protocol.Config{DeviceID: "local-device", ArchiveRoot: archive}
			info, err := indexer.RebuildFileIndex(cfg, state, []protocol.IndexSource{{DeviceID: "remote-device", DeviceLabel: "Remote", SourceID: "pi-sessions", Agent: "pi", Path: remotePath}})
			if err != nil {
				t.Fatal(err)
			}
			if len(info.Sources) != 1 || info.RemoteFiles != 1 {
				t.Fatalf("initial remote index: %+v", info)
			}
			expected, err := config.ResolveCanonical(filepath.Join(archive, "latest", "remote-device", "pi-sessions"))
			if err != nil || !strings.EqualFold(info.Sources[0].Path, expected) {
				t.Fatalf("initial source not canonical: %+v, expected %q: %v", info.Sources[0], expected, err)
			}
			if alias && strings.EqualFold(info.Sources[0].Path, filepath.Join(archive, "latest", "remote-device", "pi-sessions")) {
				t.Fatal("fixture did not produce distinct alias and canonical paths")
			}
			// A source outside its expected archive subtree must still be rejected.
			untrusted := info.Sources[0]
			untrusted.DeviceID = "other-device"
			info.Sources = append(info.Sources, untrusted)
			cfg.Index = info
			d := &daemon{c: cfg, stateDir: state, configPath: filepath.Join(root, "config.json"), engine: syncthing.NewEngine(state)}
			// No running engine: metadata refresh must retain validated remote roots.
			for i := 0; i < 2; i++ {
				if err := d.refreshFileIndex(); err != nil {
					t.Fatal(err)
				}
				if d.c.Index.RemoteFiles != 1 || len(d.c.Index.Sources) != 1 || d.c.Index.Sources[0].Files != 1 || d.c.Index.Sources[0].DeviceID != "remote-device" {
					t.Fatalf("outage dropped or recounted remote index: %+v", d.c.Index)
				}
			}
		})
	}
}
