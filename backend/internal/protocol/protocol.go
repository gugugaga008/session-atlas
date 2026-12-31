// Package protocol defines the shared CLI, IPC, and JSON schema contract
// between the Go backend, the Rust Tauri host, and the TypeScript frontend.
package protocol

import "encoding/json"

const (
	SchemaVersion = 1
	AppVersion    = "0.5.72"

	EnvConfigPath    = "SESSION_ATLAS_CONFIG"
	AppConfigDirName = "SessionAtlas"
	ConfigFileName   = "config.json"
	StateDirName     = ".sync"
	ControlFileName  = "control.json"
	ServiceLockName  = "service.lock"
	ArchiveLockName  = ".archive.lock"

	ActionService          = "service"
	ActionStatus           = "status"
	ActionDiscover         = "discover"
	ActionCollect          = "collect"
	ActionInvite           = "invite"
	ActionJoin             = "join"
	ActionSetDirectory     = "set-directory"
	ActionShutdown         = "shutdown"
	ActionSetSourceEnabled = "set-source-enabled"
	ActionListSessions     = "list-sessions"
	ActionSearchSessions   = "search-sessions"
	ActionPreviewSession   = "preview-session"
	ActionPreviewTurns     = "preview-session-turns"
	ActionRenameDevice     = "rename-device"
	ActionRemovePeer       = "remove-peer"
	ActionUpdateSettings   = "update-settings"
	ActionReadLogs         = "read-logs"
	ActionGetTemplates     = "get-templates"
	ActionCheckUpdate      = "check-update"
	ActionSetUpdateToken   = "set-update-token"
	ActionExportDiag       = "export-diagnostics"
	ActionExportSessions   = "export-sessions"
	ActionDefaultExportDir = "default-export-dir"

	// AI suite & experience cards actions
	ActionAIConfigGet       = "ai-config-get"
	ActionAIConfigSave      = "ai-config-save"
	ActionAIProviderTest    = "ai-provider-test"
	ActionAIEstimateContext = "ai-estimate-context"
	ActionAIGenerateTitle   = "ai-generate-title"
	ActionAISummarize       = "ai-summarize"
	ActionAIGetSummary      = "ai-get-summary"
	ActionAIGenerateHandoff = "ai-generate-handoff"
	ActionAIChat            = "ai-chat"
	ActionAICardsList       = "ai-cards-list"
	ActionAICardsExtract    = "ai-cards-extract"
	ActionAICardsUpsert     = "ai-cards-upsert"
	ActionAICardsMerge      = "ai-cards-merge"
	ActionAICardsDelete     = "ai-cards-delete"

	// File lookup, rule export, digests, metadata versions, LAN viewer and MCP actions
	ActionFindSessionsByFile  = "find-sessions-by-file"
	ActionAICardsExportRules  = "ai-cards-export-rules"
	ActionAIDigestsList       = "ai-digests-list"
	ActionAIDigestsGenerate   = "ai-digests-generate"
	ActionAIDigestsDelete     = "ai-digests-delete"
	ActionMetaVersionsList    = "meta-versions-list"
	ActionMetaVersionsRestore = "meta-versions-restore"
	ActionMetaVersionsClean   = "meta-versions-clean"
	ActionLANWebStatus        = "lan-web-status"
	ActionLANWebRotatePin     = "lan-web-rotate-pin"
	ActionLANWebCreateQRToken = "lan-web-qr-token"
	ActionMCPInfo             = "mcp-info"
	ActionMCPStdio            = "mcp-stdio"
)

// IsValidAction reports whether action is a supported CLI or daemon command.
func IsValidAction(action string) bool {
	switch action {
	case ActionService, ActionStatus, ActionDiscover, ActionCollect,
		ActionInvite, ActionJoin, ActionSetDirectory, ActionShutdown,
		ActionSetSourceEnabled, ActionListSessions, ActionSearchSessions,
		ActionPreviewSession, ActionPreviewTurns,
		ActionRenameDevice, ActionRemovePeer, ActionUpdateSettings,
		ActionReadLogs, ActionGetTemplates, ActionCheckUpdate,
		ActionSetUpdateToken, ActionExportDiag, ActionExportSessions,
		ActionDefaultExportDir,
		ActionAIConfigGet, ActionAIConfigSave, ActionAIProviderTest,
		ActionAIEstimateContext, ActionAIGenerateTitle, ActionAISummarize,
		ActionAIGetSummary, ActionAIGenerateHandoff, ActionAIChat,
		ActionAICardsList, ActionAICardsExtract, ActionAICardsUpsert,
		ActionAICardsMerge, ActionAICardsDelete,
		ActionFindSessionsByFile, ActionAICardsExportRules,
		ActionAIDigestsList, ActionAIDigestsGenerate, ActionAIDigestsDelete,
		ActionMetaVersionsList, ActionMetaVersionsRestore, ActionMetaVersionsClean,
		ActionLANWebStatus, ActionLANWebRotatePin, ActionLANWebCreateQRToken,
		ActionMCPInfo, ActionMCPStdio:
		return true
	default:
		return false
	}
}

