package indexer

import (
	"regexp"
	"strings"
)

// Only recognize known runtime tags. Bodies may contain Markdown, code and
// unescaped XML, so keep the original bytes instead of decoding the contents.
var contextTag = regexp.MustCompile(`(?i)<(/?)(` +
	`instructions|environment_context|permissions instructions|collaboration_mode|user_instructions|` +
	`developer_instructions|system_instructions|skill|turn_aborted|subagent_notification|` +
	`system[-_]reminder|command-message|command-name|command-args|local-command-caveat|` +
	`local-command-stdout|local-command-stderr|ide_opened_file|ide_selection|task-notification|` +
	`bash-input|bash-stdout|bash-stderr|teammate-message|` +
	`system|system[-_]message|additional_metadata|user_information|user_settings_change|runtime[-_]context|system[-_]prompt` +
	`)(?:\s+[^<>]*)?>`)

var agentsHeading = regexp.MustCompile(`(?im)^#[ \t]+AGENTS\.md[ \t]+instructions\b`)

// splitUserContext keeps the span from the first to the last piece of prose.
// This extracts consecutive envelopes at either edge without rewriting XML
// examples or whitespace inside the user's request.
func splitUserContext(text string) (before, user, after string) {
	text = strings.TrimSpace(text)
	if !strings.HasPrefix(text, "<") && !strings.HasSuffix(text, ">") && !strings.Contains(text, "#") {
		return "", text, ""
	}
	start, end := 0, 0
	for pos := 0; pos < len(text); {
		left, right := nextContextBlock(text[pos:])
		if left < 0 {
			left, right = len(text)-pos, len(text)-pos
		}
		gap := text[pos : pos+left]
		// Codex prefixes the instructions block with a path-specific heading.
		// Older records may contain only the heading and unwrapped rules.
		if heading := agentsHeading.FindStringIndex(gap); heading != nil &&
			(heading[0] == 0 || !strings.Contains(gap, "```")) {
			gap = gap[:heading[0]]
		}
		if strings.TrimSpace(gap) != "" {
			end = pos + len(gap)
			// Preserve inline examples such as "Explain this tag: <...>".
			if strings.HasSuffix(strings.TrimRight(gap, " \t"), ":") {
				end = pos + right
			}
		} else if end == 0 {
			start = pos + right
		}
		pos += right
	}
	if end == 0 {
		return text, "", ""
	}
	before = strings.TrimSpace(text[:start])
	user = strings.TrimSpace(text[start:end])
	after = strings.TrimSpace(text[end:])
	// A tiny retained request must not keep a large discarded context alive.
	if len(text)-len(user) > len(user) {
		user = strings.Clone(user)
	}
	return before, user, after
}

// Match nested copies of the same tag, including skill tags with attributes.
func nextContextBlock(text string) (start, end int) {
	var name string
	depth := 0
	for pos := 0; pos < len(text); {
		match := contextTag.FindStringSubmatchIndex(text[pos:])
		if match == nil {
			break
		}
		tag := text[pos+match[4] : pos+match[5]]
		closing := match[2] != match[3]
		if depth == 0 && !closing {
			name, start = tag, pos+match[0]
		}
		pos += match[1]
		if !strings.EqualFold(tag, name) {
			continue
		}
		if !closing {
			depth++
			continue
		}
		depth--
		if depth == 0 {
			return start, pos
		}
	}
	// A bounded transcript read can cut off the end of a leading block.
	if depth > 0 && strings.TrimSpace(text[:start]) == "" {
		return start, len(text)
	}
	return -1, -1
}

// Explicit titles may be truncated copies of an injected record. Reject
// partial envelopes too so the first genuine request can supply the title.
func cleanSessionTitle(title string) string {
	// Markdown title sources may have already stripped the heading marker.
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(title)), "agents.md instructions") {
		return ""
	}
	_, title, _ = splitUserContext(title)
	return sanitizeShortText(title, maxTitleRunes)
}
