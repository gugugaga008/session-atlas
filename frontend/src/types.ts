// Strict TypeScript types and runtime guards for every backend payload.

export interface Source {
  id: string;
  agent: string;
  path: string;
  required: boolean;
  enabled: boolean;
  exists: boolean;
  files: number;
  bytes: number;
  error?: string;
}

export interface Preferences {
  theme: string;
  contrast?: "default" | "high";
  density: string;
  language: string;
  scan_interval_sec: number;
  minimize_to_tray: boolean;
  notify_events: boolean;
  auto_check_updates: boolean;
  search_include_thinking?: boolean;
  auto_follow_preview?: boolean;
  default_preview_mode?: "drawer" | "window" | string;
  drawer_backdrop_close?: boolean;
  preview_expand_system_prompt?: boolean;
  preview_expand_thinking?: boolean;
  preview_expand_tools?: boolean;
  prefer_original_title?: boolean;
  ai_meta_versioning_enabled?: boolean;
  ai_meta_versioning_keep?: number;
  ai_meta_versioning_max_age_days?: number;
  lan_web_enabled?: boolean;
  lan_web_port?: number;
  lan_web_lan_only?: boolean;
  mcp_redact_output?: boolean;
}

export interface Run {
  finished_at: string;
  copied: number;
  indexed: number;
  skipped: number;
  bytes: number;
  errors: string[];
}

export interface IndexSource {
  device_id: string;
  device_label: string;
  source_id: string;
  agent: string;
  path: string;
  local: boolean;
  recovered?: boolean;
}

export interface FileIndex {
  updated_at: string;
  local_files: number;
  remote_files: number;
  bytes: number;
  local_bytes: number;
  remote_bytes: number;
  recovered_bytes: number;
  errors: string[];
  sources: IndexSource[];
}

export interface LanPeer {
  id: string;
  name: string;
  connected: boolean;
  address?: string;
  completion: number;
  in_bytes: number;
  folders: number;
}

export interface LanStatus {
  running: boolean;
  error?: string;
  device_id: string;
  peers: LanPeer[];
  state: string;
  completion: number;
  last_scan_at?: string;
}

export interface Invite {
  link: string;
  expires_at: string;
}

export interface SessionKey {
  device_id: string;
  source_id: string;
  relative_path: string;
}

/** One row of the advanced "and / or" condition builder. */
export interface FilterCondition {
  field: string;
  op: string;
  value?: string;
  from_ms?: number;
  to_ms?: number;
  num_value?: number;
}

export interface SnippetPart {
  text: string;
  match?: boolean;
}

export interface SearchSnippet {
  turn_index: number;
  role: string;
  text: string;
  parts?: SnippetPart[];
}

export interface SessionSummary {
  device_id: string;
  device_label: string;
  source_id: string;
  agent: string;
  account?: string;
  relative_path: string;
  title: string;
  project: string;
  model?: string;
  cwd?: string;
  turns: number;
  size: number;
  mtime_ns: number;
  local: boolean;
  recovered?: boolean;
  auxiliary?: boolean;
  has_tool_calls?: boolean;
  has_thinking?: boolean;
  file_format?: string;
  path: string;
  /** Five-dimensional time model (UTC epoch ms). */
  created_ms?: number;
  last_activity_ms?: number;
  last_message_ms?: number;
  /** true when the file carries no internal timestamp and mtime was used. */
  time_fallback?: boolean;
  /** Full-text search & AI metadata. */
  snippets?: SearchSnippet[];
  first_match_turn?: number;
  ai_title?: string;
  ai_summary_brief?: string;
}

export interface ProjectFacet {
  name: string;
  count: number;
}

export interface AccountFacet {
  name: string;
  count: number;
}

export interface SessionFacets {
  total: number;
  local: number;
  remote: number;
  recovered: number;
  agents: Record<string, number>;
  projects: ProjectFacet[];
  accounts?: AccountFacet[];
}

export interface SessionListResult {
  total: number;
  offset: number;
  limit: number;
  sessions: SessionSummary[];
  facets?: SessionFacets;
}

export interface PreviewTool {
  id?: string;
  name: string;
  category?: string;
  input?: string;
  output?: string;
  is_error?: boolean;
  has_output?: boolean;
}

