package ai

import (
	"regexp"
	"strings"

	"sessionatlas/internal/protocol"
)

type builtinPattern struct {
	name        string
	re          *regexp.Regexp
	replacement string
}

var builtinRedactionPatterns = []builtinPattern{
	{
		name:        "private_key_block",
		re:          regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`),
		replacement: "[REDACTED_PRIVATE_KEY]",
	},
	{
		name:        "openai_anthropic_key",
		re:          regexp.MustCompile(`\b(sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_\-]{20,})\b`),
		replacement: "[REDACTED_API_KEY]",
	},
	{
		name:        "github_token",
		re:          regexp.MustCompile(`\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b`),
		replacement: "[REDACTED_GITHUB_TOKEN]",
	},
	{
		name:        "aws_access_key",
		re:          regexp.MustCompile(`\b(AKIA[0-9A-Z]{16})\b`),
		replacement: "[REDACTED_AWS_KEY]",
	},
	{
		name:        "google_api_key",
		re:          regexp.MustCompile(`\b(AIza[0-9A-Za-z_\-]{30,})\b`),
		replacement: "[REDACTED_GOOGLE_KEY]",
	},
	{
		name:        "bearer_jwt",
		re:          regexp.MustCompile(`(?i)(Bearer\s+)(eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}|[A-Za-z0-9_\-\.]{24,})`),
		replacement: "${1}[REDACTED_TOKEN]",
	},
	{
		name:        "db_connection_url",
		re:          regexp.MustCompile(`\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://)([^/\s:@]+):([^/\s@]+)@`),
		replacement: "${1}[REDACTED_USER]:[REDACTED_PASS]@",
	},
	{
		name:        "secret_assignment",
		re:          regexp.MustCompile(`(?i)\b([A-Z0-9_]*(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|PASSWORD|PASSWD|CLIENT_SECRET)\s*[:=]\s*["']?)([A-Za-z0-9_\-\./+=]{8,})(["']?)`),
		replacement: "${1}[REDACTED_SECRET]${3}",
	},
}

var (
	unixHomeRe = regexp.MustCompile(`(/(?:Users|home)/)([^/\s"'` + "`" + `]+)(/)`)
	winHomeRe  = regexp.MustCompile(`(?i)([A-Z]:\\Users\\)([^\\\s"'` + "`" + `]+)(\\)`)
)

// RedactText applies pre-send redaction strictly before dispatching text to an
// AI model. Never call this on local indexing or Syncthing backup files.
func RedactText(text string, cfg protocol.RedactionConfig, isLocalProvider bool) (string, []protocol.RedactionHit) {
	if !cfg.Enabled || (cfg.SkipForLocal && isLocalProvider) || text == "" {
		return text, nil
	}
	out := text
	hits := []protocol.RedactionHit{}

	for _, pat := range builtinRedactionPatterns {
		matches := pat.re.FindAllStringIndex(out, -1)
		if len(matches) > 0 {
			out = pat.re.ReplaceAllString(out, pat.replacement)
			hits = append(hits, protocol.RedactionHit{Rule: pat.name, Count: len(matches)})
		}
	}

	if cfg.MaskUsernamePath {
		uMatches := unixHomeRe.FindAllStringIndex(out, -1)
		if len(uMatches) > 0 {
			out = unixHomeRe.ReplaceAllString(out, "${1}<user>${3}")
		}
		wMatches := winHomeRe.FindAllStringIndex(out, -1)
		if len(wMatches) > 0 {
			out = winHomeRe.ReplaceAllString(out, "${1}<user>${3}")
		}
		if total := len(uMatches) + len(wMatches); total > 0 {
			hits = append(hits, protocol.RedactionHit{Rule: "username_path", Count: total})
		}
	}

	for _, rule := range cfg.CustomRules {
		if !rule.Enabled || strings.TrimSpace(rule.Pattern) == "" {
			continue
		}
		repl := rule.Replacement
		if repl == "" {
			repl = "[REDACTED]"
		}
		ruleName := rule.Name
		if ruleName == "" {
			ruleName = "custom"
		}
		if rule.IsRegex {
			re, err := regexp.Compile(rule.Pattern)
			if err != nil {
				continue
			}
			m := re.FindAllStringIndex(out, -1)
			if len(m) > 0 {
				out = re.ReplaceAllString(out, repl)
				hits = append(hits, protocol.RedactionHit{Rule: ruleName, Count: len(m)})
			}
		} else {
			count := strings.Count(out, rule.Pattern)
			if count > 0 {
				out = strings.ReplaceAll(out, rule.Pattern, repl)
				hits = append(hits, protocol.RedactionHit{Rule: ruleName, Count: count})
			}
		}
	}

	return out, hits
}
