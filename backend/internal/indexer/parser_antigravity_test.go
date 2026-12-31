package indexer

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func parseAntigravityJSONL(records ...string) *ParsedSession {
	c := newParseContext("antigravity", "transcript.jsonl", unlimitedTurns)
	c.parseJSONL([]byte(joinJSONL(records...)))
	c.finish()
	return c.session
}

func TestAntigravityWorkspaceProject(t *testing.T) {
	const rel = "11111111-2222-3333-4444-555555555555/.system_generated/logs/transcript.jsonl"
	for _, tc := range []struct {
		name, body, cwd, project string
	}{
		{"active workspace before nested command", joinJSONL(
			`{"source":"SYSTEM","content":"<user_information>\r\nActive Workspaces:\r\n- D:\\Work\\My App\\ -> private-repo\r\nCommand Working Directory: D:\\Work\\My App\\src\r\n</user_information>"}`,
			`{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"run_command","args":{"Cwd":"D:\\Work\\My App\\tools"}}]}`,
		), `D:\Work\My App`, "My App"},
		{"user context and URI", `{"source":"USER_EXPLICIT","content":"<user_information>Active Workspaces: file:///Users/me/My%20Project</user_information><USER_REQUEST>Fix tests</USER_REQUEST>"}`, "/Users/me/My Project", "My Project"},
		{"trailing metadata", `{"source":"USER_EXPLICIT","content":"<USER_REQUEST>Fix tests</USER_REQUEST><ADDITIONAL_METADATA><user_information>Active Workspaces: (none)\nCommand Working Directory: /work/示例</user_information></ADDITIONAL_METADATA>"}`, "/work/示例", "示例"},
		{"cwd field", `{"source":"USER_EXPLICIT","cwd":"/projects/backend/","content":"Fix tests"}`, "/projects/backend", "backend"},
		{"command header", `{"source":"MODEL","type":"GENERIC","content":"Created At: now\nCommand Working Directory: /work/app\nCommand output: done"}`, "/work/app", "app"},
		{"URI mapping", `{"source":"SYSTEM","content":"<user_information>Workspaces in the format [URI] -> [CorpusName]:\nfile:///D:/repos/Atlas -> origin/main\n</user_information>"}`, "D:/repos/Atlas", "Atlas"},
		{"nested source file", `{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"view_file","args":{"AbsolutePath":"/work/app/src/lib/main.go"}}]}`, "/work/app", "app"},
		{"cwd overrides file", joinJSONL(
			`{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"view_file","args":{"AbsolutePath":"/work/app/cli/main.go"}}]}`,
			`{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"run_command","args":{"Cwd":"/work/app"}}]}`,
		), "/work/app", "app"},
		{"tool directory", `{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"list_dir","args":{"DirectoryPath":"/work/atlas"}}]}`, "/work/atlas", "atlas"},
		{"quoted tool file", `{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"read_file","args":{"Path":"\"E:\\\\work\\\\atlas\\\\go.mod\""}}]}`, `E:\work\atlas`, "atlas"},
		{"later workspace overrides cwd", joinJSONL(
			`{"source":"USER_EXPLICIT","cwd":"/work/app/backend","content":"Fix tests"}`,
			`{"source":"SYSTEM","content":"<user_information>Active Workspaces:\n/work/app\n/work/other\n</user_information>"}`,
		), "/work/app", "app"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := writeTemp(t, t.TempDir(), rel, tc.body)
			meta, parsed := extractSessionMetaFull(p, rel, int64(len(tc.body)), "brain", "antigravity", nil)
			if parsed == nil || parsed.Cwd != tc.cwd || meta.Cwd != tc.cwd || meta.Project != tc.project {
				t.Fatalf("workspace metadata = %+v, want cwd %q and project %q", meta, tc.cwd, tc.project)
			}
			if parsed.UserTurns > 0 && meta.Title != "Fix tests" {
				t.Fatalf("workspace context leaked into title: %q", meta.Title)
			}
		})
	}
}

