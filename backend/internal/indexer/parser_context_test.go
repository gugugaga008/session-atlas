package indexer

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestCodexInjectedUserMessages(t *testing.T) {
	for _, envelope := range []string{
		"# AGENTS.md instructions for /repo\n\n<INSTRUCTIONS>Follow local rules</INSTRUCTIONS>",
		"# AGENTS.md instructions for /repo\nUnwrapped rules",
		"<INSTRUCTIONS>Use <INSTRUCTIONS>nested</INSTRUCTIONS> rules</INSTRUCTIONS>",
		"<environment_context>\n<cwd>/repo</cwd>\n</environment_context>",
		"<environment_context>truncated",
		"<permissions instructions>Read only</permissions instructions>",
		"<collaboration_mode>Default</collaboration_mode>",
		"<user_instructions>Preferences</user_instructions>",
		"<skill><name>review</name></skill>",
	} {
		t.Run(strings.Split(envelope, "\n")[0], func(t *testing.T) {
			record := fmt.Sprintf(`{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":%q}]}}`, envelope)
			parsed := parseSessionData([]byte(record), "jsonl", "codex", "rollout.jsonl", unlimitedTurns)
			if parsed.UserTurns != 0 || len(parsed.Turns) != 0 || parsed.FirstUserText != "" || parsed.SystemPrompt != envelope {
				t.Fatalf("injected record became a request or lost context: %+v", parsed)
			}
		})
	}
}

func TestMixedUserMessagesAndTitle(t *testing.T) {
	for _, tc := range []struct {
		agent, body, wantSystem string
	}{
		{"codex", joinJSONL(
			`{"type":"session_meta","payload":{"title":"# AGENTS.md instructions for /repo"}}`,
			`{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for /repo\n<INSTRUCTIONS>rules</INSTRUCTIONS>"},{"type":"input_text","text":"<environment_context>cwd</environment_context>"},{"type":"input_text","text":"Fix tests"},{"type":"input_text","text":"<skill>tools</skill>"}]}}`,
			`{"type":"response_item","payload":{"type":"message","role":"user","content":"Next request"}}`,
		), "# AGENTS.md instructions for /repo\n<INSTRUCTIONS>rules</INSTRUCTIONS>\n<environment_context>cwd</environment_context>\n\n<skill>tools</skill>"},
		{"claude", joinJSONL(
			`{"type":"summary","summary":"<system-reminder>truncated title"}`,
			`{"type":"user","isMeta":true,"message":{"role":"user","content":"injected skill instructions"}}`,
			`{"type":"user","message":{"role":"user","content":"<system-reminder>boot</system-reminder>"}}`,
			`{"type":"user","message":{"role":"user","content":"<command-message>test</command-message>\n<command-name>/test</command-name><command-args>all</command-args>"}}`,
			`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"<system-reminder>first</system-reminder>"},{"type":"text","text":"Fix tests"},{"type":"text","text":"<system-reminder>last</system-reminder>"}]}}`,
		), "injected skill instructions\n\n<system-reminder>boot</system-reminder>\n\n<command-message>test</command-message>\n<command-name>/test</command-name><command-args>all</command-args>\n\n<system-reminder>first</system-reminder>\n\n<system-reminder>last</system-reminder>"},
		{"pi", joinJSONL(
			`{"type":"message","message":{"role":"user","content":"<skill name=\"testing\" location=\"/tools\">run tests</skill>\n\nFix tests<runtime_context>clock</runtime_context>"}}`,
		), `<skill name="testing" location="/tools">run tests</skill>` + "\n\n<runtime_context>clock</runtime_context>"},
		{"dsh", joinJSONL(
			`{"type":"user/message","data":{"source":{"kind":"runtime-context"},"message":{"role":"user","content":"environment"}}}`,
			`{"type":"user/message","data":{"content":"<system_prompt>setup</system_prompt>Fix tests\n<runtime-context>clock</runtime-context>"}}`,
		), "environment\n\n<system_prompt>setup</system_prompt>\n\n<runtime-context>clock</runtime-context>"},
		{"antigravity", joinJSONL(
			`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<SYSTEM_MESSAGE>rules</SYSTEM_MESSAGE><USER_REQUEST><system-reminder>inner</system-reminder>Fix tests</USER_REQUEST><ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>"}`,
		), "<SYSTEM_MESSAGE>rules</SYSTEM_MESSAGE>\n\n<system-reminder>inner</system-reminder>\n\n<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>"},
	} {
		t.Run(tc.agent, func(t *testing.T) {
			p := writeTemp(t, t.TempDir(), "session.jsonl", tc.body)
			meta, parsed := extractSessionMetaFull(p, "session.jsonl", int64(len(tc.body)), "src", tc.agent, nil)
			if parsed == nil || len(parsed.Turns) == 0 || parsed.Turns[0].Text != "Fix tests" || parsed.Turns[0].Role != "user" || parsed.FirstUserText != "Fix tests" || meta.Title != "Fix tests" {
				t.Fatalf("request/title: %+v, %+v", meta, parsed)
			}
			if parsed.SystemPrompt != tc.wantSystem {
				t.Fatalf("system = %q, want %q", parsed.SystemPrompt, tc.wantSystem)
			}
		})
	}
}

