package protocol

// AIProvider defines one configured model endpoint (preset or custom).
// APIKey is strictly stored in local .sync/ai-config.json (0600) and never synced.
type AIProvider struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Protocol       string            `json:"protocol"` // openai | openai-responses | anthropic | gemini
	BaseURL        string            `json:"base_url"`
	APIKey         string            `json:"api_key,omitempty"`
	Icon           string            `json:"icon,omitempty"`
	Models         []string          `json:"models,omitempty"`
	DefaultModel   string            `json:"default_model,omitempty"`
	ExtraEndpoints []string          `json:"extra_endpoints,omitempty"`
	Headers        map[string]string `json:"headers,omitempty"`
	TimeoutSec     int               `json:"timeout_sec,omitempty"`
	IsLocal        bool              `json:"is_local,omitempty"`
	Preset         bool              `json:"preset,omitempty"`
	Enabled        bool              `json:"enabled"`
}

// AIRoute maps a functional scenario (title/summary/chat/handoff/cards/default)
// to a specific provider, model, temperature, and optional custom prompt template.
type AIRoute struct {
	ProviderID     string  `json:"provider_id"`
	Model          string  `json:"model"`
	Temperature    float64 `json:"temperature"`
	PromptTemplate string  `json:"prompt_template,omitempty"`
}

type RedactionRule struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Pattern     string `json:"pattern"`
	IsRegex     bool   `json:"is_regex"`
	Replacement string `json:"replacement"`
	Enabled     bool   `json:"enabled"`
}

type RedactionConfig struct {
	Enabled          bool            `json:"enabled"`
	SkipForLocal     bool            `json:"skip_for_local"`
	MaskUsernamePath bool            `json:"mask_username_path"`
	CustomRules      []RedactionRule `json:"custom_rules"`
}

type TitlePolicyConfig struct {
	MinTurns         int    `json:"min_turns"`
	MinChars         int    `json:"min_chars"`
	TriggerMode      string `json:"trigger_mode"` // idle_auto | fix_poor | manual
	IdleMinutes      int    `json:"idle_minutes"`
	AutoRerunEnabled bool   `json:"auto_rerun_enabled"`
	RerunTurnDelta   int    `json:"rerun_turn_delta"`
}

type AISyncConfig struct {
	SyncTitles    bool `json:"sync_titles"`
	SyncSummaries bool `json:"sync_summaries"`
	SyncCards     bool `json:"sync_cards"`
	SyncTemplates bool `json:"sync_templates"`
	SyncDigests   bool `json:"sync_digests"`
}

type CardsPolicyConfig struct {
	AutoExtractEnabled     bool `json:"auto_extract_enabled"`
	AutoExtractMinSessions int  `json:"auto_extract_min_sessions"`
}

type DigestPolicyConfig struct {
	AutoDailyEnabled  bool   `json:"auto_daily_enabled"`
	DailyTime         string `json:"daily_time"`          // "HH:MM" local time, e.g. "21:00"
	AutoWeeklyEnabled bool   `json:"auto_weekly_enabled"` // weekly auto digest
	WeeklyDay         int    `json:"weekly_day"`          // 0=Sun .. 6=Sat, default 0 (Sun)
	WeeklyTime        string `json:"weekly_time"`         // "HH:MM" local time, e.g. "21:00"
	MinTurns          int    `json:"min_turns"`           // filter out short noise sessions
	Compact           bool   `json:"compact"`
}

type AIConfig struct {
	Providers    []AIProvider       `json:"providers"`
	Routes       map[string]AIRoute `json:"routes"`
	Redaction    RedactionConfig    `json:"redaction"`
	TitlePolicy  TitlePolicyConfig  `json:"title_policy"`
	SyncPolicy   AISyncConfig       `json:"sync_policy"`
	CardsPolicy  CardsPolicyConfig  `json:"cards_policy"`
	DigestPolicy DigestPolicyConfig `json:"digest_policy"`
}

type AIProviderTestRequest struct {
	Provider   AIProvider `json:"provider"`
	Mode       string     `json:"mode,omitempty"`        // test | fetch_models | detect_protocol | probe_models
	ProbeModel string     `json:"probe_model,omitempty"` // optional single model for protocol/model probe
}

type AIModelProbeResult struct {
	Model     string `json:"model"`
	OK        bool   `json:"ok"`
	LatencyMS int64  `json:"latency_ms"`
	Message   string `json:"message,omitempty"`
}

type AIProviderTestResult struct {
	ProviderID       string               `json:"provider_id"`
	OK               bool                 `json:"ok"`
	LatencyMS        int64                `json:"latency_ms"`
	Models           []string             `json:"models,omitempty"`
	DetectedProtocol string               `json:"detected_protocol,omitempty"`
	ModelResults     []AIModelProbeResult `json:"model_results,omitempty"`
	Message          string               `json:"message"`
}

type RedactionHit struct {
	Rule  string `json:"rule"`
	Count int    `json:"count"`
}