export interface PreviewTurn {
  turn_index?: number;
  role: string;
  time?: string;
  text: string;
  thinking?: string;
  tools?: PreviewTool[];
  tool_name?: string;
  tool_input?: string;
  tool_output?: string;
  tool_id?: string;
  category?: string;
  is_error?: boolean;
  output_truncated?: boolean;
}

export interface PromptTOCItem {
  turn_index: number;
  text: string;
  time?: string;
}

export interface FileTouchedItem {
  path: string;
  reads?: number;
  edits?: number;
  writes?: number;
  first_turn: number;
  last_turn: number;
}

export interface TokenSummary {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
}

export interface SessionPreview {
  device_id: string;
  device_label: string;
  source_id: string;
  agent: string;
  account?: string;
  relative_path: string;
  title?: string;
  ai_title?: string;
  model?: string;
  cwd?: string;
  thinking_level?: string;
  system_prompt?: string;
  token_summary?: TokenSummary;
  path: string;
  size: number;
  mtime_ns: number;
  local: boolean;
  recovered?: boolean;
  format: string;
  truncated: boolean;
  total_turns?: number;
  offset_turn?: number;
  has_more?: boolean;
  turns: PreviewTurn[];
  prompt_toc?: PromptTOCItem[];
  files_touched?: FileTouchedItem[];
  note?: string;
  raw_excerpt?: string;
  created_ms?: number;
  last_activity_ms?: number;
  last_message_ms?: number;
  time_fallback?: boolean;
}

export interface ExportItemResult {
  device_id: string;
  source_id: string;
  relative_path: string;
  src: string;
  dest: string;
  format: string;
  bytes: number;
}

export interface ExportFailure {
  src: string;
  error: string;
}

export interface ExportSessionsResult {
  out_dir: string;
  format: string;
  granularity?: string;
  count: number;
  items: ExportItemResult[];
  failures: ExportFailure[];
  manifest_path: string;
  previous_manifest?: string;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  has_update: boolean;
  release_url?: string;
  notes?: string;
  published_at?: string;
  error?: string;
  token_configured?: boolean;
  auth_required?: boolean;
}

export interface LogLine {
  level: string;
  text: string;
}

export interface LogResult {
  lines: LogLine[];
}

export interface TemplateResult {
  content: string;
}

export interface ArchiveData {
  archive_root: string;
  created_version?: string;
  /** Historic flat archive root with real backups; guided migration pending. */
  archive_needs_subdir?: boolean;
  archive_suggested_root?: string;
  device_id: string;
  device_label?: string;
  preferences: Preferences;
  sources: Source[];
  last_run?: Run;
  lan?: LanStatus;
  invite?: Invite;
  index?: FileIndex;
  sessions?: SessionListResult;
  preview?: SessionPreview;
  logs?: LogResult;
  template?: TemplateResult;
  update?: UpdateInfo;
  diagnostics?: string;
  export_result?: ExportSessionsResult;
  default_export_dir?: string;
  index_revision?: number;
  updated_sessions?: SessionKey[];
  lan_web?: {
    enabled: boolean;
    running: boolean;
    port: number;
    lan_only: boolean;
    pin?: string;
    urls?: string[];
    primary_url?: string;
    qr_login_url?: string;
    qr_expires_at?: string;
    error?: string;
  };
}

export type Action = "discover" | "collect" | "status" | "invite";
export type Tone = "neutral" | "busy" | "success" | "warning" | "error";
export type ViewId = "overview" | "sources" | "sessions" | "cards" | "devices" | "settings";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function optString(value: unknown): string | undefined {
  return isString(value) && value !== "" ? value : undefined;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isSource(value: unknown): value is Source {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.agent) &&
    isString(value.path) &&
    typeof value.required === "boolean" &&
    (value.enabled === undefined || typeof value.enabled === "boolean") &&
    typeof value.exists === "boolean" &&
    (value.error === undefined || isString(value.error)) &&
    isCount(value.files) &&
    isCount(value.bytes)
  );
}

function isPreferences(value: unknown): value is Preferences {
  return (
    isRecord(value) &&
    isString(value.theme) &&
    (value.contrast === undefined || value.contrast === "default" || value.contrast === "high") &&
    isString(value.density) &&
    isString(value.language) &&
    isCount(value.scan_interval_sec) &&
    typeof value.minimize_to_tray === "boolean" &&
    typeof value.notify_events === "boolean" &&
    typeof value.auto_check_updates === "boolean"
  );
}