func TestAntigravityWorkspacePreservesToolArguments(t *testing.T) {
	parsed := parseAntigravityJSONL(
		`{"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[false,{"name":"run_command","arguments":"{\"cwd\":\"/repos/atlas\",\"command\":\"ls\"}"}]}`,
	)
	tools := toolTurns(parsed)
	if parsed.Cwd != "/repos/atlas" || len(tools) != 1 || tools[0].Input != `{"cwd":"/repos/atlas","command":"ls"}` {
		t.Fatalf("cwd = %q, tools = %+v", parsed.Cwd, tools)
	}
}

func TestAntigravityNoWorkspaceKeepsProjectEmpty(t *testing.T) {
	const id = "11111111-2222-3333-4444-555555555555"
	const rel = id + "/.system_generated/logs/transcript.jsonl"
	body := joinJSONL(
		`{"source":"SYSTEM","content":"<user_information>Active Workspaces: None\nCommand Working Directory: C:\\Users\\me</user_information>"}`,
		`{"source":"USER_EXPLICIT","content":"<USER_REQUEST>Explain this\nCommand Working Directory: /example/only</USER_REQUEST>"}`,
		`{"source":"MODEL","type":"PLANNER_RESPONSE","cwd":"C:\\","tool_calls":[{"name":"read_file","args":{"Path":"/home/me/.gemini/antigravity/brain/session/task.md"}},{"name":"view_file","args":{"AbsolutePath":"/home/me/.agents/skills/review/SKILL.md"}},{"name":"list_dir","args":{"DirectoryPath":"./src"}}]}`,
		`{"source":"MODEL","type":"GENERIC","content":"Command output:\nCommand Working Directory: /example/output"}`,
	)
	p := writeTemp(t, t.TempDir(), rel, body)
	for _, title := range []string{"", "Review the release", "Antigravity · Review the release"} {
		titles := newSessionTitleIndex()
		titles.add(id, title)
		meta := extractSessionMeta(p, rel, int64(len(body)), "brain", "antigravity", titles)
		if meta.Project != "" || meta.Cwd != "" || meta.Title == "" || (title != "" && meta.Title != title) {
			t.Fatalf("workspace-less session with title %q: %+v", title, meta)
		}
	}
}

func TestAntigravityParallelToolsAndExtraOutputChunks(t *testing.T) {
	parsed := parseAntigravityJSONL(
		`{"step_index":0,"source":"MODEL","type":"PLANNER_RESPONSE","content":"Reading files.","tool_calls":[{"name":"view_file","args":{"path":"a.go"}},{"name":"run_command","args":{"command":"go test"}}]}`,
		// Empty metadata must not consume the first pending tool result.
		`{"step_index":1,"source":"MODEL","type":"GENERIC","content":"","thinking":"runtime bookkeeping"}`,
		`{"step_index":2,"source":"MODEL","type":"GENERIC","content":"Created At: now\nCompleted At: later\nShowing lines 1-10\npackage main"}`,
		`{"step_index":3,"source":"MODEL","type":"GENERIC","content":"Created At: now\nCompleted At: later\nCommand output:\nok"}`,
		`{"step_index":4,"source":"MODEL","type":"GENERIC","content":"<truncated 12345 bytes>","thinking":"runtime bookkeeping"}`,
		`{"step_index":5,"source":"MODEL","type":"GENERIC","content":"Command exited with code 0"}`,
		`{"step_index":6,"source":"MODEL","type":"PLANNER_RESPONSE","content":"Done."}`,
	)
	if parsed.AssistantTurns != 2 || parsed.UserTurns != 0 {
		t.Fatalf("runtime output polluted chat: user=%d assistant=%d", parsed.UserTurns, parsed.AssistantTurns)
	}
	tools := toolTurns(parsed)
	want := []string{"Showing lines 1-10\npackage main", "Command output:\nok", "<truncated 12345 bytes>", "Command exited with code 0"}
	if len(tools) != len(want) {
		t.Fatalf("tools = %d, want %d", len(tools), len(want))
	}
	for i, output := range want {
		if !tools[i].HasOutput || tools[i].Output != output {
			t.Errorf("tool %d = %+v, want output %q", i, tools[i], output)
		}
	}
	if tools[0].Name != "view_file" || tools[1].Name != "run_command" {
		t.Fatalf("parallel calls lost: %+v", tools)
	}
	if parsed.HasThinking {
		t.Fatal("runtime thinking became assistant reasoning")
	}
}

