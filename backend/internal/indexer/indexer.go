// Package indexer builds read-only metadata indexes for local and remote
// session sources and handles safe local archive directory migration.
package indexer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

// fileIndexSchemaVersion is bumped whenever enrichment fields change, so an
// older cache is discarded instead of returning rows without the new fields.
// v4 adds the five-dimensional time model (created / last activity / last
// message / activity minute buckets / mtime fallback flag).
// v5 reparses Antigravity user envelopes and tool/runtime output classification.
// v6 preserves literal tags inside Antigravity user envelopes.
// v7 removes injected context from conversation titles and turn counts.
const fileIndexSchemaVersion = 7

type fileIndexEntry struct {
	DeviceID     string `json:"device_id"`
	Agent        string `json:"agent"`
	Account      string `json:"account,omitempty"`
	SourceID     string `json:"source_id"`
	RelativePath string `json:"relative_path"`
	Path         string `json:"path"`
	Size         int64  `json:"size"`
	MtimeNS      int64  `json:"mtime_ns"`
	Local        bool   `json:"local"`
	Recovered    bool   `json:"recovered,omitempty"`
	Auxiliary    bool   `json:"auxiliary,omitempty"`
	Title        string `json:"title,omitempty"`
	Project      string `json:"project,omitempty"`
	Model        string `json:"model,omitempty"`
	Cwd          string `json:"cwd,omitempty"`
	Turns        int    `json:"turns,omitempty"`
	HasToolCalls bool   `json:"has_tool_calls,omitempty"`
	HasThinking  bool   `json:"has_thinking,omitempty"`
	Format       string `json:"format,omitempty"`

	// ActivityMinutes is a sorted, deduped minute-bucket
	// stream used for server-side "activity inside [from, to)" filtering and
	// is deliberately never serialized into SessionSummary IPC payloads.
	CreatedMS       int64   `json:"created_ms,omitempty"`
	LastActivityMS  int64   `json:"last_activity_ms,omitempty"`
	LastMessageMS   int64   `json:"last_message_ms,omitempty"`
	ActivityMinutes []int64 `json:"activity_minutes,omitempty"`
	TimeFallback    bool    `json:"time_fallback,omitempty"`
}

type fileMetadataIndex struct {
	SchemaVersion int                    `json:"schema_version"`
	GeneratedAt   string                 `json:"generated_at"`
	Sources       []protocol.IndexSource `json:"sources"`
	Files         []fileIndexEntry       `json:"files"`
	TitleInputs   []titleInput           `json:"title_inputs,omitempty"`
}

func ManagedLocalSources(c protocol.Config) []protocol.Source {
	out := append([]protocol.Source{}, c.Sources...)
	seen := map[string]bool{}
	for _, s := range out {
		seen[s.ID] = true
	}
	for _, s := range c.Sources {
		id := "recovered-" + s.ID
		dir := filepath.Join(c.ArchiveRoot, "recovered", s.ID)
		if st, err := os.Lstat(dir); err == nil && st.IsDir() && st.Mode()&os.ModeSymlink == 0 && !seen[id] {
			out = append(out, protocol.Source{ID: id, Agent: s.Agent, Path: dir})
			seen[id] = true
		}
	}
	return out
}

// antigravityRoots collects the configured Antigravity source paths; the
// title store lives beside them (conversation_summaries.db).
func antigravityRoots(sources []protocol.IndexSource) (allRoots []string, localRoots []string) {
	seen := map[string]bool{}
	for _, s := range sources {
		if !strings.EqualFold(s.Agent, "antigravity") || s.Path == "" {
			continue
		}
		key := strings.ToLower(s.Path)
		if seen[key] {
			continue
		}
		seen[key] = true
		allRoots = append(allRoots, s.Path)
		if s.Local {
			localRoots = append(localRoots, s.Path)
		}
	}
	return allRoots, localRoots
}

