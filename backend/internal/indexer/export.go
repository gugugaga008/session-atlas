package indexer

// Batch / single-session export engine.
//
// Security boundary: the source tree is strictly read-only. Every export
// target re-validates the index whitelist (resolveEntryTarget), and the output
// directory is rejected when it points inside a managed source, the app state
// directory, ArchiveRoot itself, or its latest/ / recovered/ subtrees — so an
// export can never pollute the originals or trigger a Syncthing feedback loop.

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/klauspost/compress/zstd"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const (
	// exportReadLimit is far above the preview bound: a full archive export
	// must not silently lose the tail of a long transcript.
	exportReadLimit = 32 << 20
	exportMaxTurns  = 5000
	maxExportKeys   = 5000
	manifestName    = "manifest.json"
	csvName         = "sessions.csv"
	maxStemRunes    = 96
)

var exportFormats = map[string]bool{"jsonl": true, "md": true, "html": true, "csv": true}

// DefaultExportDir returns a fresh timestamped folder under
// SESSION_ATLAS_EXPORT_DIR when configured, or under the user's Downloads
// directory otherwise (read-only lookup; nothing is created here).
func DefaultExportDir() (string, error) {
	if raw := strings.TrimSpace(os.Getenv("SESSION_ATLAS_EXPORT_DIR")); raw != "" {
		if !filepath.IsAbs(raw) {
			return "", fmt.Errorf("SESSION_ATLAS_EXPORT_DIR 必须是绝对路径：%s", raw)
		}
		base := filepath.Clean(raw)
		return filepath.Join(base, "session-atlas-export-"+time.Now().Format("20060102-150405")), nil
	}
	base := ""
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		downloads := filepath.Join(home, "Downloads")
		if st, statErr := os.Stat(downloads); statErr == nil && st.IsDir() {
			base = downloads
		} else {
			base = home
		}
	} else if wd, wdErr := os.Getwd(); wdErr == nil {
		base = wd
	}
	if base == "" {
		return "", errors.New("无法确定默认导出目录")
	}
	return filepath.Join(base, "session-atlas-export-"+time.Now().Format("20060102-150405")), nil
}

// normalizeExportRequest validates and canonicalizes the export contract.
func normalizeExportRequest(req *protocol.ExportSessionsRequest) error {
	req.Format = strings.ToLower(strings.TrimSpace(req.Format))
	if !exportFormats[req.Format] {
		return errors.New("未知的导出格式")
	}
	req.Granularity = strings.ToLower(strings.TrimSpace(req.Granularity))
	if req.Granularity == "" {
		req.Granularity = "full"
	}
	if req.Granularity != "full" && req.Granularity != "compact" {
		return errors.New("未知的导出粒度")
	}
	req.OutDir = strings.TrimSpace(req.OutDir)
	if req.OutDir == "" || !filepath.IsAbs(req.OutDir) {
		return errors.New("导出目录必须是绝对路径")
	}
	if len(req.Keys) > maxExportKeys || len(req.ExcludedKeys) > maxExportKeys {
		return errors.New("导出会话数量超出上限")
	}
	if req.Filter != nil && len(req.Filter.Conditions) > maxFilterConditions {
		req.Filter.Conditions = req.Filter.Conditions[:maxFilterConditions]
	}
	if !req.SelectAllMatching && len(req.Keys) == 0 {
		return errors.New("未选择任何会话")
	}
	return nil
}

// exportProtectedRoots lists directories an export must never write into.
func exportProtectedRoots(c protocol.Config, stateDir string) []string {
	roots := make([]string, 0, len(c.Sources)+5)
	for _, s := range ManagedLocalSources(c) {
		if strings.TrimSpace(s.Path) != "" {
			roots = append(roots, s.Path)
		}
	}
	if root := strings.TrimSpace(c.ArchiveRoot); root != "" {
		roots = append(roots, root,
			filepath.Join(root, "latest"),
			filepath.Join(root, "recovered"))
	}
	if strings.TrimSpace(stateDir) != "" {
		roots = append(roots, stateDir)
	}
	return roots
}

// validateExportDir refuses any output directory inside the read-only source
// tree, the app state directory, or the archive root / latest / recovered.
func validateExportDir(c protocol.Config, stateDir, outDir string) error {
	if !filepath.IsAbs(outDir) {
		return errors.New("导出目录必须是绝对路径")
	}
	realOut, err := config.ResolveCanonical(outDir)
	if err != nil {
		return err
	}
	for _, root := range exportProtectedRoots(c, stateDir) {
		realRoot, err := config.ResolveCanonical(root)
		if err != nil {
			continue
		}
		if pathsEqual(realOut, realRoot) || config.Within(realRoot, realOut) {
			return fmt.Errorf("导出目录不能位于受管源目录或归档目录内部：%s", root)
		}
	}
	return nil
}

