import { agentDisplayName } from "@/agents";
import { t } from "@/i18n";
import { state, type ConditionField, type FilterConditionDraft, type TimeField, type TimePreset } from "@/state";
import type { SessionSummary } from "@/types";
import { draftComplete } from "@/views/sessions/filterBuilder";
import { resolveTimeRange, toDatetimeLocal } from "@/views/sessions/timePresets";

export const TIME_FIELDS: { id: TimeField; labelKey: string; pillKey: string }[] = [
  { id: "activity", labelKey: "timeFieldActivity", pillKey: "timePillActivity" },
  { id: "last_activity", labelKey: "timeFieldLastActivity", pillKey: "timePillLastActivity" },
  { id: "last_message", labelKey: "timeFieldLastMessage", pillKey: "timePillLastMessage" },
  { id: "created", labelKey: "timeFieldCreated", pillKey: "timePillCreated" },
  { id: "mtime", labelKey: "timeFieldMtime", pillKey: "timePillMtime" },
];

export const TIME_PRESETS: { id: TimePreset; labelKey: string }[] = [
  { id: "today", labelKey: "presetToday" },
  { id: "yesterday", labelKey: "presetYesterday" },
  { id: "7d", labelKey: "preset7d" },
  { id: "30d", labelKey: "preset30d" },
  { id: "all", labelKey: "presetAll" },
];

export const QUICK_TIME_PRESETS: { id: TimePreset; labelKey: string }[] = [
  { id: "this_week", labelKey: "presetThisWeek" },
  { id: "last_week", labelKey: "presetLastWeek" },
  { id: "this_month", labelKey: "presetThisMonth" },
  { id: "last_month", labelKey: "presetLastMonth" },
];

export const FORMATS: { id: string; labelKey: string }[] = [
  { id: "jsonl", labelKey: "formatJsonl" },
  { id: "json", labelKey: "formatJson" },
  { id: "markdown", labelKey: "formatMarkdown" },
  { id: "text", labelKey: "formatText" },
  { id: "binary", labelKey: "formatBinary" },
];

export function timeFieldLabel(field: TimeField): string {
  const meta = TIME_FIELDS.find((entry) => entry.id === field) ?? TIME_FIELDS[0];
  return t(meta.pillKey);
}

export function timeFieldDesc(field: TimeField): string {
  const meta = TIME_FIELDS.find((entry) => entry.id === field) ?? TIME_FIELDS[0];
  return t(meta.labelKey);
}

export function accountFilterLabel(value: string): string {
  if (!value) return t("filterAllAccounts");
  if (value === "__unassigned__") return t("filterAccountUnassigned");
  return value;
}

export function describeTime(filters = state.sessions.filters): string {
  if (filters.timePreset === "all") return t("presetAll");
  if (filters.timePreset === "custom") {
    const range = resolveTimeRange(filters);
    const from = range.from !== null ? toDatetimeLocal(range.from).slice(0, 10) : "";
    const to = range.to !== null ? toDatetimeLocal(range.to).slice(0, 10) : "";
    if (from || to) return `${from || "…"}–${to || "…"}`;
    return t("chipCustomRange");
  }
  const preset = [...TIME_PRESETS, ...QUICK_TIME_PRESETS].find((entry) => entry.id === filters.timePreset);
  return preset ? t(preset.labelKey) : t("chipCustomRange");
}

export function conditionChipLabel(draft: FilterConditionDraft): string {
  const meta = CONDITION_META[draft.field] ?? CONDITION_META.title;
  const field = t(meta.labelKey);
  const opLabel = t(`op${draft.op.replace(/(^|_)([a-z])/g, (_, __, char: string) => char.toUpperCase())}`);
  if (draft.op === "empty" || draft.op === "not_empty") return `${field} ${opLabel}`;
  return `${field} ${opLabel} ${draft.value}${draft.value2 ? ` – ${draft.value2}` : ""}`.trim();
}

const CONDITION_META: Record<ConditionField, { labelKey: string }> = {
  activity: { labelKey: "condFieldActivity" },
  last_activity: { labelKey: "condFieldLastActivity" },
  last_message: { labelKey: "condFieldLastMessage" },
  created: { labelKey: "condFieldCreated" },
  mtime: { labelKey: "condFieldMtime" },
  title: { labelKey: "condFieldTitle" },
  project: { labelKey: "condFieldProject" },
  cwd: { labelKey: "condFieldCwd" },
  model: { labelKey: "condFieldModel" },
  relative_path: { labelKey: "condFieldRelativePath" },
  agent: { labelKey: "condFieldAgent" },
  account: { labelKey: "condFieldAccount" },
  device: { labelKey: "condFieldDevice" },
  turns: { labelKey: "condFieldTurns" },
  size: { labelKey: "condFieldSize" },
  has_tool_calls: { labelKey: "condFieldHasTools" },
  has_thinking: { labelKey: "condFieldHasThinking" },
  local: { labelKey: "condFieldLocal" },
  recovered: { labelKey: "condFieldRecovered" },
  auxiliary: { labelKey: "condFieldAuxiliary" },
};

export function describeActiveFilters(): string {
  const filters = state.sessions.filters;
  const parts: string[] = [];
  if (filters.timePreset !== "all") {
    const range = resolveTimeRange(filters);
    const from = range.from ? toDatetimeLocal(range.from) : "-";
    const to = range.to ? toDatetimeLocal(range.to) : "-";
    parts.push(`${t(timeFieldDesc(filters.timeField))} ${from} ~ ${to}`);
  }
  if (filters.agents.length) parts.push(`Agent: ${filters.agents.map(agentDisplayName).join(", ")}`);
  if (filters.account) parts.push(`${t("filterAccountChip")}: ${accountFilterLabel(filters.account)}`);
  if (filters.device !== "all") parts.push(`${t("filterDeviceChip")}: ${filters.device}`);
  if (filters.project) parts.push(`${t("filterProjectChip")}: ${filters.project}`);
  if (filters.formats.length) parts.push(`${t("chipFormat")}: ${filters.formats.join(", ")}`);
  if (filters.query) parts.push(`q: ${filters.query}`);
  if (filters.onlyTools) parts.push(t("filterOnlyTools"));
  if (filters.onlyThinking) parts.push(t("filterOnlyThinking"));
  if (filters.hideSingle) parts.push(t("filterHideSingle"));
  if (filters.includeAux) parts.push(t("filterAux"));
  for (const draft of filters.conditions) {
    if (draftComplete(draft)) parts.push(conditionChipLabel(draft));
  }
  return parts.join(" · ");
}

export function hasZstd(list: SessionSummary[]): boolean {
  return list.some((session) => {
    const path = session.relative_path.toLowerCase();
    return path.endsWith(".zstd") || path.endsWith(".zst");
  });
}
