use std::{path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};

// Shared path and CLI contract constants mirrored from backend/internal/protocol.
pub const ENV_CONFIG_PATH: &str = "SESSION_ATLAS_CONFIG";
pub const APP_CONFIG_DIR_NAME: &str = "SessionAtlas";
pub const CONFIG_FILE_NAME: &str = "config.json";
pub const STATE_DIR_NAME: &str = ".sync";
pub const CONTROL_FILE_NAME: &str = "control.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BackendAction {
    Service,
    Status,
    Discover,
    Collect,
    Invite,
    Join,
    SetDirectory,
    Shutdown,
    SetSourceEnabled,
    ListSessions,
    PreviewSession,
    RenameDevice,
    RemovePeer,
    UpdateSettings,
    ReadLogs,
    GetTemplates,
    CheckUpdate,
    SetUpdateToken,
    ExportDiagnostics,
    ExportSessions,
    DefaultExportDir,
    AIConfigGet,
    AIConfigSave,
    AIProviderTest,
    AIEstimateContext,
    AIGenerateTitle,
    AISummarize,
    AIGetSummary,
    AIGenerateHandoff,
    AIChat,
    AICardsList,
    AICardsExtract,
    AICardsUpsert,
    AICardsMerge,
    AICardsDelete,
    FindSessionsByFile,
    AICardsExportRules,
    AIDigestsList,
    AIDigestsGenerate,
    AIDigestsDelete,
    MetaVersionsList,
    MetaVersionsRestore,
    MetaVersionsClean,
    LANWebStatus,
    LANWebRotatePin,
    LANWebCreateQRToken,
    MCPInfo,
}