func TestAntigravityOrphanedOutputChunksDoNotAccumulatePendingTools(t *testing.T) {
	const chunks = 10000
	for _, calls := range []int{0, 2} {
		t.Run(fmt.Sprintf("calls=%d", calls), func(t *testing.T) {
			c := newParseContext("antigravity", "transcript.jsonl", unlimitedTurns)
			for i := 0; i < calls; i++ {
				c.addTool(&ParsedTool{ID: fmt.Sprintf("call-%d", i), Name: "run_command"}, "")
			}
			var rec map[string]json.RawMessage
			if err := json.Unmarshal([]byte(`{"source":"MODEL","type":"GENERIC","content":"Command output: chunk"}`), &rec); err != nil {
				t.Fatal(err)
			}
			for i := 0; i < chunks; i++ {
				c.parseAntigravityRecord(rec)
				if i >= calls && len(c.pendingTools) != 0 {
					t.Fatalf("chunk %d: pending tools = %d, want 0", i, len(c.pendingTools))
				}
			}
			tools := toolTurns(c.session)
			if len(tools) != chunks {
				t.Fatalf("tool turns = %d, want %d", len(tools), chunks)
			}
			for i, tool := range tools {
				if !tool.HasOutput || tool.Output != "Command output: chunk" {
					t.Fatalf("chunk %d: output lost: %+v", i, tool)
				}
			}
		})
	}
}

func TestAntigravityToolResultMatchingWithCompletedCalls(t *testing.T) {
	c := newParseContext("antigravity", "transcript.jsonl", unlimitedTurns)
	first := &ParsedTool{ID: "first", Name: "view_file"}
	second := &ParsedTool{ID: "second", Name: "run_command"}
	third := &ParsedTool{ID: "third", Name: "view_file"}
	for _, tool := range []*ParsedTool{first, second, third} {
		c.addTool(tool, "")
	}
	// ID matching can complete calls out of order; unknown IDs still use FIFO.
	c.attachToolResult("second", "", "second output", false, "")
	c.attachToolResult("unknown", "", "first output", false, "")
	c.attachToolResult("", "", "third output", false, "")
	c.attachToolResult("orphan", "", "orphan output", false, "")
	// Completed calls and synthetic results must remain addressable by ID.
	c.attachToolResult("second", "", "updated second output", true, "")
	c.attachToolResult("orphan", "run_command", "updated orphan output", true, "")
	tools := toolTurns(c.session)
	want := []string{"first output", "updated second output", "third output", "updated orphan output"}
	if len(tools) != len(want) {
		t.Fatalf("tool turns = %d, want %d", len(tools), len(want))
	}
	for i, output := range want {
		if !tools[i].HasOutput || tools[i].Output != output {
			t.Errorf("tool %d = %+v, want output %q", i, tools[i], output)
		}
	}
	if !second.IsError || !tools[3].IsError || tools[3].Name != "run_command" {
		t.Errorf("result updates lost: second=%+v orphan=%+v", second, tools[3])
	}
	if len(c.pendingTools) != 0 {
		t.Fatalf("completed calls left in pending queue: %d", len(c.pendingTools))
	}
}