// IsDaemonOnlyAction reports whether action requires the running daemon service.
func IsDaemonOnlyAction(action string) bool {
	switch action {
	case ActionInvite, ActionJoin, ActionSetDirectory, ActionShutdown,
		ActionSetSourceEnabled, ActionListSessions, ActionSearchSessions,
		ActionPreviewSession, ActionPreviewTurns,
		ActionRenameDevice, ActionRemovePeer, ActionUpdateSettings,
		ActionReadLogs, ActionGetTemplates, ActionCheckUpdate,
		ActionSetUpdateToken, ActionExportDiag, ActionExportSessions,
		ActionDefaultExportDir,
		ActionAIConfigGet, ActionAIConfigSave, ActionAIProviderTest,
		ActionAIEstimateContext, ActionAIGenerateTitle, ActionAISummarize,
		ActionAIGetSummary, ActionAIGenerateHandoff, ActionAIChat,
		ActionAICardsList, ActionAICardsExtract, ActionAICardsUpsert,
		ActionAICardsMerge, ActionAICardsDelete,
		ActionFindSessionsByFile, ActionAICardsExportRules,
		ActionAIDigestsList, ActionAIDigestsGenerate, ActionAIDigestsDelete,
		ActionMetaVersionsList, ActionMetaVersionsRestore, ActionMetaVersionsClean,
		ActionLANWebStatus, ActionLANWebRotatePin, ActionLANWebCreateQRToken,
		ActionMCPInfo:
		return true
	default:
		return false
	}
}

// ReadsStdinAction reports whether the CLI reads a JSON payload from stdin.
func ReadsStdinAction(action string) bool {
	switch action {
	case ActionJoin, ActionSetDirectory, ActionSetSourceEnabled,
		ActionListSessions, ActionSearchSessions,
		ActionPreviewSession, ActionPreviewTurns, ActionRenameDevice,
		ActionRemovePeer, ActionUpdateSettings, ActionReadLogs,
		ActionSetUpdateToken, ActionExportSessions,
		ActionAIConfigSave, ActionAIProviderTest, ActionAIEstimateContext,
		ActionAIGenerateTitle, ActionAISummarize, ActionAIGetSummary,
		ActionAIGenerateHandoff, ActionAIChat, ActionAICardsList,
		ActionAICardsExtract, ActionAICardsUpsert, ActionAICardsMerge,
		ActionAICardsDelete,
		ActionFindSessionsByFile, ActionAICardsExportRules,
		ActionAIDigestsList, ActionAIDigestsGenerate, ActionAIDigestsDelete,
		ActionMetaVersionsRestore:
		return true
	default:
		return false
	}
}

type Source struct {
	ID       string `json:"id"`
	Agent    string `json:"agent"`
	Path     string `json:"path"`
	Required bool   `json:"required"`
	Enabled  *bool  `json:"enabled,omitempty"` // nil 视为 true，保持向后兼容
}

// IsEnabled reports whether the source participates in LAN backup sync.
func (s Source) IsEnabled() bool { return s.Enabled == nil || *s.Enabled }

