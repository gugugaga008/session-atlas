// Pure advanced-filter data logic shared by the React toolbar and the API
// payload serializer. Incomplete draft rows stay client-side only.
import type { ConditionField, ConditionOp, FilterConditionDraft } from "@/state";
import type { FilterCondition } from "@/types";
import { parseLocalInput } from "@/views/sessions/timePresets";

export type ConditionKind = "daterange" | "date" | "text" | "number" | "boolean";

export interface ConditionFieldMeta {
  id: ConditionField;
  kind: ConditionKind;
  ops: ConditionOp[];
  labelKey: string;
}

const DATE_OPS: ConditionOp[] = ["between", "before", "after", "empty", "not_empty"];
const TEXT_OPS: ConditionOp[] = [
  "contains",
  "not_contains",
  "eq",
  "neq",
  "starts_with",
  "ends_with",
  "empty",
  "not_empty",
];
const NUMBER_OPS: ConditionOp[] = ["eq", "neq", "gt", "gte", "lt", "lte"];
const BOOL_OPS: ConditionOp[] = ["eq"];

export const CONDITION_FIELDS: ConditionFieldMeta[] = [
  { id: "activity", kind: "daterange", ops: ["between"], labelKey: "condFieldActivity" },
  { id: "last_activity", kind: "date", ops: DATE_OPS, labelKey: "condFieldLastActivity" },
  { id: "last_message", kind: "date", ops: DATE_OPS, labelKey: "condFieldLastMessage" },
  { id: "created", kind: "date", ops: DATE_OPS, labelKey: "condFieldCreated" },
  { id: "mtime", kind: "date", ops: DATE_OPS, labelKey: "condFieldMtime" },
  { id: "title", kind: "text", ops: TEXT_OPS, labelKey: "condFieldTitle" },
  { id: "project", kind: "text", ops: TEXT_OPS, labelKey: "condFieldProject" },
  { id: "cwd", kind: "text", ops: TEXT_OPS, labelKey: "condFieldCwd" },
  { id: "model", kind: "text", ops: TEXT_OPS, labelKey: "condFieldModel" },
  { id: "relative_path", kind: "text", ops: TEXT_OPS, labelKey: "condFieldRelativePath" },
  { id: "agent", kind: "text", ops: TEXT_OPS, labelKey: "condFieldAgent" },
  { id: "account", kind: "text", ops: TEXT_OPS, labelKey: "condFieldAccount" },
  { id: "device", kind: "text", ops: TEXT_OPS, labelKey: "condFieldDevice" },
  { id: "turns", kind: "number", ops: NUMBER_OPS, labelKey: "condFieldTurns" },
  { id: "size", kind: "number", ops: NUMBER_OPS, labelKey: "condFieldSize" },
  { id: "has_tool_calls", kind: "boolean", ops: BOOL_OPS, labelKey: "condFieldHasTools" },
  { id: "has_thinking", kind: "boolean", ops: BOOL_OPS, labelKey: "condFieldHasThinking" },
  { id: "local", kind: "boolean", ops: BOOL_OPS, labelKey: "condFieldLocal" },
  { id: "recovered", kind: "boolean", ops: BOOL_OPS, labelKey: "condFieldRecovered" },
  { id: "auxiliary", kind: "boolean", ops: BOOL_OPS, labelKey: "condFieldAuxiliary" },
];

export function conditionFieldMeta(id: ConditionField): ConditionFieldMeta {
  return CONDITION_FIELDS.find((meta) => meta.id === id) ?? CONDITION_FIELDS[5];
}

let draftSeq = 0;

export function createConditionDraft(field: ConditionField = "title"): FilterConditionDraft {
  const meta = conditionFieldMeta(field);
  return { id: ++draftSeq, field: meta.id, op: meta.ops[0], value: "", value2: "" };
}

export function draftComplete(draft: FilterConditionDraft): boolean {
  const meta = conditionFieldMeta(draft.field);
  if (draft.op === "empty" || draft.op === "not_empty") return true;
  if (draft.op === "between") {
    if (meta.kind === "date" || meta.kind === "daterange") {
      return parseLocalInput(draft.value) !== null && parseLocalInput(draft.value2) !== null;
    }
    return draft.value.trim() !== "" && draft.value2.trim() !== "";
  }
  if (meta.kind === "boolean") return draft.value === "true" || draft.value === "false";
  if (meta.kind === "number") {
    const value = Number(draft.value);
    return draft.value.trim() !== "" && Number.isFinite(value);
  }
  if (meta.kind === "date") return parseLocalInput(draft.value) !== null;
  return draft.value.trim() !== "";
}

/** Converts only complete drafts; size is sent as bytes (UI shows KB). */
export function conditionsPayload(drafts: FilterConditionDraft[]): FilterCondition[] {
  const out: FilterCondition[] = [];
  for (const draft of drafts) {
    if (!draftComplete(draft)) continue;
    const meta = conditionFieldMeta(draft.field);
    const condition: FilterCondition = { field: draft.field, op: draft.op };
    if (meta.kind === "date" || meta.kind === "daterange") {
      const from = parseLocalInput(draft.value);
      const to = draft.op === "between" ? parseLocalInput(draft.value2) : null;
      if (from !== null) condition.from_ms = from;
      if (to !== null) condition.to_ms = to;
    } else if (meta.kind === "number") {
      const value = Number(draft.value);
      condition.num_value = draft.field === "size" ? value * 1024 : value;
    } else if (meta.kind === "boolean") {
      condition.value = draft.value === "true" ? "true" : "false";
    } else {
      condition.value = draft.value.trim();
    }
    out.push(condition);
  }
  return out;
}

export function draftsUsableCount(drafts: FilterConditionDraft[]): number {
  return drafts.filter(draftComplete).length;
}
