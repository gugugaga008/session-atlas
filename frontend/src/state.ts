// Global application state, toast queue and preference handling.
// Session models track filters, selection and local preferences.
import type { Invite, LogLine, Preferences, SessionFacets, SessionSummary, UpdateInfo, ViewId } from "./types";
import type { ExperienceCard } from "./aiTypes";
import { language, setLanguage } from "./i18n";
import { toast } from "sonner";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface SessionKey {
  device_id: string;
  source_id: string;
  relative_path: string;
}

export type TimeField = "activity" | "last_activity" | "last_message" | "created" | "mtime";

export type TimePreset =
  | "all"
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "custom";

export type SortField =
  | "last_activity"
  | "last_message"
  | "created"
  | "mtime"
  | "turns"
  | "size"
  | "title"
  | "project"
  | "agent"
  | "account"
  | "device"
  | "model"
  | "format";

export type CondLogic = "and" | "or";

export type ConditionField =
  | "activity"
  | "last_activity"
  | "last_message"
  | "created"
  | "mtime"
  | "title"
  | "project"
  | "cwd"
  | "model"
  | "relative_path"
  | "agent"
  | "account"
  | "device"
  | "turns"
  | "size"
  | "has_tool_calls"
  | "has_thinking"
  | "local"
  | "recovered"
  | "auxiliary";

export type ConditionOp =
  | "between"
  | "before"
  | "after"
  | "empty"
  | "not_empty"
  | "contains"
  | "not_contains"
  | "eq"
  | "neq"
  | "starts_with"
  | "ends_with"
  | "gt"
  | "gte"
  | "lt"
  | "lte";

/** Editable condition row (the backend only receives complete rows). */
export interface FilterConditionDraft {
  id: number;
  field: ConditionField;
  op: ConditionOp;
  /** Text / number / boolean ("true" | "false") / datetime-local start. */
  value: string;
  /** datetime-local end for `between`. */
  value2: string;
}

export interface SessionFilters {
  timeField: TimeField;
  timePreset: TimePreset;
  /** datetime-local strings (local time, half-open [from, to)). */
  customFrom: string;
  customTo: string;
  agents: string[];
  /** "" (all) | "__unassigned__" | exact account email */
  account: string;
  /** all | local | remote | recovered | <device_id> */
  device: string;
  project: string;
  formats: string[];
  hideEmpty: boolean;
  hideSingle: boolean;
  onlyTools: boolean;
  onlyThinking: boolean;
  includeAux: boolean;
  condLogic: CondLogic;
  conditions: FilterConditionDraft[];
  sort: SortField;
  sortDir: "asc" | "desc";
  query: string;
  searchMode: "hybrid" | "fulltext" | "meta";
}

export function defaultSessionFilters(): SessionFilters {
  return {
    timeField: "activity",
    timePreset: "all",
    customFrom: "",
    customTo: "",
    agents: [],
    account: "",
    device: "all",
    project: "",
    formats: [],
    hideEmpty: true,
    hideSingle: false,
    onlyTools: false,
    onlyThinking: false,
    includeAux: false,
    condLogic: "and",
    conditions: [],
    sort: "last_activity",
    sortDir: "desc",
    query: "",
    searchMode: "hybrid",
  };
}

/** Number of non-default filters, shown on the toolbar chips/advanced pill. */
export function activeFilterCount(filters: SessionFilters): number {
  let count = 0;
  if (filters.agents.length) count++;
  if (filters.account) count++;
  if (filters.device !== "all") count++;
  if (filters.project) count++;
  if (filters.timePreset !== "all") count++;
  if (filters.formats.length) count++;
  if (filters.hideSingle) count++;
  if (filters.onlyTools) count++;
  if (filters.onlyThinking) count++;
  if (filters.includeAux) count++;
  if (!filters.hideEmpty) count++;
  count += filters.conditions.length;
  return count;
}

export type ViewMode = "table" | "card";

export interface TableColPrefs {
  widths: Record<string, number>;
  hidden: string[];
}

export interface ExportPrefs {
  format: "jsonl" | "md" | "html" | "csv";
  granularity: "full" | "compact";
  decompressZstd: boolean;
  lastDir: string;
}

export const STORAGE_KEYS = {
  viewMode: "sessionatlas.sessions.viewMode",
  tableCols: "sessionatlas.sessions.tableCols.v1",
  exportPrefs: "sessionatlas.export.prefs.v1",
  previewBounds: "sessionatlas.previewWin.bounds.v1",
  drawerWidth: "sessionatlas.previewDrawer.width.v1",
  advancedOpen: "sessionatlas.sessions.advancedOpen.v1",
  prefsCache: "sessionatlas.prefs.cache.v1",
} as const;

export function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStoredJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Local storage may be unavailable (private mode); visual state still works.
    return false;
  }
}

export function readViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(STORAGE_KEYS.viewMode) === "card" ? "card" : "table";
  } catch {
    return "table";
  }
}

