package indexer

// Normalized, read-only session parser shared by the metadata index and the
// preview API. One transcript read (bounded when requested) produces both
// lightweight metadata (title/project/model/turns/flags) and the structured turns the UI
// renders, so the two views can never disagree and no raw JSON line is ever
// surfaced as conversation text.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"strings"
	"unicode/utf8"

	"github.com/klauspost/compress/zstd"
)

const (
	// parseReadLimit bounds a single bounded metadata parse when requested.
	parseReadLimit = 4 << 20
	// fullParseReadLimit is a generous safety cap for non-streaming formats (64 MiB).
	fullParseReadLimit = 64 << 20
	// maxParsedTurns caps the normalized turns when bounded parsing is requested.
	maxParsedTurns = 400
	// unlimitedTurns disables the turn cap for full indexing and full preview.
	unlimitedTurns = -1
	// maxFieldRunes bounds one text/thinking/tool field.
	maxFieldRunes = 64 * 1024
	// maxSystemRunes bounds the collected system prompt.
	maxSystemRunes = 64 * 1024
	// maxParseTimestamp bounds a timestamp string kept for display.
	maxParseTimestamp = 64
	zstdDecoderMemory = 128 << 20
	zstdDecoderWindow = 64 << 20
)

// ParsedTool is one normalized tool invocation with its optional result.
type ParsedTool struct {
	ID        string
	Name      string
	Category  string
	Input     string
	Output    string
	IsError   bool
	HasOutput bool
}

// ParsedTurn is one normalized conversation row.
type ParsedTurn struct {
	Role     string // user | assistant | system | tool | note
	Time     string
	Text     string
	Thinking string
	Tool     *ParsedTool
}

// TokenSummary aggregates token usage when the transcript records it.
type TokenSummary struct {
	Input      int64 `json:"input,omitempty"`
	Output     int64 `json:"output,omitempty"`
	CacheRead  int64 `json:"cache_read,omitempty"`
	CacheWrite int64 `json:"cache_write,omitempty"`
}

// ParsedSession is the normalized result of one transcript read.
type ParsedSession struct {
	// Collected while parsing, avoiding another read/decompression for activity.
	timestamps     *timestampAccumulator
	Format         string
	Model          string
	Cwd            string
	ThinkingLevel  string
	Title          string
	FirstUserText  string
	SystemPrompt   string
	Turns          []ParsedTurn
	UserTurns      int
	AssistantTurns int
	HasTools       bool
	HasThinking    bool
	Tokens         *TokenSummary
	Note           string
	Truncated      bool
	SkippedRecords int
}

// sessionMeta is the lightweight index row produced from a parsed session.
type sessionMeta struct {
	Title        string
	Project      string
	Model        string
	Cwd          string
	Turns        int
	HasToolCalls bool
	HasThinking  bool
	Format       string
	Auxiliary    bool
}

// clipText truncates by runes so a clipped preview never contains a broken
// UTF-8 sequence or a half emoji.
func clipText(s string) string {
	if len(s) <= maxFieldRunes {
		return s
	}
	runes := []rune(s)
	if len(runes) > maxFieldRunes/2 {
		runes = runes[:maxFieldRunes/2]
	}
	return string(runes) + "…"
}

func clipRunes(s string, limit int) string {
	if limit <= 0 {
		return ""
	}
	count := 0
	for i := range s {
		if count == limit {
			return s[:i]
		}
		count++
	}
	return s
}

// FormatOf reports the normalized file format used by the protocol.
func FormatOf(rel string) string {
	lower := strings.ToLower(rel)
	switch {
	case strings.HasSuffix(lower, ".jsonl.zstd"), strings.HasSuffix(lower, ".jsonl.zst"),
		strings.HasSuffix(lower, ".jsonl"), strings.HasSuffix(lower, ".ndjson"):
		return "jsonl"
	case strings.HasSuffix(lower, ".json"):
		return "json"
	case strings.HasSuffix(lower, ".md"), strings.HasSuffix(lower, ".markdown"), strings.HasSuffix(lower, ".mdx"):
		return "markdown"
	case strings.HasSuffix(lower, ".txt"), strings.HasSuffix(lower, ".log"), strings.HasSuffix(lower, ".text"):
		return "text"
	default:
		return "binary"
	}
}

