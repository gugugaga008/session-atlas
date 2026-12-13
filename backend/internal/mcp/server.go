// Package mcp implements a strictly read-only local Model Context Protocol
// (MCP) server over stdio (JSON-RPC 2.0). It only exposes query tools against
// the local read-only SQLite index and ai-meta artifacts and never modifies
// any sessions, config files, or external project directories.
package mcp

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

const (
	protocolVersion = "2024-11-05"
	serverName      = "session-atlas"
)

// ToolNames returns the canonical list of read-only MCP tool names.
func ToolNames() []string {
	return []string{
		"search_sessions",
		"get_session_overview",
		"read_session_turns",
		"find_sessions_by_file",
		"list_experience_cards",
		"list_digests",
	}
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type toolSpec struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

type toolCallParams struct {
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments,omitempty"`
}

type toolContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type toolCallResult struct {
	Content []toolContent `json:"content"`
	IsError bool          `json:"isError,omitempty"`
}

// Server serves read-only MCP requests against a local SessionAtlas store.
type Server struct {
	cfg          protocol.Config
	stateDir     string
	redactOutput bool
	redactCfg    protocol.RedactionConfig
}

// NewServer constructs a strictly read-only MCP server instance.
func NewServer(cfg protocol.Config, stateDir string) *Server {
	aiCfg, _ := ai.LoadConfig(stateDir)
	return &Server{
		cfg:          cfg,
		stateDir:     stateDir,
		redactOutput: cfg.Preferences.MCPRedactOutput,
		redactCfg:    aiCfg.Redaction,
	}
}

// RunStdio loads configuration read-only and serves MCP JSON-RPC 2.0 on stdio.
func RunStdio(configPath string) error {
	cfg, err := config.Load(configPath)
	if err != nil {
		return fmt.Errorf("load config read-only: %w", err)
	}
	stateDir := config.StateDirectory(configPath)
	srv := NewServer(cfg, stateDir)
	return srv.Serve(os.Stdin, os.Stdout)
}

// Serve processes newline-delimited JSON-RPC 2.0 messages from r and writes responses to w.
func (s *Server) Serve(r io.Reader, w io.Writer) error {
	scanner := bufio.NewScanner(r)
	// Allow up to 4 MiB per JSON-RPC request line.
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	enc := json.NewEncoder(w)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			_ = enc.Encode(rpcResponse{
				JSONRPC: "2.0",
				Error:   &rpcError{Code: -32700, Message: "parse error"},
			})
			continue
		}
		resp := s.HandleRequest(req)
		if resp != nil {
			if err := enc.Encode(resp); err != nil {
				return err
			}
		}
	}
	return scanner.Err()
}

// HandleRequest dispatches a single MCP JSON-RPC request. Notifications return nil.
func (s *Server) HandleRequest(req rpcRequest) *rpcResponse {
	// Notifications (no id) must not receive a response.
	isNotification := len(req.ID) == 0 || string(req.ID) == "null"

	switch req.Method {
	case "initialize":
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": protocolVersion,
				"capabilities": map[string]any{
					"tools": map[string]any{"listChanged": false},
				},
				"serverInfo": map[string]any{
					"name":    serverName,
					"version": protocol.AppVersion,
				},
				"instructions": "SessionAtlas strictly read-only MCP server. All tools are read-only queries against archived coding agent sessions, summaries, experience cards, and digests.",
			},
		}
	case "notifications/initialized", "notifications/cancelled":
		return nil
	case "ping":
		if isNotification {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}
	case "tools/list":
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"tools": toolDefinitions(),
			},
		}
	case "tools/call":
		var params toolCallParams
		if err := json.Unmarshal(req.Params, &params); err != nil {
			return &rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32602, Message: "invalid tools/call params"},
			}
		}
		res := s.callTool(params.Name, params.Arguments)
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  res,
		}
	default:
		if isNotification {
			return nil
		}
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: -32601, Message: "method not found: " + req.Method},
		}
	}
}

