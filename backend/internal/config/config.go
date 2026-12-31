// Package config manages configuration path resolution, persistence, validation,
// and local Agent source discovery.
package config

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"sessionatlas/internal/protocol"
)

// ResolvePath resolves config.json following the same precedence as the Rust host:
// 1. SESSION_ATLAS_CONFIG environment variable
// 2. Portable config.json next to the running executable (if it already exists)
// 3. <os.UserConfigDir()>/SessionAtlas/config.json
func ResolveConfigPath() (string, error) {
	if env := strings.TrimSpace(os.Getenv(protocol.EnvConfigPath)); env != "" {
		return env, nil
	}
	if exe, err := os.Executable(); err == nil {
		portable := filepath.Join(filepath.Dir(exe), protocol.ConfigFileName)
		if info, statErr := os.Stat(portable); statErr == nil && !info.IsDir() {
			return portable, nil
		}
	}
	userConfig, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("无法确定用户配置目录: %w", err)
	}
	return filepath.Join(userConfig, protocol.AppConfigDirName, protocol.ConfigFileName), nil
}

func StateDirectory(configPath string) string {
	return filepath.Join(filepath.Dir(configPath), protocol.StateDirName)
}

func ControlFilePath(configPath string) string {
	return filepath.Join(StateDirectory(configPath), protocol.ControlFileName)
}

func ValidID(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func Within(parent, child string) bool {
	rel, err := filepath.Rel(parent, child)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}

// ResolveCanonical resolves symlinks including existing parent directories so
// nested archive paths via links are caught even before creation.
func ResolveCanonical(p string) (string, error) {
	abs, err := filepath.Abs(p)
	if err != nil {
		return "", err
	}
	if realPath, e := filepath.EvalSymlinks(abs); e == nil {
		return realPath, nil
	}
	parent := filepath.Dir(abs)
	if parent == abs {
		return abs, nil
	}
	realParent, e := ResolveCanonical(parent)
	if e != nil {
		return "", e
	}
	return filepath.Join(realParent, filepath.Base(abs)), nil
}

func RandomHex(byteLen int) string {
	b := make([]byte, byteLen)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func WriteJSONAtomic(path string, v any, mode os.FileMode) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, ".state-*", b, mode)
}

// WriteFileAtomic replaces path after flushing a sibling temp file, so a crash
// never leaves a truncated Syncthing config behind.
func WriteFileAtomic(path string, data []byte, mode os.FileMode) error {
	return writeFileAtomic(path, ".state-*", data, mode)
}

// RenameWithRetry replaces dst with src, retrying brief Windows sharing/AV locks.
func RenameWithRetry(src, dst string) error {
	var err error
	attempts := 1
	if runtime.GOOS == "windows" {
		attempts = 6
	}
	for i := 0; i < attempts; i++ {
		if err = os.Rename(src, dst); err == nil {
			return nil
		}
		if i+1 < attempts {
			time.Sleep(time.Duration(15*(i+1)) * time.Millisecond)
		}
	}
	return err
}

func writeFileAtomic(path, tempPattern string, data []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), tempPattern)
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	_ = f.Chmod(mode)
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return RenameWithRetry(tmp, path)
}

func Load(path string) (protocol.Config, error) {
	c := protocol.Config{
		Preferences: protocol.DefaultPreferences(),
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	if !ValidID(c.DeviceID) {
		return c, errors.New("invalid device ID")
	}
	c.Preferences = protocol.SanitizePreferences(c.Preferences)
	c.ArchiveRoot, err = ResolveCanonical(c.ArchiveRoot)
	if err != nil {
		return c, err
	}
	ids := map[string]bool{}
	for i := range c.Sources {
		s := &c.Sources[i]
		if !ValidID(s.ID) || ids[s.ID] {
			return c, fmt.Errorf("invalid/duplicate source ID: %s", s.ID)
		}
		ids[s.ID] = true
		s.Path, err = sourcePath(s.Path)
		if err != nil {
			return c, err
		}
		if Within(s.Path, c.ArchiveRoot) || Within(c.ArchiveRoot, s.Path) {
			return c, fmt.Errorf("source and archive overlap: %s", s.Path)
		}
	}
	return c, nil
}

func Save(path string, c protocol.Config) error {
	c.Preferences = protocol.SanitizePreferences(c.Preferences)
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, ".config-*", append(b, '\n'), 0644)
}