func isZstdFile(rel string) bool {
	lower := strings.ToLower(rel)
	return strings.HasSuffix(lower, ".jsonl.zstd") || strings.HasSuffix(lower, ".jsonl.zst") || strings.HasSuffix(lower, ".zstd") || strings.HasSuffix(lower, ".zst")
}

// parseSessionFileFull reads and parses the entire transcript without the
// 512 KiB / 300-turn hard truncation. JSONL files (including .jsonl.zstd) are
// streamed line by line; non-JSONL formats are bounded only by fullParseReadLimit.
func parseSessionFileFull(p, rel, agent string) (*ParsedSession, error) {
	return parseSessionFileFullWithContext(context.Background(), p, rel, agent)
}

func parseSessionFileFullWithContext(ctx context.Context, p, rel, agent string) (*ParsedSession, error) {
	format := FormatOf(rel)
	if format == "binary" {
		return &ParsedSession{Format: format}, nil
	}
	if format == "jsonl" {
		f, openErr := os.Open(p)
		if openErr != nil {
			return nil, openErr
		}
		defer f.Close()
		var reader io.Reader = &indexReader{ctx: ctx, reader: f}
		if isZstdFile(rel) {
			decoder, derr := zstd.NewReader(reader,
				zstd.WithDecoderConcurrency(1),
				zstd.WithDecoderLowmem(true),
				zstd.WithDecoderMaxMemory(zstdDecoderMemory),
				zstd.WithDecoderMaxWindow(zstdDecoderWindow),
			)
			if derr != nil {
				return nil, derr
			}
			defer decoder.Close()
			reader = decoder
		}
		ctx := newParseContext(agent, rel, unlimitedTurns)
		ctx.session.Format = format
		if err := ctx.parseJSONLReader(reader); err != nil {
			return nil, err
		}
		if ctx.skipped > 0 && ctx.session.Note == "" {
			ctx.session.Note = "已跳过 " + itoa(ctx.skipped) + " 条非对话控制记录（会话/模型切换/思考等级等元数据）。"
		}
		return ctx.session, nil
	}
	data, truncated, err := readSessionBytesWithContext(ctx, p, rel, fullParseReadLimit)
	if err != nil {
		return nil, err
	}
	session := parseSessionData(data, format, agent, rel, unlimitedTurns)
	session.Truncated = truncated || session.Truncated
	return session, nil
}

// parseSessionFile reads at most limit bytes of one transcript (decompressing
// zstd-wrapped DSH sessions) and returns the normalized conversation.
// The source file is only ever opened read-only.
func parseSessionFile(p, rel, agent string, limit int64, maxTurns int) (*ParsedSession, error) {
	format := FormatOf(rel)
	if format == "binary" {
		return &ParsedSession{Format: format}, nil
	}
	data, truncated, err := readSessionBytes(p, rel, limit)
	if err != nil {
		return nil, err
	}
	session := parseSessionData(data, format, agent, rel, maxTurns)
	session.Truncated = truncated || session.Truncated
	return session, nil
}

// readSessionBytes reads at most limit bytes, transparently decompressing the
// zstd container DSH uses for its v4 transcripts. Raw previews therefore show
// readable JSONL rather than compressed bytes.
func readSessionBytes(p, rel string, limit int64) (data []byte, truncated bool, err error) {
	return readSessionBytesWithContext(context.Background(), p, rel, limit)
}

func readSessionBytesWithContext(ctx context.Context, p, rel string, limit int64) (data []byte, truncated bool, err error) {
	f, openErr := os.Open(p)
	if openErr != nil {
		return nil, false, openErr
	}
	defer f.Close()
	var reader io.Reader = &indexReader{ctx: ctx, reader: f}
	if info, statErr := f.Stat(); statErr == nil && limit > 0 {
		truncated = info.Size() > limit
	}
	if isZstdFile(rel) {
		decoder, derr := zstd.NewReader(reader,
			zstd.WithDecoderConcurrency(1),
			zstd.WithDecoderLowmem(true),
			zstd.WithDecoderMaxMemory(zstdDecoderMemory),
			zstd.WithDecoderMaxWindow(zstdDecoderWindow),
		)
		if derr != nil {
			return nil, false, derr
		}
		defer decoder.Close()
		reader = decoder
		// The compressed size says nothing useful about the decoded body.
		truncated = false
	}
	if limit > 0 {
		data, err = io.ReadAll(io.LimitReader(reader, limit))
		if err != nil {
			return nil, false, err
		}
		if int64(len(data)) >= limit {
			truncated = true
		}
	} else {
		data, err = io.ReadAll(reader)
		if err != nil {
			return nil, false, err
		}
	}
	return data, truncated, nil
}

