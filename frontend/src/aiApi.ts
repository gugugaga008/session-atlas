// Concurrent Tauri IPC wrappers for all AI suite & experience card actions.
import { invoke } from "@tauri-apps/api/core";
import { inDesktop } from "./api";
import { pushToast } from "./state";
import { errorText, type SessionKey } from "./types";
import type {
  AIChatMessage,
  AIChatResult,
  AIConfig,
  AIEstimateResult,
  AIHandoffResult,
  AIProvider,
  AIProviderTestResult,
  AISummaryResult,
  AITitleResult,
  CardsRuleExportResult,
  DigestItem,
  ExperienceCard,
  FileSearchResult,
  LANWebStatus,
  MCPInfoResult,
  MetaVersionsResult,
} from "./aiTypes";

interface RawAIResponse {
  ai_config?: AIConfig;
  ai_provider_test?: AIProviderTestResult;
  ai_estimate?: AIEstimateResult;
  ai_titles?: AITitleResult[];
  ai_summary?: AISummaryResult;
  ai_handoff?: AIHandoffResult;
  ai_chat?: AIChatResult;
  ai_cards?: ExperienceCard[];
  file_search?: FileSearchResult;
  cards_rule_export?: CardsRuleExportResult;
  ai_digests?: DigestItem[];
  ai_digest?: DigestItem;
  meta_versions?: MetaVersionsResult;
  lan_web?: LANWebStatus;
  mcp_info?: MCPInfoResult;
}

async function callAI(action: string, payload?: unknown, silentError = false): Promise<RawAIResponse | null> {
  if (!inDesktop()) {
    if (!silentError) pushToast("此功能需要在桌面应用中运行。", "warning");
    return null;
  }
  try {
    return await invoke<RawAIResponse>("ai_command", {
      action,
      payload: payload ?? null,
    });
  } catch (error) {
    if (!silentError) pushToast(errorText(error), "error");
    return null;
  }
}

export async function aiConfigGet(): Promise<AIConfig | null> {
  const res = await callAI("ai-config-get", undefined, true);
  return res?.ai_config ?? null;
}

export async function aiConfigSave(config: AIConfig): Promise<AIConfig | null> {
  const res = await callAI("ai-config-save", config);
  return res?.ai_config ?? null;
}

export async function aiProviderTest(
  provider: AIProvider,
  options?: { mode?: "test" | "fetch_models" | "detect_protocol" | "probe_models"; probeModel?: string },
): Promise<AIProviderTestResult | null> {
  const res = await callAI("ai-provider-test", {
    provider,
    mode: options?.mode ?? "test",
    probe_model: options?.probeModel ?? "",
  });
  return res?.ai_provider_test ?? null;
}

export async function aiEstimateContext(
  keys: SessionKey[],
  compact = true,
  scenario = "summary",
): Promise<AIEstimateResult | null> {
  const res = await callAI("ai-estimate-context", { keys, compact, scenario });
  return res?.ai_estimate ?? null;
}

export async function aiGenerateTitle(
  keys: SessionKey[],
  options: { force?: boolean; customTitle?: string } = {},
): Promise<AITitleResult[] | null> {
  const res = await callAI("ai-generate-title", {
    keys,
    force: options.force ?? false,
    custom_title: options.customTitle ?? "",
  });
  return res?.ai_titles ?? null;
}

export async function aiSummarize(
  keys: SessionKey[],
  options: { template?: string; compact?: boolean; customPrompt?: string; manualOverride?: string } = {},
): Promise<AISummaryResult | null> {
  const res = await callAI("ai-summarize", {
    keys,
    template: options.template ?? "structured",
    compact: options.compact ?? true,
    custom_prompt: options.customPrompt ?? "",
    manual_override: options.manualOverride ?? "",
  });
  return res?.ai_summary ?? null;
}

export async function aiGetSummary(key: SessionKey): Promise<AISummaryResult | null> {
  const res = await callAI("ai-get-summary", { key }, true);
  return res?.ai_summary ?? null;
}

export async function aiGenerateHandoff(
  keys: SessionKey[],
  options: { compact?: boolean; customPrompt?: string } = {},
): Promise<AIHandoffResult | null> {
  const res = await callAI("ai-generate-handoff", {
    keys,
    compact: options.compact ?? true,
    custom_prompt: options.customPrompt ?? "",
  });
  return res?.ai_handoff ?? null;
}

