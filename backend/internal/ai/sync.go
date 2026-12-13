package ai

import (
	"os"
	"path/filepath"
	"strings"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

// WriteSyncIgnore writes <ArchiveRoot>/ai-meta/.stignore based on the user's
// per-category AI sync toggles. Disabling a category only ignores it from
// Syncthing syncing without deleting any local files. Never touches original
// Agent source directories.
func WriteSyncIgnore(archiveRoot string, policy protocol.AISyncConfig) error {
	if strings.TrimSpace(archiveRoot) == "" {
		return nil
	}
	metaDir := MetaRoot(archiveRoot)
	if err := os.MkdirAll(metaDir, 0755); err != nil {
		return err
	}
	lines := []string{
		"// Managed by SessionAtlas AI sync switches. Credentials never enter this folder.",
	}
	if !policy.SyncTitles {
		lines = append(lines, "/"+TitlesSubdir)
	}
	if !policy.SyncSummaries {
		lines = append(lines, "/"+SummariesSubdir)
	}
	if !policy.SyncCards {
		lines = append(lines, "/"+CardsSubdir)
	}
	if !policy.SyncTemplates {
		lines = append(lines, "/"+TemplatesSubdir)
	}
	if !policy.SyncDigests {
		lines = append(lines, "/"+DigestsSubdir)
	}
	content := strings.Join(lines, "\n") + "\n"
	return config.WriteFileAtomic(filepath.Join(metaDir, ".stignore"), []byte(content), 0644)
}