func parseSessionData(data []byte, format, agent, rel string, maxTurns int) *ParsedSession {
	ctx := newParseContext(agent, rel, maxTurns)
	ctx.session.Format = format
	switch format {
	case "jsonl":
		ctx.parseJSONL(data)
	case "json":
		scanJSONDocument(data, ctx.session.timestamps)
		ctx.parseJSON(data)
	case "markdown", "text":
		ctx.session.Turns = parseMarkdownTurns(data, maxTurns)
		ctx.countMarkdownTurns()
	default:
		ctx.session.Format = "binary"
	}
	if ctx.skipped > 0 && ctx.session.Note == "" {
		ctx.session.Note = "已跳过 " + itoa(ctx.skipped) + " 条非对话控制记录（会话/模型切换/思考等级等元数据）。"
	}
	return ctx.session
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

type parseContext struct {
	session       *ParsedSession
	agent         string
	rel           string
	maxTurns      int
	toolByID      map[string]*ParsedTool
	pendingTools  []*ParsedTool
	system        strings.Builder
	systemRunes   int
	skipped       int
	firstUserSeen bool
	sawUsage      bool
	tokens        TokenSummary
	lastModel     string
}

func newParseContext(agent, rel string, maxTurns int) *parseContext {
	if maxTurns == 0 {
		maxTurns = maxParsedTurns
	}
	return &parseContext{
		session:  &ParsedSession{Turns: []ParsedTurn{}, timestamps: newTimestampAccumulator()},
		agent:    strings.ToLower(strings.TrimSpace(agent)),
		rel:      rel,
		maxTurns: maxTurns,
		toolByID: make(map[string]*ParsedTool),
	}
}

func (c *parseContext) atTurnLimit() bool {
	return c.maxTurns > 0 && len(c.session.Turns) >= c.maxTurns
}

func (c *parseContext) appendTurn(turn ParsedTurn) {
	if c.atTurnLimit() {
		c.session.Truncated = true
		return
	}
	switch turn.Role {
	case "user":
		c.session.UserTurns++
	case "assistant":
		c.session.AssistantTurns++
	}
	c.session.Turns = append(c.session.Turns, turn)
}

func (c *parseContext) addUser(text, ts string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	if !c.firstUserSeen {
		c.firstUserSeen = true
		c.session.FirstUserText = sanitizeShortText(text, maxTitleRunes)
	}
	c.appendTurn(ParsedTurn{Role: "user", Time: cleanTimestamp(ts), Text: clipText(text)})
}

func (c *parseContext) addAssistant(text, thinking, ts, model string, tools []ParsedTool) {
	text = strings.TrimSpace(text)
	thinking = strings.TrimSpace(thinking)
	if model != "" {
		c.session.Model = model
	}
	if thinking != "" {
		c.session.HasThinking = true
	}
	if text == "" && thinking == "" && len(tools) == 0 {
		return
	}
	if text != "" || thinking != "" {
		c.appendTurn(ParsedTurn{
			Role:     "assistant",
			Time:     cleanTimestamp(ts),
			Text:     clipText(text),
			Thinking: clipText(thinking),
		})
	}
	for i := range tools {
		tool := tools[i]
		c.addTool(&tool, ts)
	}
}

func (c *parseContext) addTool(tool *ParsedTool, ts string) {
	if tool == nil || strings.TrimSpace(tool.Name) == "" {
		return
	}
	if tool.ID != "" {
		if existing, ok := c.toolByID[tool.ID]; ok {
			// A transcript can log the same call in both the message envelope
			// and a dedicated event (DSH); keep the first, richer copy.
			if existing.Input == "" && tool.Input != "" {
				existing.Input = tool.Input
			}
			return
		}
	}
	tool.Name = clipRunes(tool.Name, 120)
	tool.Category = NormalizeToolCategory(tool.Name)
	tool.Input = clipText(tool.Input)
	c.session.HasTools = true
	c.appendTurn(ParsedTurn{Role: "tool", Time: cleanTimestamp(ts), Tool: tool})
	if tool.ID != "" {
		c.toolByID[tool.ID] = tool
	}
	// Synthetic results are already complete and must never enter the queue.
	if !tool.HasOutput {
		c.pendingTools = append(c.pendingTools, tool)
	}
}

// attachToolResult pairs a result with its call. Unknown ids fall back to the
// oldest pending call (Antigravity transcripts carry no call ids at all).
func (c *parseContext) attachToolResult(id, name, output string, isError bool, ts string) {
	output = strings.TrimSpace(output)
	tool := c.toolByID[id]
	if tool == nil {
		for len(c.pendingTools) > 0 {
			candidate := c.pendingTools[0]
			c.pendingTools[0] = nil
			c.pendingTools = c.pendingTools[1:]
			// Consume each entry once, including calls completed out of order
			// by ID, so fallback matching costs O(1) amortized per result.
			if !candidate.HasOutput {
				tool = candidate
				break
			}
		}
	}
	if tool == nil {
		c.addTool(&ParsedTool{ID: id, Name: firstNonEmpty(name, "tool"), Output: clipText(output), IsError: isError, HasOutput: true}, ts)
		return
	}
	tool.Output = clipText(output)
	tool.IsError = isError
	tool.HasOutput = true
	if name != "" && (tool.Name == "" || tool.Name == "tool") {
		tool.Name = clipRunes(name, 120)
		tool.Category = NormalizeToolCategory(tool.Name)
	}
}

func (c *parseContext) addSystem(text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	if c.system.Len() > 0 {
		c.system.WriteString("\n\n")
		c.systemRunes += 2
	}
	remaining := maxSystemRunes - c.systemRunes
	if remaining <= 0 {
		return
	}
	part := clipRunes(text, remaining)
	c.system.WriteString(part)
	c.systemRunes += utf8.RuneCountInString(part)
}

func (c *parseContext) addNote(text string) {
	text = strings.TrimSpace(text)
	if text == "" || c.atTurnLimit() {
		return
	}
	c.session.Turns = append(c.session.Turns, ParsedTurn{Role: "note", Text: clipText(text)})
}

func (c *parseContext) setTitle(title string) {
	title = sanitizeShortText(title, maxTitleRunes)
	if title == "" {
		return
	}
	if c.session.Title == "" {
		c.session.Title = title
	}
}

func (c *parseContext) addUsage(input, output, cacheRead, cacheWrite int64, known bool) {
	if !known {
		return
	}
	c.sawUsage = true
	c.tokens.Input += input
	c.tokens.Output += output
	c.tokens.CacheRead += cacheRead
	c.tokens.CacheWrite += cacheWrite
}

func (c *parseContext) finish() {
	c.session.SystemPrompt = strings.TrimSpace(c.system.String())
	if c.sawUsage {
		summary := c.tokens
		c.session.Tokens = &summary
	}
}

func (c *parseContext) parseJSONL(data []byte) {
	c.parseJSONLReader(bytes.NewReader(data))
}

func (c *parseContext) parseJSONLReader(r io.Reader) error {
	reader := bufio.NewReaderSize(r, 64*1024)
	for {
		lineBytes, err := reader.ReadBytes('\n')
		if len(lineBytes) > 0 {
			observeJSONLine(lineBytes, c.session.timestamps)
			line := strings.TrimSpace(string(lineBytes))
			if line != "" && (line[0] == '{' || line[0] == '[') {
				var rec map[string]json.RawMessage
				if json.Unmarshal([]byte(line), &rec) != nil || rec == nil {
					c.skipped++
				} else {
					c.dispatchRecord(rec)
					if c.atTurnLimit() {
						c.session.Truncated = true
						break
					}
				}
			}
		}
		if err != nil {
			if err != io.EOF {
				return err
			}
			break
		}
	}
	c.finish()
	return nil
}

func (c *parseContext) parseJSON(data []byte) {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		c.finish()
		return
	}
	var list []map[string]json.RawMessage
	if trimmed[0] == '[' && json.Unmarshal(trimmed, &list) == nil {
		for _, rec := range list {
			c.dispatchRecord(rec)
			if c.atTurnLimit() {
				c.session.Truncated = true
				break
			}
		}
		c.finish()
		return
	}
	var rec map[string]json.RawMessage
	if json.Unmarshal(trimmed, &rec) == nil && rec != nil {
		// Some exporters wrap the transcript in a messages/conversation array.
		for _, key := range []string{"messages", "conversation", "turns", "items"} {
			var nested []map[string]json.RawMessage
			if raw, ok := rec[key]; ok && json.Unmarshal(raw, &nested) == nil && len(nested) > 0 {
				if cwd := stringField(rec, "cwd", "project", "projectDir"); cwd != "" && c.session.Cwd == "" {
					c.session.Cwd = cwd
				}
				for _, item := range nested {
					c.dispatchRecord(item)
					if c.atTurnLimit() {
						c.session.Truncated = true
						break
					}
				}
				c.finish()
				return
			}
		}
		c.dispatchRecord(rec)
		c.finish()
		return
	}
	// Not structured JSON: keep it out of the transcript entirely.
	c.session.Note = "JSON 结构无法识别，已保留原始片段供排查。"
	c.finish()
}