export async function aiChat(
  keys: SessionKey[],
  messages: AIChatMessage[],
  compact = true,
): Promise<AIChatResult | null> {
  const res = await callAI("ai-chat", { keys, messages, compact });
  return res?.ai_chat ?? null;
}

export async function aiCardsList(
  filter: { status?: string; category?: string; q?: string } = {},
): Promise<ExperienceCard[] | null> {
  const res = await callAI("ai-cards-list", filter, true);
  return res?.ai_cards ?? null;
}

export async function aiCardsExtract(keys: SessionKey[], compact = true): Promise<ExperienceCard[] | null> {
  const res = await callAI("ai-cards-extract", { keys, compact });
  return res?.ai_cards ?? null;
}

export async function aiCardsUpsert(card: ExperienceCard): Promise<ExperienceCard[] | null> {
  const res = await callAI("ai-cards-upsert", { card });
  return res?.ai_cards ?? null;
}

export async function aiCardsMerge(
  targetId: string,
  sourceId: string,
  title?: string,
  content?: string,
): Promise<ExperienceCard[] | null> {
  const res = await callAI("ai-cards-merge", {
    target_id: targetId,
    source_id: sourceId,
    title: title ?? "",
    content: content ?? "",
  });
  return res?.ai_cards ?? null;
}

export async function aiCardsDelete(id: string): Promise<ExperienceCard[] | null> {
  const res = await callAI("ai-cards-delete", { id });
  return res?.ai_cards ?? null;
}

export async function findSessionsByFile(params: {
  q: string;
  action?: string;
  agent?: string;
  project?: string;
  limit?: number;
}): Promise<FileSearchResult | null> {
  const res = await callAI("find-sessions-by-file", params);
  return res?.file_search ?? null;
}

export async function aiCardsExportRules(params: {
  format: "claude_md" | "agents_md" | "cursor_mdc";
  category?: string;
  card_ids?: string[];
  out_dir?: string;
}): Promise<CardsRuleExportResult | null> {
  const res = await callAI("ai-cards-export-rules", params);
  return res?.cards_rule_export ?? null;
}

export async function aiDigestsList(kind = "all"): Promise<DigestItem[] | null> {
  const res = await callAI("ai-digests-list", { kind }, true);
  return res?.ai_digests ?? null;
}

export async function aiDigestsGenerate(params: {
  kind: "daily" | "weekly";
  preset?: "today" | "yesterday" | "this_week" | "last_week";
  compact?: boolean;
  min_turns?: number;
}): Promise<{ digest?: DigestItem; list?: DigestItem[] } | null> {
  const res = await callAI("ai-digests-generate", params);
  if (!res) return null;
  return { digest: res.ai_digest, list: res.ai_digests };
}

export async function aiDigestsDelete(id: string): Promise<DigestItem[] | null> {
  const res = await callAI("ai-digests-delete", { id });
  return res?.ai_digests ?? null;
}

export async function metaVersionsList(): Promise<MetaVersionsResult | null> {
  const res = await callAI("meta-versions-list", undefined, true);
  return res?.meta_versions ?? null;
}

export async function metaVersionsRestore(versionRelPath: string): Promise<MetaVersionsResult | null> {
  const res = await callAI("meta-versions-restore", { version_rel_path: versionRelPath });
  return res?.meta_versions ?? null;
}

export async function metaVersionsClean(): Promise<MetaVersionsResult | null> {
  const res = await callAI("meta-versions-clean");
  return res?.meta_versions ?? null;
}

export async function lanWebStatus(): Promise<LANWebStatus | null> {
  const res = await callAI("lan-web-status", undefined, true);
  return res?.lan_web ?? null;
}

export async function lanWebRotatePin(): Promise<LANWebStatus | null> {
  const res = await callAI("lan-web-rotate-pin");
  return res?.lan_web ?? null;
}

export async function lanWebCreateQRToken(): Promise<LANWebStatus | null> {
  const res = await callAI("lan-web-qr-token");
  return res?.lan_web ?? null;
}

export async function mcpInfo(): Promise<MCPInfoResult | null> {
  const res = await callAI("mcp-info", undefined, true);
  return res?.mcp_info ?? null;
}
