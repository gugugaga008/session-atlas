package indexer

import (
	"bufio"
	"context"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"unicode"
)

// Session metadata extraction shares the normalized parser with the preview,
// so the list title/project/turns and the conversation body always describe
// the same records. Bodies stay out of file-index.json; SQLite stores the
// local preview/search cache.

const (
	maxTitleRunes = 120
)

func enrichmentKey(e fileIndexEntry) string {
	return e.DeviceID + "|" + e.SourceID + "|" + e.RelativePath
}

// previousEnrichment reuses the prior atomic metadata snapshot so unchanged
// files skip extraction entirely.
func previousEnrichment(stateDir string, prior *fileMetadataIndex) map[string]fileIndexEntry {
	if prior == nil || prior.SchemaVersion != fileIndexSchemaVersion {
		// A missing/corrupt JSON cache must not force rereading the archive
		// when the persistent SQLite index still has current metadata.
		return loadSQLiteEnrichment(stateDir)
	}
	out := make(map[string]fileIndexEntry, len(prior.Files))
	for _, f := range prior.Files {
		out[enrichmentKey(f)] = f
	}
	return out
}

func sanitizeShortText(s string, maxRunes int) string {
	var b strings.Builder
	b.Grow(len(s))
	runes := 0
	lastSpace := false
	for _, r := range s {
		if r == '\n' || r == '\r' || r == '\t' {
			if !lastSpace {
				b.WriteRune(' ')
				lastSpace = true
				runes++
			}
			continue
		}
		if r < 0x20 || r == 0x7f {
			continue
		}
		if r == ' ' && lastSpace {
			continue
		}
		lastSpace = r == ' '
		b.WriteRune(r)
		runes++
		if runes >= maxRunes {
			break
		}
	}
	return strings.TrimSpace(b.String())
}

func fileStem(rel string) string {
	base := path.Base(rel)
	return strings.TrimSuffix(base, path.Ext(base))
}

// isUUIDStem reports whether the file stem looks like a bare session UUID
// (8-4-4-4-12 hex) — the "unreadable name" the QA round rejects.
func isUUIDStem(stem string) bool {
	if len(stem) != 36 {
		return false
	}
	for i, r := range stem {
		switch i {
		case 8, 13, 18, 23:
			if r != '-' {
				return false
			}
		default:
			if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f' || r >= 'A' && r <= 'F') {
				return false
			}
		}
	}
	return true
}

// projectFromCwd extracts the human project name from an internal `cwd`
// field: the last directory component, never the encoded directory name.
func projectFromCwd(cwd string) string {
	if strings.TrimSpace(cwd) == "" {
		return ""
	}
	normalized := strings.TrimRight(strings.ReplaceAll(cwd, "\\", "/"), "/")
	if normalized == "" {
		return ""
	}
	base := path.Base(normalized)
	if base == "." || base == "/" || base == "" {
		return ""
	}
	// A drive root (E:) has no project folder; keep the drive as-is.
	if len(base) == 2 && base[1] == ':' {
		return sanitizeShortText(base, 80)
	}
	return sanitizeShortText(base, 80)
}

// projectFromRel decodes the first relative path segment only when the
// transcript carries no cwd. Claude/Pi encode `E:\tools\foo` as
// `E--tools-foo` / `--E--tools-foo--`; the encoded string itself must never
// become the displayed project name.
func projectFromRel(rel, agent string) string {
	slash := strings.ReplaceAll(rel, "\\", "/")
	segment := slash
	if idx := strings.IndexByte(slash, '/'); idx >= 0 {
		segment = slash[:idx]
	}
	if segment == "" {
		return ""
	}
	lowerAgent := strings.ToLower(agent)
	switch lowerAgent {
	case "antigravity":
		return ""
	case "codex", "deepseek-harness", "dsh", "deepseek":
		if isDateTreeSegment(segment) && lowerAgent == "codex" {
			return ""
		}
	}
	if isUUIDStem(strings.Trim(segment, "-")) {
		return ""
	}
	return decodeProjectSegment(segment)
}

