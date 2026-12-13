// Default table view: sticky header, server-side sorting, draggable column
// widths persisted to localStorage, per-column visibility, Shift range select
// and hover-only row actions. Rows are only rebound on data changes.
import { attachTooltip, el, formatBytes, icon, numberFormat } from "../../dom";
import { t } from "../../i18n";
import {
  STORAGE_KEYS,
  readStoredJson,
  sameSessionKey,
  writeStoredJson,
  type SortField,
  type TableColPrefs,
} from "../../state";
import type { SessionSummary } from "../../types";
import {
  accountPill,
  agentChip,
  devicePill,
  formatFileFormat,
  formatTimeCell,
  formatTimeFull,
  projectLabel,
  renderSnippet,
  sessionFlags,
  titleLabel,
  titleTooltip,
} from "./sessionAtoms";

export interface SessionColumn {
  id: string;
  labelKey: string;
  width: number;
  sortable?: SortField;
  defaultHidden?: boolean;
  fixed?: boolean;
  align?: "right";
}

export const TABLE_COLUMNS: SessionColumn[] = [
  { id: "select", labelKey: "colSelect", width: 38, fixed: true },
  { id: "agent", labelKey: "colAgent", width: 112, sortable: "agent" },
  { id: "title", labelKey: "colTitle", width: 300, sortable: "title", fixed: true },
  { id: "project", labelKey: "colProject", width: 180, sortable: "project" },
  { id: "device", labelKey: "colDevice", width: 108, sortable: "device" },
  { id: "account", labelKey: "colAccount", width: 170, sortable: "account", defaultHidden: true },
  { id: "last_activity", labelKey: "colLastActivity", width: 152, sortable: "last_activity" },
  { id: "turns", labelKey: "colTurns", width: 72, sortable: "turns", align: "right" },
  { id: "size", labelKey: "colSize", width: 84, sortable: "size", align: "right" },
  { id: "model", labelKey: "colModel", width: 150, sortable: "model", defaultHidden: true },
  { id: "created", labelKey: "colCreated", width: 152, sortable: "created", defaultHidden: true },
  { id: "last_message", labelKey: "colLastMessage", width: 152, sortable: "last_message", defaultHidden: true },
  { id: "mtime", labelKey: "colMtime", width: 152, sortable: "mtime", defaultHidden: true },
  { id: "format", labelKey: "colFormat", width: 76, sortable: "format", defaultHidden: true },
  { id: "actions", labelKey: "colActions", width: 86, fixed: true },
];

const DEFAULT_HIDDEN = TABLE_COLUMNS.filter((column) => column.defaultHidden).map((column) => column.id);

export function defaultTablePrefs(): TableColPrefs {
  return {
    widths: Object.fromEntries(TABLE_COLUMNS.map((column) => [column.id, column.width])),
    hidden: [...DEFAULT_HIDDEN],
  };
}

export function readTablePrefs(): TableColPrefs {
  const fallback = defaultTablePrefs();
  const stored = readStoredJson<Partial<TableColPrefs>>(STORAGE_KEYS.tableCols, {});
  const widths: Record<string, number> = { ...fallback.widths };
  if (stored && typeof stored.widths === "object" && stored.widths) {
    for (const column of TABLE_COLUMNS) {
      const value = (stored.widths as Record<string, unknown>)[column.id];
      if (typeof value === "number" && Number.isFinite(value)) {
        widths[column.id] = Math.max(48, Math.round(value));
      }
    }
  }
  const hidden = Array.isArray(stored?.hidden)
    ? stored.hidden.filter((id): id is string => typeof id === "string")
    : fallback.hidden;
  return { widths, hidden };
}

export function saveTablePrefs(prefs: TableColPrefs): void {
  writeStoredJson(STORAGE_KEYS.tableCols, prefs);
}

export function visibleColumns(prefs: TableColPrefs): SessionColumn[] {
  return TABLE_COLUMNS.filter((column) => column.fixed || !prefs.hidden.includes(column.id));
}

export function buildColumnsPopover(onChange: () => void): HTMLElement {
  const wrap = el("div", "columns-panel");
  wrap.append(el("div", "popover-title", t("columnSettingsTitle")));
  const prefs = readTablePrefs();
  const list = el("div", "columns-list");
  for (const column of TABLE_COLUMNS) {
    if (column.id === "select" || column.id === "actions") continue;
    const row = el("label", `columns-row${column.fixed ? " is-locked" : ""}`);
    const input = el("input");
    input.type = "checkbox";
    input.checked = column.fixed || !prefs.hidden.includes(column.id);
    input.disabled = column.fixed === true;
    input.addEventListener("change", () => {
      const set = new Set(prefs.hidden);
      if (input.checked) set.delete(column.id);
      else set.add(column.id);
      prefs.hidden = Array.from(set);
      saveTablePrefs(prefs);
      onChange();
    });
    const label = el("span", "columns-label", t(column.labelKey));
    row.append(input, label);
    if (column.fixed) row.append(el("span", "columns-lock", t("columnLocked")));
    list.append(row);
  }
  wrap.append(list);
  const reset = el("button", "btn btn-sm btn-ghost", t("columnResetWidths"));
  reset.type = "button";
  reset.addEventListener("click", () => {
    const fallback = defaultTablePrefs();
    saveTablePrefs({ widths: fallback.widths, hidden: readTablePrefs().hidden });
    onChange();
  });
  wrap.append(reset);
  return wrap;
}