func (c *parseContext) dispatchRecord(rec map[string]json.RawMessage) {
	if rec == nil {
		c.skipped++
		return
	}
	switch c.agent {
	case "pi", "pi-agent":
		c.parsePiRecord(rec)
		return
	case "claude":
		c.parseClaudeRecord(rec)
		return
	case "codex":
		c.parseCodexRecord(rec)
		return
	case "deepseek-harness", "dsh", "deepseek":
		c.parseDSHRecord(rec)
		return
	case "antigravity":
		c.parseAntigravityRecord(rec)
		return
	}
	// Unknown/absent agent: detect the record family from its shape.
	switch {
	case rec["payload"] != nil:
		c.parseCodexRecord(rec)
	case rec["step_index"] != nil || (rec["source"] != nil && rec["tool_calls"] != nil):
		c.parseAntigravityRecord(rec)
	case nestedObject(rec, "message") != nil && rec["type"] != nil:
		c.parsePiRecord(rec)
		c.parseClaudeRecord(rec)
	default:
		c.parseGenericRecord(rec)
	}
}

func (c *parseContext) parseGenericRecord(rec map[string]json.RawMessage) {
	role := strings.ToLower(stringField(rec, "role", "type"))
	msg := nestedObject(rec, "message")
	if msg != nil && role == "" {
		role = strings.ToLower(stringField(msg, "role"))
	}
	content := rec["content"]
	if msg != nil && content == nil {
		content = msg["content"]
	}
	text := contentPlainText(content)
	thinking := ""
	if msg != nil {
		thinking = strings.TrimSpace(stringField(msg, "thinking", "reasoning"))
	}
	switch role {
	case "user", "human":
		c.addUser(text, stringField(rec, "timestamp", "time"))
	case "assistant", "ai", "model":
		c.addAssistant(text, thinking, stringField(rec, "timestamp", "time"), stringField(rec, "model"), nil)
	case "system":
		c.addSystem(text)
	case "tool":
		c.addTool(&ParsedTool{
			ID: stringField(rec, "tool_call_id", "toolUseId"), Name: firstNonEmpty(stringField(rec, "tool_name", "name"), "tool"),
			Input: contentPlainText(rec["tool_input"]), Output: text,
		}, stringField(rec, "timestamp", "time"))
	default:
		// A control record with no readable conversation payload is a
		// diagnostic, never a raw-JSON text turn.
		c.skipped++
	}
}

