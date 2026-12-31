import { agentDisplayName } from "@/agents";
import { dict, language, t } from "@/i18n";
import { numberFormat } from "@/lib/format";
import {
  isRowSelected,
  keyOf,
  keyString,
  selectionCount,
  state,
  type ConditionField,
  type FilterConditionDraft,
  type SessionFilters,
  type TimeField,
  type TimePreset,
} from "@/state";
import type { SessionKey, SessionListResult, SessionSummary } from "@/types";
import { conditionFieldMeta, createConditionDraft, draftComplete } from "@/lib/filterBuilder";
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

export function accountChipLabel(value: string): string {
  // This dictionary entry is a formatter. t() only looks up strings.
  return dict[language()].filterAccountChip(accountFilterLabel(value));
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

export const CONTENT_FIELDS = ["has_tool_calls", "has_thinking"] as const;
export type ContentField = (typeof CONTENT_FIELDS)[number];
export type ContentValue = "any" | "true" | "false";

export function isContentField(field: ConditionField): field is ContentField {
  return field === "has_tool_calls" || field === "has_thinking";
}

export function contentValue(filters: SessionFilters, field: ContentField): ContentValue {
  const value = filters.conditions.find((draft) => draft.field === field && draftComplete(draft))?.value;
  if (value === "true" || value === "false") return value;
  const included = field === "has_tool_calls" ? filters.onlyTools : filters.onlyThinking;
  return included ? "true" : "any";
}

export function setContentValue(filters: SessionFilters, field: ContentField, value: ContentValue): void {
  // Both polarities belong to the same AND/OR group. Retire the legacy positive-only flag on edit.
  if (field === "has_tool_calls") filters.onlyTools = false;
  else filters.onlyThinking = false;
  const existing = filters.conditions.find((draft) => draft.field === field);
  filters.conditions = filters.conditions.filter((draft) => draft.field !== field);
  if (value !== "any") {
    const draft = existing ?? createConditionDraft(field);
    filters.conditions.push({ ...draft, op: "eq", value, value2: "" });
  }
}

export function contentLabel(field: ContentField, value: "true" | "false"): string {
  if (value === "true") return t(conditionFieldMeta(field).labelKey);
  if (field === "has_tool_calls") return language() === "zh" ? "不含工具调用" : "Without tool calls";
  return language() === "zh" ? "不含思考过程" : "Without thinking";
}

export function conditionChipLabel(draft: FilterConditionDraft): string {
  const meta = conditionFieldMeta(draft.field);
  const field = t(meta.labelKey);
  if (meta.kind === "boolean") {
    if (!draftComplete(draft)) return field;
    return `${field} · ${t(draft.value === "true" ? "conditionYes" : "conditionNo")}`;
  }
  const opLabel = t(`op${draft.op.replace(/(^|_)([a-z])/g, (_, __, char: string) => char.toUpperCase())}`);
  if (draft.op === "empty" || draft.op === "not_empty") return `${field} ${opLabel}`;
  return `${field} ${opLabel} ${draft.value}${draft.value2 ? ` – ${draft.value2}` : ""}`.trim();
}

export function conditionSummary(filters: SessionFilters): string {
  const labels: string[] = [];
  for (const field of CONTENT_FIELDS) {
    const value = contentValue(filters, field);
    if (value !== "any") labels.push(contentLabel(field, value));
  }
  for (const draft of filters.conditions) {
    if (!isContentField(draft.field) && draftComplete(draft)) labels.push(conditionChipLabel(draft));
  }
  if (labels.length < 2) return labels.join("");
  const logic = t(filters.condLogic === "or" ? "conditionLogicOr" : "conditionLogicAnd");
  return `${logic} · ${labels.join(" · ")}`;
}

export function describeActiveFilters(): string {
  const filters = state.sessions.filters;
  const parts: string[] = [];
  if (filters.timePreset !== "all") {
    const range = resolveTimeRange(filters);
    const from = range.from ? toDatetimeLocal(range.from) : "-";
    const to = range.to ? toDatetimeLocal(range.to) : "-";
    parts.push(`${timeFieldDesc(filters.timeField)} ${from} ~ ${to}`);
  }
  if (filters.agents.length) parts.push(`Agent: ${filters.agents.map(agentDisplayName).join(", ")}`);
  if (filters.account) parts.push(accountChipLabel(filters.account));
  if (filters.device !== "all") parts.push(`${t("filterDeviceChip")}: ${filters.device}`);
  if (filters.project) parts.push(`${t("filterProjectChip")}: ${filters.project}`);
  if (filters.formats.length) parts.push(`${t("chipFormat")}: ${filters.formats.join(", ")}`);
  if (filters.query) parts.push(`q: ${filters.query}`);
  if (!filters.hideEmpty) parts.push(t("filterShowEmpty"));
  if (filters.hideSingle) parts.push(t("filterHideSingle"));
  if (filters.includeAux) parts.push(t("filterAux"));
  const conditions = conditionSummary(filters);
  if (conditions) parts.push(conditions);
  return parts.join(" · ");
}

export function hasZstd(list: SessionKey[]): boolean {
  return list.some((session) => {
    const path = session.relative_path.toLowerCase();
    return path.endsWith(".zstd") || path.endsWith(".zst");
  });
}

export interface SessionScope {
  total: number;
  loadedCount: number;
  selectAllMatching: boolean;
  excludedCount: number;
  exportAll?: boolean;
}

export function sessionScope(exportAllIfEmpty = false): SessionScope {
  const { selection, total, list } = state.sessions;
  const selected = selectionCount(selection, total);
  if (exportAllIfEmpty && !selection.selectAllMatching && !selected) {
    return { total, loadedCount: list.length, selectAllMatching: true, excludedCount: 0, exportAll: true };
  }
  const loadedCount = selected
    ? list.reduce((count, row) => count + Number(isRowSelected(selection, row)), 0)
    : 0;
  return {
    total: selected,
    loadedCount,
    selectAllMatching: selection.selectAllMatching,
    excludedCount: selection.selectAllMatching ? selection.excludedKeys.size : 0,
  };
}

export function describeSessionScope(scope: SessionScope): string {
  const zh = language() === "zh";
  const total = numberFormat.format(scope.total);
  const parts = [];
  if (scope.exportAll) {
    parts.push(zh ? `全部 ${total} 条匹配会话` : `All ${total} matches`);
  } else {
    if (scope.selectAllMatching) parts.push(zh ? "跨页全选" : "All pages");
    parts.push(zh ? `已选 ${total} 条` : `${total} selected`);
  }
  if (scope.excludedCount) {
    const excluded = numberFormat.format(scope.excludedCount);
    parts.push(zh ? `已排除 ${excluded} 条` : `${excluded} excluded`);
  }
  if (scope.loadedCount < scope.total) {
    const loaded = numberFormat.format(scope.loadedCount);
    parts.push(zh ? `其中已加载 ${loaded} 条` : `${loaded} of ${total} loaded`);
  }
  return parts.join(" · ");
}

// Keep the visible list order for AI, even when checkboxes were clicked out of order.
// A refresh can leave explicit keys outside the loaded page.
export function explicitSessionKeys(): SessionKey[] {
  const { selection, list } = state.sessions;
  const missing = new Map(selection.selectedKeys);
  const keys: SessionKey[] = [];
  for (const row of list) {
    if (missing.delete(keyString(row))) keys.push(keyOf(row));
  }
  return keys.concat(Array.from(missing.values()));
}

// Filters and selection maps are mutated in place, including while a page is in flight.
export function captureSessionScope() {
  const { selection, total, list } = state.sessions;
  const all = selection.selectAllMatching;
  const ids = Array.from((all ? selection.excludedKeys : selection.selectedKeys).keys());
  const filters = JSON.stringify(state.sessions.filters);
  const revision = state.data?.index_revision;
  const searchThinking = state.prefs.search_include_thinking;
  return () => {
    const current = state.sessions.selection;
    const keys = all ? current.excludedKeys : current.selectedKeys;
    return (
      state.sessions.list === list &&
      state.sessions.total === total &&
      state.data?.index_revision === revision &&
      state.prefs.search_include_thinking === searchThinking &&
      JSON.stringify(state.sessions.filters) === filters &&
      current.selectAllMatching === all &&
      keys.size === ids.length &&
      ids.every((id) => keys.has(id))
    );
  };
}

// Resolve into a private list so batch actions don't expand the visible table.
export async function resolveSessionRows(
  scope: SessionScope,
  fetchPage: (offset: number) => Promise<SessionListResult | null>,
  isCurrent: () => boolean,
): Promise<SessionSummary[] | null> {
  const { list, selection, total } = state.sessions;
  const rows: SessionSummary[] = [];
  const seen = new Set<string>();
  function addPage(page: SessionSummary[]) {
    for (const row of page) {
      const id = keyString(row);
      if (seen.has(id)) return false;
      seen.add(id);
      if (scope.exportAll || isRowSelected(selection, row)) rows.push(row);
    }
    return true;
  }
  if (!addPage(list)) return null;
  let offset = list.length;
  while (offset < total && (scope.selectAllMatching || rows.length < scope.total)) {
    if (!isCurrent()) return null;
    const page = await fetchPage(offset);
    if (!page || !isCurrent() || page.total !== total || page.offset !== offset || !page.sessions.length) return null;
    if (offset + page.sessions.length > total || !addPage(page.sessions)) return null;
    offset += page.sessions.length;
  }
  return rows.length === scope.total ? rows : null;
}