type Preferences struct {
	Theme                     string `json:"theme"`             // system | light | dark
	Contrast                  string `json:"contrast"`          // default | high
	Density                   string `json:"density"`           // comfortable | compact
	Language                  string `json:"language"`          // zh | en
	ScanIntervalSec           int    `json:"scan_interval_sec"` // 15 | 30 | 60
	MinimizeToTray            bool   `json:"minimize_to_tray"`
	NotifyEvents              bool   `json:"notify_events"`
	AutoCheckUpdates          bool   `json:"auto_check_updates"`
	SearchIncludeThinking     bool   `json:"search_include_thinking,omitempty"`
	AutoFollowPreview         bool   `json:"auto_follow_preview"`
	DefaultPreviewMode        string `json:"default_preview_mode"`         // drawer | window
	DrawerBackdropClose       bool   `json:"drawer_backdrop_close"`        // click backdrop to close drawer
	PreviewExpandSystemPrompt bool   `json:"preview_expand_system_prompt"` // default expand system prompt
	PreviewExpandThinking     bool   `json:"preview_expand_thinking"`      // default expand thinking blocks
	PreviewExpandTools        bool   `json:"preview_expand_tools"`         // default expand tool calls
	PreferOriginalTitle       bool   `json:"prefer_original_title"`        // show original title instead of AI short title

	// Lightweight versioning ONLY for ai-meta/ (never latest/)
	AIMetaVersioningEnabled    bool `json:"ai_meta_versioning_enabled"`
	AIMetaVersioningKeep       int  `json:"ai_meta_versioning_keep"`
	AIMetaVersioningMaxAgeDays int  `json:"ai_meta_versioning_max_age_days"`

	// LAN read-only web viewer (disabled by default)
	LANWebEnabled bool `json:"lan_web_enabled"`
	LANWebPort    int  `json:"lan_web_port"`
	LANWebLANOnly bool `json:"lan_web_lan_only"`

	// Local read-only MCP output redaction
	MCPRedactOutput bool `json:"mcp_redact_output"`
}

// DefaultPreferences returns the documented default preference set.
func DefaultPreferences() Preferences {
	return Preferences{
		Theme:                      "system",
		Contrast:                   "default",
		Density:                    "comfortable",
		Language:                   "zh",
		ScanIntervalSec:            15,
		MinimizeToTray:             true,
		NotifyEvents:               true,
		AutoCheckUpdates:           true,
		SearchIncludeThinking:      false,
		AutoFollowPreview:          true,
		DefaultPreviewMode:         "drawer",
		DrawerBackdropClose:        true,
		PreviewExpandSystemPrompt:  false,
		PreviewExpandThinking:      false,
		PreviewExpandTools:         false,
		PreferOriginalTitle:        false,
		AIMetaVersioningEnabled:    true,
		AIMetaVersioningKeep:       5,
		AIMetaVersioningMaxAgeDays: 14,
		LANWebEnabled:              false,
		LANWebPort:                 18920,
		LANWebLANOnly:              true,
		MCPRedactOutput:            true,
	}
}

func ValidContrast(value string) bool {
	return value == "default" || value == "high"
}

// SanitizePreferences fills invalid or missing fields with defaults.
func SanitizePreferences(p Preferences) Preferences {
	def := DefaultPreferences()
	switch p.Theme {
	case "system", "light", "dark":
	default:
		p.Theme = def.Theme
	}
	if !ValidContrast(p.Contrast) {
		p.Contrast = def.Contrast
	}
	switch p.Density {
	case "comfortable", "compact":
	default:
		p.Density = def.Density
	}
	switch p.Language {
	case "zh", "en":
	default:
		p.Language = def.Language
	}
	switch p.ScanIntervalSec {
	case 15, 30, 60:
	default:
		p.ScanIntervalSec = def.ScanIntervalSec
	}
	switch p.DefaultPreviewMode {
	case "drawer", "window":
	default:
		p.DefaultPreviewMode = def.DefaultPreviewMode
	}
	if p.AIMetaVersioningKeep < 1 || p.AIMetaVersioningKeep > 20 {
		p.AIMetaVersioningKeep = def.AIMetaVersioningKeep
	}
	if p.AIMetaVersioningMaxAgeDays < 1 || p.AIMetaVersioningMaxAgeDays > 90 {
		p.AIMetaVersioningMaxAgeDays = def.AIMetaVersioningMaxAgeDays
	}
	if p.LANWebPort < 1024 || p.LANWebPort > 65535 {
		p.LANWebPort = def.LANWebPort
	}
	return p
}

type Run struct {
	FinishedAt string   `json:"finished_at"`
	Copied     int      `json:"copied"`
	Indexed    int      `json:"indexed"`
	Skipped    int      `json:"skipped"`
	Bytes      int64    `json:"bytes"`
	Errors     []string `json:"errors"`
}

