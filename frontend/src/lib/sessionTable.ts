import {
  STORAGE_KEYS,
  readStoredJson,
  writeStoredJson,
  type SortField,
  type TableColPrefs,
} from "@/state";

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
  { id: "agent", labelKey: "colAgent", width: 88, sortable: "agent" },
  { id: "title", labelKey: "colTitle", width: 280, sortable: "title", fixed: true },
  { id: "project", labelKey: "colProject", width: 160, sortable: "project" },
  { id: "device", labelKey: "colDevice", width: 84, sortable: "device" },
  { id: "account", labelKey: "colAccount", width: 170, sortable: "account", defaultHidden: true },
  { id: "last_activity", labelKey: "colLastActivity", width: 124, sortable: "last_activity" },
  { id: "turns", labelKey: "colTurns", width: 64, sortable: "turns", align: "right" },
  { id: "size", labelKey: "colSize", width: 80, sortable: "size", align: "right" },
  { id: "model", labelKey: "colModel", width: 150, sortable: "model", defaultHidden: true },
  { id: "created", labelKey: "colCreated", width: 152, sortable: "created", defaultHidden: true },
  { id: "last_message", labelKey: "colLastMessage", width: 152, sortable: "last_message", defaultHidden: true },
  { id: "mtime", labelKey: "colMtime", width: 152, sortable: "mtime", defaultHidden: true },
  { id: "format", labelKey: "colFormat", width: 60, sortable: "format", defaultHidden: true },
  { id: "actions", labelKey: "colActions", width: 84 },
];

const DEFAULT_HIDDEN = TABLE_COLUMNS.filter((column) => column.defaultHidden).map((column) => column.id);

export const MAX_COLUMN_WIDTH = 960;

export function minColumnWidth(column: SessionColumn): number {
  // Keep all three row actions reachable even at the narrowest setting.
  return column.id === "actions" ? column.width : 48;
}

export function clampColumnWidth(column: SessionColumn, width: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(minColumnWidth(column), Math.round(width)));
}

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
      if (column.fixed) continue;
      const value = (stored.widths as Record<string, unknown>)[column.id];
      if (typeof value === "number" && Number.isFinite(value)) {
        widths[column.id] = clampColumnWidth(column, value);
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