export interface TableCallbacks {
  sort: SortField;
  sortDir: "asc" | "desc";
  onSort: (field: SortField) => void;
  onOpen: (session: SessionSummary, turnIndex?: number) => void;
  onToggleRow: (session: SessionSummary, index: number, shift: boolean) => void;
  onTogglePage: () => void;
  onExportOne: (session: SessionSummary) => void;
  onLocate: (session: SessionSummary) => void;
  isSelected: (session: SessionSummary) => boolean;
  previewKey: SessionSummary | null;
}

function sortButton(column: SessionColumn, callbacks: TableCallbacks): HTMLElement {
  if (!column.sortable) return el("span", "th-label", t(column.labelKey));
  const btn = el("button", "th-sort");
  btn.type = "button";
  btn.append(el("span", "th-label", t(column.labelKey)));
  const active = callbacks.sort === column.sortable;
  if (active) {
    btn.classList.add("is-active");
    btn.append(icon(callbacks.sortDir === "asc" ? "chevronLeft" : "chevronDown", 11));
    btn.classList.add(callbacks.sortDir === "asc" ? "is-asc" : "is-desc");
  }
  attachTooltip(btn, () => (active && callbacks.sortDir === "desc" ? t("sortAscTip") : t("sortDescTip")));
  btn.addEventListener("click", () => {
    if (column.sortable) callbacks.onSort(column.sortable);
  });
  return btn;
}

function makeResizable(
  th: HTMLElement,
  col: HTMLTableColElement,
  column: SessionColumn,
  prefs: TableColPrefs,
): void {
  if (column.fixed) return;
  const handle = el("span", "col-resize");
  handle.setAttribute("aria-hidden", "true");
  th.append(handle);
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = prefs.widths[column.id] ?? column.width;
    handle.setPointerCapture(event.pointerId);
    const onMove = (move: PointerEvent): void => {
      const next = Math.max(48, Math.round(startWidth + move.clientX - startX));
      col.style.width = `${next}px`;
      th.style.width = `${next}px`;
      prefs.widths[column.id] = next;
    };
    const onUp = (): void => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      saveTablePrefs(prefs);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
}

function timeCell(ms: number, fallback: boolean): HTMLElement {
  const cell = el("span", "time-cell");
  cell.append(el("span", "time-value", formatTimeCell(ms)));
  if (fallback) {
    const tag = el("span", "time-fallback", t("timeFallbackShort"));
    attachTooltip(tag, () => t("timeFallbackTip"));
    cell.append(tag);
  }
  attachTooltip(cell, () => (fallback ? `${formatTimeFull(ms)}\n${t("timeFallbackTip")}` : formatTimeFull(ms)));
  return cell;
}

