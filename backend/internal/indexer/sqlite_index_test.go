package indexer

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sessionatlas/internal/protocol"
)

func TestSQLiteFTS5SearchChineseAndIdentifiers(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "pi-sessions")
	state := filepath.Join(root, "state")

	body1 := joinJSONL(
		`{"type":"session","version":3,"id":"s1","timestamp":"2026-01-01T00:00:00Z","cwd":"C:\\projects\\session-atlas"}`,
		`{"type":"message","id":"u1","message":{"role":"user","content":[{"type":"text","text":"请帮我排查数据库连接超时问题"}]}}`,
		`{"type":"message","id":"a1","message":{"role":"assistant","content":[{"type":"thinking","thinking":"检查 hiddenReasoningToken 关键字"},{"type":"text","text":"好的，我们看一下 parseSessionFileFull 和 ECONNREFUSED 错误。"},{"type":"toolCall","id":"c1","name":"Edit","arguments":{"file_path":"backend/internal/indexer/parser.go"}}]}}`,
		`{"type":"message","id":"r1","message":{"role":"toolResult","toolCallId":"c1","toolName":"Edit","isError":false,"content":[{"type":"text","text":"updated sqlite_index_handler"}]}}`,
	)
	body2 := joinJSONL(
		`{"type":"session","version":3,"id":"s2","timestamp":"2026-01-02T00:00:00Z","cwd":"E:\\tools\\other"}`,
		`{"type":"message","id":"u2","message":{"role":"user","content":[{"type":"text","text":"写一个快速排序"}]}}`,
		`{"type":"message","id":"a2","message":{"role":"assistant","content":[{"type":"text","text":"这是 Go 实现的 quicksort。"}]}}`,
	)
	p1 := writeTemp(t, source, "proj/s1.jsonl", body1)
	writeTemp(t, source, "proj/s2.jsonl", body2)

	beforeStat, err := os.Stat(p1)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}

	cfg := protocol.Config{
		DeviceID: "dev-local", DeviceLabel: "本机",
		Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source, Required: true}},
	}
	info, rev1, changed1, err := RebuildFileIndexWithChanges(cfg, state, nil)
	if err != nil {
		t.Fatalf("rebuild 1: %v", err)
	}
	if info.LocalFiles != 2 || rev1 != 1 || len(changed1) != 2 {
		t.Fatalf("unexpected rebuild 1 result: files=%d rev=%d changed=%d", info.LocalFiles, rev1, len(changed1))
	}

	// Red line: source file mtime and size must be untouched.
	afterStat, err := os.Stat(p1)
	if err != nil {
		t.Fatalf("stat after: %v", err)
	}
	if !beforeStat.ModTime().Equal(afterStat.ModTime()) || beforeStat.Size() != afterStat.Size() {
		t.Fatalf("source file was modified during indexing!")
	}

	// Incremental no-op rebuild must not bump revision or re-parse.
	_, rev2, changed2, err := RebuildFileIndexWithChanges(cfg, state, nil)
	if err != nil {
		t.Fatalf("rebuild 2: %v", err)
	}
	if rev2 != rev1 || len(changed2) != 0 {
		t.Fatalf("expected incremental no-op, got rev=%d changed=%d", rev2, len(changed2))
	}

	// Chinese phrase full-text search
	res, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "连接超时", SearchMode: "fulltext"})
	if err != nil {
		t.Fatalf("search chinese: %v", err)
	}
	if res.Total != 1 || res.Sessions[0].RelativePath != "proj/s1.jsonl" {
		t.Fatalf("chinese search got %d hits: %+v", res.Total, res.Sessions)
	}
	if res.Sessions[0].FirstMatchTurn == nil || *res.Sessions[0].FirstMatchTurn != 0 {
		t.Fatalf("expected FirstMatchTurn=0, got %v", res.Sessions[0].FirstMatchTurn)
	}
	if len(res.Sessions[0].Snippets) == 0 {
		t.Fatalf("expected search snippets")
	}

	// Code identifier (camelCase & snake_case & error code) search
	for _, q := range []string{"parseSessionFileFull", "sqlite_index_handler", "ECONNREFUSED"} {
		r, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: q, SearchMode: "fulltext"})
		if err != nil {
			t.Fatalf("search %s: %v", q, err)
		}
		if r.Total != 1 {
			t.Fatalf("search %q got %d hits, want 1", q, r.Total)
		}
	}

	// Thinking block excluded by default, included when toggled
	rNoThink, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "hiddenReasoningToken", SearchMode: "fulltext"})
	if err != nil {
		t.Fatalf("search no think: %v", err)
	}
	if rNoThink.Total != 0 {
		t.Fatalf("expected 0 hits when thinking excluded, got %d", rNoThink.Total)
	}
	rThink, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "hiddenReasoningToken", SearchMode: "fulltext", IncludeThink: true})
	if err != nil {
		t.Fatalf("search with think: %v", err)
	}
	if rThink.Total != 1 {
		t.Fatalf("expected 1 hit when thinking included, got %d", rThink.Total)
	}
}