function isRun(value: unknown): value is Run {
  return (
    isRecord(value) &&
    isString(value.finished_at) &&
    isCount(value.copied) &&
    isCount(value.indexed) &&
    isCount(value.skipped) &&
    isCount(value.bytes) &&
    isStringArray(value.errors)
  );
}

function isIndexSource(value: unknown): value is IndexSource {
  return (
    isRecord(value) &&
    isString(value.device_id) &&
    isString(value.device_label) &&
    isString(value.source_id) &&
    isString(value.agent) &&
    isString(value.path) &&
    typeof value.local === "boolean"
  );
}

function isFileIndex(value: unknown): value is FileIndex {
  return (
    isRecord(value) &&
    isString(value.updated_at) &&
    isCount(value.local_files) &&
    isCount(value.remote_files) &&
    isCount(value.bytes) &&
    isCount(value.local_bytes) &&
    isCount(value.remote_bytes) &&
    isCount(value.recovered_bytes) &&
    isStringArray(value.errors) &&
    Array.isArray(value.sources) &&
    value.sources.every(isIndexSource)
  );
}

function isLanPeer(value: unknown): value is LanPeer {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    typeof value.connected === "boolean" &&
    (value.address === undefined || isString(value.address)) &&
    isCount(value.completion) &&
    isCount(value.in_bytes) &&
    isCount(value.folders)
  );
}

function isLanStatus(value: unknown): value is LanStatus {
  return (
    isRecord(value) &&
    typeof value.running === "boolean" &&
    isString(value.device_id) &&
    isString(value.state) &&
    isCount(value.completion) &&
    value.completion <= 100 &&
    (value.error === undefined || isString(value.error)) &&
    (value.last_scan_at === undefined || isString(value.last_scan_at)) &&
    Array.isArray(value.peers) &&
    value.peers.every(isLanPeer)
  );
}

function isInvite(value: unknown): value is Invite {
  return (
    isRecord(value) &&
    isString(value.link) &&
    value.link.trim().length > 0 &&
    isString(value.expires_at) &&
    value.expires_at.trim().length > 0
  );
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || isString(value);
}

function isOptionalBool(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "boolean";
}

function isOptionalCount(value: unknown): boolean {
  return value === undefined || value === null || isCount(value);
}

function isSessionSummary(value: unknown): value is SessionSummary {
  return (
    isRecord(value) &&
    isString(value.device_id) &&
    isString(value.device_label) &&
    isString(value.source_id) &&
    isString(value.agent) &&
    isOptionalString(value.account) &&
    isString(value.relative_path) &&
    isString(value.title) &&
    (value.project === undefined || isString(value.project)) &&
    isOptionalString(value.model) &&
    isOptionalString(value.cwd) &&
    isCount(value.turns) &&
    isCount(value.size) &&
    typeof value.mtime_ns === "number" &&
    typeof value.local === "boolean" &&
    isOptionalBool(value.recovered) &&
    isOptionalBool(value.auxiliary) &&
    isOptionalBool(value.has_tool_calls) &&
    isOptionalBool(value.has_thinking) &&
    isOptionalString(value.file_format) &&
    isString(value.path) &&
    isOptionalCount(value.created_ms) &&
    isOptionalCount(value.last_activity_ms) &&
    isOptionalCount(value.last_message_ms) &&
    isOptionalBool(value.time_fallback)
  );
}

function isProjectFacet(value: unknown): value is ProjectFacet {
  return isRecord(value) && isString(value.name) && isCount(value.count);
}

function isAccountFacet(value: unknown): value is AccountFacet {
  return isRecord(value) && isString(value.name) && isCount(value.count);
}

function isSessionFacets(value: unknown): value is SessionFacets {
  return (
    isRecord(value) &&
    isCount(value.total) &&
    isCount(value.local) &&
    isCount(value.remote) &&
    isCount(value.recovered) &&
    isRecord(value.agents) &&
    Object.values(value.agents).every((count) => typeof count === "number") &&
    Array.isArray(value.projects) &&
    value.projects.every(isProjectFacet) &&
    (value.accounts === undefined || value.accounts === null || (Array.isArray(value.accounts) && value.accounts.every(isAccountFacet)))
  );
}

