package indexer

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const (
	previewReadLimit = 512 * 1024
	defaultListLimit = 100
	maxListLimit     = 500
)

func loadFileIndex(stateDir string) (*fileMetadataIndex, error) {
	raw, err := os.ReadFile(filepath.Join(stateDir, "file-index.json"))
	if err != nil {
		return nil, err
	}
	var index fileMetadataIndex
	if err := json.Unmarshal(raw, &index); err != nil {
		return nil, err
	}
	return &index, nil
}

func canonicalAgent(agent string) string {
	lower := strings.ToLower(strings.TrimSpace(agent))
	switch lower {
	case "pi-agent":
		return "pi"
	case "dsh", "deepseek":
		return "deepseek-harness"
	default:
		return lower
	}
}

func containsFold(values []string, target string) bool {
	target = strings.TrimSpace(target)
	for _, value := range values {
		if strings.EqualFold(strings.TrimSpace(value), target) {
			return true
		}
	}
	return false
}

func buildFacets(files []fileIndexEntry, filter listFilter) *protocol.SessionFacets {
	facets := &protocol.SessionFacets{
		Agents:   map[string]int{},
		Projects: []protocol.ProjectFacet{},
		Accounts: []protocol.AccountFacet{},
	}
	projectCounts := map[string]int{}
	accountCounts := map[string]int{}
	for _, fi := range files {
		if !filter.includeAux && fi.Auxiliary {
			continue
		}
		if filter.query != "" {
			haystack := strings.ToLower(fi.Title + "\n" + fi.Project + "\n" + fi.RelativePath + "\n" + fi.Agent + "\n" + fi.Account + "\n" + fi.Model + "\n" + fi.Cwd)
			metaMatch := strings.Contains(haystack, filter.query)
			_, ftsMatch := filter.ftsMatches[enrichmentKey(fi)]
			switch filter.searchMode {
			case "meta":
				if !metaMatch {
					continue
				}
			case "fulltext":
				if !ftsMatch {
					continue
				}
			default:
				if !metaMatch && !ftsMatch {
					continue
				}
			}
		}
		facets.Total++
		if fi.Local {
			facets.Local++
		} else {
			facets.Remote++
		}
		if fi.Recovered {
			facets.Recovered++
		}
		if agent := canonicalAgent(fi.Agent); agent != "" {
			facets.Agents[agent]++
		}
		if fi.Project != "" {
			projectCounts[fi.Project]++
		}
		if acc := strings.TrimSpace(fi.Account); acc != "" {
			accountCounts[acc]++
		}
	}
	projects := make([]protocol.ProjectFacet, 0, len(projectCounts))
	for name, count := range projectCounts {
		projects = append(projects, protocol.ProjectFacet{Name: name, Count: count})
	}
	sort.Slice(projects, func(i, j int) bool {
		if projects[i].Count != projects[j].Count {
			return projects[i].Count > projects[j].Count
		}
		return projects[i].Name < projects[j].Name
	})
	if len(projects) > 300 {
		projects = projects[:300]
	}
	facets.Projects = projects
	accounts := make([]protocol.AccountFacet, 0, len(accountCounts))
	for name, count := range accountCounts {
		accounts = append(accounts, protocol.AccountFacet{Name: name, Count: count})
	}
	sort.Slice(accounts, func(i, j int) bool {
		if accounts[i].Count != accounts[j].Count {
			return accounts[i].Count > accounts[j].Count
		}
		return accounts[i].Name < accounts[j].Name
	})
	if len(accounts) > 200 {
		accounts = accounts[:200]
	}
	facets.Accounts = accounts
	return facets
}

