package indexer

// Per-agent transcript parsers. Each one understands the JSONL record shapes
// documented by AgentsView (internal/parser/{pi,claude,codex,antigravity,
// antigravity_brain_transcript,deepseek_harness}.go) and feeds the shared
// parseContext, which guarantees: control records never become conversation
// turns, tool calls are paired with their results, and no raw JSON line is
// ever shown to the reader.

import (
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"
)

/* ------------------------------------------------------------------ */
/* Pi                                                                  */
/* ------------------------------------------------------------------ */

func (c *parseContext) parsePiRecord(rec map[string]json.RawMessage) {
	ts := stringField(rec, "timestamp", "time")
	if cwd := stringField(rec, "cwd"); cwd != "" && c.session.Cwd == "" {
		c.session.Cwd = cwd
	}
	kind := strings.ToLower(stringField(rec, "type"))
	switch kind {
	case "session":
		if cwd := stringField(rec, "cwd"); cwd != "" {
			c.session.Cwd = cwd
		}
		c.setTitle(firstString(rec, "title", "name"))
		return
	case "model_change":
		if model := stringField(rec, "modelId", "model", "model_id"); model != "" {
			c.session.Model = model
		}
		return
	case "thinking_level_change":
		if level := stringField(rec, "thinkingLevel", "level", "thinking_level"); level != "" {
			c.session.ThinkingLevel = level
		}
		return
	case "session_info":
		c.setTitle(firstString(rec, "name", "title"))
		return
	case "label", "custom":
		c.setTitle(firstString(rec, "label", "name", "title"))
		return
	case "compaction", "branch_summary":
		// Control/compaction metadata: explicitly not part of the transcript.
		c.skipped++
		return
	case "title":
		c.setTitle(stringField(rec, "title"))
		return
	}

	msg := nestedObject(rec, "message")
	if msg == nil {
		// Some older Pi builds put role/content at the record top level.
		switch strings.ToLower(firstString(rec, "role")) {
		case "user", "human", "assistant", "model", "toolresult", "tool_result", "tool", "system", "developer":
			msg = rec
		}
	}
	if msg == nil {
		if kind != "" {
			c.skipped++
		}
		return
	}
	role := strings.ToLower(firstString(msg, "role"))
	switch role {
	case "user", "human":
		text := piUserText(msg)
		c.addUserMessage(text, firstNonEmpty(ts, stringField(msg, "timestamp")))
	case "assistant", "model":
		c.parsePiAssistant(msg, ts)
	case "toolresult", "tool_result", "tool":
		c.parsePiToolResult(msg, ts)
	case "system", "developer":
		// Pi stores the assembled prompt in sections.preamble when present;
		// it belongs in the collapsed system-prompt strip, never in a bubble.
		if preamble := piSystemPreamble(msg); preamble != "" {
			c.addSystem(preamble)
		} else {
			c.addSystem(contentPlainText(msg["content"]))
		}
	default:
		c.skipped++
	}
	if kind == "message" || kind == "" {
		return
	}
	c.skipped++
}

func piUserText(msg map[string]json.RawMessage) string {
	blocks := parseContentBlocks(msg["content"])
	var parts []string
	for _, block := range blocks {
		switch block.Type {
		case "text", "input_text", "":
			if block.Text != "" {
				parts = append(parts, block.Text)
			}
		}
	}
	if len(parts) == 0 {
		return contentPlainText(msg["content"])
	}
	return strings.Join(parts, "\n")
}

func piSystemPreamble(msg map[string]json.RawMessage) string {
	sections := nestedObject(msg, "sections")
	if sections == nil {
		return ""
	}
	return firstString(sections, "preamble", "system", "developer")
}