type exportTarget struct {
	entry fileIndexEntry
	src   string
}

func sessionKeyOf(entry fileIndexEntry) protocol.SessionKey {
	return protocol.SessionKey{
		DeviceID:     entry.DeviceID,
		SourceID:     entry.SourceID,
		RelativePath: entry.RelativePath,
	}
}

func sessionKeyString(k protocol.SessionKey) string {
	return strings.ToLower(k.DeviceID) + "|" + strings.ToLower(k.SourceID) + "|" + k.RelativePath
}

// resolveExportTargets builds the ordered target list for both selection modes.
func resolveExportTargets(c protocol.Config, index *fileMetadataIndex, req protocol.ExportSessionsRequest) ([]exportTarget, []protocol.ExportFailure) {
	failures := []protocol.ExportFailure{}
	targets := make([]exportTarget, 0, 64)
	appendEntry := func(entry fileIndexEntry) {
		src, err := resolveEntryTarget(c, entry)
		if err != nil {
			failures = append(failures, protocol.ExportFailure{Src: entry.RelativePath, Error: err.Error()})
			return
		}
		targets = append(targets, exportTarget{entry: entry, src: src})
	}
	if req.SelectAllMatching {
		var listReq protocol.SessionListRequest
		if req.Filter != nil {
			listReq = *req.Filter
		}
		excluded := make(map[string]bool, len(req.ExcludedKeys))
		for _, key := range req.ExcludedKeys {
			excluded[sessionKeyString(key)] = true
		}
		for _, entry := range entriesMatching(index, listReq) {
			if excluded[sessionKeyString(sessionKeyOf(entry))] {
				continue
			}
			appendEntry(entry)
		}
		return targets, failures
	}
	byKey := make(map[string]fileIndexEntry, len(index.Files))
	for _, entry := range index.Files {
		byKey[sessionKeyString(sessionKeyOf(entry))] = entry
	}
	for _, key := range req.Keys {
		entry, ok := byKey[sessionKeyString(key)]
		if !ok {
			failures = append(failures, protocol.ExportFailure{
				Src:   key.RelativePath,
				Error: "会话不在只读索引白名单中，请等待下一次扫描后重试",
			})
			continue
		}
		appendEntry(entry)
	}
	return targets, failures
}

// ExportSessions writes read-only copies / rendered documents plus an archived
// manifest. Items are listed in the same order as the effective selection.
func ExportSessions(c protocol.Config, stateDir string, req protocol.ExportSessionsRequest) (*protocol.ExportSessionsResult, error) {
	if err := normalizeExportRequest(&req); err != nil {
		return nil, err
	}
	if err := validateExportDir(c, stateDir, req.OutDir); err != nil {
		return nil, err
	}
	index, err := loadFileIndex(stateDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, errors.New("只读索引尚未生成，请先完成一次扫描")
		}
		return nil, fmt.Errorf("只读索引不可用：%w", err)
	}
	outDir := filepath.Clean(req.OutDir)
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return nil, fmt.Errorf("无法创建导出目录：%w", err)
	}

	targets, failures := resolveExportTargets(c, index, req)
	items := []protocol.ExportItemResult{}
	if req.Format == "csv" {
		item, csvFailures := exportCSV(targets, outDir)
		if item != nil {
			items = append(items, *item)
		}
		failures = append(failures, csvFailures...)
	} else {
		for _, target := range targets {
			item, err := exportOneTarget(target, req, outDir)
			if err != nil {
				failures = append(failures, protocol.ExportFailure{Src: target.entry.RelativePath, Error: err.Error()})
				continue
			}
			items = append(items, item)
		}
	}

	result := &protocol.ExportSessionsResult{
		OutDir:   outDir,
		Format:   req.Format,
		Count:    len(items),
		Items:    items,
		Failures: failures,
	}
	if req.Format != "csv" || len(items) > 0 {
		result.Granularity = req.Granularity
	}
	manifestPath, previous, err := writeExportManifest(outDir, req, result)
	if err != nil {
		return nil, err
	}
	result.ManifestPath = manifestPath
	result.PreviousManifest = previous
	return result, nil
}

/* ------------------------------------------------------------------ */
/* Naming helpers                                                      */
/* ------------------------------------------------------------------ */

