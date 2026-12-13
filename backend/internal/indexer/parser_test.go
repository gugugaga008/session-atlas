package indexer

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"

	_ "modernc.org/sqlite"
)

func writeTemp(t *testing.T, dir, name, body string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatalf("write %s: %v", p, err)
	}
	return p
}

func joinJSONL(lines ...string) string { return strings.Join(lines, "\n") + "\n" }

func toolTurns(session *ParsedSession) []*ParsedTool {
	out := []*ParsedTool{}
	for _, turn := range session.Turns {
		if turn.Tool != nil {
			out = append(out, turn.Tool)
		}
	}
	return out
}

func assertNoRawJSON(t *testing.T, session *ParsedSession) {
	t.Helper()
	for _, turn := range session.Turns {
		text := strings.TrimSpace(turn.Text)
		if strings.HasPrefix(text, "{\"") && strings.Contains(text, "\":") {
			t.Fatalf("raw JSON leaked into a turn: %q", text)
		}
		if strings.Contains(text, "json.Marshal") {
			t.Fatalf("marshal output leaked into a turn: %q", text)
		}
	}
}

func TestParsePiSessionControlsToolsAndPreamble(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"session","version":3,"id":"s1","timestamp":"2026-01-01T00:00:00Z","cwd":"C:\\projects\\session-atlas"}`,
		`{"type":"model_change","id":"m1","provider":"p","modelId":"auto/deepseek-v4.1-flash"}`,
		`{"type":"thinking_level_change","id":"t1","thinkingLevel":"medium"}`,
		`{"type":"message","id":"u1","message":{"role":"user","content":[{"type":"text","text":"请检查构建脚本"}]}}`,
		`{"type":"message","id":"a1","message":{"role":"assistant","model":"auto/deepseek-v4.1-flash","content":[{"type":"thinking","thinking":"先读文件"},{"type":"text","text":"我来看一下。"},{"type":"toolCall","id":"call-1","name":"bash","arguments":{"command":"ls -la"}}]}}`,
		`{"type":"message","id":"r1","message":{"role":"toolResult","toolCallId":"call-1","toolName":"bash","isError":false,"content":[{"type":"text","text":"total 0"}]}}`,
		`{"type":"message","id":"s1","message":{"role":"system","sections":{"preamble":"你是本地归档助手"}}}`,
		`{"type":"compaction","id":"c1","summary":"压缩前的摘要不应成为正文"}`,
		`{"type":"session_info","id":"i1","name":"构建脚本排查"}`,
		`{"type":"label","id":"l1","label":"构建脚本排查"}`,
	)
	p := writeTemp(t, dir, "session.jsonl", body)
	parsed, err := parseSessionFile(p, "session.jsonl", "pi", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.Cwd != `C:\projects\session-atlas` {
		t.Errorf("cwd = %q", parsed.Cwd)
	}
	if parsed.Model != "auto/deepseek-v4.1-flash" {
		t.Errorf("model = %q", parsed.Model)
	}
	if parsed.ThinkingLevel != "medium" {
		t.Errorf("thinking level = %q", parsed.ThinkingLevel)
	}
	if parsed.SystemPrompt != "你是本地归档助手" {
		t.Errorf("system prompt = %q", parsed.SystemPrompt)
	}
	if parsed.Title != "构建脚本排查" {
		t.Errorf("title = %q", parsed.Title)
	}
	if parsed.UserTurns != 1 || parsed.AssistantTurns != 1 {
		t.Errorf("turns = %d/%d", parsed.UserTurns, parsed.AssistantTurns)
	}
	tools := toolTurns(parsed)
	if len(tools) != 1 {
		t.Fatalf("tools = %d", len(tools))
	}
	if tools[0].Output != "total 0" || !tools[0].HasOutput {
		t.Errorf("tool result not paired: %+v", tools[0])
	}
	if tools[0].Category != "bash" {
		t.Errorf("category = %q", tools[0].Category)
	}
	if !parsed.HasThinking || !parsed.HasTools {
		t.Errorf("flags: thinking=%v tools=%v", parsed.HasThinking, parsed.HasTools)
	}
	if parsed.Tokens == nil {
		t.Log("no token usage recorded (optional)")
	}
	assertNoRawJSON(t, parsed)
	for _, turn := range parsed.Turns {
		if strings.Contains(turn.Text, "压缩前的摘要") {
			t.Errorf("compaction control record leaked into a turn")
		}
	}
}

func TestParseClaudeSessionPairsToolResults(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"summary","summary":"修复筛选器"}`,
		`{"type":"progress","data":{"type":"hook_progress"}}`,
		`{"type":"user","cwd":"E:\\tools\\demo-app","message":{"role":"user","content":"改一下筛选器"}}`,
		`{"type":"assistant","cwd":"E:\\tools\\demo-app","message":{"role":"assistant","model":"claude-sonnet-4","content":[{"type":"thinking","thinking":"先读文件"},{"type":"text","text":"我先读一下。"},{"type":"tool_use","id":"tu-1","name":"Read","input":{"file_path":"E:\\tools\\demo-app\\src\\a.ts"}}]}}`,
		`{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu-1","content":[{"type":"text","text":"export const a = 1;"}],"is_error":false}]}}`,
		`{"type":"file-history-snapshot","snapshot":{}}`,
	)
	p := writeTemp(t, dir, "session.jsonl", body)
	parsed, err := parseSessionFile(p, "session.jsonl", "claude", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.Title != "修复筛选器" {
		t.Errorf("title = %q", parsed.Title)
	}
	if parsed.Cwd != `E:\tools\demo-app` {
		t.Errorf("cwd = %q", parsed.Cwd)
	}
	if parsed.UserTurns != 1 {
		t.Errorf("user turns = %d (tool_result-only rows must not count)", parsed.UserTurns)
	}
	tools := toolTurns(parsed)
	if len(tools) != 1 || tools[0].Category != "read" || tools[0].Output != "export const a = 1;" {
		t.Errorf("tool pairing failed: %+v", tools)
	}
	assertNoRawJSON(t, parsed)
}