func cleanTimestamp(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	raw = strings.ReplaceAll(raw, "\x00", "")
	if utf8.RuneCountInString(raw) > maxParseTimestamp {
		raw = clipRunes(raw, maxParseTimestamp)
	}
	return raw
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func contentPlainText(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	blocks := parseContentBlocks(raw)
	var parts []string
	for _, block := range blocks {
		text := firstNonEmpty(block.Text, block.Output)
		if text != "" {
			parts = append(parts, text)
		}
	}
	return strings.Join(parts, "\n")
}

type contentBlock struct {
	Type      string
	Text      string
	Thinking  string
	ID        string
	Name      string
	Input     string
	Output    string
	IsError   bool
	ToolUseID string
}

// parseContentBlocks decodes the common content shapes: a plain string, an
// array of typed blocks, or an object with a text field. Unknown blocks are
// kept as text only when they carry a text field.
func parseContentBlocks(raw json.RawMessage) []contentBlock {
	if len(raw) == 0 {
		return nil
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		if s == "" {
			return nil
		}
		return []contentBlock{{Type: "text", Text: s}}
	}
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) == nil {
		blocks := make([]contentBlock, 0, len(items))
		for _, item := range items {
			var obj map[string]json.RawMessage
			if json.Unmarshal(item, &obj) != nil || obj == nil {
				var plain string
				if json.Unmarshal(item, &plain) == nil && plain != "" {
					blocks = append(blocks, contentBlock{Type: "text", Text: plain})
				}
				continue
			}
			block := contentBlock{
				Type:      strings.ToLower(stringField(obj, "type")),
				Text:      firstString(obj, "text", "content", "output"),
				Thinking:  firstString(obj, "thinking", "reasoning", "text"),
				ID:        firstString(obj, "id", "tool_use_id", "toolCallId", "call_id"),
				Name:      firstString(obj, "name", "tool_name", "toolName"),
				ToolUseID: firstString(obj, "tool_use_id", "toolUseId"),
			}
			if input, ok := obj["input"]; ok {
				block.Input = prettyJSON(input)
			} else if args, ok := obj["arguments"]; ok {
				block.Input = rawStringOrJSON(args)
			} else if args, ok := obj["args"]; ok {
				block.Input = rawStringOrJSON(args)
			}
			if output, ok := obj["output"]; ok {
				block.Output = rawStringOrJSON(output)
			}
			if block.Text == "" && block.Output == "" {
				// Claude's tool_result carries its text inside a nested content
				// array rather than in a text field of its own.
				if nested, ok := obj["content"]; ok {
					block.Text = toolResultText(nested)
				}
			}
			var isError bool
			if json.Unmarshal(obj["is_error"], &isError) == nil && isError {
				block.IsError = true
			}
			if json.Unmarshal(obj["isError"], &isError) == nil && isError {
				block.IsError = true
			}
			blocks = append(blocks, block)
		}
		return blocks
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) == nil && obj != nil {
		if text := firstString(obj, "text", "content", "output"); text != "" {
			return []contentBlock{{Type: "text", Text: text}}
		}
	}
	return nil
}