function actionButton(
  iconName: Parameters<typeof icon>[0],
  tooltip: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = el("button", "row-action");
  btn.type = "button";
  btn.append(icon(iconName, 13));
  attachTooltip(btn, () => tooltip);
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

function rowFor(session: SessionSummary, index: number, columns: SessionColumn[], callbacks: TableCallbacks): HTMLElement {
  const row = el("tr", "session-table-row");
  const selected = callbacks.isSelected(session);
  if (selected) row.classList.add("is-selected");
  if (callbacks.previewKey && sameSessionKey(callbacks.previewKey, session)) row.classList.add("is-previewing");
  row.addEventListener("click", () => callbacks.onOpen(session));

  for (const column of columns) {
    const cell = el("td", `cell-${column.id}${column.align === "right" ? " is-right" : ""}`);
    switch (column.id) {
      case "select": {
        const checkbox = el("input", "row-check");
        checkbox.type = "checkbox";
        checkbox.checked = selected;
        checkbox.setAttribute("aria-label", t("selectRow"));
        checkbox.addEventListener("click", (event) => {
          event.stopPropagation();
          callbacks.onToggleRow(session, index, (event as MouseEvent).shiftKey);
        });
        cell.append(checkbox);
        break;
      }
      case "agent":
        cell.append(agentChip(session.agent));
        break;
      case "title": {
        const title = el("span", "cell-title", titleLabel(session));
        attachTooltip(title, () => titleTooltip(session));
        const wrap = el("span", "title-cell");
        wrap.append(title, sessionFlags(session));
        const hasAccountColumn = columns.some((c) => c.id === "account");
        const inlineAccount = !hasAccountColumn ? accountPill(session.account, true) : null;
        if (inlineAccount) wrap.append(inlineAccount);
        if (session.snippets && session.snippets.length > 0) {
          const stack = el("div", "title-cell-stack");
          stack.append(wrap, renderSnippet(session.snippets[0], (turnIdx) => callbacks.onOpen(session, turnIdx)));
          cell.append(stack);
          row.classList.add("has-snippet");
        } else {
          cell.append(wrap);
        }
        break;
      }
      case "project": {
        const primary = el("span", "cell-muted", projectLabel(session));
        attachTooltip(primary, () => `${projectLabel(session)}\n${session.cwd ?? ""}`.trim());
        cell.append(primary);
        break;
      }
      case "device":
        cell.append(devicePill(session, true));
        break;
      case "account": {
        const pill = accountPill(session.account, true);
        cell.append(pill ?? el("span", "cell-muted", "-"));
        break;
      }
      case "last_activity":
        cell.append(timeCell(session.last_activity_ms ?? session.mtime_ns / 1e6, session.time_fallback === true));
        break;
      case "created":
        cell.append(timeCell(session.created_ms ?? session.mtime_ns / 1e6, session.time_fallback === true));
        break;
      case "last_message":
        cell.append(
          session.last_message_ms
            ? timeCell(session.last_message_ms, false)
            : el("span", "cell-muted", "-"),
        );
        break;
      case "mtime":
        cell.append(timeCell(session.mtime_ns / 1e6, false));
        break;
      case "turns":
        cell.append(el("span", "num-cell", numberFormat.format(session.turns)));
        break;
      case "size":
        cell.append(el("span", "num-cell", formatBytes(session.size)));
        break;
      case "model":
        cell.append(el("span", "cell-muted", session.model || "-"));
        break;
      case "format":
        cell.append(el("span", "format-chip", formatFileFormat(session.file_format)));
        break;
      case "actions": {
        const actions = el("span", "row-actions");
        actions.append(
          actionButton("zoom", t("actionPreview"), () => callbacks.onOpen(session)),
          actionButton("download", t("actionExportOne"), () => callbacks.onExportOne(session)),
          actionButton("external", t("locateFile"), () => callbacks.onLocate(session)),
        );
        cell.append(actions);
        break;
      }
      default:
        break;
    }
    row.append(cell);
  }
  return row;
}

export function renderTable(host: HTMLElement, sessions: SessionSummary[], callbacks: TableCallbacks): void {
  const prefs = readTablePrefs();
  const columns = visibleColumns(prefs);
  host.replaceChildren();
  if (!sessions.length) return;

  const wrap = el("div", "table-scroll");
  const table = el("table", "session-table");
  const colgroup = el("colgroup");
  for (const column of columns) {
    const col = el("col");
    col.style.width = `${prefs.widths[column.id] ?? column.width}px`;
    colgroup.append(col);
  }
  const thead = el("thead");
  const headRow = el("tr");
  const allSelected = sessions.every((session) => callbacks.isSelected(session));
  const anySelected = sessions.some((session) => callbacks.isSelected(session));
  columns.forEach((column, index) => {
    const th = el("th", `head-${column.id}`);
    if (column.id === "select") {
      const checkbox = el("input", "row-check");
      checkbox.type = "checkbox";
      checkbox.checked = allSelected;
      checkbox.indeterminate = !allSelected && anySelected;
      checkbox.setAttribute("aria-label", t("selectAllPage"));
      attachTooltip(checkbox, () => t("selectAllPage"));
      checkbox.addEventListener("change", () => callbacks.onTogglePage());
      th.append(checkbox);
    } else if (column.id === "actions") {
      th.append(el("span", "th-label", t(column.labelKey)));
    } else {
      th.append(sortButton(column, callbacks));
    }
    const col = colgroup.children[index] as HTMLTableColElement;
    makeResizable(th, col, column, prefs);
    headRow.append(th);
  });
  thead.append(headRow);

  const tbody = el("tbody");
  sessions.forEach((session, index) => tbody.append(rowFor(session, index, columns, callbacks)));

  table.append(colgroup, thead, tbody);
  const totalWidth = columns.reduce((sum, column) => sum + (prefs.widths[column.id] ?? column.width), 0);
  table.style.minWidth = `${Math.max(totalWidth, 560)}px`;
  wrap.append(table);
  host.append(wrap);
}