func (c *parseContext) parsePiAssistant(msg map[string]json.RawMessage, ts string) {
	blocks := parseContentBlocks(msg["content"])
	var textParts, thinkingParts []string
	var tools []ParsedTool
	for _, block := range blocks {
		switch strings.ToLower(block.Type) {
		case "text", "input_text", "output_text", "":
			if block.Text != "" {
				textParts = append(textParts, block.Text)
			}
		case "thinking", "reasoning":
			if block.Thinking != "" {
				thinkingParts = append(thinkingParts, block.Thinking)
			}
		case "toolcall", "tool_call", "tool_use", "function_call":
			if block.Name != "" {
				tools = append(tools, ParsedTool{ID: block.ID, Name: block.Name, Input: block.Input})
			}
		}
	}
	if thinking := strings.TrimSpace(firstString(msg, "thinking", "reasoning")); thinking != "" {
		thinkingParts = append(thinkingParts, thinking)
	}
	model := firstString(msg, "model", "modelId")
	c.addAssistant(strings.Join(textParts, "\n\n"), strings.Join(thinkingParts, "\n\n"), ts, model, tools)
	piUsage(c, msg)
}

func piUsage(c *parseContext, msg map[string]json.RawMessage) {
	usage := nestedObject(msg, "usage")
	if usage == nil {
		return
	}
	input, hasInput := intField(usage, "input", "input_tokens", "prompt_tokens")
	output, hasOutput := intField(usage, "output", "output_tokens", "completion_tokens")
	cacheRead, hasCacheRead := intField(usage, "cacheRead", "cache_read", "cache_read_input_tokens")
	if cache := nestedObject(usage, "cache"); cache != nil {
		if v, ok := intField(cache, "read"); ok {
			cacheRead, hasCacheRead = v, true
		}
	}
	cacheWrite, hasCacheWrite := intField(usage, "cacheWrite", "cacheCreation", "cache_creation_input_tokens")
	if cache := nestedObject(usage, "cache"); cache != nil {
		if v, ok := intField(cache, "write", "creation"); ok {
			cacheWrite, hasCacheWrite = v, true
		}
	}
	known := hasInput || hasOutput || hasCacheRead || hasCacheWrite
	c.addUsage(input, output, cacheRead, cacheWrite, known)
}

func (c *parseContext) parsePiToolResult(msg map[string]json.RawMessage, ts string) {
	id := firstString(msg, "toolCallId", "tool_call_id", "toolUseId", "tool_use_id", "id")
	name := firstString(msg, "toolName", "tool_name", "name")
	output := toolResultText(msg["content"])
	isError := boolField(msg, "isError", "is_error", "error")
	if output == "" {
		output = firstString(msg, "output", "result", "errorMessage")
	}
	c.attachToolResult(id, name, output, isError, ts)
}

func toolResultText(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	blocks := parseContentBlocks(raw)
	if len(blocks) == 0 {
		return contentPlainText(raw)
	}
	parts := make([]string, 0, len(blocks))
	for _, block := range blocks {
		text := block.Text
		if text == "" {
			text = block.Output
		}
		if text != "" {
			parts = append(parts, text)
		}
	}
	return strings.Join(parts, "\n")
}

/* ------------------------------------------------------------------ */
/* Claude Code                                                         */
/* ------------------------------------------------------------------ */

func (c *parseContext) parseClaudeRecord(rec map[string]json.RawMessage) {
	ts := firstNonEmpty(stringField(rec, "timestamp"), stringField(rec, "time"))
	if cwd := stringField(rec, "cwd"); cwd != "" {
		c.session.Cwd = cwd
	}
	typ := strings.ToLower(stringField(rec, "type"))
	switch typ {
	case "summary":
		c.setTitle(firstString(rec, "summary", "title", "name"))
		return
	case "progress", "file-history-snapshot", "queue-operation", "system":
		if typ == "system" && strings.EqualFold(stringField(rec, "subtype"), "compact_boundary") {
			c.setTitle(firstString(rec, "summary", "content"))
			return
		}
		if typ == "system" {
			text := firstNonEmpty(contentPlainText(rec["content"]), contentPlainText(nestedField(rec, "message", "content")))
			if text != "" {
				c.addSystem(text)
			} else {
				c.skipped++
			}
		}
		return
	case "user", "assistant", "human":
	default:
		if typ != "" {
			c.skipped++
		}
		return
	}

	msg := nestedObject(rec, "message")
	if msg == nil {
		msg = rec
	}
	role := strings.ToLower(firstString(msg, "role"))
	if role == "human" {
		role = "user"
	}
	if role == "" {
		role = typ
	}
	model := firstString(msg, "model")
	if role == "assistant" {
		c.parseClaudeAssistant(msg, model, ts)
	} else {
		meta := role == "system" || role == "developer" ||
			boolField(rec, "isMeta") || boolField(rec, "isCompactSummary") || boolField(msg, "isMeta")
		c.parseClaudeUser(msg, ts, meta)
	}
	claudeUsage(c, msg)
}