type IndexSource struct {
	DeviceID    string `json:"device_id"`
	DeviceLabel string `json:"device_label"`
	SourceID    string `json:"source_id"`
	Agent       string `json:"agent"`
	Path        string `json:"path"`
	Local       bool   `json:"local"`
	Files       int    `json:"files,omitempty"`
	Bytes       int64  `json:"bytes,omitempty"`
	Recovered   bool   `json:"recovered,omitempty"`
}

type FileIndexInfo struct {
	UpdatedAt      string        `json:"updated_at"`
	LocalFiles     int           `json:"local_files"`
	RemoteFiles    int           `json:"remote_files"`
	Bytes          int64         `json:"bytes"`
	LocalBytes     int64         `json:"local_bytes"`
	RemoteBytes    int64         `json:"remote_bytes"`
	RecoveredBytes int64         `json:"recovered_bytes"`
	Errors         []string      `json:"errors"`
	Sources        []IndexSource `json:"sources"`
}

type Config struct {
	CreatedVersion string         `json:"created_version,omitempty"`
	SchemaVersion  int            `json:"schema_version"`
	ArchiveRoot    string         `json:"archive_root"`
	DeviceID       string         `json:"device_id"`
	DeviceLabel    string         `json:"device_label,omitempty"`
	Sources        []Source       `json:"sources"`
	Preferences    Preferences    `json:"preferences"`
	LastRun        *Run           `json:"last_run,omitempty"`
	Index          *FileIndexInfo `json:"index,omitempty"`
}

type SourceInfo struct {
	Source
	Exists bool   `json:"exists"`
	Files  int    `json:"files"`
	Bytes  int64  `json:"bytes"`
	Error  string `json:"error,omitempty"`
}

type LANPeer struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Connected  bool    `json:"connected"`
	Address    string  `json:"address,omitempty"`
	Completion float64 `json:"completion"`
	InBytes    int64   `json:"in_bytes"`
	Folders    int     `json:"folders"`
}

type LANStatus struct {
	Running    bool      `json:"running"`
	Error      string    `json:"error,omitempty"`
	DeviceID   string    `json:"device_id"`
	Peers      []LANPeer `json:"peers"`
	State      string    `json:"state"`
	Completion float64   `json:"completion"`
	LastScanAt string    `json:"last_scan_at,omitempty"`
}

type Invitation struct {
	Link      string `json:"link"`
	ExpiresAt string `json:"expires_at"`
}

// SessionSummary is a lightweight, metadata-only session listing row.
// The model, tool, thinking, format and cwd fields are optional so a
// cached index written by an older build still deserializes.
type SessionSummary struct {
	DeviceID     string `json:"device_id"`
	DeviceLabel  string `json:"device_label"`
	SourceID     string `json:"source_id"`
	Agent        string `json:"agent"`
	Account      string `json:"account,omitempty"`
	RelativePath string `json:"relative_path"`
	Title        string `json:"title"`
	Project      string `json:"project"`
	Model        string `json:"model,omitempty"`
	Cwd          string `json:"cwd,omitempty"`
	Turns        int    `json:"turns"`
	Size         int64  `json:"size"`
	MtimeNS      int64  `json:"mtime_ns"`
	Local        bool   `json:"local"`
	Recovered    bool   `json:"recovered,omitempty"`
	Auxiliary    bool   `json:"auxiliary,omitempty"`
	HasToolCalls bool   `json:"has_tool_calls,omitempty"`
	HasThinking  bool   `json:"has_thinking,omitempty"`
	FileFormat   string `json:"file_format,omitempty"`
	Path         string `json:"path"`

	// Five-dimensional time modeling. ActivityMinutes stays in the
	// backend index only (never serialized here) so IPC payloads stay tiny.
	CreatedMS      int64 `json:"created_ms,omitempty"`
	LastActivityMS int64 `json:"last_activity_ms,omitempty"`
	LastMessageMS  int64 `json:"last_message_ms,omitempty"`
	TimeFallback   bool  `json:"time_fallback,omitempty"`

	// Full-text search & AI metadata.
	Snippets       []SearchSnippet `json:"snippets,omitempty"`
	FirstMatchTurn *int            `json:"first_match_turn,omitempty"`
	AITitle        string          `json:"ai_title,omitempty"`
	AISummaryBrief string          `json:"ai_summary_brief,omitempty"`
}