func isDateTreeSegment(segment string) bool {
	if len(segment) != 4 {
		return false
	}
	for _, r := range segment {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// projectParentMarkers are common containing folders Claude/Pi encode ahead of
// the project name. Dropping the leading marker recovers a readable project
// (C--projects-session-atlas -> session-atlas).
var projectParentMarkers = []string{
	"tools", "projects", "project", "repos", "repo", "workspaces", "workspace",
	"src", "work", "code", "dev", "github", "gitlab", "git",
	"documents", "desktop", "developer", "downloads",
}

// stripMacUserPrefix removes the `Users-<username>-` / `home-<username>-`
// prefix emitted by Claude Code and Pi on Unix. The encoded name never should
// leak the local account name into a project filter.
func stripMacUserPrefix(cleaned string) string {
	lower := strings.ToLower(cleaned)
	prefixLen := 0
	for _, prefix := range []string{"users-", "home-"} {
		if strings.HasPrefix(lower, prefix) {
			prefixLen = len(prefix)
			break
		}
	}
	if prefixLen == 0 {
		return cleaned
	}
	rest := cleaned[prefixLen:]
	restLower := lower[prefixLen:]
	// If a known parent marker follows the account name (including account
	// names that contain a hyphen), cut straight to the project segment.
	for _, marker := range projectParentMarkers {
		needle := "-" + marker + "-"
		if idx := strings.Index(restLower, needle); idx >= 0 {
			return rest[idx+len(needle):]
		}
	}
	// Ordinary encoding: <username>-<project>. Drop the account segment.
	if idx := strings.IndexByte(rest, '-'); idx >= 0 && idx+1 < len(rest) {
		return rest[idx+1:]
	}
	return ""
}

func decodeProjectSegment(segment string) string {
	cleaned := strings.Trim(segment, "-")
	if cleaned == "" {
		return ""
	}
	if strings.Contains(segment, "--") {
		parts := strings.Split(cleaned, "--")
		if last := parts[len(parts)-1]; last != "" {
			cleaned = last
		}
	}
	cleaned = stripMacUserPrefix(cleaned)
	if cleaned == "" {
		return ""
	}
	lower := strings.ToLower(cleaned)
	for _, marker := range projectParentMarkers {
		prefix := marker + "-"
		if strings.HasPrefix(lower, prefix) && len(cleaned) > len(prefix) {
			cleaned = cleaned[len(prefix):]
			break
		}
	}
	return sanitizeShortText(cleaned, 80)
}

// sessionTitleIndex merges the Antigravity title stores: the read-only
// conversation_summaries.db mapping and brain companion markdown headings.
// It also tracks conversation UUIDs present in the local machine's
// conversation_summaries.db for incremental Google account attribution.
type sessionTitleIndex struct {
	byUUID            map[string]string
	localSummaryUUIDs map[string]bool
	hasLocalSummaryDB bool
}

func newSessionTitleIndex() *sessionTitleIndex {
	return &sessionTitleIndex{
		byUUID:            map[string]string{},
		localSummaryUUIDs: map[string]bool{},
	}
}

func (t *sessionTitleIndex) add(uuid, title string) {
	uuid = strings.ToLower(strings.TrimSpace(uuid))
	title = sanitizeShortText(title, maxTitleRunes)
	if uuid == "" || title == "" {
		return
	}
	if _, exists := t.byUUID[uuid]; !exists {
		t.byUUID[uuid] = title
	}
}

func (t *sessionTitleIndex) addLocalSummaryUUID(uuid string) {
	uuid = strings.ToLower(strings.TrimSpace(uuid))
	if uuid == "" {
		return
	}
	t.localSummaryUUIDs[uuid] = true
}

func (t *sessionTitleIndex) hasLocalSummaryUUID(uuid string) bool {
	if t == nil {
		return false
	}
	return t.localSummaryUUIDs[strings.ToLower(strings.TrimSpace(uuid))]
}

func (t *sessionTitleIndex) lookup(uuid string) string {
	if t == nil {
		return ""
	}
	return t.byUUID[strings.ToLower(strings.TrimSpace(uuid))]
}

// loadSessionTitles collects titles for the Antigravity brain transcripts:
// conversation_summaries.db (read-only, immutable) plus task.md /
// implementation_plan.md / walkthrough.md headings.
func loadSessionTitles(antigravityRoots []string) *sessionTitleIndex {
	titles, _ := cachedSessionTitles(antigravityRoots, nil)
	return titles
}

// companionTitle looks for sibling markdown files (same directory) whose first
// heading can name an otherwise bare-UUID file.
func companionTitle(p string) string {
	dir := filepath.Dir(p)
	for _, name := range []string{"task.md", "implementation_plan.md", "walkthrough.md", "notes.md"} {
		if path.Base(p) == name {
			continue
		}
		data := readPrefix(filepath.Join(dir, name), 8*1024)
		if len(data) == 0 {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				continue
			}
			if strings.HasPrefix(trimmed, "#") {
				return sanitizeShortText(strings.TrimLeft(trimmed, "# "), maxTitleRunes)
			}
			return sanitizeShortText(trimmed, maxTitleRunes)
		}
	}
	return ""
}

// uuidForFile returns the conversation UUID an Antigravity file belongs to.
func uuidForFile(rel string) string {
	if id := antigravityConversationID(rel); id != "" {
		return id
	}
	stem := fileStem(rel)
	if isUUIDStem(stem) {
		return stem
	}
	for _, seg := range strings.Split(strings.ReplaceAll(rel, "\\", "/"), "/") {
		if isUUIDStem(seg) {
			return seg
		}
	}
	return ""
}

// extractSessionMeta derives lightweight display metadata for one indexed
// file. titles names Antigravity UUID conversations.
func extractSessionMeta(p, rel string, size int64, sourceID, agent string, titles *sessionTitleIndex) sessionMeta {
	meta, _ := extractSessionMetaFull(p, rel, size, sourceID, agent, titles)
	return meta
}

func extractSessionMetaFull(p, rel string, size int64, sourceID, agent string, titles *sessionTitleIndex) (sessionMeta, *ParsedSession) {
	meta, parsed, _ := extractSessionMetaFullWithContext(context.Background(), p, rel, size, sourceID, agent, titles)
	return meta, parsed
}

func extractSessionMetaFullWithContext(ctx context.Context, p, rel string, size int64, sourceID, agent string, titles *sessionTitleIndex) (sessionMeta, *ParsedSession, error) {
	format := FormatOf(rel)
	meta := sessionMeta{
		Format:    format,
		Auxiliary: isAuxiliaryFile(rel) || isAntigravityBrainCompanion(rel, agent),
		Project:   projectFromRel(rel, agent),
	}
	if format == "binary" {
		meta.Title = fallbackTitle(rel, agent, titles)
		return meta, nil, nil
	}

	var parsed *ParsedSession
	var err error
	if !meta.Auxiliary {
		parsed, err = parseSessionFileFullWithContext(ctx, p, rel, agent)
	} else {
		var data []byte
		var truncated bool
		data, truncated, err = readSessionBytesWithContext(ctx, p, rel, parseReadLimit)
		if err == nil {
			parsed = parseSessionData(data, format, agent, rel, maxParsedTurns)
			parsed.Truncated = truncated || parsed.Truncated
		}
	}
	if err != nil {
		return meta, nil, err
	}
	if parsed != nil {
		meta.Model = parsed.Model
		meta.Cwd = parsed.Cwd
		meta.Turns = parsed.UserTurns + parsed.AssistantTurns
		meta.HasToolCalls = parsed.HasTools
		meta.HasThinking = parsed.HasThinking
		if project := projectFromCwd(parsed.Cwd); project != "" {
			meta.Project = project
		}
		meta.Title = parsed.Title
		if meta.Title == "" {
			if uuid := uuidForFile(rel); uuid != "" {
				meta.Title = titles.lookup(uuid)
			}
		}
		if meta.Title == "" {
			meta.Title = companionTitle(p)
		}
		if meta.Title == "" {
			meta.Title = parsed.FirstUserText
		}
	}
	if !meta.Auxiliary && sourceID != "" && isNoiseFileName(rel) {
		meta.Auxiliary = true
	}
	if meta.Title == "" {
		meta.Title = fallbackTitle(rel, agent, titles)
	}
	meta.Title = sanitizeShortText(meta.Title, maxTitleRunes)
	meta.Project = sanitizeShortText(meta.Project, 80)
	return meta, parsed, nil
}

func fallbackTitle(rel, agent string, titles *sessionTitleIndex) string {
	if uuid := uuidForFile(rel); uuid != "" {
		if title := titles.lookup(uuid); title != "" {
			return title
		}
	}
	if stem := fileStem(rel); stem != "" {
		if decoded := decodeProjectSegment(stem); decoded != "" {
			return decoded
		}
	}
	if agent != "" {
		return agentDisplayName(agent)
	}
	return sanitizeShortText(rel, maxTitleRunes)
}

func agentDisplayName(agent string) string {
	switch strings.ToLower(agent) {
	case "antigravity":
		return "Antigravity"
	case "claude":
		return "Claude Code"
	case "codex":
		return "Codex"
	case "deepseek-harness", "dsh", "deepseek":
		return "DSH"
	case "pi", "pi-agent":
		return "Pi"
	default:
		return agent
	}
}

func readPrefix(p string, limit int64) []byte {
	f, err := os.Open(p) // read-only; never writes anything back
	if err != nil {
		return nil
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(bufio.NewReader(f), limit))
	if err != nil {
		return nil
	}
	return data
}

// isAuxiliaryFile marks internal/opaque carriers that stay out of the default
// conversation list but remain synced by Syncthing and can be revealed with
// the optional "show auxiliary files" switch.
func isAuxiliaryFile(rel string) bool {
	name := strings.ToLower(path.Base(rel))
	slash := "/" + strings.ToLower(strings.ReplaceAll(rel, "\\", "/")) + "/"
	// Antigravity brain internals: everything under .system_generated is a
	// restatement of the canonical logs/transcript.jsonl turns (transcript_full
	// mirror, chunks/ snapshots, per-message JSON, steps/ outputs, media).
	// Only the canonical transcript itself is a conversation session entry.
	if strings.Contains(slash, "/.system_generated/") {
		return !isAntigravityTranscriptPath(rel)
	}
	switch {
	case strings.HasSuffix(name, ".db"), strings.HasSuffix(name, ".sqlite"),
		strings.HasSuffix(name, ".sqlite3"), strings.HasSuffix(name, ".pbtxt"),
		strings.HasSuffix(name, ".pb"), strings.HasSuffix(name, ".proto"),
		strings.HasSuffix(name, ".bin"), strings.HasSuffix(name, ".dat"):
		return true
	}
	switch path.Ext(name) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg",
		".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".webm", ".mov", ".mkv",
		".zip", ".gz", ".tar", ".7z", ".rar", ".pdf", ".woff", ".woff2", ".ttf":
		return true
	}
	return false
}