impl BackendAction {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Service => "service",
            Self::Status => "status",
            Self::Discover => "discover",
            Self::Collect => "collect",
            Self::Invite => "invite",
            Self::Join => "join",
            Self::SetDirectory => "set-directory",
            Self::Shutdown => "shutdown",
            Self::SetSourceEnabled => "set-source-enabled",
            Self::ListSessions => "list-sessions",
            Self::PreviewSession => "preview-session",
            Self::RenameDevice => "rename-device",
            Self::RemovePeer => "remove-peer",
            Self::UpdateSettings => "update-settings",
            Self::ReadLogs => "read-logs",
            Self::GetTemplates => "get-templates",
            Self::CheckUpdate => "check-update",
            Self::SetUpdateToken => "set-update-token",
            Self::ExportDiagnostics => "export-diagnostics",
            Self::ExportSessions => "export-sessions",
            Self::DefaultExportDir => "default-export-dir",
            Self::AIConfigGet => "ai-config-get",
            Self::AIConfigSave => "ai-config-save",
            Self::AIProviderTest => "ai-provider-test",
            Self::AIEstimateContext => "ai-estimate-context",
            Self::AIGenerateTitle => "ai-generate-title",
            Self::AISummarize => "ai-summarize",
            Self::AIGetSummary => "ai-get-summary",
            Self::AIGenerateHandoff => "ai-generate-handoff",
            Self::AIChat => "ai-chat",
            Self::AICardsList => "ai-cards-list",
            Self::AICardsExtract => "ai-cards-extract",
            Self::AICardsUpsert => "ai-cards-upsert",
            Self::AICardsMerge => "ai-cards-merge",
            Self::AICardsDelete => "ai-cards-delete",
            Self::FindSessionsByFile => "find-sessions-by-file",
            Self::AICardsExportRules => "ai-cards-export-rules",
            Self::AIDigestsList => "ai-digests-list",
            Self::AIDigestsGenerate => "ai-digests-generate",
            Self::AIDigestsDelete => "ai-digests-delete",
            Self::MetaVersionsList => "meta-versions-list",
            Self::MetaVersionsRestore => "meta-versions-restore",
            Self::MetaVersionsClean => "meta-versions-clean",
            Self::LANWebStatus => "lan-web-status",
            Self::LANWebRotatePin => "lan-web-rotate-pin",
            Self::LANWebCreateQRToken => "lan-web-qr-token",
            Self::MCPInfo => "mcp-info",
        }
    }

    pub fn is_lightweight(self) -> bool {
        matches!(
            self,
            Self::Discover
                | Self::UpdateSettings
                | Self::SetSourceEnabled
                | Self::RenameDevice
                | Self::SetUpdateToken
        )
    }

    /// Read-only queries and async AI operations run on the concurrent channel
    /// so long LLM requests never block status polls or file indexing.
    pub fn is_readonly(self) -> bool {
        matches!(
            self,
            Self::Status
                | Self::ListSessions
                | Self::PreviewSession
                | Self::ReadLogs
                | Self::GetTemplates
                | Self::CheckUpdate
                | Self::ExportDiagnostics
                | Self::ExportSessions
                | Self::DefaultExportDir
                | Self::AIConfigGet
                | Self::AIConfigSave
                | Self::AIProviderTest
                | Self::AIEstimateContext
                | Self::AIGenerateTitle
                | Self::AISummarize
                | Self::AIGetSummary
                | Self::AIGenerateHandoff
                | Self::AIChat
                | Self::AICardsList
                | Self::AICardsExtract
                | Self::AICardsUpsert
                | Self::AICardsMerge
                | Self::AICardsDelete
                | Self::FindSessionsByFile
                | Self::AICardsExportRules
                | Self::AIDigestsList
                | Self::AIDigestsGenerate
                | Self::AIDigestsDelete
                | Self::MetaVersionsList
                | Self::MetaVersionsRestore
                | Self::MetaVersionsClean
                | Self::LANWebStatus
                | Self::LANWebRotatePin
                | Self::LANWebCreateQRToken
                | Self::MCPInfo
        )
    }

    pub fn from_ai_action(action: &str) -> Result<Self, String> {
        match action {
            "ai-config-get" => Ok(Self::AIConfigGet),
            "ai-config-save" => Ok(Self::AIConfigSave),
            "ai-provider-test" => Ok(Self::AIProviderTest),
            "ai-estimate-context" => Ok(Self::AIEstimateContext),
            "ai-generate-title" => Ok(Self::AIGenerateTitle),
            "ai-summarize" => Ok(Self::AISummarize),
            "ai-get-summary" => Ok(Self::AIGetSummary),
            "ai-generate-handoff" => Ok(Self::AIGenerateHandoff),
            "ai-chat" => Ok(Self::AIChat),
            "ai-cards-list" => Ok(Self::AICardsList),
            "ai-cards-extract" => Ok(Self::AICardsExtract),
            "ai-cards-upsert" => Ok(Self::AICardsUpsert),
            "ai-cards-merge" => Ok(Self::AICardsMerge),
            "ai-cards-delete" => Ok(Self::AICardsDelete),
            "find-sessions-by-file" => Ok(Self::FindSessionsByFile),
            "ai-cards-export-rules" => Ok(Self::AICardsExportRules),
            "ai-digests-list" => Ok(Self::AIDigestsList),
            "ai-digests-generate" => Ok(Self::AIDigestsGenerate),
            "ai-digests-delete" => Ok(Self::AIDigestsDelete),
            "meta-versions-list" => Ok(Self::MetaVersionsList),
            "meta-versions-restore" => Ok(Self::MetaVersionsRestore),
            "meta-versions-clean" => Ok(Self::MetaVersionsClean),
            "lan-web-status" => Ok(Self::LANWebStatus),
            "lan-web-rotate-pin" => Ok(Self::LANWebRotatePin),
            "lan-web-qr-token" => Ok(Self::LANWebCreateQRToken),
            "mcp-info" => Ok(Self::MCPInfo),
            _ => Err("未知的扩展操作".into()),
        }
    }

    /// Whitelist for the generic frontend `backend` command. Payload-carrying
    /// actions go through dedicated typed commands instead.
    pub fn from_frontend(action: &str) -> Result<Self, String> {
        match action {
            "status" => Ok(Self::Status),
            "discover" => Ok(Self::Discover),
            "collect" => Ok(Self::Collect),
            "invite" => Ok(Self::Invite),
            _ => Err("未知操作".into()),
        }
    }
}

#[derive(Serialize)]
pub struct JoinRequest<'a> {
    pub link: &'a str,
    pub directory: &'a str,
}

#[derive(Serialize)]
pub struct SetDirectoryRequest<'a> {
    pub directory: &'a str,
}

#[derive(Serialize)]
pub struct SetSourceEnabledRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, Default)]
pub struct ListSessionsRequest {
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub device_scope: Option<String>,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub agents: Vec<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub project: Option<String>,
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub search_mode: Option<String>,
    #[serde(default)]
    pub include_thinking_in_search: bool,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub since_days: Option<u32>,
    #[serde(default)]
    pub formats: Vec<String>,
    #[serde(default)]
    pub hide_empty: bool,
    #[serde(default)]
    pub hide_single: bool,
    #[serde(default)]
    pub only_tools: bool,
    #[serde(default)]
    pub only_thinking: bool,
    #[serde(default)]
    pub include_aux: bool,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub offset: Option<u32>,