// ListSessions returns a filtered, sorted, paginated view over the read-only
// index, combining metadata filters with local SQLite FTS5 full-text search.
func ListSessions(c protocol.Config, stateDir string, req protocol.SessionListRequest) (*protocol.SessionListResult, error) {
	index, err := loadFileIndex(stateDir)
	if err != nil {
		if os.IsNotExist(err) {
			return &protocol.SessionListResult{Total: 0, Offset: 0, Limit: defaultListLimit, Sessions: []protocol.SessionSummary{}}, nil
		}
		return nil, err
	}
	filter := buildListFilter(req, nowNanos(), index)
	if filter.query != "" && filter.searchMode != "meta" {
		includeThink := req.IncludeThink || c.Preferences.SearchIncludeThinking
		if hits, ftsErr := searchSQLiteFTS(stateDir, req.Query, includeThink); ftsErr == nil && hits != nil {
			filter.ftsMatches = hits
		}
	}
	matches := filterEntries(index, filter)
	sortEntries(matches, req.Sort, req.SortDir)
	limit := req.Limit
	if limit <= 0 {
		limit = defaultListLimit
	}
	if limit > maxListLimit {
		limit = maxListLimit
	}
	offset := req.Offset
	if offset < 0 || offset > len(matches) {
		offset = 0
	}
	end := offset + limit
	if end > len(matches) {
		end = len(matches)
	}
	page := make([]protocol.SessionSummary, 0, end-offset)
	for _, f := range matches[offset:end] {
		row := protocol.SessionSummary{
			DeviceID: f.DeviceID, DeviceLabel: deviceLabelFor(index, f.DeviceID),
			SourceID: f.SourceID, Agent: f.Agent, Account: f.Account, RelativePath: f.RelativePath,
			Title: f.Title, Project: f.Project, Model: f.Model, Cwd: f.Cwd,
			Turns: f.Turns, Size: f.Size, MtimeNS: f.MtimeNS,
			Local: f.Local, Recovered: f.Recovered, Auxiliary: f.Auxiliary,
			HasToolCalls: f.HasToolCalls, HasThinking: f.HasThinking,
			FileFormat: f.Format, Path: f.Path,
			CreatedMS: f.effectiveCreatedMS(), LastActivityMS: f.effectiveLastActivityMS(),
			LastMessageMS: f.LastMessageMS, TimeFallback: f.TimeFallback,
		}
		if hit, ok := filter.ftsMatches[enrichmentKey(f)]; ok {
			row.Snippets = hit.Snippets
			first := hit.FirstTurn
			row.FirstMatchTurn = &first
		}
		page = append(page, row)
	}
	return &protocol.SessionListResult{
		Total: len(matches), Offset: offset, Limit: limit, Sessions: page,
		Facets: buildFacets(index.Files, filter),
	}, nil
}

func nowNanos() int64 {
	return time.Now().UnixNano()
}

// entriesMatching returns every session hit for a filter request (unpaginated,
// sorted) so batch export and "select all matching" share one code path.
func entriesMatching(index *fileMetadataIndex, req protocol.SessionListRequest) []fileIndexEntry {
	filter := buildListFilter(req, nowNanos(), index)
	entries := filterEntries(index, filter)
	sortEntries(entries, req.Sort, req.SortDir)
	return entries
}

func deviceLabelFor(index *fileMetadataIndex, deviceID string) string {
	for _, s := range index.Sources {
		if strings.EqualFold(s.DeviceID, deviceID) && s.DeviceLabel != "" {
			return s.DeviceLabel
		}
	}
	return deviceID
}

// validRelativePath enforces a clean, forward-slash, non-escaping relative path.
func validRelativePath(rel string) (string, error) {
	if rel == "" || strings.ContainsAny(rel, "\x00") || path.IsAbs(rel) || strings.HasPrefix(rel, "/") {
		return "", errors.New("无效的相对路径")
	}
	if strings.Contains(rel, "\\") {
		return "", errors.New("路径分隔符无效")
	}
	clean := path.Clean(rel)
	if clean == ".." || clean == "." || strings.HasPrefix(clean, "../") {
		return "", errors.New("路径不能越出来源目录")
	}
	if filepath.IsAbs(rel) || strings.Contains(rel, ":") {
		return "", errors.New("路径不能是绝对路径")
	}
	return clean, nil
}