// isAntigravityBrainCompanion reports whether rel is companion material
// inside an Antigravity brain/<conversation>/ directory rather than the
// conversation itself. AgentsView groups every file in a brain conversation
// directory under that one conversation: the canonical
// .system_generated/logs/transcript.jsonl is the session, while task.md /
// implementation_plan.md / walkthrough.md artifacts, user uploads, scratch
// notes and .metadata.json sidecars are all companions of the same talk —
// never separate list rows that would split one session into many.
func isAntigravityBrainCompanion(rel, agent string) bool {
	if !strings.EqualFold(strings.TrimSpace(agent), "antigravity") {
		return false
	}
	slash := strings.ReplaceAll(rel, "\\", "/")
	if isAntigravityTranscriptPath(slash) {
		return false // the canonical transcript is the conversation itself
	}
	parts := strings.Split(slash, "/")
	if len(parts) < 2 {
		return false // flat conversations/<uuid>.db and annotations stay as-is
	}
	// The first segment names the brain conversation directory; everything
	// inside it belongs to that single conversation.
	return isUUIDStem(parts[0]) || strings.Contains(slash, "/.system_generated/")
}

// utf8PrintableRun extracts printable UTF-8 runs from binary data for the
// read-only preview fallback. It never renders raw binary garbage.
func utf8PrintableRun(data []byte, minRun int) []string {
	var runs []string
	var current []rune
	flush := func() {
		if len(current) >= minRun {
			runs = append(runs, string(current))
		}
		current = current[:0]
	}
	for _, r := range string(data) {
		if r == '\n' || r == '\r' || r == '\t' {
			flush()
			continue
		}
		if unicode.IsPrint(r) {
			current = append(current, r)
		} else {
			flush()
		}
	}
	flush()
	return runs
}