type SessionContextLabel struct {
	Label string     `json:"label"`
	Title string     `json:"title"`
	Key   SessionKey `json:"key"`
}

type AIEstimateRequest struct {
	Keys     []SessionKey `json:"keys"`
	Compact  bool         `json:"compact"`
	Scenario string       `json:"scenario,omitempty"`
}

type AIEstimateResult struct {
	SessionCount    int                   `json:"session_count"`
	TurnCount       int                   `json:"turn_count"`
	EstimatedChars  int                   `json:"estimated_chars"`
	EstimatedTokens int                   `json:"estimated_tokens"`
	Compact         bool                  `json:"compact"`
	RedactedHits    []RedactionHit        `json:"redacted_hits,omitempty"`
	PreviewText     string                `json:"preview_text"`
	Labels          []SessionContextLabel `json:"labels,omitempty"`
}

// M4: AI Short Title
type AIGenerateTitleRequest struct {
	Keys        []SessionKey `json:"keys"`
	Force       bool         `json:"force,omitempty"`
	CustomTitle string       `json:"custom_title,omitempty"` // manual edit without calling LLM
}

type AITitleResult struct {
	Key        SessionKey `json:"key"`
	Title      string     `json:"title"`
	TurnsAtGen int        `json:"turns_at_gen"`
	Skipped    bool       `json:"skipped,omitempty"`
	SkipReason string     `json:"skip_reason,omitempty"`
	UpdatedAt  string     `json:"updated_at"`
}

// M4: Single & Batch Summary
type AISummarizeRequest struct {
	Keys           []SessionKey `json:"keys"`
	Template       string       `json:"template,omitempty"` // structured | quick3 | debug | daily | topic | compare | custom
	Compact        bool         `json:"compact"`
	CustomPrompt   string       `json:"custom_prompt,omitempty"`
	ManualOverride string       `json:"manual_override,omitempty"` // save edited summary directly
}

type AIGetSummaryRequest struct {
	Key SessionKey `json:"key"`
}

type AISummaryResult struct {
	Keys      []SessionKey `json:"keys"`
	Template  string       `json:"template"`
	Content   string       `json:"content"`
	Brief     string       `json:"brief,omitempty"`
	UpdatedAt string       `json:"updated_at"`
	Saved     bool         `json:"saved"`
}

// M4: Cross-Device Context Handoff
type AIHandoffRequest struct {
	Keys         []SessionKey `json:"keys"`
	Compact      bool         `json:"compact"`
	CustomPrompt string       `json:"custom_prompt,omitempty"`
}

type AIHandoffResult struct {
	Content   string `json:"content"`
	UpdatedAt string `json:"updated_at"`
}

// M4: Temporary Multi-Session AI Chat (never persisted)
type AIChatMessage struct {
	Role    string `json:"role"` // user | assistant
	Content string `json:"content"`
}

type AIChatRequest struct {
	Keys     []SessionKey    `json:"keys"`
	Compact  bool            `json:"compact"`
	Messages []AIChatMessage `json:"messages"`
}

type AIChatResult struct {
	Reply  string                `json:"reply"`
	Labels []SessionContextLabel `json:"labels,omitempty"`
}

// M5: Experience & Preference Cards (extract-only, never writes external project files)
type ExperienceCard struct {
	ID          string       `json:"id"`
	Title       string       `json:"title"`
	Content     string       `json:"content"`
	Category    string       `json:"category"` // style | coding | workflow | pitfall | other
	Tags        []string     `json:"tags,omitempty"`
	Status      string       `json:"status"` // draft | active | archived | deleted
	Pinned      bool         `json:"pinned,omitempty"`
	SourceKeys  []SessionKey `json:"source_keys,omitempty"`
	DuplicateOf string       `json:"duplicate_of,omitempty"` // hint ID when similar to existing active card
	CreatedAt   string       `json:"created_at"`
	UpdatedAt   string       `json:"updated_at"`
}

type AICardsListRequest struct {
	Status   string `json:"status,omitempty"` // all | draft | active | archived
	Category string `json:"category,omitempty"`
	Query    string `json:"q,omitempty"`
}

type AICardsExtractRequest struct {
	Keys    []SessionKey `json:"keys"`
	Compact bool         `json:"compact"`
}

type AICardsUpsertRequest struct {
	Card ExperienceCard `json:"card"`
}

type AICardsMergeRequest struct {
	TargetID string `json:"target_id"`
	SourceID string `json:"source_id"`
	Title    string `json:"title,omitempty"`
	Content  string `json:"content,omitempty"`
}

type AICardsDeleteRequest struct {
	ID string `json:"id"`
}

// Export Experience Cards to Agent rule templates
type CardsRuleExportRequest struct {
	Format   string   `json:"format"`             // claude_md | agents_md | cursor_mdc
	Category string   `json:"category,omitempty"` // optional filter
	CardIDs  []string `json:"card_ids,omitempty"` // optional explicit selection
	OutDir   string   `json:"out_dir,omitempty"`  // empty = preview only; non-empty = write safely
}