function isSessionList(value: unknown): value is SessionListResult {
  return (
    isRecord(value) &&
    isCount(value.total) &&
    isCount(value.offset) &&
    isCount(value.limit) &&
    Array.isArray(value.sessions) &&
    value.sessions.every(isSessionSummary) &&
    (value.facets === undefined || value.facets === null || isSessionFacets(value.facets))
  );
}

function isPreviewTool(value: unknown): value is PreviewTool {
  return (
    isRecord(value) &&
    isString(value.name) &&
    (value.id === undefined || isString(value.id)) &&
    (value.category === undefined || isString(value.category)) &&
    (value.input === undefined || isString(value.input)) &&
    (value.output === undefined || isString(value.output)) &&
    isOptionalBool(value.is_error) &&
    isOptionalBool(value.has_output)
  );
}

function isPreviewTurn(value: unknown): value is PreviewTurn {
  return (
    isRecord(value) &&
    isString(value.role) &&
    isString(value.text) &&
    (value.time === undefined || isString(value.time)) &&
    (value.thinking === undefined || isString(value.thinking)) &&
    (value.tools === undefined || (Array.isArray(value.tools) && value.tools.every(isPreviewTool))) &&
    (value.tool_name === undefined || isString(value.tool_name)) &&
    (value.tool_input === undefined || isString(value.tool_input)) &&
    (value.tool_output === undefined || isString(value.tool_output)) &&
    (value.tool_id === undefined || isString(value.tool_id)) &&
    (value.category === undefined || isString(value.category)) &&
    isOptionalBool(value.is_error)
  );
}

function isTokenSummary(value: unknown): value is TokenSummary {
  return (
    isRecord(value) &&
    (value.input === undefined || typeof value.input === "number") &&
    (value.output === undefined || typeof value.output === "number") &&
    (value.cache_read === undefined || typeof value.cache_read === "number") &&
    (value.cache_write === undefined || typeof value.cache_write === "number")
  );
}

function isSessionPreview(value: unknown): value is SessionPreview {
  return (
    isRecord(value) &&
    isString(value.device_id) &&
    isString(value.device_label) &&
    isString(value.source_id) &&
    isString(value.agent) &&
    isOptionalString(value.account) &&
    isString(value.relative_path) &&
    (value.title === undefined || isString(value.title)) &&
    isOptionalString(value.model) &&
    isOptionalString(value.cwd) &&
    isOptionalString(value.thinking_level) &&
    isOptionalString(value.system_prompt) &&
    (value.token_summary === undefined || value.token_summary === null || isTokenSummary(value.token_summary)) &&
    isString(value.path) &&
    isCount(value.size) &&
    typeof value.mtime_ns === "number" &&
    typeof value.local === "boolean" &&
    isOptionalBool(value.recovered) &&
    isString(value.format) &&
    typeof value.truncated === "boolean" &&
    Array.isArray(value.turns) &&
    value.turns.every(isPreviewTurn) &&
    (value.note === undefined || isString(value.note)) &&
    (value.raw_excerpt === undefined || isString(value.raw_excerpt)) &&
    isOptionalCount(value.created_ms) &&
    isOptionalCount(value.last_activity_ms) &&
    isOptionalCount(value.last_message_ms) &&
    isOptionalBool(value.time_fallback)
  );
}

function isUpdateInfo(value: unknown): value is UpdateInfo {
  return (
    isRecord(value) &&
    isString(value.current) &&
    isString(value.latest) &&
    typeof value.has_update === "boolean" &&
    (value.release_url === undefined || isString(value.release_url)) &&
    (value.notes === undefined || isString(value.notes)) &&
    (value.published_at === undefined || isString(value.published_at)) &&
    (value.error === undefined || isString(value.error)) &&
    (value.token_configured === undefined || typeof value.token_configured === "boolean") &&
    (value.auth_required === undefined || typeof value.auth_required === "boolean")
  );
}

function isLogResult(value: unknown): value is LogResult {
  return (
    isRecord(value) &&
    Array.isArray(value.lines) &&
    value.lines.every(
      (line) => isRecord(line) && isString(line.level) && isString(line.text),
    )
  );
}