// isNoiseFileName reports internal lock / SQLite WAL / temp artifacts that
// must never surface as standalone conversations in the session list. This
// affects index display only — Syncthing still syncs such files verbatim.
func isNoiseFileName(name string) bool {
	lower := strings.ToLower(name)
	switch {
	case lower == ".ds_store",
		strings.HasPrefix(lower, "._"),
		lower == "thumbs.db",
		lower == "desktop.ini",
		strings.HasSuffix(lower, ".db-shm"),
		strings.HasSuffix(lower, ".db-wal"),
		strings.HasSuffix(lower, ".db-journal"),
		strings.HasSuffix(lower, ".lock"),
		strings.HasSuffix(lower, ".tmp"),
		strings.HasSuffix(lower, ".temp"),
		strings.HasSuffix(lower, ".pid"),
		strings.HasSuffix(lower, ".swp"),
		strings.HasPrefix(lower, ".~lock"),
		strings.HasPrefix(lower, "~$"):
		return true
	}
	return false
}

// RebuildFileIndex reads metadata and updates the local SQLite + FTS5 index
// (.sync/sessions-index.db) incrementally without modifying any source files.
func RebuildFileIndex(c protocol.Config, stateDir string, remoteSources []protocol.IndexSource) (*protocol.FileIndexInfo, error) {
	info, _, _, err := RebuildFileIndexWithChanges(c, stateDir, remoteSources)
	return info, err
}

// RebuildMetadataIndex updates file-index.json and agentsview-sources.toml
// quickly without waiting on full-text SQLite indexing.
func RebuildMetadataIndex(c protocol.Config, stateDir string, remoteSources []protocol.IndexSource) (*protocol.FileIndexInfo, error) {
	info, _, _, _, err := buildAndWriteMetadataIndex(c, stateDir, remoteSources)
	return info, err
}

// RebuildFileIndexWithChanges performs incremental indexing and also returns the
// SQLite index revision and the list of added/updated session keys.
func RebuildFileIndexWithChanges(c protocol.Config, stateDir string, remoteSources []protocol.IndexSource) (*protocol.FileIndexInfo, int64, []protocol.SessionKey, error) {
	info, stateReal, index, parsedMap, err := buildAndWriteMetadataIndex(c, stateDir, remoteSources)
	if err != nil {
		return info, 0, nil, err
	}
	snapshot := &MetadataSnapshot{index: index, parsed: parsedMap}
	rev, changed, sqlErr := snapshot.SyncSQLite(context.Background(), c, stateReal)
	if sqlErr != nil {
		return info, 0, nil, fmt.Errorf("sync sqlite index: %w", sqlErr)
	}
	return info, rev, changed, nil
}

func buildAndWriteMetadataIndex(c protocol.Config, stateDir string, remoteSources []protocol.IndexSource) (*protocol.FileIndexInfo, string, fileMetadataIndex, map[string]*ParsedSession, error) {
	return buildAndWriteMetadataIndexWithContext(context.Background(), c, stateDir, remoteSources)
}