// SanitizeDeviceLabel validates a user-provided display name: it must be
// 1..64 runes long after trimming and stripping control characters.
func SanitizeDeviceLabel(label string) (string, error) {
	var b strings.Builder
	for _, r := range strings.TrimSpace(label) {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	runeLen := 0
	for range cleaned {
		runeLen++
	}
	if runeLen == 0 || runeLen > 64 {
		return "", errors.New("设备名称长度需在 1 到 64 个字符之间")
	}
	return cleaned, nil
}

func Ensure(path string) error {
	if _, err := os.Stat(path); err == nil {
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	host, _ := os.Hostname()
	id := strings.ToLower(host)
	id = strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' {
			return r
		}
		return '-'
	}, id) + "-" + RandomHex(12)[:12]
	c := protocol.Config{
		SchemaVersion:  protocol.SchemaVersion,
		CreatedVersion: protocol.AppVersion,
		DeviceID:       id,
		DeviceLabel:    host,
		ArchiveRoot:    filepath.Join(home, "SessionAtlasArchive"),
		Sources:        []protocol.Source{},
		Preferences:    protocol.DefaultPreferences(),
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	if err = os.MkdirAll(c.ArchiveRoot, 0755); err != nil {
		return err
	}
	DiscoverSources(&c)
	return Save(path, c)
}

func isDarwinSystemLink(dir string) bool {
	if runtime.GOOS != "darwin" {
		return false
	}
	switch dir {
	case "/var", "/tmp", "/etc":
		return true
	default:
		return false
	}
}

func sourcePath(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	var check func(string) error
	check = func(dir string) error {
		if parent := filepath.Dir(dir); parent != dir {
			if err := check(parent); err != nil {
				return err
			}
		}
		info, err := os.Lstat(dir)
		if os.IsNotExist(err) {
			return nil
		}
		if err == nil && info.Mode()&os.ModeSymlink != 0 && !isDarwinSystemLink(dir) {
			return fmt.Errorf("source path contains a symbolic link: %s", dir)
		}
		return err
	}
	if err := check(abs); err != nil {
		return "", err
	}
	return ResolveCanonical(abs)
}

func DiscoverSources(c *protocol.Config) {
	home, _ := os.UserHomeDir()
	pi := os.Getenv("PI_CODING_AGENT_DIR")
	if pi == "" {
		pi = filepath.Join(home, ".pi", "agent")
	}
	dsh := os.Getenv("DSH_HOME")
	if dsh == "" {
		dsh = filepath.Join(home, ".dsh")
	}
	codex := os.Getenv("CODEX_HOME")
	if codex == "" {
		codex = filepath.Join(home, ".codex")
	}
	claude := os.Getenv("CLAUDE_CONFIG_DIR")
	if claude == "" {
		claude = filepath.Join(home, ".claude")
	}
	agHome := strings.TrimSpace(os.Getenv("ANTIGRAVITY_HOME"))
	if agHome == "" {
		agHome = antigravityHome(home)
	}
	candidates := []protocol.Source{
		{ID: "pi-sessions", Agent: "pi", Path: filepath.Join(pi, "sessions"), Required: true},
		{ID: "dsh-sessions", Agent: "deepseek-harness", Path: filepath.Join(dsh, "sessions"), Required: true},
		{ID: "dsh-attachments", Agent: "deepseek-harness", Path: filepath.Join(dsh, "attachments"), Required: false},
		{ID: "codex-sessions", Agent: "codex", Path: filepath.Join(codex, "sessions"), Required: true},
		{ID: "codex-archived", Agent: "codex", Path: filepath.Join(codex, "archived_sessions"), Required: false},
		{ID: "codex-attachments", Agent: "codex", Path: filepath.Join(codex, "attachments"), Required: false},
		{ID: "claude-projects", Agent: "claude", Path: filepath.Join(claude, "projects"), Required: true},
		{ID: "claude-file-history", Agent: "claude", Path: filepath.Join(claude, "file-history"), Required: false},
		{ID: "antigravity-conversations", Agent: "antigravity", Path: filepath.Join(agHome, "conversations"), Required: false},
		{ID: "antigravity-brain", Agent: "antigravity", Path: filepath.Join(agHome, "brain"), Required: false},
		{ID: "antigravity-annotations", Agent: "antigravity", Path: filepath.Join(agHome, "annotations"), Required: false},
	}
	for _, candidate := range candidates {
		p, err := sourcePath(candidate.Path)
		if err != nil || (c.ArchiveRoot != "" && (Within(p, c.ArchiveRoot) || Within(c.ArchiveRoot, p))) {
			continue
		}
		found := false
		for _, s := range c.Sources {
			if strings.EqualFold(s.Path, p) {
				found = true
				break
			}
		}
		if found {
			continue
		}
		if st, err := os.Lstat(p); err != nil || !st.IsDir() {
			continue
		}
		for _, s := range c.Sources {
			if s.ID == candidate.ID {
				candidate.ID += "-discovered"
				break
			}
		}
		candidate.Path = p
		c.Sources = append(c.Sources, candidate)
	}
}