func TestParseCodexIgnoresDuplicateEventMessages(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"timestamp":"2026-01-01T00:00:00Z","type":"session_meta","payload":{"id":"c1","cwd":"E:\\tools\\demo-app","cli_version":"1.2.3"}}`,
		`{"timestamp":"2026-01-01T00:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"改一下按钮"}}`,
		`{"timestamp":"2026-01-01T00:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"改一下按钮"}]}}`,
		`{"timestamp":"2026-01-01T00:00:02Z","type":"turn_context","payload":{"cwd":"E:\\tools\\demo-app","model":"gpt-5-codex"}}`,
		`{"timestamp":"2026-01-01T00:00:03Z","type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"需要先找按钮组件"}]}}`,
		`{"timestamp":"2026-01-01T00:00:04Z","type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"command\":[\"rg\",\"Button\"]}","call_id":"call-9"}}`,
		`{"timestamp":"2026-01-01T00:00:05Z","type":"response_item","payload":{"type":"function_call_output","call_id":"call-9","output":"src/Button.tsx"}}`,
		`{"timestamp":"2026-01-01T00:00:06Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"已经修改。"}]}}`,
		`{"timestamp":"2026-01-01T00:00:06Z","type":"event_msg","payload":{"type":"agent_message","message":"已经修改。"}}`,
	)
	p := writeTemp(t, dir, "rollout.jsonl", body)
	parsed, err := parseSessionFile(p, "2026/01/01/rollout.jsonl", "codex", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.Cwd != `E:\tools\demo-app` || parsed.Model != "gpt-5-codex" {
		t.Errorf("meta: cwd=%q model=%q", parsed.Cwd, parsed.Model)
	}
	if parsed.UserTurns != 1 {
		t.Errorf("user turns = %d (event_msg duplicate must not count)", parsed.UserTurns)
	}
	if parsed.AssistantTurns != 2 {
		t.Errorf("assistant turns = %d (reasoning + message)", parsed.AssistantTurns)
	}
	tools := toolTurns(parsed)
	if len(tools) != 1 || tools[0].Output != "src/Button.tsx" || tools[0].Category != "bash" {
		t.Errorf("tool pairing: %+v", tools)
	}
	if !parsed.HasThinking {
		t.Errorf("reasoning was not captured")
	}
	assertNoRawJSON(t, parsed)
}