func TestLongSessionNo512KiBOr300TurnTruncationAndPagination(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "claude-projects")
	state := filepath.Join(root, "state")

	// Build a > 2 MiB, 520-turn session.
	var sb strings.Builder
	sb.WriteString(`{"type":"summary","summary":"超长对话无截断测试"}` + "\n")
	pad := strings.Repeat("A", 4200)
	for i := 0; i < 260; i++ {
		sb.WriteString(fmt.Sprintf(`{"type":"user","timestamp":"2026-01-01T00:00:%02dZ","message":{"role":"user","content":"第 %d 轮提问 %s"}}`+"\n", i%60, i, pad))
		sb.WriteString(fmt.Sprintf(`{"type":"assistant","timestamp":"2026-01-01T00:01:%02dZ","message":{"role":"assistant","model":"claude-sonnet-4","content":[{"type":"text","text":"第 %d 轮回答 %s"}]}}`+"\n", i%60, i, pad))
	}
	p := writeTemp(t, source, "long/big.jsonl", sb.String())
	st, err := os.Stat(p)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if st.Size() < 2*1024*1024 {
		t.Fatalf("fixture too small: %d bytes", st.Size())
	}

	cfg := protocol.Config{
		DeviceID: "dev-local", DeviceLabel: "本机",
		Sources: []protocol.Source{{ID: "claude-projects", Agent: "claude", Path: source, Required: true}},
	}
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatalf("rebuild: %v", err)
	}

	// Page 1: turns 0..199
	p1, err := PreviewSession(cfg, state, protocol.SessionPreviewRequest{
		DeviceID: "dev-local", SourceID: "claude-projects", RelativePath: "long/big.jsonl",
		OffsetTurn: 0, Limit: 200,
	})
	if err != nil {
		t.Fatalf("preview page 1: %v", err)
	}
	if p1.Truncated {
		t.Fatalf("expected Truncated=false")
	}
	if p1.TotalTurns != 520 || len(p1.Turns) != 200 || !p1.HasMore {
		t.Fatalf("unexpected page 1: total=%d len=%d hasMore=%v", p1.TotalTurns, len(p1.Turns), p1.HasMore)
	}
	if len(p1.PromptTOC) != 260 {
		t.Fatalf("expected 260 prompt TOC items, got %d", len(p1.PromptTOC))
	}

	// Page 3: turns 400..519
	p3, err := PreviewSession(cfg, state, protocol.SessionPreviewRequest{
		DeviceID: "dev-local", SourceID: "claude-projects", RelativePath: "long/big.jsonl",
		OffsetTurn: 400, Limit: 200,
	})
	if err != nil {
		t.Fatalf("preview page 3: %v", err)
	}
	if len(p3.Turns) != 120 || p3.HasMore || p3.Turns[119].TurnIndex != 519 {
		t.Fatalf("unexpected page 3: len=%d hasMore=%v lastIdx=%d", len(p3.Turns), p3.HasMore, p3.Turns[len(p3.Turns)-1].TurnIndex)
	}

	// Search hit on the very last turn (turn 519 > 2 MiB offset!)
	time.Sleep(10 * time.Millisecond)
	res, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "第 259 轮回答", SearchMode: "fulltext"})
	if err != nil {
		t.Fatalf("search tail: %v", err)
	}
	if res.Total != 1 || res.Sessions[0].FirstMatchTurn == nil || *res.Sessions[0].FirstMatchTurn != 519 {
		t.Fatalf("tail search failed: total=%d first=%v", res.Total, res.Sessions[0].FirstMatchTurn)
	}
}

func TestMetadataIndexThenBatchedSQLiteSyncWithSpecialPath(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "pi-sessions")
	// Include spaces and '#' to verify SQLite URI escaping on Windows/macOS/Linux.
	state := filepath.Join(root, "state #1 dir")

	for i := 0; i < 30; i++ {
		body := joinJSONL(
			fmt.Sprintf(`{"type":"session","version":3,"id":"s%d","timestamp":"2026-01-01T00:00:00Z","cwd":"E:\\tools\\proj"}`, i),
			fmt.Sprintf(`{"type":"message","id":"u%d","message":{"role":"user","content":[{"type":"text","text":"批处理索引测试关键字_%d"}]}}`, i, i),
			fmt.Sprintf(`{"type":"message","id":"a%d","message":{"role":"assistant","content":[{"type":"text","text":"已完成第 %d 条会话处理"}]}}`, i, i),
		)
		writeTemp(t, source, fmt.Sprintf("batch/s%02d.jsonl", i), body)
	}

	cfg := protocol.Config{
		DeviceID: "dev-local", DeviceLabel: "本机设备",
		Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source, Required: true}},
	}
	info, err := RebuildMetadataIndex(cfg, state, nil)
	if err != nil {
		t.Fatalf("metadata index: %v", err)
	}
	if info.LocalFiles != 30 {
		t.Fatalf("expected 30 local files, got %d", info.LocalFiles)
	}
	// ListSessions works immediately from file-index.json before SQLite sync.
	listBefore, err := ListSessions(cfg, state, protocol.SessionListRequest{Limit: 50})
	if err != nil || listBefore.Total != 30 {
		t.Fatalf("list before sqlite sync failed: total=%d err=%v", listBefore.Total, err)
	}

	rev, changed, err := SyncSQLiteFromFileIndex(context.Background(), cfg, state)
	if err != nil {
		t.Fatalf("sqlite sync: %v", err)
	}
	if rev < 2 || len(changed) != 30 {
		t.Fatalf("expected batched revision >=2 and 30 changed, got rev=%d changed=%d", rev, len(changed))
	}

	res, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "批处理索引测试关键字_29", SearchMode: "fulltext"})
	if err != nil {
		t.Fatalf("search after batched sqlite sync: %v", err)
	}
	if res.Total != 1 {
		t.Fatalf("expected 1 FTS hit, got %d", res.Total)
	}
}