type CardsRuleExportResult struct {
	Format      string `json:"format"`
	Filename    string `json:"filename"`
	Content     string `json:"content"`
	CardCount   int    `json:"card_count"`
	WrittenPath string `json:"written_path,omitempty"`
}

// File-centric session lookup
type FileSearchRequest struct {
	Query   string `json:"q"`
	Action  string `json:"action,omitempty"` // all | modified | edit | write | read
	Agent   string `json:"agent,omitempty"`
	Project string `json:"project,omitempty"`
	Limit   int    `json:"limit,omitempty"` // default 100, max 300
}

type FileSearchMatch struct {
	DeviceID       string `json:"device_id"`
	DeviceLabel    string `json:"device_label"`
	SourceID       string `json:"source_id"`
	Agent          string `json:"agent"`
	RelativePath   string `json:"relative_path"`
	Title          string `json:"title"`
	AITitle        string `json:"ai_title,omitempty"`
	Project        string `json:"project"`
	Local          bool   `json:"local"`
	Recovered      bool   `json:"recovered,omitempty"`
	Turns          int    `json:"turns"`
	LastActivityMS int64  `json:"last_activity_ms,omitempty"`
	MtimeNS        int64  `json:"mtime_ns,omitempty"`
	FilePath       string `json:"file_path"`
	Reads          int    `json:"reads,omitempty"`
	Edits          int    `json:"edits,omitempty"`
	Writes         int    `json:"writes,omitempty"`
	FirstTurn      int    `json:"first_turn"`
	LastTurn       int    `json:"last_turn"`
}

type FileSearchResult struct {
	Query   string            `json:"query"`
	Action  string            `json:"action"`
	Total   int               `json:"total"`
	Matches []FileSearchMatch `json:"matches"`
}

// Daily & Weekly Digests stored under ai-meta/digests/
type DigestItem struct {
	ID           string       `json:"id"`
	Kind         string       `json:"kind"`       // daily | weekly
	PeriodKey    string       `json:"period_key"` // e.g. 2026-12-03 or 2026-W49
	Title        string       `json:"title"`
	Content      string       `json:"content"`
	SessionCount int          `json:"session_count"`
	Projects     []string     `json:"projects,omitempty"`
	SessionKeys  []SessionKey `json:"session_keys,omitempty"`
	CreatedAt    string       `json:"created_at"`
	UpdatedAt    string       `json:"updated_at"`
}

type AIDigestsListRequest struct {
	Kind string `json:"kind,omitempty"` // all | daily | weekly
}

type AIDigestsGenerateRequest struct {
	Kind      string `json:"kind"`                 // daily | weekly
	Preset    string `json:"preset,omitempty"`     // today | yesterday | this_week | last_week
	PeriodKey string `json:"period_key,omitempty"` // optional explicit override
	Compact   *bool  `json:"compact,omitempty"`
	MinTurns  int    `json:"min_turns,omitempty"`
}

type AIDigestsDeleteRequest struct {
	ID string `json:"id"`
}

// Lightweight ai-meta/.stversions management
type MetaVersionItem struct {
	VersionRelPath  string `json:"version_rel_path"`
	OriginalRelPath string `json:"original_rel_path"`
	Category        string `json:"category"` // titles | summaries | cards | digests | templates | other
	Size            int64  `json:"size"`
	Mtime           string `json:"mtime"`
}

type MetaVersionsResult struct {
	Enabled      bool              `json:"enabled"`
	Keep         int               `json:"keep"`
	MaxAgeDays   int               `json:"max_age_days"`
	TotalFiles   int               `json:"total_files"`
	TotalBytes   int64             `json:"total_bytes"`
	CleanedFiles int               `json:"cleaned_files,omitempty"`
	FreedBytes   int64             `json:"freed_bytes,omitempty"`
	Items        []MetaVersionItem `json:"items"`
}

type MetaVersionRestoreRequest struct {
	VersionRelPath string `json:"version_rel_path"`
}

// LAN Read-Only Web Viewer status
type LANWebStatus struct {
	Enabled     bool     `json:"enabled"`
	Running     bool     `json:"running"`
	Port        int      `json:"port"`
	LANOnly     bool     `json:"lan_only"`
	Pin         string   `json:"pin,omitempty"`
	URLs        []string `json:"urls,omitempty"`
	PrimaryURL  string   `json:"primary_url,omitempty"`
	QRLoginURL  string   `json:"qr_login_url,omitempty"`
	QRExpiresAt string   `json:"qr_expires_at,omitempty"`
	Error       string   `json:"error,omitempty"`
}

// Local Read-Only MCP Server info for desktop config helper
type MCPInfoResult struct {
	ExecutablePath string   `json:"executable_path"`
	ConfigPath     string   `json:"config_path"`
	RedactOutput   bool     `json:"redact_output"`
	ReadOnly       bool     `json:"read_only"`
	Tools          []string `json:"tools"`
}