func (c *parseContext) parseClaudeUser(msg map[string]json.RawMessage, ts string, meta bool) {
	blocks := parseContentBlocks(msg["content"])
	var textParts []string
	for _, block := range blocks {
		switch strings.ToLower(block.Type) {
		case "text", "input_text", "":
			if block.Text != "" {
				textParts = append(textParts, block.Text)
			}
		case "tool_result", "tool-result":
			output := block.Text
			if output == "" {
				output = block.Output
			}
			c.attachToolResult(block.ToolUseID, "", output, block.IsError, ts)
		case "tool_use", "tool_call":
			c.addTool(&ParsedTool{ID: block.ID, Name: block.Name, Input: block.Input}, ts)
		}
	}
	text := strings.Join(textParts, "\n\n")
	if meta {
		c.addSystem(text)
		return
	}
	c.addUserMessage(text, ts)
}

func (c *parseContext) parseClaudeAssistant(msg map[string]json.RawMessage, model, ts string) {
	blocks := parseContentBlocks(msg["content"])
	var textParts, thinkingParts []string
	var tools []ParsedTool
	for _, block := range blocks {
		switch strings.ToLower(block.Type) {
		case "text", "output_text", "":
			if block.Text != "" {
				textParts = append(textParts, block.Text)
			}
		case "thinking", "reasoning":
			if block.Thinking != "" {
				thinkingParts = append(thinkingParts, block.Thinking)
			}
		case "tool_use", "tool_call", "function_call":
			if block.Name != "" {
				tools = append(tools, ParsedTool{ID: block.ID, Name: block.Name, Input: block.Input})
			}
		}
	}
	if thinking := strings.TrimSpace(firstString(msg, "thinking", "reasoning")); thinking != "" {
		thinkingParts = append(thinkingParts, thinking)
	}
	c.addAssistant(strings.Join(textParts, "\n\n"), strings.Join(thinkingParts, "\n\n"), ts, model, tools)
}

func claudeUsage(c *parseContext, msg map[string]json.RawMessage) {
	usage := nestedObject(msg, "usage")
	if usage == nil {
		return
	}
	input, hasInput := intField(usage, "input_tokens", "input")
	output, hasOutput := intField(usage, "output_tokens", "output")
	cacheRead, hasRead := intField(usage, "cache_read_input_tokens", "cacheRead")
	cacheWrite, hasWrite := intField(usage, "cache_creation_input_tokens", "cacheWrite")
	c.addUsage(input, output, cacheRead, cacheWrite, hasInput || hasOutput || hasRead || hasWrite)
}

/* ------------------------------------------------------------------ */
/* Codex                                                               */
/* ------------------------------------------------------------------ */

func (c *parseContext) parseCodexRecord(rec map[string]json.RawMessage) {
	typ := strings.ToLower(stringField(rec, "type"))
	payload := nestedObject(rec, "payload")
	if payload == nil {
		return
	}
	ts := stringField(rec, "timestamp", "time")
	switch typ {
	case "session_meta":
		if cwd := stringField(payload, "cwd"); cwd != "" {
			c.session.Cwd = cwd
		}
		if title := stringField(payload, "title"); title != "" {
			c.setTitle(title)
		}
		return
	case "turn_context":
		if cwd := stringField(payload, "cwd"); cwd != "" {
			c.session.Cwd = cwd
		}
		if model := stringField(payload, "model"); model != "" {
			c.session.Model = model
		}
		return
	case "response_item":
		c.parseCodexResponseItem(payload, ts)
		return
	case "event_msg":
		// Codex logs the same user/assistant message in both response_item
		// and event_msg; response_item is the canonical transcript, so only
		// token counters are taken from event_msg to avoid duplicates.
		if strings.EqualFold(stringField(payload, "type"), "token_count") {
			codexTokenCount(c, payload)
		}
		return
	case "compacted":
		c.skipped++
		return
	default:
		if typ != "" {
			c.skipped++
		}
	}
}