    // Five-dimensional time filter, multi-column sort and the
    // advanced "and/or" condition builder (max 32 rows).
    #[serde(default)]
    pub time_field: Option<String>,
    #[serde(default)]
    pub time_from_ms: Option<i64>,
    #[serde(default)]
    pub time_to_ms: Option<i64>,
    #[serde(default)]
    pub sort_dir: Option<String>,
    #[serde(default)]
    pub cond_logic: Option<String>,
    #[serde(default)]
    pub conditions: Vec<FilterCondition>,
}

/// One row of the advanced condition builder. `size` conditions carry bytes in
/// `num_value`; the frontend converts KB for display.
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct FilterCondition {
    pub field: String,
    pub op: String,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub from_ms: Option<i64>,
    #[serde(default)]
    pub to_ms: Option<i64>,
    #[serde(default)]
    pub num_value: Option<f64>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct SessionKey {
    pub device_id: String,
    pub source_id: String,
    pub relative_path: String,
}

/// Payload pushed to the single `session-preview` window. Keys carry the
/// main-window ordering so prev/next never depends on the preview's own state.
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct OpenPreviewWindowRequest {
    pub device_id: String,
    pub source_id: String,
    pub relative_path: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub keys: Vec<SessionKey>,
    #[serde(default)]
    pub index: i64,
    #[serde(default)]
    pub total: i64,
    #[serde(default)]
    pub source: String,
    /// Optional turn index to scroll to and highlight (from search or drawer popout).
    #[serde(default)]
    pub target_turn: Option<i32>,
    /// Resolved UI theme at open time (`dark` / `light`) so the native window
    /// can paint its WebView backdrop without a white flash.
    #[serde(default)]
    pub resolved_theme: String,
    /// Remembered logical window size; falls back to 1080x820 in the shell.
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct ExportSessionsRequest {
    #[serde(default)]
    pub select_all_matching: bool,
    #[serde(default)]
    pub keys: Vec<SessionKey>,
    #[serde(default)]
    pub filter: Option<ListSessionsRequest>,
    #[serde(default)]
    pub excluded_keys: Vec<SessionKey>,
    pub format: String,
    #[serde(default)]
    pub granularity: Option<String>,
    #[serde(default)]
    pub decompress_zstd: Option<bool>,
    pub out_dir: String,
    #[serde(default)]
    pub filter_summary: Option<String>,
}

/// Cached first payload for a freshly created preview window.
#[derive(Default)]
pub struct PreviewWindowState(pub Mutex<Option<OpenPreviewWindowRequest>>);

/// Directories this run has successfully exported into; the only folders
/// `open_export_dir` may reveal.
#[derive(Default)]
pub struct AllowedExportDirs(pub Mutex<Vec<PathBuf>>);

#[derive(Serialize)]
pub struct PreviewSessionRequest {
    pub device_id: String,
    pub source_id: String,
    pub relative_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub offset_turn: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<i32>,
}

#[derive(Serialize)]
pub struct RenameDeviceRequest {
    pub label: String,
}

#[derive(Serialize)]
pub struct RemovePeerRequest {
    pub device_id: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Contrast {
    #[default]
    Default,
    High,
}

#[derive(Serialize, Deserialize, Default)]
pub struct UpdateSettingsRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contrast: Option<Contrast>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub density: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scan_interval_sec: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minimize_to_tray: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notify_events: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_check_updates: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub search_include_thinking: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_follow_preview: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_preview_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drawer_backdrop_close: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_expand_system_prompt: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_expand_thinking: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_expand_tools: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefer_original_title: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_meta_versioning_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_meta_versioning_keep: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_meta_versioning_max_age_days: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lan_web_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lan_web_port: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lan_web_lan_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mcp_redact_output: Option<bool>,
}

#[derive(Serialize)]
pub struct ReadLogsRequest {
    pub level: String,
}

#[derive(Serialize)]
pub struct SetUpdateTokenRequest {
    pub token: String,
}

#[derive(Deserialize)]
pub struct ConfigSnapshot {
    pub archive_root: Option<String>,
    // Go may persist an empty source slice as null after discovery.
    pub sources: Option<Vec<ConfigSourceSnapshot>>,
    #[serde(default)]
    pub preferences: Option<PreferencesSnapshot>,
}

#[derive(Deserialize)]
pub struct ConfigSourceSnapshot {
    pub path: String,
}

#[derive(Serialize, Deserialize)]
pub struct PreferencesSnapshot {
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default, deserialize_with = "saved_contrast")]
    pub contrast: Contrast,
}