func TestAntigravityNonPlannerModelStepsNeverBecomeChat(t *testing.T) {
	for _, stepType := range []string{"GENERIC", "TASK_BOUNDARY", "NOTIFY_USER", "BACKGROUND_TASK_RESULT", ""} {
		for _, withCall := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/call=%t", stepType, withCall), func(t *testing.T) {
				calls := ""
				if withCall {
					calls = `,"tool_calls":[{"name":"run_command","args":{"command":"echo ok"}}]`
				}
				parsed := parseAntigravityJSONL(fmt.Sprintf(`{"step_index":0,"source":"MODEL","type":%q,"content":"Background task completed: ok","thinking":"runtime bookkeeping"%s}`, stepType, calls))
				if parsed.AssistantTurns != 0 || parsed.UserTurns != 0 || len(parsed.Turns) != 1 {
					t.Fatalf("runtime step became chat: %+v", parsed)
				}
				tools := toolTurns(parsed)
				if len(tools) != 1 || !tools[0].HasOutput || tools[0].Output != "Background task completed: ok" {
					t.Fatalf("lost orphan/async output: %+v", tools)
				}
			})
		}
	}
}

func TestAntigravityUserTextStripsRuntimeEnvelopes(t *testing.T) {
	for _, tc := range []struct {
		name, content, want string
	}{
		{"plain", "  clean request  ", "clean request"},
		{"request", "<USER_REQUEST> clean request </USER_REQUEST>", "clean request"},
		{"input", "<USER_INPUT> clean request </USER_INPUT>", "clean request"},
		{"trailing metadata", "<USER_REQUEST>clean request</USER_REQUEST>\n<ADDITIONAL_METADATA>active file and clock</ADDITIONAL_METADATA>", "clean request"},
		{"trailing settings", "<USER_INPUT>clean request</USER_INPUT><USER_SETTINGS_CHANGE>new settings</USER_SETTINGS_CHANGE>", "clean request"},
		{"all envelopes", "<SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE><USER_REQUEST>clean request</USER_REQUEST><ADDITIONAL_METADATA>context</ADDITIONAL_METADATA><USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>", "clean request"},
		{"embedded metadata", "<USER_REQUEST>clean <SYSTEM_MESSAGE>runtime</SYSTEM_MESSAGE>request</USER_REQUEST>", "clean <SYSTEM_MESSAGE>runtime</SYSTEM_MESSAGE>request"},
		{"unwrapped", "clean request<ADDITIONAL_METADATA>context</ADDITIONAL_METADATA>", "clean request"},
		{"metadata only", "<ADDITIONAL_METADATA>context</ADDITIONAL_METADATA>", ""},
		{"settings only", "<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>", ""},
		{"system only", "<SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE>", ""},
		{"incomplete metadata", "<USER_REQUEST>clean request</USER_REQUEST><ADDITIONAL_METADATA>unfinished", "clean request"},
		{"incomplete request", "<USER_REQUEST>clean request", "clean request"},
		{"leading whitespace", " \n\t<USER_INPUT>clean request</USER_INPUT>", "clean request"},
		{"spaced leading metadata", " \n<SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE>\n<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>\n<USER_INPUT>clean request</USER_INPUT>", "clean request"},
		{"nested request", "<USER_REQUEST>Explain <USER_REQUEST>x</USER_REQUEST> and preserve this.</USER_REQUEST><ADDITIONAL_METADATA>context</ADDITIONAL_METADATA>", "Explain <USER_REQUEST>x</USER_REQUEST> and preserve this."},
		{"nested input", "<USER_INPUT>Explain <USER_INPUT>x</USER_INPUT> and preserve this.</USER_INPUT>", "Explain <USER_INPUT>x</USER_INPUT> and preserve this."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, request, _ := antigravityRequest(tc.content)
			if _, got, _ := splitUserContext(request); got != tc.want {
				t.Fatalf("user text = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestAntigravityUserTextWithUnmatchedLiteralOpeningTags(t *testing.T) {
	for _, tag := range []string{"USER_REQUEST", "USER_INPUT"} {
		for _, tc := range []struct {
			name, suffix string
			strip        bool
		}{
			{"no metadata", "", true},
			{"whitespace", " \n\t", true},
			{"metadata", "<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>", true},
			{"multiple metadata blocks", "\n<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE><SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE> ", true},
			{"repeated metadata blocks", "<SYSTEM_MESSAGE>first</SYSTEM_MESSAGE><SYSTEM_MESSAGE>second</SYSTEM_MESSAGE>", true},
			{"literal metadata opening", "<SYSTEM_MESSAGE>Print <SYSTEM_MESSAGE> literally.</SYSTEM_MESSAGE>", true},
			{"extra metadata closing", "<SYSTEM_MESSAGE>first</SYSTEM_MESSAGE></SYSTEM_MESSAGE>", false},
			{"unicode whitespace", "\u2003<SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE>\u00a0", true},
			{"trailing prose", " keep this prose", false},
			{"metadata then prose", "<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA> keep this prose", false},
			{"incomplete metadata", "<ADDITIONAL_METADATA>unfinished", false},
		} {
			t.Run(tag+"/"+tc.name, func(t *testing.T) {
				text := fmt.Sprintf("Print <%s> literally.", tag)
				content := fmt.Sprintf("<%s>%s</%s>%s", tag, text, tag, tc.suffix)
				want := text
				if !tc.strip {
					want += "</" + tag + ">" + tc.suffix
				}
				parsed := parseAntigravityJSONL(fmt.Sprintf(`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":%q}`, content))
				if parsed.UserTurns != 1 || len(parsed.Turns) != 1 || parsed.Turns[0].Text != want {
					t.Fatalf("user text = %+v, want %q", parsed.Turns, want)
				}
			})
		}
	}
}

func TestAntigravityUserTextWithManyUnmatchedLiteralOpeningTags(t *testing.T) {
	const n = 20000
	for _, tag := range []string{"USER_REQUEST", "USER_INPUT"} {
		open, closeTag := "<"+tag+">", "</"+tag+">"
		prefix := strings.Repeat(open, n+1)
		pairs := strings.Repeat(closeTag+"<SYSTEM_MESSAGE>", n)
		for _, tc := range []struct {
			name, suffix string
			strip        bool
		}{
			{"incomplete trailing metadata", "</SYSTEM_MESSAGE><SYSTEM_MESSAGE>", false},
			{"valid trailing metadata", "</SYSTEM_MESSAGE><SYSTEM_MESSAGE>complete</SYSTEM_MESSAGE>", true},
			{"many trailing metadata blocks", "</SYSTEM_MESSAGE>" + strings.Repeat("<SYSTEM_MESSAGE>complete</SYSTEM_MESSAGE>\n", n), true},
			{"trailing prose", "</SYSTEM_MESSAGE>keep this prose", false},
		} {
			t.Run(tag+"/"+tc.name, func(t *testing.T) {
				content := prefix + pairs + tc.suffix
				want := content[len(open):]
				if tc.strip {
					want = content[len(open):strings.LastIndex(content, closeTag)]
				}
				start := time.Now()
				_, got, _ := antigravityRequest(content)
				elapsed := time.Since(start)
				if got != want {
					t.Fatalf("user text differs: got %d bytes, want %d bytes", len(got), len(want))
				}
				if elapsed >= time.Second {
					t.Fatalf("parsing %d bytes took %s, want less than 1s", len(content), elapsed)
				}
				t.Logf("parsed %d bytes in %s", len(content), elapsed)
			})
		}
	}
}

func TestAntigravityUserTextPreservesLiteralTags(t *testing.T) {
	for _, tag := range []string{"USER_INPUT", "USER_REQUEST", "SYSTEM_MESSAGE", "ADDITIONAL_METADATA", "USER_SETTINGS_CHANGE"} {
		for _, text := range []string{
			fmt.Sprintf("Explain <%s>x</%s> and preserve the surrounding text.", tag, tag),
			fmt.Sprintf("Explain this literal tag: <%s>x</%s>", tag, tag),
		} {
			for _, wrapper := range []string{"", "USER_REQUEST", "USER_INPUT"} {
				t.Run(fmt.Sprintf("%s/%s/%s", tag, wrapper, text), func(t *testing.T) {
					content := text
					if wrapper != "" {
						content = fmt.Sprintf("<SYSTEM_MESSAGE>reminder</SYSTEM_MESSAGE><%s>%s</%s><ADDITIONAL_METADATA>context</ADDITIONAL_METADATA>", wrapper, text, wrapper)
					}
					parsed := parseAntigravityJSONL(fmt.Sprintf(`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":%q}`, content))
					if parsed.UserTurns != 1 || len(parsed.Turns) != 1 || parsed.Turns[0].Text != text {
						t.Fatalf("literal user text lost: got %+v, want %q", parsed.Turns, text)
					}
				})
			}
		}
	}
}

func TestAntigravitySystemAndEmptyStepsDoNotPolluteChat(t *testing.T) {
	parsed := parseAntigravityJSONL(
		`{"source":"SYSTEM","type":"SYSTEM_MESSAGE","content":"<SYSTEM_MESSAGE>System instructions</SYSTEM_MESSAGE><ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>","thinking":"runtime bookkeeping"}`,
		`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<SYSTEM_MESSAGE>runtime reminder</SYSTEM_MESSAGE>"}`,
		`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>"}`,
		`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>"}`,
		`{"source":"MODEL","type":"TASK_BOUNDARY","content":""}`,
		`{"source":"MODEL","type":"NOTIFY_USER","content":"Created At: now\nCompleted At: later"}`,
		`{"source":"MODEL","type":"GENERIC","thinking":"runtime bookkeeping"}`,
		`{"source":"UNKNOWN","thinking":"runtime bookkeeping"}`,
		`{"source":"MODEL","type":"PLANNER_RESPONSE"}`,
		`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<USER_REQUEST>Actual request</USER_REQUEST><ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>"}`,
		`{"source":"MODEL","type":"PLANNER_RESPONSE","content":"Actual answer","thinking":"Actual reasoning"}`,
	)
	wantSystem := strings.Join([]string{
		"System instructions",
		"<SYSTEM_MESSAGE>runtime reminder</SYSTEM_MESSAGE>",
		"<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>",
		"<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>",
		"<ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>",
	}, "\n\n")
	if parsed.SystemPrompt != wantSystem {
		t.Errorf("system prompt = %q", parsed.SystemPrompt)
	}
	if parsed.UserTurns != 1 || parsed.AssistantTurns != 1 || len(parsed.Turns) != 2 {
		t.Fatalf("metadata polluted chat: %+v", parsed)
	}
	if parsed.FirstUserText != "Actual request" || parsed.Turns[0].Text != "Actual request" {
		t.Errorf("user text/title polluted: %+v", parsed)
	}
	if parsed.Turns[1].Text != "Actual answer" || parsed.Turns[1].Thinking != "Actual reasoning" {
		t.Errorf("planner reply lost: %+v", parsed.Turns[1])
	}
}

func TestAntigravityLongTranscriptKeepsRuntimeOutputInTools(t *testing.T) {
	records := []string{`{"step_index":0,"source":"MODEL","type":"PLANNER_RESPONSE","content":"Starting.","tool_calls":[{"name":"run_command","args":{}}]}`}
	for i := 1; i <= 845; i++ {
		records = append(records, fmt.Sprintf(`{"step_index":%d,"source":"MODEL","type":"GENERIC","content":"Created At: now\nCompleted At: later\nCommand output: chunk %d\nShowing lines 1-10\n<truncated 1000 bytes>"}`, i, i))
	}
	parsed := parseAntigravityJSONL(records...)
	if parsed.AssistantTurns != 1 || len(toolTurns(parsed)) != 845 {
		t.Fatalf("long transcript: assistant=%d tools=%d", parsed.AssistantTurns, len(toolTurns(parsed)))
	}
	for _, turn := range parsed.Turns {
		if turn.Role == "assistant" && strings.Contains(turn.Text, "Command output:") {
			t.Fatalf("tool output leaked into assistant: %q", turn.Text)
		}
	}
}
