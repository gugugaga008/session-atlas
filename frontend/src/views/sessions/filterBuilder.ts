// Advanced filter drawer: the quality switches plus the fully visual
// "match all / match any" condition builder (19 fields, 15 operators).
// Incomplete draft rows stay client-side only and never narrow the list.
import { attachTooltip, el, icon, switchInput } from "../../dom";
import { t } from "../../i18n";
import {
  state,
  type ConditionField,
  type ConditionOp,
  type FilterConditionDraft,
} from "../../state";
import type { FilterCondition } from "../../types";
import { parseLocalInput } from "./timePresets";
import { togglePopover } from "./popover";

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

const KIND_ICON: Record<ConditionKind, Parameters<typeof icon>[0]> = {
  daterange: "calendar",
  date: "clock",
  text: "file",
  number: "list",
  boolean: "check",
};

const KIND_LABEL: Record<ConditionKind, string> = {
  daterange: "conditionKindDateRange",
  date: "conditionKindDate",
  text: "conditionKindText",
  number: "conditionKindNumber",
  boolean: "conditionKindBoolean",
};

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

/* ------------------------------------------------------------------ */
/* Drawer                                                              */
/* ------------------------------------------------------------------ */

export interface AdvancedCallbacks {
  /** Applies a filter change; `delay` is the debounce in ms (0 = immediate). */
  onChange(delay: number): void;
}

let drawer: HTMLElement | null = null;
let builderHost: HTMLElement | null = null;
let logicHost: HTMLElement | null = null;
let builderSignature = "";
let callbacks: AdvancedCallbacks | null = null;

export function buildAdvancedDrawer(options: AdvancedCallbacks): HTMLElement {
  callbacks = options;
  drawer = el("div", "advanced-drawer");
  drawer.id = "advanced-drawer";
  drawer.hidden = !state.sessions.advancedOpen;

  const grid = el("div", "quality-grid");
  const switches: { id: string; labelKey: string; get: () => boolean; set: (value: boolean) => void }[] = [
    {
      id: "filter-hide-empty",
      labelKey: "filterHideEmpty",
      get: () => state.sessions.filters.hideEmpty,
      set: (value) => {
        state.sessions.filters.hideEmpty = value;
      },
    },
    {
      id: "filter-hide-single",
      labelKey: "filterHideSingle",
      get: () => state.sessions.filters.hideSingle,
      set: (value) => {
        state.sessions.filters.hideSingle = value;
      },
    },
    {
      id: "filter-only-tools",
      labelKey: "filterOnlyTools",
      get: () => state.sessions.filters.onlyTools,
      set: (value) => {
        state.sessions.filters.onlyTools = value;
      },
    },
    {
      id: "filter-only-thinking",
      labelKey: "filterOnlyThinking",
      get: () => state.sessions.filters.onlyThinking,
      set: (value) => {
        state.sessions.filters.onlyThinking = value;
      },
    },
    {
      id: "filter-include-aux",
      labelKey: "filterAux",
      get: () => state.sessions.filters.includeAux,
      set: (value) => {
        state.sessions.filters.includeAux = value;
      },
    },
  ];
  for (const item of switches) {
    const row = el("div", "quality-row");
    row.id = item.id;
    row.append(
      el("span", "quality-label", t(item.labelKey)),
      switchInput(item.get(), (checked) => {
        item.set(checked);
        options.onChange(0);
      }),
    );
    grid.append(row);
  }
  drawer.append(el("div", "advanced-section-title", t("qualitySection")), grid);

  const header = el("div", "builder-header");
  logicHost = el("div", "builder-logic");
  header.append(el("span", "advanced-section-title", t("conditionLogic")), logicHost);
  const actions = el("div", "builder-actions");
  const add = el("button", "btn btn-sm", t("conditionAdd"));
  add.type = "button";
  add.addEventListener("click", () => {
    state.sessions.filters.conditions.push(createConditionDraft());
    builderSignature = "";
    refreshAdvancedDrawer();
    renderBuilder();
  });
  const clear = el("button", "btn btn-sm btn-ghost", t("conditionClear"));
  clear.type = "button";
  clear.addEventListener("click", () => {
    if (!state.sessions.filters.conditions.length) return;
    state.sessions.filters.conditions = [];
    builderSignature = "";
    refreshAdvancedDrawer();
    renderBuilder();
    options.onChange(0);
  });
  actions.append(add, clear);
  header.append(actions);
  drawer.append(header);

  builderHost = el("div", "builder-rows");
  drawer.append(builderHost);
  refreshAdvancedDrawer();
  renderBuilder();
  return drawer;
}