// sanitizeFileSegment strips characters Windows and macOS reject and collapses
// whitespace/dashes so exported filenames are always portable.
func sanitizeFileSegment(raw string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range raw {
		switch {
		case r < 0x20 || r == 0x7f:
			continue
		case strings.ContainsRune(`<>:"/\|?*`, r):
			if !lastDash {
				b.WriteRune('-')
				lastDash = true
			}
		case unicode.IsSpace(r):
			if !lastDash {
				b.WriteRune('-')
				lastDash = true
			}
		default:
			b.WriteRune(r)
			lastDash = r == '-'
		}
	}
	out := strings.Trim(b.String(), "-. ")
	if runes := []rune(out); len(runes) > maxStemRunes {
		out = strings.Trim(string(runes[:maxStemRunes]), "-. ")
	}
	return out
}

// stripSessionExt removes the known transcript extension, including the DSH
// double suffix `.jsonl.zstd`.
func stripSessionExt(name string) string {
	lower := strings.ToLower(name)
	for _, suffix := range []string{
		".jsonl.zstd", ".jsonl.zst", ".ndjson", ".jsonl", ".json",
		".markdown", ".mdx", ".md", ".text", ".txt", ".log",
	} {
		if strings.HasSuffix(lower, suffix) {
			return name[:len(name)-len(suffix)]
		}
	}
	return strings.TrimSuffix(name, path.Ext(name))
}

// originalExt keeps the source extension verbatim (including `.jsonl.zstd`).
func originalExt(name string) string {
	lower := strings.ToLower(name)
	for _, suffix := range []string{".jsonl.zstd", ".jsonl.zst"} {
		if strings.HasSuffix(lower, suffix) {
			return name[len(name)-len(suffix):]
		}
	}
	return path.Ext(name)
}

var genericStems = map[string]bool{
	"transcript": true, "session": true, "conversation": true,
	"messages": true, "log": true, "output": true, "data": true,
}

// safeStem builds the semantic, collision-resistant file stem of one session.
// Antigravity transcripts are all named transcript.jsonl, so the conversation
// UUID (or a readable title) disambiguates them.
func safeStem(entry fileIndexEntry) string {
	base := path.Base(strings.ReplaceAll(entry.RelativePath, "\\", "/"))
	stem := sanitizeFileSegment(stripSessionExt(base))
	if stem == "" || isUUIDStem(stem) || genericStems[strings.ToLower(stem)] {
		if uuid := uuidForFile(entry.RelativePath); uuid != "" {
			stem = sanitizeFileSegment(uuid[:8])
		}
	}
	if stem == "" || genericStems[strings.ToLower(stem)] {
		if title := sanitizeFileSegment(entry.Title); title != "" {
			stem = title
		}
	}
	if stem == "" {
		stem = "session"
	}
	agent := sanitizeFileSegment(agentDisplayName(entry.Agent))
	if agent == "" {
		agent = "session"
	}
	return sanitizeFileSegment(agent + "-" + stem)
}

// uniqueDestPath never overwrites: an existing file gets -1, -2, ... suffixes.
func uniqueDestPath(outDir, filename string) string {
	candidate := filepath.Join(outDir, filename)
	if _, err := os.Lstat(candidate); err != nil {
		return candidate
	}
	ext := path.Ext(filename)
	base := strings.TrimSuffix(filename, ext)
	for n := 1; n < 10000; n++ {
		name := base + "-" + strconv.Itoa(n) + ext
		candidate = filepath.Join(outDir, name)
		if _, err := os.Lstat(candidate); err != nil {
			return candidate
		}
	}
	return filepath.Join(outDir, base+"-"+strconv.FormatInt(time.Now().UnixNano(), 36)+ext)
}

/* ------------------------------------------------------------------ */
/* JSONL export                                                        */
/* ------------------------------------------------------------------ */

func exportOneTarget(target exportTarget, req protocol.ExportSessionsRequest, outDir string) (protocol.ExportItemResult, error) {
	stem := safeStem(target.entry)
	switch req.Format {
	case "jsonl":
		return exportJSONL(target, req, outDir, stem)
	case "md", "html":
		return exportRendered(target, req, outDir, stem)
	}
	return protocol.ExportItemResult{}, errors.New("未知的导出格式")
}

func resultItem(target exportTarget, dest, format string, size int64) protocol.ExportItemResult {
	return protocol.ExportItemResult{
		DeviceID:     target.entry.DeviceID,
		SourceID:     target.entry.SourceID,
		RelativePath: target.entry.RelativePath,
		Src:          target.src,
		Dest:         dest,
		Format:       format,
		Bytes:        size,
	}
}