export function writeViewMode(mode: ViewMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.viewMode, mode);
  } catch {
    // Ignore storage failures.
  }
}

/* ------------------------------------------------------------------ */
/* Cross-page batch selection                                          */
/* ------------------------------------------------------------------ */

export interface SessionSelectionState {
  /** false = explicit selection; true = all matching minus excludedKeys. */
  selectAllMatching: boolean;
  selectedKeys: Map<string, SessionKey>;
  excludedKeys: Map<string, SessionKey>;
  lastAnchorIndex: number | null;
}

export function newSelection(): SessionSelectionState {
  return {
    selectAllMatching: false,
    selectedKeys: new Map(),
    excludedKeys: new Map(),
    lastAnchorIndex: null,
  };
}

export function keyOf(session: SessionKey): SessionKey {
  return {
    device_id: session.device_id,
    source_id: session.source_id,
    relative_path: session.relative_path,
  };
}

export function keyString(key: SessionKey): string {
  return `${key.device_id.toLowerCase()}|${key.source_id.toLowerCase()}|${key.relative_path}`;
}

export function sameSessionKey(a: SessionKey | null, b: SessionKey | null): boolean {
  if (!a || !b) return false;
  return keyString(a) === keyString(b);
}

export function selectionCount(selection: SessionSelectionState, total: number): number {
  if (selection.selectAllMatching) {
    return Math.max(0, total - selection.excludedKeys.size);
  }
  return selection.selectedKeys.size;
}

export function isRowSelected(selection: SessionSelectionState, key: SessionKey): boolean {
  const id = keyString(key);
  if (selection.selectAllMatching) return !selection.excludedKeys.has(id);
  return selection.selectedKeys.has(id);
}

export function setRowSelected(
  selection: SessionSelectionState,
  key: SessionKey,
  selected: boolean,
): void {
  const id = keyString(key);
  if (selection.selectAllMatching) {
    if (selected) selection.excludedKeys.delete(id);
    else selection.excludedKeys.set(id, keyOf(key));
    return;
  }
  if (selected) selection.selectedKeys.set(id, keyOf(key));
  else selection.selectedKeys.delete(id);
}

export function clearSelection(selection: SessionSelectionState): void {
  selection.selectAllMatching = false;
  selection.selectedKeys.clear();
  selection.excludedKeys.clear();
  selection.lastAnchorIndex = null;
}

/** Effective key list of an explicit selection (order follows the index page). */
export function selectedList(selection: SessionSelectionState, list: SessionSummary[]): SessionKey[] {
  if (selection.selectAllMatching) return [];
  const available = new Map(list.map((row) => [keyString(row), row]));
  const out: SessionKey[] = [];
  for (const [id, key] of selection.selectedKeys) {
    if (available.has(id)) out.push(key);
  }
  return out.length ? out : Array.from(selection.selectedKeys.values());
}

/* ------------------------------------------------------------------ */
/* Preferences + toasts                                                */
/* ------------------------------------------------------------------ */

export function defaultPreferences(): Preferences {
  return {
    theme: "system",
    contrast: "default",
    density: "comfortable",
    language: "zh",
    scan_interval_sec: 15,
    minimize_to_tray: true,
    notify_events: true,
    auto_check_updates: true,
    search_include_thinking: false,
    auto_follow_preview: true,
    default_preview_mode: "drawer",
    drawer_backdrop_close: true,
    preview_expand_system_prompt: false,
    preview_expand_thinking: false,
    preview_expand_tools: false,
    prefer_original_title: false,
  };
}

export interface OverviewSnapshot {
  total: number;
  turns: number;
  recent: SessionSummary[];
  days: Map<number, { count: number; turns: number }>;
}

export const state = {
  data: null as import("./types").ArchiveData | null,
  prefs: defaultPreferences(),
  pending: new Set<string>(),
  archiveChange: null as
    | null
    | { stage: "choosing" }
    | { stage: "confirming" | "migrating" | "failed"; path: string; normalized: boolean; suggested: boolean },
  connectionError: null as string | null,
  stale: false,
  view: "overview" as ViewId,
  invite: null as Invite | null,
  joinLink: "",
  joinDirectory: "",
  joinDirectoryChosen: false,
  deviceLabelInput: "",
  sourceFilter: "all",
  sourceQuery: "",
  overview: {
    archiveRoot: "",
    revision: "",
    firstPage: null as Pick<OverviewSnapshot, "total" | "recent"> | null,
    snapshot: null as OverviewSnapshot | null,
    loading: false,
    failed: false,
  },
  sessions: {
    filters: defaultSessionFilters(),
    advancedOpen: false,
    facets: null as SessionFacets | null,
    list: [] as SessionSummary[],
    catalogTotal: 0,
    catalogLoaded: false,
    total: 0,
    loaded: 0,
    listLoading: false,
    /** Only for staleness checks: never holds a full request sequence. */
    requestSeq: 0,
    viewMode: "table" as ViewMode,
    selection: newSelection(),
    previewKey: null as SessionKey | null,
  },
  settings: {
    logLevel: "all",
    logs: [] as LogLine[],
    template: "",
    updateInfo: null as UpdateInfo | null,
    checkingUpdate: false,
    autostart: null as boolean | null,
    diagnostics: "",
  },
  cards: {
    items: [] as ExperienceCard[],
    loaded: false,
    loading: false,
  },
};