export function refreshAdvancedDrawer(): void {
  if (!drawer) return;
  drawer.hidden = !state.sessions.advancedOpen;
  for (const [id, value] of [
    ["filter-hide-empty", state.sessions.filters.hideEmpty],
    ["filter-hide-single", state.sessions.filters.hideSingle],
    ["filter-only-tools", state.sessions.filters.onlyTools],
    ["filter-only-thinking", state.sessions.filters.onlyThinking],
    ["filter-include-aux", state.sessions.filters.includeAux],
  ] as const) {
    const input = drawer.querySelector<HTMLInputElement>(`#${id} input`);
    if (input && input.checked !== value) input.checked = value;
  }
  renderLogic();
  const signature =
    state.sessions.filters.conditions.map((draft) => `${draft.id}:${draft.field}:${draft.op}`).join("|") +
    `#${state.sessions.filters.condLogic}`;
  if (signature !== builderSignature) {
    builderSignature = signature;
    renderBuilder();
  }
}

function renderLogic(): void {
  if (!logicHost) return;
  logicHost.replaceChildren();
  const options: { id: "and" | "or"; labelKey: string }[] = [
    { id: "and", labelKey: "conditionLogicAnd" },
    { id: "or", labelKey: "conditionLogicOr" },
  ];
  for (const option of options) {
    const btn = el(
      "button",
      `seg-btn${state.sessions.filters.condLogic === option.id ? " is-active" : ""}`,
      t(option.labelKey),
    );
    btn.type = "button";
    btn.addEventListener("click", () => {
      if (state.sessions.filters.condLogic === option.id) return;
      state.sessions.filters.condLogic = option.id;
      state.sessions.filters.conditions = state.sessions.filters.conditions.map((draft) => ({ ...draft }));
      renderLogic();
      callbacks?.onChange(0);
    });
    logicHost.append(btn);
  }
}

function renderBuilder(): void {
  if (!builderHost) return;
  builderHost.replaceChildren();
  const conditions = state.sessions.filters.conditions;
  if (!conditions.length) {
    builderHost.append(el("div", "builder-empty", t("filterQualityHint")));
    return;
  }
  for (const draft of conditions) {
    builderHost.append(conditionRow(draft));
  }
}

function kindLabel(meta: ConditionFieldMeta): string {
  return t(KIND_LABEL[meta.kind]);
}

function fieldPicker(draft: FilterConditionDraft, row: HTMLElement): HTMLElement {
  const meta = conditionFieldMeta(draft.field);
  const btn = el("button", "cond-field-btn");
  btn.type = "button";
  btn.append(icon(KIND_ICON[meta.kind], 12), el("span", "cond-field-label", t(meta.labelKey)), icon("chevronDown", 12));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "cond-field-panel");
        const search = el("input", "input cond-field-search");
        search.type = "search";
        search.placeholder = t("conditionSearchField");
        const list = el("div", "cond-field-list");
        const renderList = (query: string): void => {
          list.replaceChildren();
          const needle = query.trim().toLowerCase();
          for (const option of CONDITION_FIELDS) {
            const label = t(option.labelKey);
            if (needle && !label.toLowerCase().includes(needle) && !option.id.includes(needle)) continue;
            const item = el("button", `cond-field-item${option.id === draft.field ? " is-active" : ""}`);
            item.type = "button";
            item.append(icon(KIND_ICON[option.kind], 12), el("span", "cond-field-item-label", label));
            item.append(el("span", "cond-field-kind", kindLabel(option)));
            item.addEventListener("click", () => {
              draft.field = option.id;
              if (!option.ops.includes(draft.op)) draft.op = option.ops[0];
              draft.value = "";
              draft.value2 = "";
              close();
              renderBuilder();
              callbacks?.onChange(250);
            });
            list.append(item);
          }
          if (!list.childElementCount) list.append(el("div", "cond-field-empty", t("cmdNoMatch")));
        };
        search.addEventListener("input", () => renderList(search.value));
        renderList("");
        panel.append(search, list);
        window.setTimeout(() => search.focus(), 0);
        return panel;
      },
      { width: 300 },
    );
  });
  void row;
  return btn;
}

