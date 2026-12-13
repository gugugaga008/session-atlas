package indexer

// Strictly read-only, cross-platform Antigravity active Google account
// detection. Never modifies, locks, or writes into any Antigravity directory,
// and never reads, logs, caches, or persists OAuth tokens, API keys, cookies,
// passwords, or raw credential files. Only a normalized non-sensitive account
// identifier (email address) is returned; any failure silently degrades to "".

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode"

	_ "modernc.org/sqlite"
)

const (
	envAntigravityAppDir   = "ANTIGRAVITY_APP_DIR"
	maxAccountJSONBytes    = 1 << 20 // 1 MiB safety cap
	maxAccountRunes        = 120
	antigravityStateDBName = "state.vscdb"
)

// detectAntigravityAccountFn allows deterministic unit tests without mutating
// process-wide environment variables.
var detectAntigravityAccountFn = detectAntigravityAccountDefault

func detectAntigravityAccount() string {
	return normalizeAccountID(detectAntigravityAccountFn())
}

// DetectAntigravityAccount returns the currently signed-in non-sensitive
// Antigravity Google account identifier (e.g. "user@gmail.com") by inspecting
// Antigravity's local application storage strictly read-only. Returns "" if
// unavailable, locked, unauthenticated, or unreadable.
func DetectAntigravityAccount() string {
	return detectAntigravityAccount()
}

func detectAntigravityAccountDefault() string {
	for _, dir := range antigravityAppDirs() {
		if acc := detectAntigravityAccountInDir(dir); acc != "" {
			return acc
		}
	}
	return ""
}

func antigravityAppDirs() []string {
	if override := strings.TrimSpace(os.Getenv(envAntigravityAppDir)); override != "" {
		return []string{filepath.Clean(override)}
	}
	var dirs []string
	seen := map[string]bool{}
	add := func(p string) {
		p = strings.TrimSpace(p)
		if p == "" {
			return
		}
		clean := filepath.Clean(p)
		key := strings.ToLower(clean)
		if seen[key] {
			return
		}
		seen[key] = true
		dirs = append(dirs, clean)
	}
	if runtime.GOOS == "windows" {
		if appData := strings.TrimSpace(os.Getenv("APPDATA")); appData != "" {
			add(filepath.Join(appData, "Antigravity"))
		}
	}
	if cfgDir, err := os.UserConfigDir(); err == nil && strings.TrimSpace(cfgDir) != "" {
		add(filepath.Join(cfgDir, "Antigravity"))
	}
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		switch runtime.GOOS {
		case "darwin":
			add(filepath.Join(home, "Library", "Application Support", "Antigravity"))
		case "linux":
			add(filepath.Join(home, ".config", "Antigravity"))
		}
	}
	return dirs
}

func detectAntigravityAccountInDir(appDir string) string {
	st, err := os.Lstat(appDir)
	if err != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return ""
	}
	// 1. Check lightweight JSON storage files first (fast, zero SQLite overhead).
	for _, rel := range []string{
		"app_storage.json",
		filepath.Join("User", "globalStorage", "storage.json"),
	} {
		if acc := readAccountFromJSONFile(filepath.Join(appDir, rel)); acc != "" {
			return acc
		}
	}
	// 2. Check VS Code / Antigravity state.vscdb strictly read-only & immutable.
	for _, rel := range []string{
		filepath.Join("User", "globalStorage", antigravityStateDBName),
		antigravityStateDBName,
	} {
		if acc := readAccountFromStateVSCDB(filepath.Join(appDir, rel)); acc != "" {
			return acc
		}
	}
	return ""
}

func readAccountFromJSONFile(p string) string {
	st, err := os.Lstat(p)
	if err != nil || !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() == 0 {
		return ""
	}
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxAccountJSONBytes))
	if err != nil || len(data) == 0 {
		return ""
	}
	var root any
	if err := json.Unmarshal(data, &root); err != nil {
		return ""
	}
	return extractAccountFromValue(root, 0)
}