let revision = 0;
const listeners = new Set<() => void>();

/** React reads this monotonic revision through useSyncExternalStore. */
export function stateRevision(): number {
  return revision;
}

export function subscribeState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Notify React (and any other subscriber) after a mutable state update. */
export function notifyState(): void {
  revision += 1;
  for (const listener of Array.from(listeners)) listener();
}

let languageChangedCallback: (() => void) | null = null;
let preferencesAppliedCallback: ((prefs: Preferences) => void) | null = null;

function syncNativeWindowTheme(theme: "light" | "dark"): void {
  if (!isTauri()) return;
  try {
    void getCurrentWindow().setTheme(theme).catch(() => {
      // Native title-bar theming is unavailable on some platforms or previews.
    });
  } catch {
    // Keep browser previews and tests compatible when no Tauri window exists.
  }
}

/** main.ts registers a full re-render for language switches. */
export function onLanguageChanged(callback: () => void): void {
  languageChangedCallback = callback;
}

/** AppShell broadcasts display preferences to the standalone preview window. */
export function onPreferencesApplied(callback: (prefs: Preferences) => void): void {
  preferencesAppliedCallback = callback;
}

function applyDisplay(prefs: Preferences): void {
  const html = document.documentElement;
  html.dataset.contrast = prefs.contrast === "high" ? "high" : "default";
  html.dataset.density = prefs.density;
  const dark =
    prefs.theme === "dark" ||
    (prefs.theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const resolved = dark ? "dark" : "light";
  html.dataset.theme = resolved;
  html.classList.toggle("dark", resolved === "dark");
  // Each WebView owns its title bar, even when the resolved color is unchanged.
  syncNativeWindowTheme(resolved);
  if (language() !== prefs.language) setLanguage(prefs.language === "en" ? "en" : "zh");
  html.lang = prefs.language === "en" ? "en" : "zh-CN";
}

export function applyPreferences(prefs: Preferences): boolean {
  const previous = state.prefs;
  const previousTheme = resolvedTheme();
  const languageSwitched = previous.language !== prefs.language;
  // Keep the cached selection when a legacy status response omits contrast.
  const contrast = prefs.contrast ?? previous.contrast ?? "default";
  state.prefs = { ...prefs, contrast };
  const cached = writeStoredJson(STORAGE_KEYS.prefsCache, {
    theme: prefs.theme,
    contrast,
    density: prefs.density,
    language: prefs.language,
  });
  applyDisplay(state.prefs);
  if (languageSwitched) languageChangedCallback?.();
  const changed =
    previous.theme !== prefs.theme ||
    previousTheme !== resolvedTheme() ||
    previous.contrast !== contrast ||
    previous.density !== prefs.density ||
    languageSwitched;
  if (changed) preferencesAppliedCallback?.(state.prefs);
  notifyState();
  return cached;
}

export function resolvedTheme(): "light" | "dark" {
  const applied = document.documentElement.dataset.theme;
  return applied === "dark" ? "dark" : "light";
}

/**
 * Applies the last known display preferences before the first paint. Called
 * synchronously at the very top of main.tsx in both windows
 * so neither window can flash the wrong theme while `status` is in flight.
 * Strictly CSP-safe: no inline script in index.html.
 */
export function hydrateCachedPreferences(): void {
  const stored = readStoredJson<Partial<Preferences>>(STORAGE_KEYS.prefsCache, {}) ?? {};
  state.prefs = {
    ...state.prefs,
    theme: stored.theme === "light" || stored.theme === "dark" ? stored.theme : "system",
    contrast: stored.contrast === "high" ? "high" : "default",
    density: stored.density === "compact" ? "compact" : "comfortable",
    language: stored.language === "en" ? "en" : "zh",
  };
  applyDisplay(state.prefs);
  notifyState();
}

type ToastTone = "neutral" | "success" | "warning" | "error";

/** Sidebar collapse persists locally so the choice survives restarts. */
export const SIDEBAR_COLLAPSE_KEY = "sessionatlas.sidebar.collapsed";

export function sidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSidebarCollapsed(collapsed: boolean): void {
  document.body.dataset.sidebar = collapsed ? "collapsed" : "expanded";
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    // Local storage may be unavailable; the visual state still applies.
  }
  notifyState();
}

export function pushToast(message: string, tone: ToastTone = "neutral"): void {
  if (tone === "success") toast.success(message);
  else if (tone === "warning") toast.warning(message);
  else if (tone === "error") toast.error(message);
  else toast.message(message);
}