type SnippetPart struct {
	Text  string `json:"text"`
	Match bool   `json:"match,omitempty"`
}

type SearchSnippet struct {
	TurnIndex int           `json:"turn_index"`
	Role      string        `json:"role"`
	Text      string        `json:"text"`
	Parts     []SnippetPart `json:"parts,omitempty"`
}

// SessionListRequest is the multi-dimensional filter contract shared with the
// frontend filter control. Older clients keep working with DeviceID/Agent.
type SessionListRequest struct {
	DeviceID     string   `json:"device_id,omitempty"`
	DeviceScope  string   `json:"device_scope,omitempty"` // all | local | remote | recovered
	Agent        string   `json:"agent,omitempty"`
	Agents       []string `json:"agents,omitempty"`
	Account      string   `json:"account,omitempty"` // exact account email or "__unassigned__"
	Project      string   `json:"project,omitempty"`
	Query        string   `json:"q,omitempty"`
	SearchMode   string   `json:"search_mode,omitempty"` // hybrid (default) | meta | fulltext
	IncludeThink bool     `json:"include_thinking_in_search,omitempty"`
	Sort         string   `json:"sort,omitempty"` // recent | size | turns | project
	SinceDays    int      `json:"since_days,omitempty"`
	Formats      []string `json:"formats,omitempty"` // jsonl | json | markdown | text | binary
	HideEmpty    bool     `json:"hide_empty,omitempty"`
	HideSingle   bool     `json:"hide_single,omitempty"`
	OnlyTools    bool     `json:"only_tools,omitempty"`
	OnlyThinking bool     `json:"only_thinking,omitempty"`
	IncludeAux   bool     `json:"include_aux,omitempty"`
	Limit        int      `json:"limit,omitempty"` // default 100, max 500
	Offset       int      `json:"offset,omitempty"`

	// Time modeling, multi-column sorting and the advanced condition
	// builder. TimeFromMS/TimeToMS are a half-open local range [from, to).
	TimeField  string            `json:"time_field,omitempty"`   // activity | last_activity | last_message | created | mtime
	TimeFromMS *int64            `json:"time_from_ms,omitempty"` // inclusive; nil/0 = unbounded
	TimeToMS   *int64            `json:"time_to_ms,omitempty"`   // exclusive; nil/0 = unbounded
	SortDir    string            `json:"sort_dir,omitempty"`     // desc (default for time/turns/size) | asc
	CondLogic  string            `json:"cond_logic,omitempty"`   // and (default) | or
	Conditions []FilterCondition `json:"conditions,omitempty"`   // max 32 rows
}

// FilterCondition is one row of the advanced "and/or" condition builder.
// Size conditions carry bytes in NumValue; the frontend converts KB for display.
type FilterCondition struct {
	Field    string   `json:"field"`
	Op       string   `json:"op"`
	Value    string   `json:"value,omitempty"`
	FromMS   *int64   `json:"from_ms,omitempty"`
	ToMS     *int64   `json:"to_ms,omitempty"`
	NumValue *float64 `json:"num_value,omitempty"`
}

type ProjectFacet struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type AccountFacet struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// SessionFacets are counts over the whole read-only index, independent of the
// currently applied filters, so Agent pills and the project dropdown stay
// stable while the user narrows the list.
type SessionFacets struct {
	Total     int            `json:"total"`
	Local     int            `json:"local"`
	Remote    int            `json:"remote"`
	Recovered int            `json:"recovered"`
	Agents    map[string]int `json:"agents"`
	Projects  []ProjectFacet `json:"projects"`
	Accounts  []AccountFacet `json:"accounts,omitempty"`
}

type SessionListResult struct {
	Total    int              `json:"total"`
	Offset   int              `json:"offset"`
	Limit    int              `json:"limit"`
	Sessions []SessionSummary `json:"sessions"`
	Facets   *SessionFacets   `json:"facets,omitempty"`
}

// PreviewTool is one paired tool invocation shown as a ToolBlock.
type PreviewTool struct {
	ID        string `json:"id,omitempty"`
	Name      string `json:"name"`
	Category  string `json:"category,omitempty"` // read | edit | write | bash | search | other
	Input     string `json:"input,omitempty"`
	Output    string `json:"output,omitempty"`
	IsError   bool   `json:"is_error,omitempty"`
	HasOutput bool   `json:"has_output,omitempty"`
}