func TestUserContextKeepsLiteralExamples(t *testing.T) {
	for _, text := range []string{
		"Explain <system-reminder>example</system-reminder> in the docs",
		"Explain this tag: <environment_context>example</environment_context>",
		"<instructions-example>mine</instructions-example>",
		"How should I edit AGENTS.md instructions?",
		"Review this heading:\n```md\n# AGENTS.md instructions for /tmp\n```",
		"Run this:\n```xml\n<skill>example</skill>\n```",
	} {
		before, got, after := splitUserContext(text)
		if before != "" || got != text || after != "" {
			t.Errorf("split %q into %q, %q, %q", text, before, got, after)
		}
	}
}

func TestInjectedContextLimitKeepsUserText(t *testing.T) {
	c := newParseContext("pi", "session.jsonl", unlimitedTurns)
	c.addUserMessage("<skill>"+strings.Repeat("x", maxSystemRunes)+"</skill>Real request", "now")
	for range 100 {
		c.addUserMessage("<system-reminder>clock</system-reminder>", "later")
	}
	c.finish()
	if c.system.Len() != maxSystemRunes || c.session.UserTurns != 1 || c.session.FirstUserText != "Real request" || c.session.Turns[0].Time != "now" {
		t.Fatalf("system bytes = %d, turns = %+v", c.system.Len(), c.session.Turns)
	}
}

func TestInjectedPromptsStoredOutsideSQLiteFTS(t *testing.T) {
	root := t.TempDir()
	source, state := filepath.Join(root, "codex"), filepath.Join(root, "state")
	writeTemp(t, source, "rollout.jsonl", joinJSONL(
		`{"type":"response_item","payload":{"type":"message","role":"developer","content":"developerneedle"}}`,
		`{"type":"response_item","payload":{"type":"message","role":"user","content":"# AGENTS.md instructions for /repo\n<INSTRUCTIONS>rulesneedle</INSTRUCTIONS>"}}`,
		`{"type":"response_item","payload":{"type":"message","role":"user","content":"<environment_context>envneedle</environment_context>\nrealrequest\n<system-reminder>reminderneedle</system-reminder>"}}`,
		`{"type":"response_item","payload":{"type":"message","role":"assistant","content":"realanswer"}}`,
	))
	cfg := protocol.Config{DeviceID: "dev", Sources: []protocol.Source{{ID: "codex", Agent: "codex", Path: source, Required: true}}}
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	preview, err := PreviewSession(cfg, state, protocol.SessionPreviewRequest{DeviceID: "dev", SourceID: "codex", RelativePath: "rollout.jsonl"})
	if err != nil {
		t.Fatal(err)
	}
	const wantSystem = "developerneedle\n\n# AGENTS.md instructions for /repo\n<INSTRUCTIONS>rulesneedle</INSTRUCTIONS>\n\n<environment_context>envneedle</environment_context>\n\n<system-reminder>reminderneedle</system-reminder>"
	if preview.Title != "realrequest" || preview.SystemPrompt != wantSystem || len(preview.Turns) != 2 || len(preview.PromptTOC) != 1 {
		t.Fatalf("indexed preview: %+v", preview)
	}
	db, err := OpenReadOnlyIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var title, prompt string
	var indexed int
	if err := db.QueryRow(`SELECT title, system_prompt, (SELECT count(*) FROM messages_fts) FROM sessions`).Scan(&title, &prompt, &indexed); err != nil {
		t.Fatal(err)
	}
	if title != "realrequest" || prompt != wantSystem || indexed != 2 {
		t.Fatalf("SQLite title = %q, prompt = %q, FTS rows = %d", title, prompt, indexed)
	}
	for query, want := range map[string]int{"developerneedle": 0, "rulesneedle": 0, "envneedle": 0, "reminderneedle": 0, "realrequest": 1, "realanswer": 1} {
		result, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: query, SearchMode: "fulltext", IncludeThink: true})
		if err != nil || result.Total != want {
			t.Fatalf("FTS query %q, want %d hits: %+v, %v", query, want, result, err)
		}
	}
}