func buildAndWriteMetadataIndexWithContext(ctx context.Context, c protocol.Config, stateDir string, remoteSources []protocol.IndexSource) (*protocol.FileIndexInfo, string, fileMetadataIndex, map[string]*ParsedSession, error) {
	if strings.TrimSpace(stateDir) == "" {
		return nil, "", fileMetadataIndex{}, nil, fmt.Errorf("index state directory is empty")
	}
	statePath, err := filepath.Abs(stateDir)
	if err != nil {
		return nil, "", fileMetadataIndex{}, nil, err
	}
	stateReal, err := config.ResolveCanonical(statePath)
	if err != nil {
		return nil, "", fileMetadataIndex{}, nil, err
	}
	info := &protocol.FileIndexInfo{Errors: []string{}, Sources: []protocol.IndexSource{}}
	addError := func(s protocol.IndexSource, p string, err error) {
		info.Errors = append(info.Errors, fmt.Sprintf("%s/%s (%s): %v", s.DeviceID, s.SourceID, p, err))
	}
	type candidate struct {
		source   protocol.IndexSource
		required bool
	}
	candidates := make([]candidate, 0, len(c.Sources)+len(remoteSources))
	for _, s := range c.Sources {
		candidates = append(candidates, candidate{protocol.IndexSource{
			DeviceID: c.DeviceID, DeviceLabel: c.DeviceLabel, SourceID: s.ID,
			Agent: s.Agent, Path: s.Path, Local: true,
			Recovered: strings.HasPrefix(s.ID, "recovered-"),
		}, s.Required})
	}
	for _, s := range remoteSources {
		s.Local = false
		s.Files, s.Bytes = 0, 0
		candidates = append(candidates, candidate{s, true})
	}

	// Check every configured root, including missing ones, before walking or
	// writing. Canonical paths also catch state directories nested through links.
	for _, item := range candidates {
		s := item.source
		if strings.TrimSpace(s.Path) == "" {
			addError(s, s.Path, fmt.Errorf("source directory is empty"))
			continue
		}
		abs, err := filepath.Abs(s.Path)
		if err != nil {
			addError(s, s.Path, err)
			continue
		}
		if config.Within(abs, statePath) {
			return nil, "", fileMetadataIndex{}, nil, fmt.Errorf("index state directory is inside source: %s", s.Path)
		}
		realPath, err := config.ResolveCanonical(abs)
		if err != nil {
			addError(s, s.Path, err)
			continue
		}
		if config.Within(realPath, stateReal) {
			return nil, "", fileMetadataIndex{}, nil, fmt.Errorf("index state directory is inside source: %s", s.Path)
		}
		st, err := os.Lstat(abs)
		if err != nil {
			if item.required || !os.IsNotExist(err) {
				addError(s, s.Path, err)
			}
			continue
		}
		if st.Mode()&os.ModeSymlink != 0 || !st.IsDir() {
			addError(s, s.Path, fmt.Errorf("source must be a directory, not a symlink"))
			continue
		}
		s.Path = realPath
		info.Sources = append(info.Sources, s)
	}

	files := []fileIndexEntry{}
	parsedMap := map[string]*ParsedSession{}
	// Enrichment cache from the previous index: unchanged files (same size and
	// mtime) keep their extracted title/project/turns without re-reading.
	prior, _ := loadFileIndex(stateReal)
	previous := previousEnrichment(stateReal, prior)
	// Preserve already-bound account attributions even across future schema
	// resets so switching Google accounts never erases historical ownership.
	priorAccounts := map[string]string{}
	for k, f := range previous {
		if acc := strings.TrimSpace(f.Account); acc != "" {
			priorAccounts[k] = acc
		}
	}
	if prior != nil {
		for _, f := range prior.Files {
			if acc := strings.TrimSpace(f.Account); acc != "" {
				priorAccounts[enrichmentKey(f)] = acc
			}
		}
	}
	hadPriorIndex := len(previous) > 0 || (prior != nil && len(prior.Files) > 0)
	parsedBytes := 0
	// Cache title dependencies separately: companion/summary changes can update
	// an unchanged Antigravity transcript without reparsing its body.
	var priorTitleInputs []titleInput
	if prior != nil {
		priorTitleInputs = prior.TitleInputs
	}
	allAGRoots, localAGRoots := antigravityRoots(info.Sources)
	titles, titleInputs := cachedSessionTitlesWithLocal(allAGRoots, localAGRoots, priorTitleInputs)
	// Read-only active Antigravity Google account detection (once per scan).
	activeAGAccount := ""
	if len(localAGRoots) > 0 {
		activeAGAccount = detectAntigravityAccount()
	}
	bindAntigravityAccount := func(entry *fileIndexEntry, existedInPrior bool) {
		// Never clear or overwrite an existing account attribution (switch-account protection).
		if strings.TrimSpace(entry.Account) != "" {
			return
		}
		if prevAcc := priorAccounts[enrichmentKey(*entry)]; prevAcc != "" {
			entry.Account = prevAcc
			return
		}
		// Only bind local Antigravity sessions when an active account is detected.
		if !entry.Local || !strings.EqualFold(entry.Agent, "antigravity") || activeAGAccount == "" {
			return
		}
		if uuid := uuidForFile(entry.RelativePath); uuid != "" && titles.hasLocalSummaryUUID(uuid) {
			entry.Account = activeAGAccount
			return
		}
		// Newly discovered sessions in an incremental scan (or when no local
		// conversation_summaries.db exists) belong to the active account.
		if !existedInPrior && (hadPriorIndex || !titles.hasLocalSummaryDB) {
			entry.Account = activeAGAccount
		}
	}
	for sourceIndex, s := range info.Sources {
		addEntry := func(entry fileIndexEntry) {
			info.Sources[sourceIndex].Files++
			info.Sources[sourceIndex].Bytes += entry.Size
			files = append(files, entry)
			info.Bytes += entry.Size
			if s.Local {
				info.LocalFiles++
				if s.Recovered {
					info.RecoveredBytes += entry.Size
				} else {
					info.LocalBytes += entry.Size
				}
			} else {
				info.RemoteFiles++
				info.RemoteBytes += entry.Size
			}
		}
		err := filepath.WalkDir(s.Path, func(p string, d os.DirEntry, walkErr error) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if walkErr != nil {
				addError(s, p, walkErr)
				return nil
			}
			if d.Name() == ".stfolder" || d.Name() == ".stversions" || strings.HasPrefix(d.Name(), ".syncthing.") {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 || d.IsDir() {
				return nil
			}
			// Skip internal lock / WAL / temp noise: display-only filtering.
			if isNoiseFileName(d.Name()) {
				return nil
			}
			st, infoErr := d.Info()
			if infoErr != nil {
				addError(s, p, infoErr)
				return nil
			}
			if !st.Mode().IsRegular() {
				return nil
			}
			rel, relErr := filepath.Rel(s.Path, p)
			if relErr != nil {
				addError(s, p, relErr)
				return nil
			}
			entry := fileIndexEntry{
				DeviceID: s.DeviceID, Agent: s.Agent, SourceID: s.SourceID,
				RelativePath: filepath.ToSlash(rel), Path: p, Size: st.Size(),
				MtimeNS: st.ModTime().UnixNano(), Local: s.Local, Recovered: s.Recovered,
			}
			cached, existedInPrior := previous[enrichmentKey(entry)]
			if existedInPrior && cached.Size == entry.Size && cached.MtimeNS == entry.MtimeNS && cached.Path == entry.Path && cached.Agent == entry.Agent {
				entry.Account = cached.Account
				entry.Title, entry.Project, entry.Model, entry.Cwd = cached.Title, cached.Project, cached.Model, cached.Cwd
				entry.Turns, entry.HasToolCalls, entry.HasThinking = cached.Turns, cached.HasToolCalls, cached.HasThinking
				entry.Format, entry.Auxiliary = cached.Format, cached.Auxiliary
				entry.CreatedMS, entry.LastActivityMS = cached.CreatedMS, cached.LastActivityMS
				entry.LastMessageMS, entry.TimeFallback = cached.LastMessageMS, cached.TimeFallback
				entry.ActivityMinutes = cached.ActivityMinutes
				if strings.EqualFold(entry.Agent, "antigravity") && !entry.Auxiliary {
					if title := titles.lookup(uuidForFile(entry.RelativePath)); title != "" {
						entry.Title = title
					}
				}
				bindAntigravityAccount(&entry, true)
			} else {
				meta, parsed, parseErr := extractSessionMetaFullWithContext(ctx, p, entry.RelativePath, entry.Size, s.SourceID, s.Agent, titles)
				if parseErr != nil || !entryStillCurrent(entry) {
					if parseErr == nil {
						parseErr = fmt.Errorf("file changed while indexing")
					}
					addError(s, p, parseErr)
					// Keep the last good row rather than caching a failed parse
					// or deleting a conversation while its writer is active.
					if existedInPrior {
						addEntry(cached)
					}
					return nil
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				entry.Title, entry.Project, entry.Turns = meta.Title, meta.Project, meta.Turns
				entry.Model, entry.Cwd, entry.Format = meta.Model, meta.Cwd, meta.Format
				entry.HasToolCalls, entry.HasThinking, entry.Auxiliary = meta.HasToolCalls, meta.HasThinking, meta.Auxiliary
				bindAntigravityAccount(&entry, existedInPrior)
				if parsed != nil {
					// Bound the handoff cache, including tool text and turn overhead.
					weight := parsedSessionBytes(parsed)
					if parsedBytes+weight <= 32<<20 {
						parsedMap[enrichmentKey(entry)] = parsed
						parsedBytes += weight
					}
				}
				// Reuse timestamps observed by the full parser. Auxiliary files
				// use bounded parsing and retain their streaming timestamp scan.
				times := fallbackTimestamps(entry.MtimeNS)
				if parsed != nil && parsed.timestamps != nil && !entry.Auxiliary {
					times = parsed.timestamps.result(entry.MtimeNS)
				} else if entry.Auxiliary {
					times = scanSessionTimestamps(p, entry.RelativePath, s.Agent, entry.MtimeNS)
				}
				entry.CreatedMS, entry.LastActivityMS = times.CreatedMS, times.LastActivityMS
				entry.LastMessageMS, entry.TimeFallback = times.LastMessageMS, times.Fallback
				entry.ActivityMinutes = times.ActivityMinutes
			}
			addEntry(entry)
			return nil
		})
		if err := ctx.Err(); err != nil {
			return info, stateReal, fileMetadataIndex{}, nil, err
		}
		if err != nil {
			addError(s, s.Path, err)
		}
	}

	info.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	if err := os.MkdirAll(stateReal, 0700); err != nil {
		return info, stateReal, fileMetadataIndex{}, parsedMap, err
	}
	index := fileMetadataIndex{SchemaVersion: fileIndexSchemaVersion, GeneratedAt: info.UpdatedAt, Sources: info.Sources, Files: files, TitleInputs: titleInputs}
	if prior != nil && prior.SchemaVersion == index.SchemaVersion && reflect.DeepEqual(prior.Sources, index.Sources) && reflect.DeepEqual(prior.Files, index.Files) && reflect.DeepEqual(prior.TitleInputs, index.TitleInputs) {
		index.GeneratedAt = prior.GeneratedAt
		info.UpdatedAt = prior.GeneratedAt
	} else if err := config.WriteJSONAtomic(filepath.Join(stateReal, "file-index.json"), index, 0600); err != nil {
		return info, stateReal, index, parsedMap, fmt.Errorf("write file index: %w", err)
	}
	if err := writeIndexSourcesTemplate(filepath.Join(stateReal, "agentsview-sources.toml"), info.Sources); err != nil {
		return info, stateReal, index, parsedMap, fmt.Errorf("write AgentsView sources template: %w", err)
	}
	return info, stateReal, index, parsedMap, nil
}

func writeIndexSourcesTemplate(p string, sources []protocol.IndexSource) error {
	var b strings.Builder
	b.WriteString("# Generated template only; this does not edit the real AgentsView configuration.\n")
	b.WriteString("# machine uses device IDs; map them to machine display names for your installed AgentsView version.\n")
	b.WriteString("# file-index.json contains metadata only; AgentsView handles full-text parsing and search.\n")
	for _, s := range sources {
		id := strings.ToLower(s.SourceID)
		if strings.Contains(id, "attachments") || strings.Contains(id, "file-history") {
			continue
		}
		b.WriteString("\n[[session_sources]]\nagent = " + strconv.Quote(s.Agent) +
			"\ndir = " + strconv.Quote(s.Path) + "\nmachine = " + strconv.Quote(s.DeviceID) + "\n")
	}

	if data, err := os.ReadFile(p); err == nil && string(data) == b.String() {
		return nil
	}
	// Atomic replacement also avoids following an existing template symlink.
	f, err := os.CreateTemp(filepath.Dir(p), ".sources-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	_, err = f.WriteString(b.String())
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return config.RenameWithRetry(tmp, p)
}

// CopyArchiveTree safely copies an existing archive subdirectory (e.g. "latest"
// or "recovered") to a new archive root without modifying the source tree.
func CopyArchiveTree(srcRoot, dstRoot, subDir string) error {
	var errs []string
	copyTree(localRoot(srcRoot), localRoot(dstRoot), subDir, &errs)
	if len(errs) > 0 {
		return errors.New(strings.Join(errs, "；"))
	}
	return nil
}

type localRoot string

func (r localRoot) full(rel string) (string, error) {
	if rel == "" || rel == "." {
		return string(r), nil
	}
	if strings.ContainsAny(rel, "\\\x00") || path.IsAbs(rel) {
		return "", errors.New("invalid relative path")
	}
	clean := path.Clean(rel)
	if clean == ".." || strings.HasPrefix(clean, "../") {
		return "", errors.New("path escapes archive")
	}
	if runtime.GOOS == "windows" && strings.Contains(clean, ":") {
		return "", errors.New("远端文件名不兼容 Windows")
	}
	joined := filepath.Join(string(r), filepath.FromSlash(clean))
	realPath, err := config.ResolveCanonical(joined)
	if err != nil {
		return "", err
	}
	if !config.Within(string(r), realPath) {
		return "", errors.New("backup path escapes through a link")
	}
	return joined, nil
}

func copyTree(from, to localRoot, rel string, errs *[]string) {
	srcPath, err := from.full(rel)
	if err != nil {
		*errs = append(*errs, rel+": "+err.Error())
		return
	}
	f, err := os.Open(srcPath)
	if err != nil {
		*errs = append(*errs, rel+": "+err.Error())
		return
	}
	entries, err := f.Readdir(-1)
	_ = f.Close()
	if err != nil {
		*errs = append(*errs, rel+": "+err.Error())
		return
	}
	dstPath, err := to.full(rel)
	if err != nil {
		*errs = append(*errs, rel+": "+err.Error())
		return
	}
	if err = os.MkdirAll(dstPath, 0755); err != nil {
		*errs = append(*errs, rel+": "+err.Error())
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == "." || name == ".." || strings.ContainsAny(name, "/\\") || strings.HasPrefix(name, ".sync-") || strings.HasPrefix(name, ".copy-") {
			continue
		}
		childRel := path.Join(rel, name)
		if entry.Mode()&os.ModeSymlink != 0 {
			*errs = append(*errs, childRel+": 已跳过链接")
			continue
		}
		if entry.IsDir() {
			copyTree(from, to, childRel, errs)
			continue
		}
		if !entry.Mode().IsRegular() {
			continue
		}
		if err := copyArchiveFile(from, to, childRel, entry); err != nil {
			*errs = append(*errs, childRel+": "+err.Error())
		}
	}
}

func copyArchiveFile(from, to localRoot, rel string, st os.FileInfo) error {
	srcPath, err := from.full(rel)
	if err != nil {
		return err
	}
	dstPath, err := to.full(rel)
	if err != nil {
		return err
	}
	if old, statErr := os.Lstat(dstPath); statErr == nil {
		if old.Mode()&os.ModeSymlink != 0 {
			return errors.New("目标文件为链接")
		}
		if old.Mode().IsRegular() && old.Size() == st.Size() && old.ModTime().Unix() == st.ModTime().Unix() {
			return nil
		}
	} else if !os.IsNotExist(statErr) {
		return statErr
	}

	if err := os.MkdirAll(filepath.Dir(dstPath), 0755); err != nil {
		return err
	}
	tempRel := path.Join(path.Dir(rel), ".sync-"+config.RandomHex(12))
	tempPath, err := to.full(tempRel)
	if err != nil {
		return err
	}
	in, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(tempPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(tempPath)

	_, copyErr := io.CopyN(out, in, st.Size())
	if copyErr == nil {
		copyErr = out.Sync()
	}
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	after, err := os.Lstat(srcPath)
	if err != nil {
		return err
	}
	if after.Size() != st.Size() || !after.ModTime().Equal(st.ModTime()) {
		return errors.New("归档副本正在变化，请重试")
	}
	copied, err := os.Lstat(tempPath)
	if err != nil {
		return err
	}
	if copied.Size() != st.Size() {
		return errors.New("目标文件大小不一致")
	}
	if err = os.Chtimes(tempPath, st.ModTime(), st.ModTime()); err != nil {
		return err
	}
	return config.RenameWithRetry(tempPath, dstPath)
}
