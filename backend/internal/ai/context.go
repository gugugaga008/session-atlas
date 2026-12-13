package ai

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

const (
	compactToolOutputLimit = 400
	compactTurnTextLimit   = 8000
	maxTotalContextChars   = 240_000
)

// EstimateTokens gives a fast, dependency-free token estimate (CJK ~1.5
// runes/token, ASCII ~4 chars/token).
func EstimateTokens(text string) int {
	if text == "" {
		return 0
	}
	cjk := 0
	ascii := 0
	for _, r := range text {
		if r > 0x7f {
			cjk++
		} else {
			ascii++
		}
	}
	tokens := int(float64(cjk)*0.7) + (ascii+3)/4
	if tokens < 1 {
		return 1
	}
	return tokens
}

// BuiltContext holds the assembled, redacted text ready for an AI model call.
type BuiltContext struct {
	Text         string
	SessionCount int
	TurnCount    int
	Chars        int
	Tokens       int
	Hits         []protocol.RedactionHit
	Labels       []protocol.SessionContextLabel
}

// BuildSessionsContext loads 1..N sessions read-only through indexer.PreviewSession
// (preserving the managed source whitelist), applies compact/full pruning, and
// runs the pre-send redaction pipeline.
func BuildSessionsContext(
	cfg protocol.Config,
	stateDir string,
	keys []protocol.SessionKey,
	compact bool,
	redaction protocol.RedactionConfig,
	isLocalProvider bool,
) (*BuiltContext, error) {
	if len(keys) == 0 {
		return nil, fmt.Errorf("请至少选择一条会话")
	}
	var b strings.Builder
	totalTurns := 0
	labels := make([]protocol.SessionContextLabel, 0, len(keys))

	for idx, key := range keys {
		preview, err := indexer.PreviewSession(cfg, stateDir, protocol.SessionPreviewRequest{
			DeviceID:     key.DeviceID,
			SourceID:     key.SourceID,
			RelativePath: key.RelativePath,
			OffsetTurn:   0,
			Limit:        2000,
		})
		if err != nil {
			return nil, fmt.Errorf("读取会话失败 (%s): %w", key.RelativePath, err)
		}
		label := sessionTag(idx)
		title := preview.Title
		if preview.AITitle != "" {
			title = preview.AITitle
		}
		if title == "" {
			title = preview.RelativePath
		}
		labels = append(labels, protocol.SessionContextLabel{
			Label: label,
			Title: title,
			Key:   key,
		})
		fmt.Fprintf(&b, "=== 会话 %s: %s ===\n", label, title)
		fmt.Fprintf(&b, "Agent: %s | 设备: %s | 项目/目录: %s | 轮次: %d\n\n",
			preview.Agent, preview.DeviceLabel, preview.Cwd, preview.TotalTurns)

		for _, turn := range preview.Turns {
			totalTurns++
			turnNum := turn.TurnIndex + 1
			role := strings.ToUpper(turn.Role)
			text := strings.TrimSpace(turn.Text)
			if compact && utf8.RuneCountInString(text) > compactTurnTextLimit {
				runes := []rune(text)
				text = string(runes[:compactTurnTextLimit]) + fmt.Sprintf("\n…[已精简，原长 %d 字符]", len(runes))
			}
			if text != "" {
				fmt.Fprintf(&b, "[会话 %s · 第 %d 轮] (%s)\n%s\n\n", label, turnNum, role, text)
			}
			if !compact && strings.TrimSpace(turn.Thinking) != "" {
				fmt.Fprintf(&b, "[会话 %s · 第 %d 轮 · 思考]\n%s\n\n", label, turnNum, strings.TrimSpace(turn.Thinking))
			}
			tools := turn.Tools
			if len(tools) == 0 && turn.ToolName != "" {
				tools = []protocol.PreviewTool{{
					Name:     turn.ToolName,
					Category: turn.Category,
					Input:    turn.ToolInput,
					Output:   turn.ToolOutput,
					IsError:  turn.IsError,
				}}
			}
			for _, tl := range tools {
				status := "OK"
				if tl.IsError {
					status = "ERROR"
				}
				inStr := strings.TrimSpace(tl.Input)
				if compact && len(inStr) > 300 {
					inStr = inStr[:300] + "…"
				}
				fmt.Fprintf(&b, "[会话 %s · 第 %d 轮 · 工具 %s (%s)] %s\n", label, turnNum, tl.Name, status, inStr)
				outStr := strings.TrimSpace(tl.Output)
				if outStr != "" {
					if compact && !tl.IsError && len(outStr) > compactToolOutputLimit {
						fmt.Fprintf(&b, "  输出: %s… [已精简，原长 %d 字符]\n", outStr[:compactToolOutputLimit], len(outStr))
					} else if compact && tl.IsError && len(outStr) > 1200 {
						fmt.Fprintf(&b, "  报错输出: %s… [已精简]\n", outStr[:1200])
					} else {
						fmt.Fprintf(&b, "  输出: %s\n", outStr)
					}
				}
			}
			if b.Len() > maxTotalContextChars {
				b.WriteString("\n...[已达到单次上下文安全上限，后续轮次已省略]\n")
				break
			}
		}
		b.WriteString("\n")
		if b.Len() > maxTotalContextChars {
			break
		}
	}

	redacted, hits := RedactText(b.String(), redaction, isLocalProvider)
	return &BuiltContext{
		Text:         redacted,
		SessionCount: len(keys),
		TurnCount:    totalTurns,
		Chars:        utf8.RuneCountInString(redacted),
		Tokens:       EstimateTokens(redacted),
		Hits:         hits,
		Labels:       labels,
	}, nil
}

func sessionTag(idx int) string {
	if idx < 26 {
		return string(rune('A' + idx))
	}
	return fmt.Sprintf("S%d", idx+1)
}
