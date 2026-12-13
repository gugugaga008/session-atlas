package indexer

// Preview assembly: a bounded read-only excerpt is normalized into structured
// turns (Markdown text, collapsed thinking, paired tool blocks) plus session
// metadata. Raw bytes are only exposed through the explicit Raw tab.

import (
	"strings"

	"sessionatlas/internal/protocol"
)

const (
	maxPreviewTurns = 300
	rawExcerptLimit = 8 * 1024
)

func toProtocolTurns(turns []ParsedTurn) []protocol.PreviewTurn {
	out := make([]protocol.PreviewTurn, 0, len(turns))
	for _, turn := range turns {
		row := protocol.PreviewTurn{
			Role:     turn.Role,
			Time:     turn.Time,
			Text:     turn.Text,
			Thinking: turn.Thinking,
		}
		if turn.Tool != nil {
			tool := protocol.PreviewTool{
				ID:        turn.Tool.ID,
				Name:      turn.Tool.Name,
				Category:  turn.Tool.Category,
				Input:     turn.Tool.Input,
				Output:    turn.Tool.Output,
				IsError:   turn.Tool.IsError,
				HasOutput: turn.Tool.HasOutput,
			}
			row.Role = "tool"
			row.Tools = []protocol.PreviewTool{tool}
			// Legacy single-tool fields keep older frontends rendering.
			row.ToolName = tool.Name
			row.ToolInput = tool.Input
			row.ToolOutput = tool.Output
			row.ToolID = tool.ID
			row.Category = tool.Category
			row.IsError = tool.IsError
		}
		if turn.Role == "system" {
			// System prompts are hoisted into SessionPreview.SystemPrompt.
			continue
		}
		out = append(out, row)
	}
	return out
}

// buildPreview turns an already-resolved read-only file into the protocol
// preview object. data is the bounded (decompressed) body actually read.
func buildPreview(entry fileIndexEntry, deviceLabel, target string, data []byte, truncated bool) *protocol.SessionPreview {
	preview := &protocol.SessionPreview{
		DeviceID: entry.DeviceID, DeviceLabel: deviceLabel,
		SourceID: entry.SourceID, Agent: entry.Agent, Account: entry.Account, RelativePath: entry.RelativePath,
		Title: entry.Title, Path: target, Size: entry.Size, MtimeNS: entry.MtimeNS,
		Local: entry.Local, Recovered: entry.Recovered,
		Format: entry.Format, Truncated: truncated,
		Turns: []protocol.PreviewTurn{},

		CreatedMS: entry.effectiveCreatedMS(), LastActivityMS: entry.effectiveLastActivityMS(),
		LastMessageMS: entry.LastMessageMS, TimeFallback: entry.TimeFallback,
	}
	if preview.Format == "" {
		preview.Format = FormatOf(entry.RelativePath)
	}
	notes := []string{}

	if preview.Format == "binary" {
		sample := data
		if len(sample) > 64*1024 {
			sample = sample[:64*1024]
		}
		preview.Note = "此文件为二进制协议格式，已显示可识别的文本片段摘要，不会渲染原始乱码。"
		preview.RawExcerpt = clipText(strings.Join(utf8PrintableRun(sample, 8), "\n"))
		return preview
	}

	parsed := parseSessionData(data, preview.Format, entry.Agent, entry.RelativePath, maxPreviewTurns)
	if parsed.Format != "" {
		preview.Format = parsed.Format
	}
	preview.Model = parsed.Model
	preview.Cwd = parsed.Cwd
	preview.ThinkingLevel = parsed.ThinkingLevel
	preview.SystemPrompt = parsed.SystemPrompt
	preview.Turns = toProtocolTurns(parsed.Turns)
	for i := range preview.Turns {
		preview.Turns[i].TurnIndex = i
	}
	preview.TotalTurns = len(preview.Turns)
	preview.PromptTOC = ExtractPromptTOC(preview.Turns)
	preview.FilesTouched = ExtractFilesTouched(preview.Turns)
	if parsed.Tokens != nil {
		preview.TokenSummary = &protocol.TokenSummary{
			Input: parsed.Tokens.Input, Output: parsed.Tokens.Output,
			CacheRead: parsed.Tokens.CacheRead, CacheWrite: parsed.Tokens.CacheWrite,
		}
	}
	if parsed.Note != "" {
		notes = append(notes, parsed.Note)
	}
	if truncated {
		notes = append(notes, "文件较大，仅解析了前部片段；完整内容请用 AgentsView 打开原文件。")
	}
	preview.Note = strings.Join(notes, "\n")
	if len(data) > 0 {
		excerpt := data
		if len(excerpt) > rawExcerptLimit {
			excerpt = excerpt[:rawExcerptLimit]
		}
		preview.RawExcerpt = clipText(string(excerpt))
	}
	return preview
}

func buildPreviewFromParsed(entry fileIndexEntry, deviceLabel, target string, parsed *ParsedSession, rawExcerpt string, offsetTurn, limit int) *protocol.SessionPreview {
	allTurns := toProtocolTurns(parsed.Turns)
	for i := range allTurns {
		allTurns[i].TurnIndex = i
	}
	total := len(allTurns)
	if limit <= 0 {
		limit = defaultPreviewPageMax
	}
	if offsetTurn < 0 {
		offsetTurn = total - limit
		if offsetTurn < 0 {
			offsetTurn = 0
		}
	}
	if offsetTurn > total {
		offsetTurn = total
	}
	end := offsetTurn + limit
	if end > total {
		end = total
	}
	preview := &protocol.SessionPreview{
		DeviceID: entry.DeviceID, DeviceLabel: deviceLabel,
		SourceID: entry.SourceID, Agent: entry.Agent, Account: entry.Account, RelativePath: entry.RelativePath,
		Title: entry.Title, Model: parsed.Model, Cwd: parsed.Cwd,
		ThinkingLevel: parsed.ThinkingLevel, SystemPrompt: parsed.SystemPrompt,
		Path: target, Size: entry.Size, MtimeNS: entry.MtimeNS,
		Local: entry.Local, Recovered: entry.Recovered,
		Format: parsed.Format, Truncated: parsed.Truncated,
		TotalTurns: total, OffsetTurn: offsetTurn, HasMore: end < total,
		Turns:        allTurns[offsetTurn:end],
		PromptTOC:    ExtractPromptTOC(allTurns),
		FilesTouched: ExtractFilesTouched(allTurns),
		Note:         parsed.Note,
		RawExcerpt:   rawExcerpt,
		CreatedMS:    entry.effectiveCreatedMS(), LastActivityMS: entry.effectiveLastActivityMS(),
		LastMessageMS: entry.LastMessageMS, TimeFallback: entry.TimeFallback,
	}
	if parsed.Tokens != nil {
		preview.TokenSummary = &protocol.TokenSummary{
			Input: parsed.Tokens.Input, Output: parsed.Tokens.Output,
			CacheRead: parsed.Tokens.CacheRead, CacheWrite: parsed.Tokens.CacheWrite,
		}
	}
	return preview
}