func readAccountFromStateVSCDB(dbPath string) string {
	st, err := os.Lstat(dbPath)
	if err != nil || !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 || st.Size() == 0 {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	db, err := sql.Open("sqlite", sqliteReadOnlyDSN(dbPath))
	if err != nil {
		return ""
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	// Targeted read-only query on ItemTable for known non-secret status/account
	// keys. Explicitly excludes secret/token/password/cookie keys.
	const query = `
		SELECT key, value FROM ItemTable
		WHERE key IN (
			'antigravityAuthStatus',
			'antigravity.authStatus',
			'antigravity.user',
			'antigravity.account',
			'google.antigravity.account',
			'google.geminicodeassist.account',
			'user.email'
		)
		OR (
			(lower(key) LIKE '%authstatus%' OR lower(key) LIKE '%account%' OR lower(key) LIKE '%email%')
			AND lower(key) NOT LIKE '%token%'
			AND lower(key) NOT LIKE '%secret%'
			AND lower(key) NOT LIKE '%password%'
			AND lower(key) NOT LIKE '%cookie%'
			AND lower(key) NOT LIKE '%credential%'
			AND lower(key) NOT LIKE '%apikey%'
			AND lower(key) NOT LIKE '%api_key%'
		)
		LIMIT 32
	`
	rows, err := db.QueryContext(ctx, query)
	if err != nil {
		return ""
	}
	defer rows.Close()

	// Prefer antigravityAuthStatus if multiple rows match.
	fallback := ""
	for rows.Next() {
		var key string
		var raw []byte
		if err := rows.Scan(&key, &raw); err != nil {
			continue
		}
		if isSensitiveKeyName(key) || len(raw) == 0 || len(raw) > maxAccountJSONBytes {
			continue
		}
		acc := extractAccountFromRawField(raw)
		if acc == "" {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(key), "antigravityAuthStatus") {
			return acc
		}
		if fallback == "" {
			fallback = acc
		}
	}
	return fallback
}

func extractAccountFromRawField(raw []byte) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return ""
	}
	if acc := normalizeAccountEmail(trimmed); acc != "" {
		return acc
	}
	var parsed any
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return ""
	}
	return extractAccountFromValue(parsed, 0)
}

func isSensitiveKeyName(key string) bool {
	lower := strings.ToLower(strings.TrimSpace(key))
	for _, needle := range []string{
		"token", "secret", "password", "passwd", "cookie",
		"credential", "refresh", "access", "apikey", "api_key",
		"private", "jwt", "bearer", "session", "oauth",
	} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

// extractAccountFromValue walks a bounded JSON structure looking ONLY at
// non-sensitive account/email fields. Any sensitive key is skipped untouched.
func extractAccountFromValue(v any, depth int) string {
	if depth > 5 || v == nil {
		return ""
	}
	switch typed := v.(type) {
	case string:
		trimmed := strings.TrimSpace(typed)
		if acc := normalizeAccountEmail(trimmed); acc != "" {
			return acc
		}
		// Some VS Code/Electron stores JSON-encode nested objects as strings.
		if strings.HasPrefix(trimmed, "{") && len(trimmed) <= maxAccountJSONBytes {
			var nested any
			if json.Unmarshal([]byte(trimmed), &nested) == nil {
				return extractAccountFromValue(nested, depth+1)
			}
		}
		return ""
	case map[string]any:
		// First pass: direct non-sensitive email/account keys.
		for _, preferred := range []string{
			"email", "userEmail", "user_email", "accountEmail", "account_email",
			"activeAccount", "active_account", "currentAccount", "current_account",
			"antigravityAuthStatus",
		} {
			for k, val := range typed {
				if !strings.EqualFold(k, preferred) || isSensitiveKeyName(k) {
					continue
				}
				if acc := extractAccountFromValue(val, depth+1); acc != "" {
					return acc
				}
			}
		}
		// Second pass: safe nested container keys (user/account/profile/authStatus).
		for k, val := range typed {
			if isSensitiveKeyName(k) {
				continue
			}
			lower := strings.ToLower(k)
			if strings.Contains(lower, "email") ||
				strings.Contains(lower, "account") ||
				strings.Contains(lower, "user") ||
				strings.Contains(lower, "profile") ||
				strings.Contains(lower, "authstatus") {
				if acc := extractAccountFromValue(val, depth+1); acc != "" {
					return acc
				}
			}
		}
		return ""
	case []any:
		for i, item := range typed {
			if i >= 16 {
				break
			}
			if acc := extractAccountFromValue(item, depth+1); acc != "" {
				return acc
			}
		}
		return ""
	default:
		return ""
	}
}

// normalizeAccountEmail validates and normalizes a Google/email account string.
func normalizeAccountEmail(s string) string {
	s = strings.TrimSpace(strings.Trim(s, `"'`))
	if s == "" || len(s) > maxAccountRunes {
		return ""
	}
	if strings.ContainsAny(s, " \t\r\n/\\:;<>()[]{},\"'") {
		return ""
	}
	at := strings.IndexByte(s, '@')
	if at <= 0 || at >= len(s)-3 || strings.IndexByte(s[at+1:], '@') >= 0 {
		return ""
	}
	domain := s[at+1:]
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") {
		return ""
	}
	for _, r := range s {
		if r < 0x21 || r == 0x7f || unicode.IsSpace(r) {
			return ""
		}
	}
	return strings.ToLower(s)
}

// normalizeAccountID normalizes an account identifier while rejecting tokens
// or secrets (e.g. JWTs, OAuth tokens, API keys).
func normalizeAccountID(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	if email := normalizeAccountEmail(s); email != "" {
		return email
	}
	// Reject obvious token / secret shapes even if passed via test injection.
	lower := strings.ToLower(s)
	for _, prefix := range []string{"eyj", "ya29.", "aiza", "sk-", "ghp_", "gho_", "bearer "} {
		if strings.HasPrefix(lower, prefix) {
			return ""
		}
	}
	if len(s) > maxAccountRunes || strings.ContainsAny(s, "\r\n\t") {
		return ""
	}
	return sanitizeShortText(s, maxAccountRunes)
}