func toolDefinitions() []toolSpec {
	return []toolSpec{
		{
			Name:        "search_sessions",
			Description: "Read-only full-text and metadata search across archived coding agent sessions (Claude Code, Codex, Antigravity, DSH, Pi).",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query":   map[string]any{"type": "string", "description": "Full-text or keyword query (supports Chinese, English, and code identifiers)"},
					"agent":   map[string]any{"type": "string", "description": "Optional agent filter (e.g. claude, codex, antigravity, dsh, pi)"},
					"account": map[string]any{"type": "string", "description": "Optional account email filter (or '__unassigned__' for sessions without an account)"},
					"project": map[string]any{"type": "string", "description": "Optional project name filter"},
					"days":    map[string]any{"type": "integer", "description": "Optional lookback window in days (e.g. 7, 30)"},
					"limit":   map[string]any{"type": "integer", "description": "Maximum number of results (default 15, max 50)"},
				},
			},
		},
		{
			Name:        "get_session_overview",
			Description: "Read-only overview of a single archived session: metadata, AI title, saved summary (if any), Prompt TOC, and Files Touched.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"device_id", "source_id", "relative_path"},
				"properties": map[string]any{
					"device_id":     map[string]any{"type": "string"},
					"source_id":     map[string]any{"type": "string"},
					"relative_path": map[string]any{"type": "string"},
				},
			},
		},
		{
			Name:        "read_session_turns",
			Description: "Read-only paginated transcript turns for a single archived session (automatically redacted when enabled).",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"device_id", "source_id", "relative_path"},
				"properties": map[string]any{
					"device_id":        map[string]any{"type": "string"},
					"source_id":        map[string]any{"type": "string"},
					"relative_path":    map[string]any{"type": "string"},
					"start_turn":       map[string]any{"type": "integer", "description": "0-based starting turn index (default 0)"},
					"limit":            map[string]any{"type": "integer", "description": "Number of turns to return (default 20, max 60)"},
					"include_thinking": map[string]any{"type": "boolean", "description": "Include model reasoning/thinking blocks (default false)"},
					"max_tool_chars":   map[string]any{"type": "integer", "description": "Truncate each tool input/output to N characters (default 1500)"},
				},
			},
		},
		{
			Name:        "find_sessions_by_file",
			Description: "Read-only lookup of archived sessions that read, edited, or wrote a given file path or filename.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"query"},
				"properties": map[string]any{
					"query":   map[string]any{"type": "string", "description": "Filename or path fragment (e.g. daemon.go or internal/service/daemon.go)"},
					"action":  map[string]any{"type": "string", "enum": []string{"all", "modified", "edit", "write", "read"}, "description": "Filter by file operation type (default all)"},
					"agent":   map[string]any{"type": "string"},
					"project": map[string]any{"type": "string"},
					"limit":   map[string]any{"type": "integer", "description": "Max matches (default 30, max 100)"},
				},
			},
		},
		{
			Name:        "list_experience_cards",
			Description: "Read-only list of curated active personal experience cards (coding standards, workflow preferences, pitfalls).",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"category": map[string]any{"type": "string", "enum": []string{"all", "coding", "workflow", "pitfall", "style", "other"}},
					"query":    map[string]any{"type": "string", "description": "Optional keyword filter"},
				},
			},
		},
		{
			Name:        "list_digests",
			Description: "Read-only list of saved daily and weekly work digests generated from archived sessions.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"kind":  map[string]any{"type": "string", "enum": []string{"all", "daily", "weekly"}},
					"limit": map[string]any{"type": "integer", "description": "Maximum number of digests to return (default 10, max 30)"},
				},
			},
		},
	}
}

func jsonToolResult(v any) toolCallResult {
	b, _ := json.MarshalIndent(v, "", "  ")
	return toolCallResult{
		Content: []toolContent{{Type: "text", Text: string(b)}},
	}
}

func errToolResult(err error) toolCallResult {
	return toolCallResult{
		IsError: true,
		Content: []toolContent{{Type: "text", Text: err.Error()}},
	}
}

func (s *Server) maybeRedact(text string) string {
	if !s.redactOutput || strings.TrimSpace(text) == "" {
		return text
	}
	redacted, _ := ai.RedactText(text, s.redactCfg, false)
	return redacted
}