func pathsEqual(a, b string) bool {
	if os.PathSeparator == '\\' {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	return filepath.Clean(a) == filepath.Clean(b)
}

// resolvePreviewTarget applies the full read-only preview security boundary:
// the entry must exist in file-index.json (whitelist), the physical path must
// resolve inside the managed source root, and the final file must be a regular
// file, never a symlink.
func resolvePreviewTarget(c protocol.Config, stateDir string, req protocol.SessionPreviewRequest) (fileIndexEntry, string, error) {
	index, err := loadFileIndex(stateDir)
	if err != nil {
		return fileIndexEntry{}, "", fmt.Errorf("只读索引不可用：%w", err)
	}
	rel, err := validRelativePath(req.RelativePath)
	if err != nil {
		return fileIndexEntry{}, "", err
	}
	var entry fileIndexEntry
	found := false
	for _, f := range index.Files {
		if strings.EqualFold(f.DeviceID, req.DeviceID) && strings.EqualFold(f.SourceID, req.SourceID) && f.RelativePath == rel {
			entry, found = f, true
			break
		}
	}
	if !found {
		return fileIndexEntry{}, "", errors.New("会话不在只读索引白名单中，请等待下一次扫描后重试")
	}
	targetReal, err := resolveEntryTarget(c, entry)
	if err != nil {
		return fileIndexEntry{}, "", err
	}
	return entry, targetReal, nil
}

// resolveEntryTarget re-applies the read-only security boundary for one index
// entry without reloading the index: the physical path must resolve inside the
// managed source root and the target must be a regular file, never a symlink.
// Preview and batch export share this single whitelist check.
func resolveEntryTarget(c protocol.Config, entry fileIndexEntry) (string, error) {
	rel, err := validRelativePath(entry.RelativePath)
	if err != nil {
		return "", err
	}
	var root string
	if entry.Local {
		for _, s := range ManagedLocalSources(c) {
			if strings.EqualFold(s.ID, entry.SourceID) {
				root = s.Path
				break
			}
		}
	} else {
		root = filepath.Join(c.ArchiveRoot, "latest", entry.DeviceID, entry.SourceID)
	}
	if root == "" {
		return "", errors.New("来源不在受管目录中")
	}
	rootReal, err := config.ResolveCanonical(root)
	if err != nil {
		return "", err
	}
	target := filepath.Join(root, filepath.FromSlash(rel))
	targetReal, err := config.ResolveCanonical(target)
	if err != nil {
		return "", err
	}
	if !config.Within(rootReal, targetReal) {
		return "", errors.New("预览路径越出受管来源目录")
	}
	st, err := os.Lstat(target)
	if err != nil {
		return "", err
	}
	if st.Mode()&os.ModeSymlink != 0 || !st.Mode().IsRegular() {
		return "", errors.New("仅支持预览普通文件")
	}
	stReal, err := os.Lstat(targetReal)
	if err != nil {
		return "", err
	}
	if stReal.Mode()&os.ModeSymlink != 0 || !stReal.Mode().IsRegular() {
		return "", errors.New("仅支持预览普通文件")
	}
	if !pathsEqual(entry.Path, targetReal) {
		return "", errors.New("索引记录与实际路径不一致，请等待下一次扫描")
	}
	return targetReal, nil
}

// PreviewSession returns a read-only, paginated parsed preview of one indexed
// session file without the legacy 512 KiB / 300-turn hard truncation.
func PreviewSession(c protocol.Config, stateDir string, req protocol.SessionPreviewRequest) (*protocol.SessionPreview, error) {
	entry, target, err := resolvePreviewTarget(c, stateDir, req)
	if err != nil {
		return nil, err
	}
	label := deviceLabelFor(mustLoadIndexLabels(stateDir), entry.DeviceID)
	format := entry.Format
	if format == "" {
		format = FormatOf(entry.RelativePath)
	}
	if format != "binary" {
		if sqlData, sqlErr := loadSQLitePreviewTurns(stateDir, enrichmentKey(entry), req.OffsetTurn, req.Limit); sqlErr == nil && sqlData != nil {
			preview := &protocol.SessionPreview{
				DeviceID: entry.DeviceID, DeviceLabel: label,
				SourceID: entry.SourceID, Agent: entry.Agent, Account: entry.Account, RelativePath: entry.RelativePath,
				Title: entry.Title, Model: sqlData.Model, Cwd: sqlData.Cwd,
				ThinkingLevel: sqlData.ThinkingLevel, SystemPrompt: sqlData.SystemPrompt,
				TokenSummary: sqlData.TokenSummary,
				Path:         target, Size: entry.Size, MtimeNS: entry.MtimeNS,
				Local: entry.Local, Recovered: entry.Recovered,
				Format: format, Truncated: false,
				TotalTurns: sqlData.TotalTurns, OffsetTurn: sqlData.OffsetTurn, HasMore: sqlData.HasMore,
				Turns: sqlData.Turns, PromptTOC: sqlData.PromptTOC, FilesTouched: sqlData.FilesTouched,
				Note:      sqlData.Note,
				CreatedMS: entry.effectiveCreatedMS(), LastActivityMS: entry.effectiveLastActivityMS(),
				LastMessageMS: entry.LastMessageMS, TimeFallback: entry.TimeFallback,
			}
			if req.OffsetTurn == 0 {
				if raw, _, rErr := readSessionBytes(target, entry.RelativePath, rawExcerptLimit); rErr == nil && len(raw) > 0 {
					preview.RawExcerpt = clipText(string(raw))
				}
			}
			return preview, nil
		}
	}

	if format == "binary" {
		data, _, rErr := readSessionBytes(target, entry.RelativePath, 64*1024)
		if rErr != nil {
			return nil, rErr
		}
		return buildPreview(entry, label, target, data, false), nil
	}

	parsed, err := parseSessionFileFull(target, entry.RelativePath, entry.Agent)
	if err != nil {
		return nil, err
	}
	var rawExcerpt string
	if req.OffsetTurn == 0 {
		if raw, _, rErr := readSessionBytes(target, entry.RelativePath, rawExcerptLimit); rErr == nil && len(raw) > 0 {
			rawExcerpt = clipText(string(raw))
		}
	}
	return buildPreviewFromParsed(entry, label, target, parsed, rawExcerpt, req.OffsetTurn, req.Limit), nil
}

func mustLoadIndexLabels(stateDir string) *fileMetadataIndex {
	index, err := loadFileIndex(stateDir)
	if err != nil {
		return &fileMetadataIndex{}
	}
	return index
}