type PreviewTurn struct {
	TurnIndex       int           `json:"turn_index"`
	Role            string        `json:"role"` // user | assistant | system | tool | text | note
	Time            string        `json:"time,omitempty"`
	Text            string        `json:"text"`
	Thinking        string        `json:"thinking,omitempty"`
	Tools           []PreviewTool `json:"tools,omitempty"`
	ToolName        string        `json:"tool_name,omitempty"`
	ToolInput       string        `json:"tool_input,omitempty"`
	ToolOutput      string        `json:"tool_output,omitempty"`
	ToolID          string        `json:"tool_id,omitempty"`
	Category        string        `json:"category,omitempty"`
	IsError         bool          `json:"is_error,omitempty"`
	OutputTruncated bool          `json:"output_truncated,omitempty"`
}

type PromptTOCItem struct {
	TurnIndex int    `json:"turn_index"`
	Text      string `json:"text"`
	Time      string `json:"time,omitempty"`
}

type FileTouchedItem struct {
	Path      string `json:"path"`
	Reads     int    `json:"reads,omitempty"`
	Edits     int    `json:"edits,omitempty"`
	Writes    int    `json:"writes,omitempty"`
	FirstTurn int    `json:"first_turn"`
	LastTurn  int    `json:"last_turn"`
}

type TokenSummary struct {
	Input      int64 `json:"input,omitempty"`
	Output     int64 `json:"output,omitempty"`
	CacheRead  int64 `json:"cache_read,omitempty"`
	CacheWrite int64 `json:"cache_write,omitempty"`
}

type SessionPreviewRequest struct {
	DeviceID     string `json:"device_id"`
	SourceID     string `json:"source_id"`
	RelativePath string `json:"relative_path"`
	OffsetTurn   int    `json:"offset_turn,omitempty"` // 0 = from start; < 0 = tail
	Limit        int    `json:"limit,omitempty"`       // 0 = default page (200)
}

type SessionPreview struct {
	DeviceID      string            `json:"device_id"`
	DeviceLabel   string            `json:"device_label"`
	SourceID      string            `json:"source_id"`
	Agent         string            `json:"agent"`
	Account       string            `json:"account,omitempty"`
	RelativePath  string            `json:"relative_path"`
	Title         string            `json:"title,omitempty"`
	AITitle       string            `json:"ai_title,omitempty"`
	Model         string            `json:"model,omitempty"`
	Cwd           string            `json:"cwd,omitempty"`
	ThinkingLevel string            `json:"thinking_level,omitempty"`
	SystemPrompt  string            `json:"system_prompt,omitempty"`
	TokenSummary  *TokenSummary     `json:"token_summary,omitempty"`
	Path          string            `json:"path"`
	Size          int64             `json:"size"`
	MtimeNS       int64             `json:"mtime_ns"`
	Local         bool              `json:"local"`
	Recovered     bool              `json:"recovered,omitempty"`
	Format        string            `json:"format"` // jsonl | json | markdown | text | binary
	Truncated     bool              `json:"truncated"`
	TotalTurns    int               `json:"total_turns"`
	OffsetTurn    int               `json:"offset_turn"`
	HasMore       bool              `json:"has_more"`
	Turns         []PreviewTurn     `json:"turns"`
	PromptTOC     []PromptTOCItem   `json:"prompt_toc,omitempty"`
	FilesTouched  []FileTouchedItem `json:"files_touched,omitempty"`
	Note          string            `json:"note,omitempty"`
	RawExcerpt    string            `json:"raw_excerpt,omitempty"`

	// Time metadata for the preview header and metadata tab.
	CreatedMS      int64 `json:"created_ms,omitempty"`
	LastActivityMS int64 `json:"last_activity_ms,omitempty"`
	LastMessageMS  int64 `json:"last_message_ms,omitempty"`
	TimeFallback   bool  `json:"time_fallback,omitempty"`
}

// SessionKey uniquely locates one indexed session.
type SessionKey struct {
	DeviceID     string `json:"device_id"`
	SourceID     string `json:"source_id"`
	RelativePath string `json:"relative_path"`
}