func (c *parseContext) parseCodexResponseItem(payload map[string]json.RawMessage, ts string) {
	switch strings.ToLower(stringField(payload, "type")) {
	case "message":
		role := strings.ToLower(stringField(payload, "role"))
		text := contentPlainText(payload["content"])
		switch role {
		case "user":
			c.addUserMessage(text, ts)
		case "assistant":
			c.addAssistant(text, "", ts, "", nil)
		case "developer", "system":
			c.addSystem(text)
		}
	case "reasoning":
		thinking := codexReasoningText(payload)
		if thinking != "" {
			c.addAssistant("", thinking, ts, "", nil)
		}
	case "function_call", "custom_tool_call":
		name := firstString(payload, "name")
		input := firstNonEmpty(stringField(payload, "arguments"), stringField(payload, "input"))
		if input == "" {
			input = rawStringOrJSON(payload["arguments"])
		}
		c.addTool(&ParsedTool{ID: firstString(payload, "call_id", "id"), Name: name, Input: input}, ts)
	case "function_call_output", "custom_tool_call_output":
		c.attachToolResult(firstString(payload, "call_id", "id"), "", firstNonEmpty(stringField(payload, "output"), contentPlainText(payload["output"])), false, ts)
	case "web_search_call":
		c.addTool(&ParsedTool{ID: firstString(payload, "id"), Name: "web_search"}, ts)
	default:
		c.skipped++
	}
}

func codexReasoningText(payload map[string]json.RawMessage) string {
	for _, key := range []string{"summary", "content"} {
		raw := payload[key]
		if len(raw) == 0 {
			continue
		}
		blocks := parseContentBlocks(raw)
		var parts []string
		for _, block := range blocks {
			if block.Text != "" {
				parts = append(parts, block.Text)
			}
		}
		if text := strings.TrimSpace(strings.Join(parts, "\n\n")); text != "" {
			return text
		}
	}
	return ""
}

func codexTokenCount(c *parseContext, payload map[string]json.RawMessage) {
	info := nestedObject(payload, "info")
	if info == nil {
		return
	}
	usage := nestedObject(info, "total_token_usage")
	if usage == nil {
		usage = nestedObject(info, "last_token_usage")
	}
	if usage == nil {
		return
	}
	input, hasInput := intField(usage, "input_tokens", "input")
	output, hasOutput := intField(usage, "output_tokens", "output")
	cached, hasCached := intField(usage, "cached_input_tokens", "cache_read_input_tokens")
	c.addUsage(input, output, cached, 0, hasInput || hasOutput || hasCached)
}

/* ------------------------------------------------------------------ */
/* DSH (DeepSeek Harness)                                              */
/* ------------------------------------------------------------------ */

func (c *parseContext) parseDSHRecord(rec map[string]json.RawMessage) {
	typ := strings.ToLower(stringField(rec, "type"))
	ts := dshTimestamp(rec)
	data := nestedObject(rec, "data")
	if data == nil {
		data = rec
	}
	switch typ {
	case "session":
		if cwd := stringField(data, "cwd"); cwd != "" {
			c.session.Cwd = cwd
		}
		if title := stringField(data, "title"); title != "" {
			c.setTitle(title)
		}
	case "session/title":
		c.setTitle(stringField(data, "title"))
	case "request/context", "request/header":
		model := stringField(data, "model")
		if model == "" {
			if header := nestedObject(data, "header"); header != nil {
				if config := nestedObject(header, "config"); config != nil {
					model = stringField(config, "model")
				}
			}
		}
		if model != "" {
			c.session.Model = model
		}
	case "system/message", "user/message":
		msg := data
		isSystem := typ == "system/message" || dshSystemSource(data)
		if nested := nestedObject(data, "message"); nested != nil {
			msg = nested
			isSystem = isSystem || dshSystemSource(msg)
		}
		text := contentPlainText(msg["content"])
		if isSystem {
			c.addSystem(text)
			return
		}
		c.addUserMessage(text, ts)
	case "assistant/message":
		msg := nestedObject(data, "message")
		if msg == nil {
			return
		}
		c.parseDSHAssistant(msg, ts)
	case "tool/call":
		c.addTool(&ParsedTool{
			ID:    firstString(data, "callId", "call_id", "id"),
			Name:  firstString(data, "name", "toolName"),
			Input: rawStringOrJSON(data["arguments"]),
		}, ts)
	case "tool/result":
		msg := nestedObject(data, "message")
		if msg == nil {
			msg = data
		}
		id := firstString(msg, "toolCallId", "tool_call_id")
		if id == "" {
			id = firstString(data, "toolCallId", "tool_call_id")
		}
		source := nestedObject(msg, "source")
		if id == "" && source != nil {
			id = firstString(source, "callId", "call_id")
		}
		c.attachToolResult(id, "", contentPlainText(msg["content"]), boolField(msg, "isError", "is_error"), ts)
	case "step/start", "step/end", "turn/start", "turn/end", "assistant/attempt",
		"agent/inbox/spliced", "approval/policy", "permission/preset", "sandbox/mode",
		"llm/retry", "llm/retry-started", "session-log-deepseek/delivery-accepted":
		// Deliberate control events; the delivered prompt also appears as its
		// own user/message, so these never add conversation content.
		c.skipped++
	default:
		if typ != "" {
			c.skipped++
		}
	}
}