func TestParseDSHZstdTranscript(t *testing.T) {
	dir := t.TempDir()
	lines := joinJSONL(
		`{"type":"session","version":4,"id":"session-1","createdAt":1793257400215,"cwd":"C:\\Users\\me\\.dsh\\demo"}`,
		`{"type":"request/context","data":{"provider":"deepseek-account","model":"deepseek-flash"}}`,
		`{"type":"system/message","data":{"turn":1,"step":1,"message":{"role":"system","content":[{"type":"text","text":"You are the archive assistant."}]}}}`,
		`{"type":"session/title","data":{"title":"值班报告"}}`,
		`{"type":"user/message","data":{"turn":1,"content":[{"type":"text","text":"整理今天的日报"}]}}`,
		`{"type":"user/message","data":{"turn":1,"content":[{"type":"text","text":"runtime context must not become a user bubble"}],"source":{"kind":"runtime-context"}}}`,
		`{"type":"assistant/message","data":{"turn":1,"step":1,"message":{"role":"assistant","content":[{"type":"reasoning","text":"先读取记录"},{"type":"text","text":"好的。"},{"type":"tool-call","id":"call-1","name":"duty_paths","arguments":"{}"}]}}}`,
		`{"type":"tool/call","data":{"turn":1,"step":1,"callId":"call-1","name":"duty_paths","arguments":"{}"}}`,
		`{"type":"tool/result","data":{"turn":1,"step":1,"message":{"role":"tool","toolCallId":"call-1","isError":false,"content":[{"type":"text","text":"{\"home\":\"demo\"}"}]}}}`,
		`{"type":"step/end","data":{"turn":1,"step":1}}`,
	)
	plain := filepath.Join(dir, "session.v4.jsonl.zstd")
	f, err := os.Create(plain)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	writer, err := zstd.NewWriter(f)
	if err != nil {
		t.Fatalf("zstd: %v", err)
	}
	if _, err := writer.Write([]byte(lines)); err != nil {
		t.Fatalf("write: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close writer: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close file: %v", err)
	}

	parsed, err := parseSessionFile(plain, "session-1/session.v4.jsonl.zstd", "deepseek-harness", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.Cwd != `C:\Users\me\.dsh\demo` || parsed.Model != "deepseek-flash" {
		t.Errorf("meta: cwd=%q model=%q", parsed.Cwd, parsed.Model)
	}
	if !strings.HasPrefix(parsed.SystemPrompt, "You are the archive assistant.") {
		t.Errorf("system prompt = %q", parsed.SystemPrompt)
	}
	if strings.Contains(parsed.SystemPrompt, "runtime context") && parsed.UserTurns != 1 {
		t.Errorf("runtime context leaked into a user bubble")
	}
	if parsed.Title != "值班报告" {
		t.Errorf("title = %q", parsed.Title)
	}
	if parsed.UserTurns != 1 {
		t.Errorf("user turns = %d (runtime-context must stay out)", parsed.UserTurns)
	}
	tools := toolTurns(parsed)
	if len(tools) != 1 {
		t.Fatalf("tools = %d (assistant tool-call and tool/call event must dedupe)", len(tools))
	}
	if tools[0].Output != `{"home":"demo"}` {
		t.Errorf("tool output = %q", tools[0].Output)
	}
	assertNoRawJSON(t, parsed)
}

func TestParseAntigravityTranscript(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-01-01T00:00:00Z","content":"<USER_REQUEST>做一个视频整理工具</USER_REQUEST>"}`,
		`{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-01-01T00:00:01Z","content":"我先列个计划。","thinking":"需要调研现有工具","tool_calls":[{"name":"run_command","args":{"command":"ls"}}]}`,
		`{"step_index":2,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-01-01T00:00:02Z","content":"Created At: 2026-01-01T00:00:02Z\nCompleted At: 2026-01-01T00:00:03Z\nfile-a.mp4\nfile-b.mp4"}`,
		`{"step_index":3,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-01-01T00:00:04Z","content":"计划如下：先抽帧，再合成大图。"}`,
	)
	p := writeTemp(t, dir, "transcript.jsonl", body)
	rel := "11111111-2222-3333-4444-555555555555/.system_generated/logs/transcript.jsonl"
	if !isAntigravityTranscriptPath(rel) {
		t.Fatalf("path detection failed")
	}
	parsed, err := parseSessionFile(p, rel, "antigravity", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.UserTurns != 1 || parsed.AssistantTurns != 2 {
		t.Errorf("turns = %d/%d", parsed.UserTurns, parsed.AssistantTurns)
	}
	tools := toolTurns(parsed)
	if len(tools) != 1 {
		t.Fatalf("tools = %d", len(tools))
	}
	if tools[0].Output != "file-a.mp4\nfile-b.mp4" {
		t.Errorf("tool output = %q", tools[0].Output)
	}
	if !parsed.HasThinking {
		t.Errorf("thinking missing")
	}
	for _, turn := range parsed.Turns {
		if turn.Role == "user" && strings.Contains(turn.Text, "<USER_REQUEST>") {
			t.Errorf("user request wrapper was not stripped")
		}
	}
	assertNoRawJSON(t, parsed)
}

func TestProjectNamePrefersRealCwdOverEncodedDirectory(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"session","id":"s","timestamp":"2026-01-01T00:00:00Z","cwd":"C:\\projects\\session-atlas"}`,
		`{"type":"message","message":{"role":"user","content":"你好"}}`,
	)
	p := writeTemp(t, dir, "s.jsonl", body)
	meta := extractSessionMeta(p, "--C--projects-session-atlas--/s.jsonl", 1024, "pi-sessions", "pi", newSessionTitleIndex())
	if meta.Project != "session-atlas" {
		t.Errorf("project = %q", meta.Project)
	}
	if strings.Contains(meta.Project, "--") {
		t.Errorf("encoded directory leaked into project: %q", meta.Project)
	}
	if meta.Turns != 1 {
		t.Errorf("turns = %d", meta.Turns)
	}
	if meta.Format != "jsonl" {
		t.Errorf("format = %q", meta.Format)
	}
}

func TestProjectFallbackDecodesEncodedDirectory(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(`{"type":"message","message":{"role":"user","content":"无 cwd 的旧会话"}}`)
	p := writeTemp(t, dir, "s.jsonl", body)
	meta := extractSessionMeta(p, "--C--projects-session-atlas--/s.jsonl", 1024, "pi-sessions", "pi", newSessionTitleIndex())
	if meta.Project != "session-atlas" {
		t.Errorf("project = %q", meta.Project)
	}
	if strings.Contains(meta.Project, "--") {
		t.Errorf("encoded directory leaked into project: %q", meta.Project)
	}
}

func TestAntigravityTitleStoreIsReadOnlyAndMerged(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, antigravityTitleDBName)
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(dbPath)+"?mode=rwc")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if _, err := db.Exec(`CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT)`); err != nil {
		t.Fatalf("create table: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO conversation_summaries (conversation_id, title) VALUES (?, ?)`, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "只读标题"); err != nil {
		t.Fatalf("insert: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	titles := readAntigravityTitles(dbPath)
	if titles["aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"] != "只读标题" {
		t.Fatalf("titles = %#v", titles)
	}

	brainDir := filepath.Join(dir, "brain")
	writeTemp(t, brainDir, "11111111-2222-3333-4444-555555555555/task.md", "# 视频整理工具\n\n正文")
	merged := loadSessionTitles([]string{brainDir, filepath.Join(dir, "conversations")})
	if merged.lookup("11111111-2222-3333-4444-555555555555") != "视频整理工具" {
		t.Errorf("brain title missing")
	}
	if merged.lookup("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee") != "只读标题" {
		t.Errorf("sqlite title missing")
	}
}

func TestAuxiliaryAndNoiseFiles(t *testing.T) {
	defaults := listFilter{}
	aux := fileIndexEntry{Auxiliary: true, Turns: 3}
	if defaults.matches(aux) {
		t.Errorf("auxiliary files must be hidden by default")
	}
	allowed := listFilter{includeAux: true}
	if !allowed.matches(aux) {
		t.Errorf("auxiliary files must appear with include_aux")
	}
	for _, name := range []string{"conversation.db-shm", "conversation.db-wal", "x.pid", "a.lock", ".DS_Store", "._conversation.jsonl", "Thumbs.db", "desktop.ini"} {
		if !isNoiseFileName(name) {
			t.Errorf("%s should be hard-skipped noise", name)
		}
	}
	for _, name := range []string{"conversation.db", "annotation.pbtxt", "cover.png"} {
		if isNoiseFileName(name) {
			t.Errorf("%s should remain visible through include_aux, not hard-skipped", name)
		}
		if !isAuxiliaryFile(name) {
			t.Errorf("%s should be marked auxiliary", name)
		}
	}
}

func TestForbiddenRawJSONNeverBecomesTurnText(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"mystery_extension","payload":{"unknown":true},"content":"这里有一段可读说明"}`,
		`{"type":"another_control","data":{"x":1}}`,
	)
	p := writeTemp(t, dir, "unknown.jsonl", body)
	parsed, err := parseSessionFile(p, "unknown.jsonl", "pi", parseReadLimit, maxParsedTurns)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if parsed.SkippedRecords < 0 {
		t.Fatalf("unexpected")
	}
	assertNoRawJSON(t, parsed)
}

func TestAntigravityBrainConversationGrouping(t *testing.T) {
	convo := "11111111-2222-3333-4444-555555555555"
	agent := "antigravity"
	// Exactly one session row per conversation: the canonical transcript.
	session := convo + "/.system_generated/logs/transcript.jsonl"
	if isAuxiliaryFile(session) {
		t.Errorf("canonical transcript must not be auxiliary")
	}
	if isAntigravityBrainCompanion(session, agent) {
		t.Errorf("canonical transcript is the session, not a companion")
	}
	// Everything else inside the brain conversation directory is companion
	// material of that same conversation (mirrors, chunks, per-message JSON,
	// step outputs, media, planning artifacts, user notes, sidecars).
	companions := []string{
		convo + "/.system_generated/logs/transcript_full.jsonl",
		convo + "/.system_generated/logs/chunks/transcript/00000001.jsonl",
		convo + "/.system_generated/logs/chunks/transcript_full/00000002.jsonl",
		convo + "/.system_generated/logs/media/step_1_media_0.jpg",
		convo + "/.system_generated/messages/337e4661-59da-424e-833b-6e008f35485f.json",
		convo + "/.system_generated/messages/read.json",
		convo + "/.system_generated/steps/100/output.txt",
		convo + "/task.md",
		convo + "/implementation_plan.md",
		convo + "/walkthrough.md",
		convo + "/串口引脚图解.md",
		convo + "/串口引脚图解.md.metadata.json",
		convo + "/videoscan-2026-12-01.jsonl",
		convo + "/board_real_photo.jpg",
	}
	// extractSessionMeta combines the path-only rule with the agent-scoped
	// brain companion rule; both must agree these files never list as sessions.
	effectiveAux := func(rel string) bool {
		return isAuxiliaryFile(rel) || isAntigravityBrainCompanion(rel, agent)
	}
	for _, rel := range companions {
		if !isAntigravityBrainCompanion(rel, agent) {
			t.Errorf("%s should be brain companion material", rel)
		}
		if !effectiveAux(rel) {
			t.Errorf("%s must be auxiliary (hidden from the default list)", rel)
		}
	}
	// Flat conversations/<uuid>.db is not a brain companion (own auxiliary rule).
	if isAntigravityBrainCompanion("33333333-4444-5555-6666-777777777777.db", agent) {
		t.Errorf("flat .db is not a brain companion")
	}
	// Other agents never hit the brain rules, even with UUID-shaped dirs.
	if isAntigravityBrainCompanion(convo+"/session.jsonl", "pi") {
		t.Errorf("pi sessions must never be marked brain companions")
	}
	if isAntigravityBrainCompanion(convo+"/session.jsonl", "claude") {
		t.Errorf("claude sessions must never be marked brain companions")
	}
}

func TestDecodeProjectSegmentWindowsAndMacOS(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{"windows plain", "C--projects-session-atlas", "session-atlas"},
		{"windows wrapped", "--E--tools-foo--", "foo"},
		{"mac users projects", "-Users-alice-projects-my-app", "my-app"},
		{"mac users underscore", "-Users-alice-_demo-session-atlas", "_demo-session-atlas"},
		{"mac home workspace", "home-bob-workspaces-demo", "demo"},
		{"mac documents", "-Users-carol-Documents-notes", "notes"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := decodeProjectSegment(tc.in); got != tc.want {
				t.Errorf("decodeProjectSegment(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}