// ExportSessionsRequest is the batch (and single-session) export contract.
// Selection is either explicit Keys or "all matching the filter minus
// ExcludedKeys"; the two modes are mutually exclusive.
type ExportSessionsRequest struct {
	SelectAllMatching bool                `json:"select_all_matching,omitempty"`
	Keys              []SessionKey        `json:"keys,omitempty"`
	Filter            *SessionListRequest `json:"filter,omitempty"`
	ExcludedKeys      []SessionKey        `json:"excluded_keys,omitempty"`

	Format         string `json:"format"`                    // jsonl | md | html | csv
	Granularity    string `json:"granularity,omitempty"`     // full (default) | compact (md / html only)
	DecompressZstd *bool  `json:"decompress_zstd,omitempty"` // nil = true (jsonl DSH .zstd only)
	OutDir         string `json:"out_dir"`
	FilterSummary  string `json:"filter_summary,omitempty"`
}

// ExportItemResult is one successfully written export artifact.
type ExportItemResult struct {
	DeviceID     string `json:"device_id"`
	SourceID     string `json:"source_id"`
	RelativePath string `json:"relative_path"`
	Src          string `json:"src"`
	Dest         string `json:"dest"`
	Format       string `json:"format"`
	Bytes        int64  `json:"bytes"`
}

// ExportFailure is one per-session export error.
type ExportFailure struct {
	Src   string `json:"src"`
	Error string `json:"error"`
}

// ExportSessionsResult reports the completed batch export and manifest path.
type ExportSessionsResult struct {
	OutDir           string             `json:"out_dir"`
	Format           string             `json:"format"`
	Granularity      string             `json:"granularity,omitempty"`
	Count            int                `json:"count"`
	Items            []ExportItemResult `json:"items"`
	Failures         []ExportFailure    `json:"failures"`
	ManifestPath     string             `json:"manifest_path"`
	PreviousManifest string             `json:"previous_manifest,omitempty"`
}

type UpdateInfo struct {
	Current     string `json:"current"`
	Latest      string `json:"latest"`
	HasUpdate   bool   `json:"has_update"`
	ReleaseURL  string `json:"release_url,omitempty"`
	Notes       string `json:"notes,omitempty"`
	PublishedAt string `json:"published_at,omitempty"`
	Error       string `json:"error,omitempty"`
	// TokenConfigured reports whether a read-only GitHub token is available
	// (saved locally or via GH_TOKEN/GITHUB_TOKEN). Never contains the token.
	TokenConfigured bool `json:"token_configured,omitempty"`
	// AuthRequired marks a private/inaccessible repository: the UI guides the
	// user to configure a read-only token instead of showing a raw HTTP status.
	AuthRequired bool `json:"auth_required,omitempty"`
}

type LogLine struct {
	Level string `json:"level"` // INFO | WARN | ERROR | UNKNOWN
	Text  string `json:"text"`
}

type LogResult struct {
	Lines []LogLine `json:"lines"`
}

type TemplateResult struct {
	Content string `json:"content"`
}

type Result struct {
	CreatedVersion       string                 `json:"created_version,omitempty"`
	ArchiveRoot          string                 `json:"archive_root"`
	ArchiveNeedsSubdir   bool                   `json:"archive_needs_subdir,omitempty"`
	ArchiveSuggestedRoot string                 `json:"archive_suggested_root,omitempty"`
	DeviceID             string                 `json:"device_id"`
	DeviceLabel          string                 `json:"device_label,omitempty"`
	Preferences          Preferences            `json:"preferences"`
	Sources              []SourceInfo           `json:"sources"`
	LastRun              *Run                   `json:"last_run,omitempty"`
	LAN                  *LANStatus             `json:"lan,omitempty"`
	Invite               *Invitation            `json:"invite,omitempty"`
	Index                *FileIndexInfo         `json:"index,omitempty"`
	Sessions             *SessionListResult     `json:"sessions,omitempty"`
	Preview              *SessionPreview        `json:"preview,omitempty"`
	Logs                 *LogResult             `json:"logs,omitempty"`
	Template             *TemplateResult        `json:"template,omitempty"`
	Update               *UpdateInfo            `json:"update,omitempty"`
	Diagnostics          string                 `json:"diagnostics,omitempty"`
	ExportResult         *ExportSessionsResult  `json:"export_result,omitempty"`
	DefaultExportDir     string                 `json:"default_export_dir,omitempty"`
	IndexRevision        int64                  `json:"index_revision,omitempty"`
	UpdatedSessions      []SessionKey           `json:"updated_sessions,omitempty"`
	AIConfig             *AIConfig              `json:"ai_config,omitempty"`
	AIProviderTest       *AIProviderTestResult  `json:"ai_provider_test,omitempty"`
	AIEstimate           *AIEstimateResult      `json:"ai_estimate,omitempty"`
	AITitles             []AITitleResult        `json:"ai_titles,omitempty"`
	AISummary            *AISummaryResult       `json:"ai_summary,omitempty"`
	AIHandoff            *AIHandoffResult       `json:"ai_handoff,omitempty"`
	AIChat               *AIChatResult          `json:"ai_chat,omitempty"`
	AICards              []ExperienceCard       `json:"ai_cards,omitempty"`
	FileSearch           *FileSearchResult      `json:"file_search,omitempty"`
	CardsRuleExport      *CardsRuleExportResult `json:"cards_rule_export,omitempty"`
	AIDigests            []DigestItem           `json:"ai_digests,omitempty"`
	AIDigest             *DigestItem            `json:"ai_digest,omitempty"`
	MetaVersions         *MetaVersionsResult    `json:"meta_versions,omitempty"`
	LANWeb               *LANWebStatus          `json:"lan_web,omitempty"`
	MCPInfo              *MCPInfoResult         `json:"mcp_info,omitempty"`
}