func dshSystemSource(msg map[string]json.RawMessage) bool {
	source := nestedObject(msg, "source")
	for _, kind := range []string{firstString(msg, "role"), firstString(msg, "source"), firstString(source, "kind"), firstString(source, "form")} {
		switch strings.ReplaceAll(strings.ToLower(kind), "_", "-") {
		case "runtime-context", "system-prompt", "system-reminder", "system", "developer":
			return true
		}
	}
	return false
}

func dshTimestamp(rec map[string]json.RawMessage) string {
	var millis int64
	if json.Unmarshal(rec["time"], &millis) == nil && millis > 0 {
		return ""
	}
	return stringField(rec, "timestamp")
}

func (c *parseContext) parseDSHAssistant(msg map[string]json.RawMessage, ts string) {
	blocks := parseContentBlocks(msg["content"])
	var textParts, thinkingParts []string
	var tools []ParsedTool
	for _, block := range blocks {
		switch strings.ToLower(block.Type) {
		case "text", "output_text", "":
			if block.Text != "" {
				textParts = append(textParts, block.Text)
			}
		case "reasoning", "thinking":
			if block.Thinking != "" {
				thinkingParts = append(thinkingParts, block.Thinking)
			}
		case "tool-call", "tool_call", "toolcall", "tool_use":
			if block.Name != "" {
				tools = append(tools, ParsedTool{ID: block.ID, Name: block.Name, Input: block.Input})
			}
		}
	}
	model := stringField(msg, "model")
	c.addAssistant(strings.Join(textParts, "\n\n"), strings.Join(thinkingParts, "\n\n"), ts, model, tools)
}

/* ------------------------------------------------------------------ */
/* Antigravity brain transcript                                        */
/* ------------------------------------------------------------------ */