func exportJSONL(target exportTarget, req protocol.ExportSessionsRequest, outDir, stem string) (protocol.ExportItemResult, error) {
	in, err := os.Open(target.src)
	if err != nil {
		return protocol.ExportItemResult{}, err
	}
	defer in.Close()

	decompress := req.DecompressZstd == nil || *req.DecompressZstd
	if isZstdFile(target.entry.RelativePath) && decompress {
		dest := uniqueDestPath(outDir, stem+".jsonl")
		out, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err != nil {
			return protocol.ExportItemResult{}, err
		}
		decoder, derr := zstd.NewReader(in,
			zstd.WithDecoderConcurrency(1),
			zstd.WithDecoderLowmem(true),
			zstd.WithDecoderMaxMemory(zstdDecoderMemory),
			zstd.WithDecoderMaxWindow(zstdDecoderWindow),
		)
		if derr != nil {
			_ = out.Close()
			_ = os.Remove(dest)
			return protocol.ExportItemResult{}, derr
		}
		_, copyErr := io.Copy(out, decoder)
		decoder.Close()
		if syncErr := out.Sync(); copyErr == nil {
			copyErr = syncErr
		}
		if closeErr := out.Close(); copyErr == nil {
			copyErr = closeErr
		}
		if copyErr != nil {
			_ = os.Remove(dest)
			return protocol.ExportItemResult{}, copyErr
		}
		st, err := os.Stat(dest)
		if err != nil {
			return protocol.ExportItemResult{}, err
		}
		return resultItem(target, dest, "jsonl", st.Size()), nil
	}

	dest := uniqueDestPath(outDir, stem+originalExt(path.Base(target.entry.RelativePath)))
	out, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return protocol.ExportItemResult{}, err
	}
	_, copyErr := io.Copy(out, in)
	if syncErr := out.Sync(); copyErr == nil {
		copyErr = syncErr
	}
	if closeErr := out.Close(); copyErr == nil {
		copyErr = closeErr
	}
	if copyErr != nil {
		_ = os.Remove(dest)
		return protocol.ExportItemResult{}, copyErr
	}
	st, err := os.Stat(dest)
	if err != nil {
		return protocol.ExportItemResult{}, err
	}
	return resultItem(target, dest, "jsonl", st.Size()), nil
}

/* ------------------------------------------------------------------ */
/* Markdown / HTML export                                              */
/* ------------------------------------------------------------------ */

func exportRendered(target exportTarget, req protocol.ExportSessionsRequest, outDir, stem string) (protocol.ExportItemResult, error) {
	data, truncated, err := readSessionBytes(target.src, target.entry.RelativePath, exportReadLimit)
	if err != nil {
		return protocol.ExportItemResult{}, err
	}
	parsed := parseSessionData(data, FormatOf(target.entry.RelativePath), target.entry.Agent, target.entry.RelativePath, exportMaxTurns)
	if parsed == nil {
		return protocol.ExportItemResult{}, errors.New("无法解析该会话文件")
	}
	parsed.Truncated = parsed.Truncated || truncated
	var content string
	ext := ".md"
	if req.Format == "html" {
		content = renderExportHTML(target.entry, parsed, req.Granularity)
		ext = ".html"
	} else {
		content = renderExportMarkdown(target.entry, parsed, req.Granularity)
	}
	dest := uniqueDestPath(outDir, stem+ext)
	if err := os.WriteFile(dest, []byte(content), 0o644); err != nil {
		return protocol.ExportItemResult{}, err
	}
	return resultItem(target, dest, req.Format, int64(len(content))), nil
}

// formatLocalMS renders an epoch-ms timestamp in local time (export context).
func formatLocalMS(ms int64) string {
	if ms <= 0 {
		return "-"
	}
	return time.UnixMilli(ms).Local().Format("2006-01-02 15:04:05")
}

func exportTitle(entry fileIndexEntry) string {
	if title := strings.TrimSpace(entry.Title); title != "" {
		return title
	}
	return path.Base(strings.ReplaceAll(entry.RelativePath, "\\", "/"))
}

func exportOrigin(entry fileIndexEntry) string {
	if entry.Recovered {
		return "历史迁移副本"
	}
	if entry.Local {
		return "本机只读"
	}
	return "远端备份"
}

// fenceFor avoids nested code fences breaking a rendered Markdown document.
func fenceFor(text string) string {
	longest := 2
	current := 0
	for _, r := range text {
		if r == '`' {
			current++
			if current > longest {
				longest = current
			}
		} else {
			current = 0
		}
	}
	return strings.Repeat("`", longest+1)
}