func (c *parseContext) countMarkdownTurns() {
	for _, turn := range c.session.Turns {
		switch turn.Role {
		case "user":
			c.session.UserTurns++
			if c.session.FirstUserText == "" {
				c.session.FirstUserText = sanitizeShortText(turn.Text, maxTitleRunes)
			}
		case "assistant":
			c.session.AssistantTurns++
		}
	}
}

// NormalizeToolCategory maps a tool name onto the categories the preview UI
// uses for icons: read | edit | write | bash | search | other.
func NormalizeToolCategory(name string) string {
	n := strings.ToLower(strings.TrimSpace(name))
	switch {
	case n == "":
		return "other"
	case containsAny(n, "read", "view", "cat_file", "open_file", "notebookread", "file_read"):
		return "read"
	case containsAny(n, "multiedit", "edit", "patch", "replace", "apply_patch", "str_replace"):
		return "edit"
	case containsAny(n, "write", "create_file", "notebookwrite"):
		return "write"
	case containsAny(n, "bash", "shell", "exec", "terminal", "command", "run", "process"):
		return "bash"
	case containsAny(n, "search", "grep", "glob", "find", "locate", "web_search", "webfetch", "web_fetch"):
		return "search"
	default:
		return "other"
	}
}

func containsAny(s string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(s, needle) {
			return true
		}
	}
	return false
}