func (c *parseContext) parseAntigravityRecord(rec map[string]json.RawMessage) {
	ts := stringField(rec, "created_at", "timestamp")
	source := strings.ToUpper(stringField(rec, "source"))
	stepType := strings.ToUpper(stringField(rec, "type"))
	content := stringField(rec, "content")
	thinking := stringField(rec, "thinking")
	stepIndex := stringField(rec, "step_index")

	if c.workspaceSource < activeWorkspace {
		c.considerWorkspace(stringField(rec, "workspace_path", "workspacePath", "workspace_root", "workspace"), activeWorkspace)
		c.considerWorkspace(stringField(rec, "cwd", "Cwd", "working_directory", "workingDirectory", "command_working_directory"), commandDirectory)
	}
	toolCalls := c.antigravityToolCalls(rec["tool_calls"])
	for i := range toolCalls {
		if toolCalls[i].ID == "" {
			toolCalls[i].ID = "agy-" + stepIndex + "-" + itoa(i)
		}
	}

	switch source {
	case "USER_EXPLICIT":
		before, request, after := antigravityRequest(content)
		leading, user, trailing := splitUserContext(request)
		c.addAntigravityContext(before)
		c.addAntigravityContext(leading)
		c.addUser(user, ts)
		c.addAntigravityContext(trailing)
		c.addAntigravityContext(after)
	case "MODEL":
		if stepType == "PLANNER_RESPONSE" {
			c.addAssistant(content, thinking, ts, "", toolCalls)
			return
		}
		// Non-planner MODEL steps are tool results or runtime notifications,
		// never assistant prose. Register any calls without their runtime text
		// or thinking, and let attachToolResult synthesize a tool for orphaned
		// results, extra output chunks, and asynchronous notifications.
		c.addAssistant("", "", ts, "", toolCalls)
		if output := strings.TrimSpace(stripAntigravityTiming(content)); output != "" {
			// Only the command header is runtime metadata. Output may contain
			// examples of workspace labels copied from arbitrary files.
			if c.workspaceSource < commandDirectory {
				if header, _, ok := strings.Cut(output, "Command output:"); ok || strings.HasPrefix(header, "Command Working Directory:") {
					c.readWorkspaceLines(header)
				}
			}
			c.attachToolResult("", "", output, false, ts)
		} else if len(toolCalls) == 0 {
			c.skipped++
		}
	case "SYSTEM":
		c.readWorkspaceLines(content)
		content = stripAntigravityMetadata(content, "ADDITIONAL_METADATA", "USER_SETTINGS_CHANGE")
		content = strings.ReplaceAll(content, "<SYSTEM_MESSAGE>", "")
		content = strings.ReplaceAll(content, "</SYSTEM_MESSAGE>", "")
		c.addSystem(content)
		c.addAssistant("", "", ts, "", toolCalls)
	default:
		if content == "" && len(toolCalls) == 0 {
			c.skipped++
			return
		}
		// Unrecognized producers may carry runtime metadata, not replies.
		c.addAntigravityContext(content)
		c.addAssistant("", "", ts, "", toolCalls)
	}
}

func (c *parseContext) antigravityToolCalls(raw json.RawMessage) []ParsedTool {
	if len(raw) == 0 {
		return nil
	}
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil {
		return nil
	}
	tools := make([]ParsedTool, 0, len(items))
	for _, item := range items {
		var call struct {
			Name      string
			Tool      string
			Args      any
			Arguments any
		}
		if json.Unmarshal(item, &call) != nil {
			continue
		}
		name := firstNonEmpty(call.Name, call.Tool)
		if name == "" {
			continue
		}
		args := call.Args
		if args == nil {
			args = call.Arguments
		}
		input, plain := args.(string)
		if !plain && args != nil {
			encoded, _ := json.MarshalIndent(args, "", "  ")
			input = string(encoded)
		}
		if c.workspaceSource < toolWorkingDirectory {
			fields, _ := args.(map[string]any)
			if plain {
				_ = json.Unmarshal([]byte(input), &fields)
			}
			c.readToolWorkspace(name, fields)
		}
		tools = append(tools, ParsedTool{Name: name, Input: input})
	}
	return tools
}

func antigravityRequest(text string) (before, user, after string) {
	text = strings.TrimSpace(text)
	content := text
	// Preserve the runtime blocks surrounding explicit request wrappers.
	for {
		stripped := false
		for _, tag := range []string{"ADDITIONAL_METADATA", "USER_SETTINGS_CHANGE", "SYSTEM_MESSAGE", "user_information", "USER_INFORMATION"} {
			if _, rest, ok := antigravityOuterBlock(content, tag); ok {
				content = strings.TrimSpace(rest)
				stripped = true
				break
			}
		}
		if !stripped {
			break
		}
	}
	for _, tag := range []string{"USER_REQUEST", "USER_INPUT"} {
		if inner, rest, ok := antigravityOuterBlock(content, tag); ok {
			return text[:len(text)-len(content)], strings.TrimSpace(inner), rest
		}
	}
	return text[:len(text)-len(content)], content, ""
}

