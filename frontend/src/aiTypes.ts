// TypeScript contracts for the AI suite, redaction, routing, and experience cards.
import type { SessionKey } from "./types";

export interface AIProvider {
  id: string;
  name: string;
  protocol: "openai" | "openai-responses" | "anthropic" | "gemini" | string;
  base_url: string;
  api_key?: string;
  icon?: string;
  models?: string[];
  default_model?: string;
  extra_endpoints?: string[];
  headers?: Record<string, string>;
  timeout_sec?: number;
  is_local?: boolean;
  preset?: boolean;
  enabled: boolean;
}

export interface AIRoute {
  provider_id: string;
  model: string;
  temperature: number;
  prompt_template?: string;
}

export interface RedactionRule {
  id: string;
  name: string;
  pattern: string;
  is_regex: boolean;
  replacement: string;
  enabled: boolean;
}

export interface RedactionConfig {
  enabled: boolean;
  skip_for_local: boolean;
  mask_username_path: boolean;
  custom_rules: RedactionRule[];
}

export interface TitlePolicyConfig {
  min_turns: number;
  min_chars: number;
  trigger_mode: "idle_auto" | "fix_poor" | "manual" | string;
  idle_minutes: number;
  auto_rerun_enabled: boolean;
  rerun_turn_delta: number;
}

export interface AISyncConfig {
  sync_titles: boolean;
  sync_summaries: boolean;
  sync_cards: boolean;
  sync_templates: boolean;
  sync_digests: boolean;
}

export interface CardsPolicyConfig {
  auto_extract_enabled: boolean;
  auto_extract_min_sessions: number;
}

export interface DigestPolicyConfig {
  auto_daily_enabled: boolean;
  daily_time: string;
  auto_weekly_enabled: boolean;
  weekly_day: number;
  weekly_time: string;
  min_turns: number;
  compact: boolean;
}

export interface AIConfig {
  providers: AIProvider[];
  routes: Record<string, AIRoute>;
  redaction: RedactionConfig;
  title_policy: TitlePolicyConfig;
  sync_policy: AISyncConfig;
  cards_policy: CardsPolicyConfig;
  digest_policy: DigestPolicyConfig;
}

export interface AIModelProbeResult {
  model: string;
  ok: boolean;
  latency_ms: number;
  message?: string;
}

export interface AIProviderTestResult {
  provider_id: string;
  ok: boolean;
  latency_ms: number;
  models?: string[];
  detected_protocol?: string;
  model_results?: AIModelProbeResult[];
  message: string;
}

export interface RedactionHit {
  rule: string;
  count: number;
}

export interface SessionContextLabel {
  label: string;
  title: string;
  key: SessionKey;
}

export interface AIEstimateResult {
  session_count: number;
  turn_count: number;
  estimated_chars: number;
  estimated_tokens: number;
  compact: boolean;
  redacted_hits?: RedactionHit[];
  preview_text: string;
  labels?: SessionContextLabel[];
}

export interface AITitleResult {
  key: SessionKey;
  title: string;
  turns_at_gen: number;
  skipped?: boolean;
  skip_reason?: string;
  updated_at: string;
}

export interface AISummaryResult {
  keys: SessionKey[];
  template: string;
  content: string;
  brief?: string;
  updated_at: string;
  saved: boolean;
}

export interface AIHandoffResult {
  content: string;
  updated_at: string;
}

export interface AIChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AIChatResult {
  reply: string;
  labels?: SessionContextLabel[];
}

export interface ExperienceCard {
  id: string;
  title: string;
  content: string;
  category: "style" | "coding" | "workflow" | "pitfall" | "other" | string;
  tags?: string[];
  status: "draft" | "active" | "archived" | "deleted" | string;
  pinned?: boolean;
  source_keys?: SessionKey[];
  duplicate_of?: string;
  created_at: string;
  updated_at: string;
}

export interface FileSearchMatch {
  device_id: string;
  device_label: string;
  source_id: string;
  agent: string;
  relative_path: string;
  title: string;
  ai_title?: string;
  project: string;
  local: boolean;
  recovered?: boolean;
  turns: number;
  last_activity_ms?: number;
  mtime_ns?: number;
  file_path: string;
  reads?: number;
  edits?: number;
  writes?: number;
  first_turn: number;
  last_turn: number;
}

export interface FileSearchResult {
  query: string;
  action: string;
  total: number;
  matches: FileSearchMatch[];
}

export interface CardsRuleExportResult {
  format: string;
  filename: string;
  content: string;
  card_count: number;
  written_path?: string;
}

export interface DigestItem {
  id: string;
  kind: "daily" | "weekly" | string;
  period_key: string;
  title: string;
  content: string;
  session_count: number;
  projects?: string[];
  session_keys?: SessionKey[];
  created_at: string;
  updated_at: string;
}

export interface MetaVersionItem {
  version_rel_path: string;
  original_rel_path: string;
  category: string;
  size: number;
  mtime: string;
}

export interface MetaVersionsResult {
  enabled: boolean;
  keep: number;
  max_age_days: number;
  total_files: number;
  total_bytes: number;
  cleaned_files?: number;
  freed_bytes?: number;
  items: MetaVersionItem[];
}

export interface LANWebStatus {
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
}

export interface MCPInfoResult {
  executable_path: string;
  config_path: string;
  redact_output: boolean;
  read_only: boolean;
  tools: string[];
}