function isTemplateResult(value: unknown): value is TemplateResult {
  return isRecord(value) && isString(value.content);
}

function isExportItem(value: unknown): value is ExportItemResult {
  return (
    isRecord(value) &&
    isString(value.device_id) &&
    isString(value.source_id) &&
    isString(value.relative_path) &&
    isString(value.src) &&
    isString(value.dest) &&
    isString(value.format) &&
    isCount(value.bytes)
  );
}

function isExportFailure(value: unknown): value is ExportFailure {
  return isRecord(value) && isString(value.src) && isString(value.error);
}

function isExportSessionsResult(value: unknown): value is ExportSessionsResult {
  return (
    isRecord(value) &&
    isString(value.out_dir) &&
    isString(value.format) &&
    isOptionalString(value.granularity) &&
    isCount(value.count) &&
    Array.isArray(value.items) &&
    value.items.every(isExportItem) &&
    Array.isArray(value.failures) &&
    value.failures.every(isExportFailure) &&
    isString(value.manifest_path) &&
    isOptionalString(value.previous_manifest)
  );
}

export function readData(value: unknown): ArchiveData {
  if (
    !isRecord(value) ||
    !isString(value.archive_root) ||
    (value.archive_needs_subdir !== undefined && typeof value.archive_needs_subdir !== "boolean") ||
    (value.archive_suggested_root !== undefined && !isString(value.archive_suggested_root)) ||
    !isString(value.device_id) ||
    (value.device_label !== undefined && !isString(value.device_label)) ||
    !isPreferences(value.preferences) ||
    !Array.isArray(value.sources) ||
    !value.sources.every(isSource) ||
    (value.last_run != null && !isRun(value.last_run)) ||
    (value.index != null && !isFileIndex(value.index)) ||
    (value.lan != null && !isLanStatus(value.lan)) ||
    (value.invite != null && !isInvite(value.invite)) ||
    (value.sessions != null && !isSessionList(value.sessions)) ||
    (value.preview != null && !isSessionPreview(value.preview)) ||
    (value.logs != null && !isLogResult(value.logs)) ||
    (value.template != null && !isTemplateResult(value.template)) ||
    (value.update != null && !isUpdateInfo(value.update)) ||
    (value.export_result != null && !isExportSessionsResult(value.export_result)) ||
    (value.default_export_dir != null && !isString(value.default_export_dir)) ||
    (value.diagnostics != null && !isString(value.diagnostics))
  ) {
    throw new Error("后端返回的数据格式不符合预期，无法确认索引与设备状态。");
  }
  return {
    archive_root: value.archive_root,
    created_version: optString(value.created_version),
    archive_needs_subdir: value.archive_needs_subdir === true,
    archive_suggested_root: optString(value.archive_suggested_root),
    device_id: value.device_id,
    device_label: optString(value.device_label),
    preferences: value.preferences,
    sources: value.sources.map((source) => ({
      ...source,
      required: source.required,
      enabled: source.enabled !== false,
    })),
    last_run: value.last_run == null ? undefined : value.last_run,
    index: value.index == null ? undefined : value.index,
    lan: value.lan == null ? undefined : value.lan,
    invite: value.invite == null ? undefined : value.invite,
    sessions: value.sessions == null ? undefined : value.sessions,
    preview: value.preview == null ? undefined : value.preview,
    logs: value.logs == null ? undefined : value.logs,
    template: value.template == null ? undefined : value.template,
    update: value.update == null ? undefined : value.update,
    export_result: value.export_result == null ? undefined : value.export_result,
    default_export_dir: optString(value.default_export_dir),
    diagnostics: optString(value.diagnostics),
    index_revision: typeof value.index_revision === "number" ? value.index_revision : undefined,
    updated_sessions: Array.isArray(value.updated_sessions) ? (value.updated_sessions as SessionKey[]) : undefined,
    lan_web: isRecord(value.lan_web) ? (value.lan_web as ArchiveData["lan_web"]) : undefined,
  };
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (isRecord(error) && typeof error.message === "string") return error.message;
  try {
    return JSON.stringify(error) || "后端未提供错误详情。";
  } catch {
    return "无法读取错误详情。";
  }
}