// antigravityOuterBlock recognizes a tag only at the start of content. Match
// nested copies so literal tag examples inside a request survive extraction.
// If literal opening tags leave a request unbalanced, accept a closing tag
// followed only by complete runtime metadata. Incomplete blocks otherwise
// extend to the end of the record.
func antigravityOuterBlock(content, tag string) (inner, rest string, ok bool) {
	open, closeTag := "<"+tag+">", "</"+tag+">"
	if !strings.HasPrefix(content, open) {
		return "", content, false
	}
	for offset, depth := len(open), 1; offset < len(content); {
		next := strings.IndexByte(content[offset:], '<')
		if next < 0 {
			break
		}
		offset += next
		switch {
		case strings.HasPrefix(content[offset:], open):
			depth++
			offset += len(open)
		case strings.HasPrefix(content[offset:], closeTag):
			depth--
			if depth == 0 {
				return content[len(open):offset], content[offset+len(closeTag):], true
			}
			offset += len(closeTag)
		default:
			offset++
		}
	}
	if tag == "USER_REQUEST" || tag == "USER_INPUT" {
		if end := antigravityUnbalancedRequestEnd(content[len(open):], closeTag); end >= 0 {
			end += len(open)
			return content[len(open):end], content[end+len(closeTag):], true
		}
	}
	return content[len(open):], "", true
}

// antigravityUnbalancedRequestEnd finds the last request close followed only by
// whitespace and complete runtime blocks. Scan backwards once, remembering
// whether the suffix after the nearest closing tag of each metadata type is
// valid. Each opening tag can then use its first matching close in constant
// time, even when many candidate request closes share a long metadata suffix.
func antigravityUnbalancedRequestEnd(content, closeTag string) int {
	metadata := [...]struct {
		open, close   string
		trailingValid bool
	}{
		{open: "<ADDITIONAL_METADATA>", close: "</ADDITIONAL_METADATA>"},
		{open: "<USER_SETTINGS_CHANGE>", close: "</USER_SETTINGS_CHANGE>"},
		{open: "<SYSTEM_MESSAGE>", close: "</SYSTEM_MESSAGE>"},
	}
	suffixValid := true
	for end := len(content); end > 0; {
		if content[end-1] == '>' {
			if suffixValid && strings.HasSuffix(content[:end], closeTag) {
				return end - len(closeTag)
			}
			for i := range metadata {
				if strings.HasSuffix(content[:end], metadata[i].close) {
					metadata[i].trailingValid = suffixValid
				}
			}
		}
		r, size := utf8.DecodeLastRuneInString(content[:end])
		end -= size
		if r == '<' {
			suffixValid = false
			for _, block := range metadata {
				if strings.HasPrefix(content[end:], block.open) {
					suffixValid = block.trailingValid
					break
				}
			}
		} else {
			suffixValid = suffixValid && unicode.IsSpace(r)
		}
	}
	return -1
}

// Runtime envelopes can accompany a user request or arrive on their own. Drop
// their contents as well as their tags, including incomplete trailing blocks.
func stripAntigravityMetadata(content string, tags ...string) string {
	for _, tag := range tags {
		open, closeTag := "<"+tag+">", "</"+tag+">"
		for {
			start := strings.Index(content, open)
			if start < 0 {
				break
			}
			rest := content[start+len(open):]
			end := strings.Index(rest, closeTag)
			if end < 0 {
				content = content[:start]
				break
			}
			content = content[:start] + rest[end+len(closeTag):]
		}
	}
	return content
}

/* ------------------------------------------------------------------ */
/* Small JSON helpers                                                  */
/* ------------------------------------------------------------------ */

func intField(m map[string]json.RawMessage, keys ...string) (int64, bool) {
	for _, key := range keys {
		raw, ok := m[key]
		if !ok {
			continue
		}
		var n int64
		if json.Unmarshal(raw, &n) == nil {
			return n, true
		}
		var f float64
		if json.Unmarshal(raw, &f) == nil {
			return int64(f), true
		}
	}
	return 0, false
}

func boolField(m map[string]json.RawMessage, keys ...string) bool {
	for _, key := range keys {
		raw, ok := m[key]
		if !ok {
			continue
		}
		var b bool
		if json.Unmarshal(raw, &b) == nil {
			return b
		}
	}
	return false
}

func nestedField(m map[string]json.RawMessage, object, field string) json.RawMessage {
	nested := nestedObject(m, object)
	if nested == nil {
		return nil
	}
	return nested[field]
}

func nestedObject(m map[string]json.RawMessage, key string) map[string]json.RawMessage {
	raw, ok := m[key]
	if !ok || len(raw) == 0 {
		return nil
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) == nil {
		return obj
	}
	return nil
}

func stringField(m map[string]json.RawMessage, keys ...string) string {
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