func firstString(m map[string]json.RawMessage, keys ...string) string {
	for _, key := range keys {
		raw, ok := m[key]
		if !ok {
			continue
		}
		var s string
		if json.Unmarshal(raw, &s) == nil && strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

// rawStringOrJSON returns a string field verbatim, or a compact JSON rendering
// for structured arguments. It never escapes the value into a quoted blob.
func rawStringOrJSON(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var v any
	if json.Unmarshal(raw, &v) == nil {
		if b, err := json.MarshalIndent(v, "", "  "); err == nil {
			return string(b)
		}
	}
	return ""
}

func prettyJSON(raw json.RawMessage) string {
	return rawStringOrJSON(raw)
}

// firstUserText digs the first human-readable prompt out of the common JSONL
// shapes, used only for metadata fallbacks.
func firstUserText(m map[string]json.RawMessage) string {
	if text := contentPlainText(m["content"]); text != "" {
		return text
	}
	if msg := nestedObject(m, "message"); msg != nil {
		if text := contentPlainText(msg["content"]); text != "" {
			return text
		}
	}
	if payload := nestedObject(m, "payload"); payload != nil {
		if text := contentPlainText(payload["content"]); text != "" {
			return text
		}
		if text := firstString(payload, "text", "message"); text != "" {
			return text
		}
	}
	return ""
}

// parseMarkdownTurns splits a Markdown file into note/body turns.
func parseMarkdownTurns(data []byte, maxTurns int) []ParsedTurn {
	text := string(data)
	if maxTurns == 0 {
		maxTurns = maxParsedTurns
	}
	atLimit := func(n int) bool {
		return maxTurns > 0 && n >= maxTurns
	}
	turns := []ParsedTurn{}
	current := strings.Builder{}
	flush := func() {
		body := strings.TrimSpace(current.String())
		current.Reset()
		if body != "" && !atLimit(len(turns)) {
			turns = append(turns, ParsedTurn{Role: "text", Text: clipText(body)})
		}
	}
	for _, line := range strings.Split(text, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			flush()
			if !atLimit(len(turns)) {
				turns = append(turns, ParsedTurn{Role: "note", Text: clipRunes(strings.TrimLeft(trimmed, "# "), maxTitleRunes)})
			}
			continue
		}
		if trimmed == "" {
			current.WriteString("\n")
			continue
		}
		current.WriteString(line)
		current.WriteString("\n")
	}
	flush()
	return turns
}

func looksBinary(data []byte) bool {
	sample := data
	if len(sample) > 4096 {
		sample = sample[:4096]
	}
	control := 0
	for _, b := range sample {
		if b == 0 {
			return true
		}
		if b < 0x09 {
			control++
		}
	}
	return control*4 > len(sample)
}

// isAntigravityTranscriptPath reports whether rel points at a brain transcript.
func isAntigravityTranscriptPath(rel string) bool {
	slash := strings.ReplaceAll(rel, "\\", "/")
	parts := strings.Split(slash, "/")
	if len(parts) < 4 {
		return false
	}
	name := strings.ToLower(parts[len(parts)-1])
	// Only the canonical transcript is a session. transcript_full.jsonl and
	// the chunks/ snapshots duplicate the exact same turns; they are indexed
	// as auxiliary material instead of showing up as extra conversations.
	if name != "transcript.jsonl" {
		return false
	}
	return parts[len(parts)-2] == "logs" && parts[len(parts)-3] == ".system_generated"
}

func antigravityConversationID(rel string) string {
	slash := strings.ReplaceAll(rel, "\\", "/")
	parts := strings.Split(slash, "/")
	for i, part := range parts {
		if part == ".system_generated" && i > 0 {
			return parts[i-1]
		}
	}
	return ""
}

// stripAntigravityTiming removes the timestamp preamble Antigravity writes
// ahead of tool output.
func stripAntigravityTiming(content string) string {
	lines := strings.Split(content, "\n")
	for len(lines) > 0 {
		line := strings.TrimSpace(lines[0])
		if strings.HasPrefix(line, "Created At: ") || strings.HasPrefix(line, "Completed At: ") {
			lines = lines[1:]
			continue
		}
		break
	}
	return strings.Join(lines, "\n")
}