func markdownHeader(entry fileIndexEntry) []string {
	lines := []string{
		"# " + exportTitle(entry),
		"",
		"> **来源**：" + agentDisplayName(entry.Agent) + " · **归属**：" + exportOrigin(entry) +
			" · **设备**：" + strings.TrimSpace(exportDeviceLabel(entry)),
		"> **项目**：" + firstNonBlank(entry.Project, "-") + " · **工作目录**：" + firstNonBlank(entry.Cwd, "-") +
			" · **模型**：" + firstNonBlank(entry.Model, "-"),
		"> **创建时间**：" + formatLocalMS(entry.effectiveCreatedMS()) +
			" · **最后活动**：" + formatLocalMS(entry.effectiveLastActivityMS()) +
			" · **轮次**：" + strconv.Itoa(entry.Turns) + " · **大小**：" + formatBytesHuman(entry.Size),
		"> **相对路径**：" + entry.RelativePath,
		"",
	}
	return lines
}

func exportDeviceLabel(entry fileIndexEntry) string {
	if entry.Local && !entry.Recovered {
		return "本机"
	}
	return entry.DeviceID
}

func firstNonBlank(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func formatBytesHuman(size int64) string {
	if size < 1024 {
		return strconv.FormatInt(size, 10) + " B"
	}
	units := []string{"KiB", "MiB", "GiB", "TiB"}
	value := float64(size)
	unit := "B"
	for _, next := range units {
		value /= 1024
		unit = next
		if value < 1024 {
			break
		}
	}
	return strconv.FormatFloat(value, 'f', 1, 64) + " " + unit
}

// renderExportMarkdown produces the full archive (default) or the compact
// review document. Compact intentionally omits thinking, tool arguments and
// long tool output, mirroring agent-session-recap's exporter semantics.
func renderExportMarkdown(entry fileIndexEntry, parsed *ParsedSession, granularity string) string {
	lines := markdownHeader(entry)
	if parsed.SystemPrompt != "" {
		lines = append(lines, "> **System prompt**", "")
		for _, line := range strings.Split(parsed.SystemPrompt, "\n") {
			lines = append(lines, "> "+line)
		}
		lines = append(lines, "")
	}
	if parsed.Note != "" {
		lines = append(lines, "> "+parsed.Note, "")
	}
	if granularity == "compact" {
		lines = append(lines, renderCompactRounds(parsed)...)
	} else {
		lines = append(lines, renderFullTurns(parsed)...)
	}
	if parsed.Truncated {
		lines = append(lines, "", "> 文件较大，导出内容按安全上限截断。")
	}
	out := strings.Join(lines, "\n")
	for strings.Contains(out, "\n\n\n") {
		out = strings.ReplaceAll(out, "\n\n\n", "\n\n")
	}
	return strings.TrimRight(out, "\n") + "\n"
}

func renderFullTurns(parsed *ParsedSession) []string {
	lines := []string{}
	agentName := "Assistant"
	for _, turn := range parsed.Turns {
		switch turn.Role {
		case "user":
			lines = append(lines, "## User", "", strings.TrimSpace(turn.Text), "")
		case "assistant":
			lines = append(lines, "## "+agentName, "")
			if text := strings.TrimSpace(turn.Text); text != "" {
				lines = append(lines, text, "")
			}
			if thinking := strings.TrimSpace(turn.Thinking); thinking != "" {
				lines = append(lines, "> **Thinking**", "")
				for _, line := range strings.Split(thinking, "\n") {
					lines = append(lines, "> "+line)
				}
				lines = append(lines, "")
			}
		case "tool":
			if turn.Tool == nil {
				continue
			}
			lines = append(lines, "### Tool: "+turn.Tool.Name, "")
			if input := strings.TrimSpace(turn.Tool.Input); input != "" {
				fence := fenceFor(input)
				lang := "json"
				if turn.Tool.Category == "bash" {
					lang = "bash"
				}
				lines = append(lines, fence+lang, input, fence, "")
			}
			if output := strings.TrimSpace(turn.Tool.Output); output != "" {
				fence := fenceFor(output)
				label := "**执行结果**"
				if turn.Tool.IsError {
					label += " (Error)"
				}
				lines = append(lines, label, "", fence+"text", output, fence, "")
			}
		case "note":
			if text := strings.TrimSpace(turn.Text); text != "" {
				lines = append(lines, "> "+text, "")
			}
		default:
			if text := strings.TrimSpace(turn.Text); text != "" {
				lines = append(lines, text, "")
			}
		}
	}
	return lines
}

type compactRound struct {
	user      []string
	assistant []string
	tools     []string
	times     []string
}

func renderCompactRounds(parsed *ParsedSession) []string {
	lines := []string{}
	for i, round := range compactRounds(parsed) {
		lines = append(lines, "## 第 "+strconv.Itoa(i+1)+" 轮", "")
		if len(round.user) > 0 {
			lines = append(lines, "**用户：** "+strings.Join(round.user, "\n\n"), "")
		}
		if len(round.assistant) > 0 {
			lines = append(lines, "**助手：** "+strings.Join(round.assistant, "\n\n"), "")
		}
		if len(round.tools) > 0 {
			lines = append(lines, "*工具："+strings.Join(round.tools, ", ")+"*", "")
		}
		if len(round.times) > 0 {
			lines = append(lines, "*"+strings.Join(round.times, " · ")+"*", "")
		}
		lines = append(lines, "---", "")
	}
	return lines
}

// renderExportHTML writes a self-contained, zero-external-resource document
// with a light/dark adaptive stylesheet. Every dynamic value is escaped.
func renderExportHTML(entry fileIndexEntry, parsed *ParsedSession, granularity string) string {
	esc := html.EscapeString
	var body strings.Builder
	body.WriteString("<h1>" + esc(exportTitle(entry)) + "</h1>\n")
	body.WriteString(`<dl class="meta">` + "\n")
	rows := [][2]string{
		{"来源", agentDisplayName(entry.Agent)},
		{"归属", exportOrigin(entry)},
		{"设备", exportDeviceLabel(entry)},
		{"项目", firstNonBlank(entry.Project, "-")},
		{"工作目录", firstNonBlank(entry.Cwd, "-")},
		{"模型", firstNonBlank(entry.Model, "-")},
		{"创建时间", formatLocalMS(entry.effectiveCreatedMS())},
		{"最后活动", formatLocalMS(entry.effectiveLastActivityMS())},
		{"轮次", strconv.Itoa(entry.Turns)},
		{"大小", formatBytesHuman(entry.Size)},
		{"相对路径", entry.RelativePath},
	}
	for _, row := range rows {
		body.WriteString("<dt>" + esc(row[0]) + "</dt><dd>" + esc(row[1]) + "</dd>\n")
	}
	body.WriteString("</dl>\n")
	if parsed.SystemPrompt != "" {
		body.WriteString("<details class=\"system\"><summary>System prompt</summary><pre>" + esc(parsed.SystemPrompt) + "</pre></details>\n")
	}
	if parsed.Note != "" {
		body.WriteString("<p class=\"note\">" + esc(parsed.Note) + "</p>\n")
	}
	if granularity == "compact" {
		for i, round := range compactRounds(parsed) {
			body.WriteString("<section class=\"turn\">\n")
			body.WriteString("<h2>第 " + strconv.Itoa(i+1) + " 轮</h2>\n")
			if len(round.user) > 0 {
				body.WriteString("<div class=\"msg user\"><span class=\"who\">用户</span><pre>" + esc(strings.Join(round.user, "\n\n")) + "</pre></div>\n")
			}
			if len(round.assistant) > 0 {
				body.WriteString("<div class=\"msg assistant\"><span class=\"who\">助手</span><pre>" + esc(strings.Join(round.assistant, "\n\n")) + "</pre></div>\n")
			}
			if len(round.tools) > 0 {
				body.WriteString("<div class=\"tools\">工具：" + esc(strings.Join(round.tools, ", ")) + "</div>\n")
			}
			if len(round.times) > 0 {
				body.WriteString("<div class=\"stat\">" + esc(strings.Join(round.times, " · ")) + "</div>\n")
			}
			body.WriteString("</section>\n")
		}
	} else {
		for _, turn := range parsed.Turns {
			switch turn.Role {
			case "user":
				body.WriteString("<article class=\"turn is-user\"><div class=\"who\">User</div><pre>" + esc(turn.Text) + "</pre></article>\n")
			case "assistant":
				body.WriteString("<article class=\"turn is-assistant\"><div class=\"who\">Assistant</div><pre>" + esc(turn.Text) + "</pre>")
				if thinking := strings.TrimSpace(turn.Thinking); thinking != "" {
					body.WriteString("<details class=\"thinking\"><summary>Thinking</summary><pre>" + esc(thinking) + "</pre></details>")
				}
				body.WriteString("</article>\n")
			case "tool":
				if turn.Tool == nil {
					continue
				}
				body.WriteString("<details class=\"tool\"><summary>Tool: " + esc(turn.Tool.Name) + "</summary>")
				if input := strings.TrimSpace(turn.Tool.Input); input != "" {
					body.WriteString("<div class=\"label\">输入参数</div><pre>" + esc(input) + "</pre>")
				}
				if output := strings.TrimSpace(turn.Tool.Output); output != "" {
					label := "执行结果"
					if turn.Tool.IsError {
						label += " (Error)"
					}
					body.WriteString("<div class=\"label\">" + esc(label) + "</div><pre>" + esc(output) + "</pre>")
				}
				body.WriteString("</details>\n")
			case "note":
				if text := strings.TrimSpace(turn.Text); text != "" {
					body.WriteString("<p class=\"note\">" + esc(text) + "</p>\n")
				}
			default:
				if text := strings.TrimSpace(turn.Text); text != "" {
					body.WriteString("<pre class=\"text\">" + esc(text) + "</pre>\n")
				}
			}
		}
	}
	if parsed.Truncated {
		body.WriteString("<p class=\"note\">文件较大，导出内容按安全上限截断。</p>\n")
	}
	title := esc(exportTitle(entry))
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>` + title + `</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 15px/1.7 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif; max-width: 920px; margin: 2.4rem auto; padding: 0 1.1rem; color: #101828; background: #fff; }
  h1 { font-size: 1.5rem; margin-bottom: .6rem; }
  h2 { font-size: 1.02rem; opacity: .72; margin: 1.6rem 0 .5rem; }
  dl.meta { display: grid; grid-template-columns: max-content 1fr; gap: .12rem .9rem; font-size: .88rem; opacity: .88; margin: 0 0 1.4rem; }
  dl.meta dt { font-weight: 600; }
  pre { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: .84rem; background: rgba(127,127,127,.11); padding: .7rem .9rem; border-radius: 8px; margin: .35rem 0 .8rem; }
  details { margin: .5rem 0; border-left: 3px solid rgba(127,127,127,.35); padding-left: .7rem; }
  summary { cursor: pointer; font-weight: 600; font-size: .85rem; opacity: .8; }
  .turn { border-top: 1px solid rgba(127,127,127,.28); margin-top: 1.4rem; padding-top: .7rem; }
  .who { font-weight: 700; font-size: .78rem; text-transform: uppercase; opacity: .6; }
  .tools, .stat, .note { font-size: .82rem; opacity: .72; }
  .label { font-size: .78rem; font-weight: 700; opacity: .65; margin-top: .4rem; }
  @media (prefers-color-scheme: dark) {
    body { color: #eef1f6; background: #12161f; }
    pre { background: rgba(200,210,230,.12); }
  }
</style>
</head>
<body>
` + body.String() + `</body>
</html>
`
}

func compactRounds(parsed *ParsedSession) []*compactRound {
	// Reuse the Markdown grouping so HTML and Markdown compact exports always
	// describe the same rounds.
	rounds := []*compactRound{}
	var current *compactRound
	push := func() {
		if current != nil {
			rounds = append(rounds, current)
		}
	}
	for _, turn := range parsed.Turns {
		switch turn.Role {
		case "user":
			push()
			current = &compactRound{}
			if text := strings.TrimSpace(turn.Text); text != "" {
				current.user = append(current.user, text)
			}
			if ts := strings.TrimSpace(turn.Time); ts != "" {
				current.times = append(current.times, ts)
			}
		case "assistant":
			if current == nil {
				current = &compactRound{}
			}
			if text := strings.TrimSpace(turn.Text); text != "" {
				current.assistant = append(current.assistant, text)
			}
			if ts := strings.TrimSpace(turn.Time); ts != "" {
				current.times = append(current.times, ts)
			}
		case "tool":
			if current == nil {
				current = &compactRound{}
			}
			if turn.Tool != nil && strings.TrimSpace(turn.Tool.Name) != "" {
				current.tools = append(current.tools, turn.Tool.Name)
			}
		}
	}
	push()
	return rounds
}

/* ------------------------------------------------------------------ */
/* CSV export                                                          */
/* ------------------------------------------------------------------ */

func exportCSV(targets []exportTarget, outDir string) (*protocol.ExportItemResult, []protocol.ExportFailure) {
	dest := uniqueDestPath(outDir, csvName)
	failures := []protocol.ExportFailure{}
	file, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, []protocol.ExportFailure{{Src: dest, Error: err.Error()}}
	}
	// UTF-8 BOM keeps Excel on Windows from mangling Chinese text.
	if _, err := file.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
		_ = file.Close()
		_ = os.Remove(dest)
		return nil, []protocol.ExportFailure{{Src: dest, Error: err.Error()}}
	}
	writer := csv.NewWriter(file)
	header := []string{
		"agent", "device_label", "local", "recovered", "title", "project", "cwd", "model",
		"turns", "size", "created", "last_message", "last_activity", "mtime",
		"format", "relative_path", "path",
	}
	if err := writer.Write(header); err != nil {
		_ = file.Close()
		_ = os.Remove(dest)
		return nil, []protocol.ExportFailure{{Src: dest, Error: err.Error()}}
	}
	rows := 0
	for _, target := range targets {
		entry := target.entry
		lastMessage := "-"
		if entry.LastMessageMS > 0 {
			lastMessage = formatLocalMS(entry.LastMessageMS)
		}
		record := []string{
			canonicalAgent(entry.Agent),
			exportDeviceLabel(entry),
			strconv.FormatBool(entry.Local),
			strconv.FormatBool(entry.Recovered),
			entry.Title,
			entry.Project,
			entry.Cwd,
			entry.Model,
			strconv.Itoa(entry.Turns),
			strconv.FormatInt(entry.Size, 10),
			formatLocalMS(entry.effectiveCreatedMS()),
			lastMessage,
			formatLocalMS(entry.effectiveLastActivityMS()),
			formatLocalMS(entry.mtimeMS()),
			entry.Format,
			entry.RelativePath,
			target.src,
		}
		if err := writer.Write(record); err != nil {
			failures = append(failures, protocol.ExportFailure{Src: entry.RelativePath, Error: err.Error()})
			continue
		}
		rows++
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		failures = append(failures, protocol.ExportFailure{Src: dest, Error: err.Error()})
	}
	if err := file.Sync(); err != nil {
		failures = append(failures, protocol.ExportFailure{Src: dest, Error: err.Error()})
	}
	if err := file.Close(); err != nil {
		failures = append(failures, protocol.ExportFailure{Src: dest, Error: err.Error()})
	}
	if rows == 0 {
		_ = os.Remove(dest)
		return nil, failures
	}
	st, err := os.Stat(dest)
	if err != nil {
		return nil, append(failures, protocol.ExportFailure{Src: dest, Error: err.Error()})
	}
	item := &protocol.ExportItemResult{Dest: dest, Format: "csv", Bytes: st.Size()}
	return item, failures
}

/* ------------------------------------------------------------------ */
/* Manifest                                                            */
/* ------------------------------------------------------------------ */

type exportManifest struct {
	GeneratedAt   string                      `json:"generated_at"`
	Format        string                      `json:"format"`
	Granularity   string                      `json:"granularity,omitempty"`
	FilterSummary string                      `json:"filter_summary,omitempty"`
	OutDir        string                      `json:"out_dir"`
	Count         int                         `json:"count"`
	Items         []protocol.ExportItemResult `json:"items"`
	Failures      []protocol.ExportFailure    `json:"failures"`
}

// writeExportManifest archives any previous manifest under a timestamped name
// (never losing history) and then atomically writes the new one.
func writeExportManifest(outDir string, req protocol.ExportSessionsRequest, result *protocol.ExportSessionsResult) (string, string, error) {
	manifestPath := filepath.Join(outDir, manifestName)
	previous := ""
	if _, err := os.Lstat(manifestPath); err == nil {
		stamp := time.Now().Format("20060102-150405")
		if raw, readErr := os.ReadFile(manifestPath); readErr == nil {
			var prior exportManifest
			if json.Unmarshal(raw, &prior) == nil && strings.TrimSpace(prior.GeneratedAt) != "" {
				if parsed, parseErr := time.Parse(time.RFC3339, prior.GeneratedAt); parseErr == nil {
					stamp = parsed.Local().Format("20060102-150405")
				}
			}
		}
		archived := uniqueDestPath(outDir, "manifest-"+stamp+".json")
		if err := os.Rename(manifestPath, archived); err != nil {
			return "", "", fmt.Errorf("无法归档旧导出清单：%w", err)
		}
		previous = archived
	}
	items := result.Items
	if items == nil {
		items = []protocol.ExportItemResult{}
	}
	failures := result.Failures
	if failures == nil {
		failures = []protocol.ExportFailure{}
	}
	manifest := exportManifest{
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		Format:        result.Format,
		Granularity:   result.Granularity,
		FilterSummary: req.FilterSummary,
		OutDir:        result.OutDir,
		Count:         result.Count,
		Items:         items,
		Failures:      failures,
	}
	if err := config.WriteJSONAtomic(manifestPath, manifest, 0o644); err != nil {
		return "", "", fmt.Errorf("写入导出清单失败：%w", err)
	}
	return manifestPath, previous, nil
}
