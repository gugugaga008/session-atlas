package mcp

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

func TestReadOnlyMCPServer(t *testing.T) {
	tmp := t.TempDir()
	srcDir := filepath.Join(tmp, "claude-src")
	stateDir := filepath.Join(tmp, "state")
	archiveRoot := filepath.Join(tmp, "archive")
	if err := os.MkdirAll(srcDir, 0755); err != nil {
		t.Fatal(err)
	}
	jsonl := `{"type":"user","timestamp":"2026-12-03T10:00:00Z","cwd":"/Users/alice/myproj","message":{"role":"user","content":"use key sk-test-FAKE_REDACTION_SAMPLE_ONLY to debug router.go"}}
{"type":"assistant","timestamp":"2026-12-03T10:00:05Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/Users/alice/myproj/router.go","old_string":"a","new_string":"b"}}]}}
`
	if err := os.WriteFile(filepath.Join(srcDir, "s1.jsonl"), []byte(jsonl), 0644); err != nil {
		t.Fatal(err)
	}
	cfg := protocol.Config{
		DeviceID:    "dev-1",
		DeviceLabel: "DevMac",
		ArchiveRoot: archiveRoot,
		Preferences: protocol.DefaultPreferences(),
		Sources:     []protocol.Source{{ID: "claude-projects", Agent: "claude", Path: srcDir}},
	}
	if _, err := indexer.RebuildFileIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("RebuildFileIndex: %v", err)
	}
	if _, err := ai.UpsertCard(archiveRoot, protocol.ExperienceCard{
		Title:    "保持接口只读",
		Content:  "MCP 只开放查询接口",
		Category: "coding",
		Status:   "active",
	}); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfg, stateDir)

	// 1. initialize
	initResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`1`), Method: "initialize"})
	if initResp == nil || initResp.Error != nil {
		t.Fatalf("initialize failed: %+v", initResp)
	}

	// 2. tools/list
	listResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`2`), Method: "tools/list"})
	if listResp == nil || listResp.Error != nil {
		t.Fatalf("tools/list failed: %+v", listResp)
	}

	// 3. search_sessions
	callParams, _ := json.Marshal(toolCallParams{
		Name:      "search_sessions",
		Arguments: json.RawMessage(`{"query":"router.go"}`),
	})
	searchResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`3`), Method: "tools/call", Params: callParams})
	resBytes, _ := json.Marshal(searchResp.Result)
	if !strings.Contains(string(resBytes), "s1.jsonl") {
		t.Fatalf("expected s1.jsonl in search result: %s", string(resBytes))
	}

	// 4. read_session_turns must redact API key when MCPRedactOutput=true
	readParams, _ := json.Marshal(toolCallParams{
		Name:      "read_session_turns",
		Arguments: json.RawMessage(`{"device_id":"dev-1","source_id":"claude-projects","relative_path":"s1.jsonl"}`),
	})
	readResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`4`), Method: "tools/call", Params: readParams})
	readBytes, _ := json.Marshal(readResp.Result)
	if strings.Contains(string(readBytes), "sk-test-FAKE_REDACTION_SAMPLE_ONLY") {
		t.Fatalf("secret key leaked in MCP output: %s", string(readBytes))
	}

	// 5. find_sessions_by_file
	fileParams, _ := json.Marshal(toolCallParams{
		Name:      "find_sessions_by_file",
		Arguments: json.RawMessage(`{"query":"router.go","action":"modified"}`),
	})
	fileResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`5`), Method: "tools/call", Params: fileParams})
	fileBytes, _ := json.Marshal(fileResp.Result)
	if !strings.Contains(string(fileBytes), "router.go") {
		t.Fatalf("expected router.go match: %s", string(fileBytes))
	}

	// 6. list_experience_cards
	cardsParams, _ := json.Marshal(toolCallParams{Name: "list_experience_cards"})
	cardsResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`6`), Method: "tools/call", Params: cardsParams})
	cardsBytes, _ := json.Marshal(cardsResp.Result)
	if !strings.Contains(string(cardsBytes), "保持接口只读") {
		t.Fatalf("expected active card in result: %s", string(cardsBytes))
	}

	// 7. Reject unknown/write tool
	badParams, _ := json.Marshal(toolCallParams{Name: "delete_session"})
	badResp := srv.HandleRequest(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`7`), Method: "tools/call", Params: badParams})
	badResult, ok := badResp.Result.(toolCallResult)
	if !ok || !badResult.IsError {
		t.Fatalf("expected error for unknown tool, got %+v", badResp.Result)
	}
}