function conditionRow(draft: FilterConditionDraft): HTMLElement {
  const meta = conditionFieldMeta(draft.field);
  const row = el("div", "cond-row");
  row.dataset.draftId = String(draft.id);
  row.classList.toggle("is-draft", !draftComplete(draft));

  const top = el("div", "cond-row-main");
  top.append(fieldPicker(draft, row));

  const opSelect = el("select", "select cond-op");
  for (const op of meta.ops) opSelect.append(new Option(t(`op${op.replace(/(^|_)([a-z])/g, (_, __, char: string) => char.toUpperCase())}`), op));
  opSelect.value = draft.op;
  opSelect.addEventListener("change", () => {
    draft.op = opSelect.value as ConditionOp;
    draft.value = "";
    draft.value2 = "";
    builderSignature = "";
    renderBuilder();
    callbacks?.onChange(250);
  });
  top.append(opSelect);

  const value = el("div", "cond-value");
  const syncDraft = (): void => {
    row.classList.toggle("is-draft", !draftComplete(draft));
    callbacks?.onChange(250);
  };
  const addInput = (kind: "text" | "number" | "datetime-local", key: "value" | "value2", placeholder: string): void => {
    const input = el("input", "input cond-input");
    input.type = kind;
    input.placeholder = placeholder;
    input.value = draft[key];
    input.addEventListener("input", () => {
      draft[key] = input.value;
      syncDraft();
    });
    value.append(input);
  };

  if (draft.op !== "empty" && draft.op !== "not_empty") {
    if (meta.kind === "daterange" || (meta.kind === "date" && draft.op === "between")) {
      addInput("datetime-local", "value", t("customRangeFrom"));
      value.append(el("span", "cond-dash", "–"));
      addInput("datetime-local", "value2", t("customRangeTo"));
    } else if (meta.kind === "date") {
      addInput("datetime-local", "value", t("customRangeFrom"));
    } else if (meta.kind === "number") {
      addInput("number", "value", "0");
      if (draft.field === "size") value.append(el("span", "cond-unit", t("conditionSizeUnit")));
    } else if (meta.kind === "boolean") {
      const select = el("select", "select cond-input");
      select.append(new Option(t("conditionYes"), "true"), new Option(t("conditionNo"), "false"));
      select.value = draft.value === "false" ? "false" : "true";
      draft.value = select.value;
      select.addEventListener("change", () => {
        draft.value = select.value;
        syncDraft();
      });
      value.append(select);
    } else {
      addInput("text", "value", t("conditionValuePlaceholder"));
    }
  } else if (draft.op === "empty" || draft.op === "not_empty") {
    row.classList.remove("is-draft");
  }
  top.append(value);

  const pending = el("span", "cond-pending", t("conditionPending"));
  attachTooltip(pending, () => t("conditionPending"));
  top.append(pending);

  const remove = el("button", "icon-btn cond-remove");
  remove.type = "button";
  remove.append(icon("x", 13));
  attachTooltip(remove, () => t("conditionRemove"));
  remove.addEventListener("click", () => {
    state.sessions.filters.conditions = state.sessions.filters.conditions.filter((item) => item.id !== draft.id);
    builderSignature = "";
    refreshAdvancedDrawer();
    renderBuilder();
    callbacks?.onChange(250);
  });
  top.append(remove);

  row.append(top);
  return row;
}