// A stale value on disk must not make unrelated preferences unreadable.
// Incoming patches use the strict enum decoder directly.
fn saved_contrast<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Contrast, D::Error> {
    let value = serde_json::Value::deserialize(decoder)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
pub struct CliError {
    pub error: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_sources_preserve_archive_and_close_preference() {
        for sources in [serde_json::json!(null), serde_json::json!([])] {
            let config: ConfigSnapshot = serde_json::from_value(serde_json::json!({
                "sources": sources,
                "archive_root": "archive",
                "preferences": { "minimize_to_tray": false }
            }))
            .unwrap();
            assert!(config.sources.unwrap_or_default().is_empty());
            assert_eq!(config.archive_root.as_deref(), Some("archive"));
            assert!(!config.preferences.unwrap().minimize_to_tray);
        }
    }

    #[test]
    fn saved_contrast_defaults_for_legacy_and_invalid_preferences() {
        for json in [
            r#"{"minimize_to_tray":false}"#,
            r#"{"minimize_to_tray":false,"contrast":"unknown"}"#,
        ] {
            let prefs: PreferencesSnapshot = serde_json::from_str(json).unwrap();
            assert_eq!(prefs.contrast, Contrast::Default);
            assert!(!prefs.minimize_to_tray);
        }
        let prefs: PreferencesSnapshot = serde_json::from_str(r#"{"contrast":"high"}"#).unwrap();
        assert_eq!(prefs.contrast, Contrast::High);
    }

    #[test]
    fn contrast_patch_is_optional_and_strict() {
        for json in [
            r#"{"theme":"light"}"#,
            r#"{"contrast":"default"}"#,
            r#"{"contrast":"high"}"#,
        ] {
            let patch: UpdateSettingsRequest = serde_json::from_str(json).unwrap();
            assert_eq!(
                serde_json::to_value(patch).unwrap(),
                serde_json::from_str::<serde_json::Value>(json).unwrap()
            );
        }
        for json in [
            r#"{"contrast":"HIGH"}"#,
            r#"{"contrast":""}"#,
            r#"{"contrast":true}"#,
        ] {
            assert!(serde_json::from_str::<UpdateSettingsRequest>(json).is_err());
        }
    }

    #[test]
    fn export_actions_share_the_readonly_channel() {
        // Export streams whole transcripts; it must never block the 5s status
        // poll or a running reconcile behind the write lock.
        assert!(BackendAction::ExportSessions.is_readonly());
        assert!(BackendAction::DefaultExportDir.is_readonly());
        assert!(!BackendAction::Collect.is_readonly());
        assert!(!BackendAction::Collect.is_lightweight());
        assert!(BackendAction::Discover.is_lightweight());
        assert!(BackendAction::UpdateSettings.is_lightweight());
        assert!(BackendAction::SetSourceEnabled.is_lightweight());
    }

    #[test]
    fn action_strings_match_the_go_protocol() {
        assert_eq!(BackendAction::ExportSessions.as_str(), "export-sessions");
        assert_eq!(
            BackendAction::DefaultExportDir.as_str(),
            "default-export-dir"
        );
        assert_eq!(BackendAction::ListSessions.as_str(), "list-sessions");
    }

    #[test]
    fn preview_payload_roundtrips_through_events() {
        let payload = OpenPreviewWindowRequest {
            device_id: "dev-a".into(),
            source_id: "pi-sessions".into(),
            relative_path: "a.jsonl".into(),
            title: "构建".into(),
            keys: vec![SessionKey {
                device_id: "dev-a".into(),
                source_id: "pi-sessions".into(),
                relative_path: "a.jsonl".into(),
            }],
            index: 3,
            total: 867,
            source: "sessions".into(),
            target_turn: Some(12),
            resolved_theme: "dark".into(),
            width: Some(1320.0),
            height: Some(860.0),
        };
        let encoded = serde_json::to_vec(&payload).expect("encode payload");
        let decoded: OpenPreviewWindowRequest =
            serde_json::from_slice(&encoded).expect("decode payload");
        assert_eq!(decoded.keys.len(), 1);
        assert_eq!(decoded.index, 3);
        assert_eq!(decoded.total, 867);
        assert_eq!(decoded.title, "构建");
        assert_eq!(decoded.resolved_theme, "dark");
        assert_eq!(decoded.width, Some(1320.0));
        assert_eq!(decoded.height, Some(860.0));
    }

    #[test]
    fn list_request_defaults_keep_old_clients_working() {
        let decoded: ListSessionsRequest =
            serde_json::from_str(r#"{"hide_empty":true}"#).expect("decode legacy request");
        assert!(decoded.hide_empty);
        assert!(decoded.conditions.is_empty());
        assert_eq!(decoded.time_field, None);
    }
}