// antigravityHome picks the first existing official Antigravity data root.
// macOS CLI installs use ~/.gemini/antigravity-cli instead of the desktop
// ~/.gemini/antigravity path; both are read-only discovery candidates and a
// missing directory is never created.
func antigravityHome(home string) string {
	candidates := []string{
		filepath.Join(home, ".gemini", "antigravity"),
		filepath.Join(home, ".gemini", "antigravity-cli"),
	}
	for _, candidate := range candidates {
		if _, err := sourcePath(candidate); err != nil {
			continue
		}
		if st, err := os.Lstat(candidate); err == nil && st.IsDir() {
			return candidate
		}
	}
	return candidates[0]
}

// dirHasContent reports whether dir exists and holds at least one regular file
// (bounded walk, read-only). Empty placeholder folders do not count as data.
func dirHasContent(dir string) bool {
	seen := false
	_ = filepath.WalkDir(dir, func(_ string, d os.DirEntry, err error) error {
		if err != nil || seen {
			return nil
		}
		if d.Type().IsRegular() {
			seen = true
			return errStopWalk
		}
		return nil
	})
	return seen
}

var errStopWalk = errors.New("stop walk")

// ArchiveNeedsSubdir reports a historic flat archive root that already holds
// real latest/ or recovered/ backups and therefore must not be moved silently.
func ArchiveNeedsSubdir(root string) (string, bool) {
	clean := filepath.Clean(strings.TrimSpace(root))
	if clean == "" || clean == "." {
		return "", false
	}
	if strings.EqualFold(filepath.Base(clean), "SessionAtlasArchive") {
		return "", false
	}
	for _, name := range []string{"latest", "recovered"} {
		if dirHasContent(filepath.Join(clean, name)) {
			return filepath.Join(clean, "SessionAtlasArchive"), true
		}
	}
	return "", false
}

// NormalizeArchiveRootNesting applies the non-destructive startup rule: when
// the saved archive_root is a generic folder (E:\tmp) with no real backup data
// yet, it is nested into its dedicated SessionAtlasArchive subfolder and the
// config is saved by the caller. A flat folder that already contains backups is
// left untouched and reported through ArchiveNeedsSubdir for guided migration.
func NormalizeArchiveRootNesting(c *protocol.Config) (bool, error) {
	clean := filepath.Clean(strings.TrimSpace(c.ArchiveRoot))
	if clean == "" || clean == "." {
		return false, nil
	}
	if strings.EqualFold(filepath.Base(clean), "SessionAtlasArchive") {
		return false, nil
	}
	if _, needs := ArchiveNeedsSubdir(clean); needs {
		return false, nil
	}
	dest := filepath.Join(clean, "SessionAtlasArchive")
	if err := os.MkdirAll(dest, 0755); err != nil {
		return false, err
	}
	c.ArchiveRoot = dest
	return true, nil
}

func Inspect(c protocol.Config) protocol.Result {
	return inspect(c, true)
}

// InspectCached serves daemon polling using the latest metadata scan's source
// counts. Before the first scan counts are zero; polling never starts a walk.
func InspectCached(c protocol.Config) protocol.Result {
	return inspect(c, false)
}

func inspect(c protocol.Config, countFiles bool) protocol.Result {
	r := protocol.Result{
		CreatedVersion: c.CreatedVersion,
		ArchiveRoot:    c.ArchiveRoot,
		DeviceID:       c.DeviceID,
		DeviceLabel:    c.DeviceLabel,
		Preferences:    protocol.SanitizePreferences(c.Preferences),
		Sources:        []protocol.SourceInfo{},
		LastRun:        c.LastRun,
		Index:          c.Index,
	}
	if countFiles {
		if suggested, needs := ArchiveNeedsSubdir(c.ArchiveRoot); needs {
			r.ArchiveNeedsSubdir = true
			r.ArchiveSuggestedRoot = suggested
		}
	}
	for _, s := range c.Sources {
		info := protocol.SourceInfo{Source: s}
		st, err := os.Lstat(s.Path)
		if err == nil && st.IsDir() && st.Mode()&os.ModeSymlink == 0 {
			info.Exists = true
			if !countFiles {
				if c.Index != nil {
					for _, source := range c.Index.Sources {
						if source.Local && source.SourceID == s.ID && source.Path == s.Path {
							info.Files, info.Bytes = source.Files, source.Bytes
							break
						}
					}
				}
				r.Sources = append(r.Sources, info)
				continue
			}
			err = filepath.WalkDir(s.Path, func(_ string, d os.DirEntry, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				if d.Type()&os.ModeSymlink != 0 || d.IsDir() {
					return nil
				}
				fi, infoErr := d.Info()
				if infoErr != nil {
					return infoErr
				}
				if fi.Mode().IsRegular() {
					info.Files++
					info.Bytes += fi.Size()
				}
				return nil
			})
			if err != nil {
				info.Error = err.Error()
			}
		}
		r.Sources = append(r.Sources, info)
	}
	return r
}