type ControlInfo struct {
	URL   string `json:"url"`
	Token string `json:"token"`
}

type CommandRequest struct {
	Action string          `json:"action"`
	Input  json.RawMessage `json:"input"`
}

type JoinRequest struct {
	Link      string `json:"link"`
	Directory string `json:"directory"`
}

type SetDirectoryRequest struct {
	Directory string `json:"directory"`
}

type SetSourceEnabledRequest struct {
	ID      string `json:"id,omitempty"`
	Agent   string `json:"agent,omitempty"`
	Enabled bool   `json:"enabled"`
}

type RenameDeviceRequest struct {
	Label string `json:"label"`
}

type RemovePeerRequest struct {
	DeviceID string `json:"device_id"`
}

type UpdateSettingsRequest struct {
	Theme                      *string `json:"theme,omitempty"`
	Contrast                   *string `json:"contrast,omitempty"`
	Density                    *string `json:"density,omitempty"`
	Language                   *string `json:"language,omitempty"`
	ScanIntervalSec            *int    `json:"scan_interval_sec,omitempty"`
	MinimizeToTray             *bool   `json:"minimize_to_tray,omitempty"`
	NotifyEvents               *bool   `json:"notify_events,omitempty"`
	AutoCheckUpdates           *bool   `json:"auto_check_updates,omitempty"`
	SearchIncludeThinking      *bool   `json:"search_include_thinking,omitempty"`
	AutoFollowPreview          *bool   `json:"auto_follow_preview,omitempty"`
	DefaultPreviewMode         *string `json:"default_preview_mode,omitempty"`
	DrawerBackdropClose        *bool   `json:"drawer_backdrop_close,omitempty"`
	PreviewExpandSystemPrompt  *bool   `json:"preview_expand_system_prompt,omitempty"`
	PreviewExpandThinking      *bool   `json:"preview_expand_thinking,omitempty"`
	PreviewExpandTools         *bool   `json:"preview_expand_tools,omitempty"`
	PreferOriginalTitle        *bool   `json:"prefer_original_title,omitempty"`
	AIMetaVersioningEnabled    *bool   `json:"ai_meta_versioning_enabled,omitempty"`
	AIMetaVersioningKeep       *int    `json:"ai_meta_versioning_keep,omitempty"`
	AIMetaVersioningMaxAgeDays *int    `json:"ai_meta_versioning_max_age_days,omitempty"`
	LANWebEnabled              *bool   `json:"lan_web_enabled,omitempty"`
	LANWebPort                 *int    `json:"lan_web_port,omitempty"`
	LANWebLANOnly              *bool   `json:"lan_web_lan_only,omitempty"`
	MCPRedactOutput            *bool   `json:"mcp_redact_output,omitempty"`
}

type ReadLogsRequest struct {
	Level string `json:"level,omitempty"` // all | warn
}

type SetUpdateTokenRequest struct {
	Token string `json:"token"` // empty string clears the saved token
}

type CLIError struct {
	Error string `json:"error"`
}
