package ai

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const stVersionsDirName = ".stversions"

// syncthingSimpleVersionRe matches Syncthing's simple/staggered version suffix:
// e.g. "card-123~20261203-191500.json" -> base "card-123", ext ".json".
var syncthingSimpleVersionRe = regexp.MustCompile(`~(\d{8}-\d{6})(\.[^./\\]+)?$`)

func originalRelFromVersion(versionRel string) string {
	slash := filepath.ToSlash(strings.TrimPrefix(versionRel, "/"))
	dir := filepath.ToSlash(filepath.Dir(slash))
	base := filepath.Base(slash)
	origBase := syncthingSimpleVersionRe.ReplaceAllString(base, "$2")
	if dir == "." || dir == "" {
		return origBase
	}
	return dir + "/" + origBase
}

func versionCategoryOf(rel string) string {
	slash := filepath.ToSlash(strings.TrimPrefix(rel, "/"))
	parts := strings.SplitN(slash, "/", 2)
	if len(parts) == 0 {
		return "other"
	}
	switch parts[0] {
	case TitlesSubdir, SummariesSubdir, CardsSubdir, DigestsSubdir, TemplatesSubdir:
		return parts[0]
	default:
		return "other"
	}
}

// ListMetaVersions lists archived previous versions under <ArchiveRoot>/ai-meta/.stversions.
func ListMetaVersions(archiveRoot string, prefs protocol.Preferences) (*protocol.MetaVersionsResult, error) {
	prefs = protocol.SanitizePreferences(prefs)
	out := &protocol.MetaVersionsResult{
		Enabled:    prefs.AIMetaVersioningEnabled,
		Keep:       prefs.AIMetaVersioningKeep,
		MaxAgeDays: prefs.AIMetaVersioningMaxAgeDays,
		Items:      []protocol.MetaVersionItem{},
	}
	if strings.TrimSpace(archiveRoot) == "" {
		return out, nil
	}
	root := filepath.Join(MetaRoot(archiveRoot), stVersionsDirName)
	st, err := os.Lstat(root)
	if err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return out, err
	}
	if !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return out, nil
	}
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		origRel := originalRelFromVersion(relSlash)
		out.TotalFiles++
		out.TotalBytes += info.Size()
		out.Items = append(out.Items, protocol.MetaVersionItem{
			VersionRelPath:  relSlash,
			OriginalRelPath: origRel,
			Category:        versionCategoryOf(origRel),
			Size:            info.Size(),
			Mtime:           info.ModTime().UTC().Format(time.RFC3339),
		})
		return nil
	})
	sort.Slice(out.Items, func(i, j int) bool {
		return out.Items[i].Mtime > out.Items[j].Mtime
	})
	if len(out.Items) > 200 {
		out.Items = out.Items[:200]
	}
	return out, nil
}

// RestoreMetaVersion safely copies a versioned file from ai-meta/.stversions/
// back to its original path under ai-meta/. Never touches original Agent dirs.
func RestoreMetaVersion(archiveRoot, versionRelPath string) error {
	if strings.TrimSpace(archiveRoot) == "" {
		return errors.New("归档目录未配置")
	}
	cleanRel := filepath.ToSlash(strings.TrimSpace(versionRelPath))
	if cleanRel == "" || strings.HasPrefix(cleanRel, "/") || strings.Contains(cleanRel, "..") || strings.ContainsRune(cleanRel, '\x00') {
		return errors.New("无效的历史版本路径")
	}
	metaRoot := MetaRoot(archiveRoot)
	versionsRoot := filepath.Join(metaRoot, stVersionsDirName)
	srcPath := filepath.Join(versionsRoot, filepath.FromSlash(cleanRel))
	realVersions, err := config.ResolveCanonical(versionsRoot)
	if err != nil {
		return err
	}
	realSrc, err := config.ResolveCanonical(srcPath)
	if err != nil {
		return err
	}
	if !config.Within(realVersions, realSrc) {
		return errors.New("历史版本路径越界")
	}
	st, err := os.Lstat(realSrc)
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 {
		return errors.New("目标不是常规文件")
	}

	origRel := originalRelFromVersion(cleanRel)
	if origRel == "" || strings.HasPrefix(origRel, "/") || strings.Contains(origRel, "..") || strings.HasPrefix(origRel, ".st") {
		return errors.New("无法解析还原目标路径")
	}
	dstPath := filepath.Join(metaRoot, filepath.FromSlash(origRel))
	realMeta, err := config.ResolveCanonical(metaRoot)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dstPath), 0755); err != nil {
		return err
	}
	realDstDir, err := config.ResolveCanonical(filepath.Dir(dstPath))
	if err != nil {
		return err
	}
	if !config.Within(realMeta, realDstDir) {
		return errors.New("还原目标路径越界")
	}

	data, err := os.ReadFile(realSrc)
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(dstPath, data, 0644)
}

// CleanMetaVersions removes all archived old versions under ai-meta/.stversions
// to reclaim disk space while leaving active ai-meta files untouched.
func CleanMetaVersions(archiveRoot string, prefs protocol.Preferences) (*protocol.MetaVersionsResult, error) {
	before, err := ListMetaVersions(archiveRoot, prefs)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(archiveRoot) == "" {
		return before, nil
	}
	versionsRoot := filepath.Join(MetaRoot(archiveRoot), stVersionsDirName)
	st, statErr := os.Lstat(versionsRoot)
	if statErr != nil {
		if os.IsNotExist(statErr) {
			return before, nil
		}
		return nil, statErr
	}
	if !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return before, nil
	}
	entries, err := os.ReadDir(versionsRoot)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		_ = os.RemoveAll(filepath.Join(versionsRoot, entry.Name()))
	}
	after, err := ListMetaVersions(archiveRoot, prefs)
	if err != nil {
		return nil, err
	}
	after.CleanedFiles = before.TotalFiles - after.TotalFiles
	if after.CleanedFiles < 0 {
		after.CleanedFiles = 0
	}
	after.FreedBytes = before.TotalBytes - after.TotalBytes
	if after.FreedBytes < 0 {
		after.FreedBytes = 0
	}
	return after, nil
}