func (s *Server) callTool(name string, rawArgs json.RawMessage) toolCallResult {
	switch name {
	case "search_sessions":
		var args struct {
			Query   string `json:"query"`
			Agent   string `json:"agent"`
			Account string `json:"account"`
			Project string `json:"project"`
			Days    int    `json:"days"`
			Limit   int    `json:"limit"`
		}
		if len(rawArgs) > 0 {
			_ = json.Unmarshal(rawArgs, &args)
		}
		limit := args.Limit
		if limit <= 0 {
			limit = 15
		}
		if limit > 50 {
			limit = 50
		}
		res, err := indexer.ListSessions(s.cfg, s.stateDir, protocol.SessionListRequest{
			Query:      strings.TrimSpace(args.Query),
			Agent:      strings.TrimSpace(args.Agent),
			Account:    strings.TrimSpace(args.Account),
			Project:    strings.TrimSpace(args.Project),
			SinceDays:  args.Days,
			HideEmpty:  true,
			IncludeAux: false,
			Sort:       "recent",
			Limit:      limit,
		})
		if err != nil {
			return errToolResult(err)
		}
		ai.EnrichSessionList(s.cfg.ArchiveRoot, res)
		type item struct {
			DeviceID       string                   `json:"device_id"`
			DeviceLabel    string                   `json:"device_label"`
			SourceID       string                   `json:"source_id"`
			Agent          string                   `json:"agent"`
			Account        string                   `json:"account,omitempty"`
			RelativePath   string                   `json:"relative_path"`
			Title          string                   `json:"title"`
			AITitle        string                   `json:"ai_title,omitempty"`
			AISummaryBrief string                   `json:"ai_summary_brief,omitempty"`
			Project        string                   `json:"project"`
			Turns          int                      `json:"turns"`
			LastActivityMS int64                    `json:"last_activity_ms,omitempty"`
			FirstMatchTurn *int                     `json:"first_match_turn,omitempty"`
			Snippets       []protocol.SearchSnippet `json:"snippets,omitempty"`
		}
		items := make([]item, 0, len(res.Sessions))
		for _, sess := range res.Sessions {
			snips := sess.Snippets
			if s.redactOutput && len(snips) > 0 {
				redacted := make([]protocol.SearchSnippet, len(snips))
				for i, sn := range snips {
					sn.Text = s.maybeRedact(sn.Text)
					sn.Parts = nil
					redacted[i] = sn
				}
				snips = redacted
			}
			items = append(items, item{
				DeviceID:       sess.DeviceID,
				DeviceLabel:    sess.DeviceLabel,
				SourceID:       sess.SourceID,
				Agent:          sess.Agent,
				Account:        sess.Account,
				RelativePath:   sess.RelativePath,
				Title:          sess.Title,
				AITitle:        sess.AITitle,
				AISummaryBrief: sess.AISummaryBrief,
				Project:        sess.Project,
				Turns:          sess.Turns,
				LastActivityMS: sess.LastActivityMS,
				FirstMatchTurn: sess.FirstMatchTurn,
				Snippets:       snips,
			})
		}
		return jsonToolResult(map[string]any{
			"total":    res.Total,
			"returned": len(items),
			"sessions": items,
		})

	case "get_session_overview":
		var args struct {
			DeviceID     string `json:"device_id"`
			SourceID     string `json:"source_id"`
			RelativePath string `json:"relative_path"`
		}
		if err := json.Unmarshal(rawArgs, &args); err != nil {
			return errToolResult(errors.New("invalid arguments"))
		}
		if args.DeviceID == "" || args.SourceID == "" || args.RelativePath == "" {
			return errToolResult(errors.New("device_id, source_id, and relative_path are required"))
		}
		preview, err := indexer.PreviewSession(s.cfg, s.stateDir, protocol.SessionPreviewRequest{
			DeviceID:     args.DeviceID,
			SourceID:     args.SourceID,
			RelativePath: args.RelativePath,
			OffsetTurn:   0,
			Limit:        1,
		})
		if err != nil {
			return errToolResult(err)
		}
		ai.EnrichPreview(s.cfg.ArchiveRoot, preview)
		key := protocol.SessionKey{
			DeviceID:     args.DeviceID,
			SourceID:     args.SourceID,
			RelativePath: args.RelativePath,
		}
		var savedSummary string
		if sm, err := ai.LoadSavedSummary(s.cfg.ArchiveRoot, key); err == nil && sm != nil {
			savedSummary = s.maybeRedact(sm.Content)
		}
		toc := make([]protocol.PromptTOCItem, len(preview.PromptTOC))
		for i, item := range preview.PromptTOC {
			item.Text = s.maybeRedact(item.Text)
			toc[i] = item
		}
		return jsonToolResult(map[string]any{
			"device_id":        preview.DeviceID,
			"device_label":     preview.DeviceLabel,
			"source_id":        preview.SourceID,
			"agent":            preview.Agent,
			"account":          preview.Account,
			"relative_path":    preview.RelativePath,
			"title":            preview.Title,
			"ai_title":         preview.AITitle,
			"model":            preview.Model,
			"cwd":              s.maybeRedact(preview.Cwd),
			"total_turns":      preview.TotalTurns,
			"last_activity_ms": preview.LastActivityMS,
			"saved_summary":    savedSummary,
			"prompt_toc":       toc,
			"files_touched":    preview.FilesTouched,
		})

	case "read_session_turns":
		var args struct {
			DeviceID        string `json:"device_id"`
			SourceID        string `json:"source_id"`
			RelativePath    string `json:"relative_path"`
			StartTurn       int    `json:"start_turn"`
			Limit           int    `json:"limit"`
			IncludeThinking bool   `json:"include_thinking"`
			MaxToolChars    int    `json:"max_tool_chars"`
		}
		if err := json.Unmarshal(rawArgs, &args); err != nil {
			return errToolResult(errors.New("invalid arguments"))
		}
		if args.DeviceID == "" || args.SourceID == "" || args.RelativePath == "" {
			return errToolResult(errors.New("device_id, source_id, and relative_path are required"))
		}
		limit := args.Limit
		if limit <= 0 {
			limit = 20
		}
		if limit > 60 {
			limit = 60
		}
		maxTool := args.MaxToolChars
		if maxTool <= 0 {
			maxTool = 1500
		}
		if maxTool > 8000 {
			maxTool = 8000
		}
		preview, err := indexer.PreviewSession(s.cfg, s.stateDir, protocol.SessionPreviewRequest{
			DeviceID:     args.DeviceID,
			SourceID:     args.SourceID,
			RelativePath: args.RelativePath,
			OffsetTurn:   args.StartTurn,
			Limit:        limit,
		})
		if err != nil {
			return errToolResult(err)
		}
		turns := make([]protocol.PreviewTurn, 0, len(preview.Turns))
		for _, t := range preview.Turns {
			t.Text = s.maybeRedact(t.Text)
			if args.IncludeThinking {
				t.Thinking = s.maybeRedact(t.Thinking)
			} else {
				t.Thinking = ""
			}
			for i := range t.Tools {
				t.Tools[i].Input = clipText(s.maybeRedact(t.Tools[i].Input), maxTool)
				t.Tools[i].Output = clipText(s.maybeRedact(t.Tools[i].Output), maxTool)
			}
			t.ToolInput = clipText(s.maybeRedact(t.ToolInput), maxTool)
			t.ToolOutput = clipText(s.maybeRedact(t.ToolOutput), maxTool)
			turns = append(turns, t)
		}
		return jsonToolResult(map[string]any{
			"total_turns": preview.TotalTurns,
			"offset_turn": preview.OffsetTurn,
			"has_more":    preview.HasMore,
			"redacted":    s.redactOutput,
			"turns":       turns,
		})

	case "find_sessions_by_file":
		var args struct {
			Query   string `json:"query"`
			Action  string `json:"action"`
			Agent   string `json:"agent"`
			Project string `json:"project"`
			Limit   int    `json:"limit"`
		}
		if err := json.Unmarshal(rawArgs, &args); err != nil {
			return errToolResult(errors.New("invalid arguments"))
		}
		if strings.TrimSpace(args.Query) == "" {
			return errToolResult(errors.New("query is required"))
		}
		limit := args.Limit
		if limit <= 0 {
			limit = 30
		}
		if limit > 100 {
			limit = 100
		}
		res, err := indexer.FindSessionsByFile(s.cfg, s.stateDir, protocol.FileSearchRequest{
			Query:   args.Query,
			Action:  args.Action,
			Agent:   args.Agent,
			Project: args.Project,
			Limit:   limit,
		})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return errToolResult(err)
		}
		ai.EnrichFileSearchResult(s.cfg.ArchiveRoot, res)
		return jsonToolResult(res)

	case "list_experience_cards":
		var args struct {
			Category string `json:"category"`
			Query    string `json:"query"`
		}
		if len(rawArgs) > 0 {
			_ = json.Unmarshal(rawArgs, &args)
		}
		cards, err := ai.ListCards(s.cfg.ArchiveRoot, protocol.AICardsListRequest{
			Status:   "active",
			Category: args.Category,
			Query:    args.Query,
		})
		if err != nil {
			return errToolResult(err)
		}
		return jsonToolResult(map[string]any{
			"count": len(cards),
			"cards": cards,
		})

	case "list_digests":
		var args struct {
			Kind  string `json:"kind"`
			Limit int    `json:"limit"`
		}
		if len(rawArgs) > 0 {
			_ = json.Unmarshal(rawArgs, &args)
		}
		limit := args.Limit
		if limit <= 0 {
			limit = 10
		}
		if limit > 30 {
			limit = 30
		}
		digests, err := ai.ListDigests(s.cfg.ArchiveRoot, args.Kind)
		if err != nil {
			return errToolResult(err)
		}
		if len(digests) > limit {
			digests = digests[:limit]
		}
		return jsonToolResult(map[string]any{
			"count":   len(digests),
			"digests": digests,
		})

	default:
		return errToolResult(errors.New("unknown read-only tool: " + name))
	}
}

func clipText(s string, maxRunes int) string {
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "…(truncated)"
}
