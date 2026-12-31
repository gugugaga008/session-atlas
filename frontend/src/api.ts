import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  errorText,
  readData,
  type ArchiveData,
  type ExportSessionsResult,
  type Preferences,
  type SessionFacets,
  type SessionKey,
  type SessionListResult,
  type SessionPreview,
} from "./types";
import {
  applyPreferences,
  defaultSessionFilters,
  notifyState,
  pushToast,
  state,
  type SessionFilters,
} from "./state";
import { t } from "./i18n";
import { resolveTimeRange } from "./views/sessions/timePresets";
import { conditionsPayload } from "./lib/filterBuilder";

export function inDesktop(): boolean {
  return isTauri();
}

const writes = new Map<string, Promise<unknown>>();
const exclusive = new Set(["collect", "invite", "set_directory", "join_backup", "remove_peer"]);

export function operate<T>(operation: string, work: () => Promise<T>): Promise<T | null> {
  const channel = exclusive.has(operation) ? "exclusive" : operation;
  const next = (writes.get(channel) ?? Promise.resolve()).then(() => runWrite(operation, work));
  writes.set(channel, next);
  return next.finally(() => {
    if (writes.get(channel) === next) writes.delete(channel);
  });
}

async function runWrite<T>(operation: string, work: () => Promise<T>): Promise<T | null> {
  state.pending.add(operation);
  window.dispatchEvent(new Event("sessionatlas:pending"));
  notifyState();
  try {
    if (!inDesktop()) {
      throw new Error("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。");
    }
    return await work();
  } catch (error) {
    const message = errorText(error);
    if (operation === "status") {
      state.stale = true;
      state.connectionError = message;
    } else if (!inDesktop()) {
      // Browser preview already surfaced a single clear notice; stay quiet.
    } else {
      pushToast(operation === "update_settings" ? t("prefsFailed", { error: message }) : message, "error");
    }
    return null;
  } finally {
    state.pending.delete(operation);
    window.dispatchEvent(new Event("sessionatlas:pending"));
    notifyState();
  }
}

const inflightReads = new Set<string>();

/**
 * Read-only query channel. Unlike write operations these requests:
 *  - never get dropped because another write/read is in flight;
 *  - dedupe only against the *same* read operation (e.g. the status poll);
 *  - may run concurrently (the backend serializes them safely itself).
 */
async function query<T>(
  operation: string,
  work: () => Promise<T>,
  options: { concurrent?: boolean } = {},
): Promise<T | null> {
  if (!options.concurrent && inflightReads.has(operation)) return null;
  if (!options.concurrent) inflightReads.add(operation);
  try {
    if (!inDesktop()) {
      throw new Error("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。");
    }
    return await work();
  } catch (error) {
    const message = errorText(error);
    if (operation === "status") {
      state.stale = true;
      state.connectionError = message;
      notifyState();
    } else if (inDesktop()) {
      pushToast(message, "error");
    }
    return null;
  } finally {
    if (!options.concurrent) inflightReads.delete(operation);
  }
}

let settingsRevision = 0;
let confirmedPrefs: Preferences | undefined;
const queuedPrefs: PrefsPatch[] = [];

function applyResult(data: ArchiveData, statusRevision?: number): void {
  // Status polls omit view-scoped payloads; never let them erase data the
  // user is currently looking at (logs, template, preview, update info).
  const previous = state.data;
  if (previous) {
    if (data.lan === undefined) data.lan = previous.lan;
    if (data.sessions === undefined) data.sessions = previous.sessions;
    if (data.preview === undefined) data.preview = previous.preview;
    if (data.logs === undefined) data.logs = previous.logs;
    if (data.template === undefined) data.template = previous.template;
    if (data.update === undefined) data.update = previous.update;
    if (data.diagnostics === undefined) data.diagnostics = previous.diagnostics;
    if (data.export_result === undefined) data.export_result = previous.export_result;
    if (data.default_export_dir === undefined) data.default_export_dir = previous.default_export_dir;
  }
  const previousRev = state.data?.index_revision;
  state.data = data;
  state.stale = false;
  state.connectionError = null;
  if (statusRevision === settingsRevision && !queuedPrefs.length) {
    applyPreferences(data.preferences);
    confirmedPrefs = state.prefs;
  }
  data.preferences = state.prefs;
  if (!state.joinDirectoryChosen) state.joinDirectory = data.archive_root;
  // Status responses omit invites; never erase a link the user is still sharing.
  if (data.invite) {
    state.invite = data.invite;
  }
  if (
    typeof data.index_revision === "number" &&
    previousRev !== undefined &&
    data.index_revision > previousRev
  ) {
    state.sessions.catalogLoaded = false;
    window.dispatchEvent(
      new CustomEvent("sessionatlas:session-updated", {
        detail: {
          revision: data.index_revision,
          updated_sessions: data.updated_sessions ?? [],
        },
      }),
    );
  }
  notifyState();
}

export async function perform(action: "status" | "discover" | "collect" | "invite", background = false): Promise<ArchiveData | null> {
  const run = async (): Promise<ArchiveData> => {
    const revision = settingsRevision;
    const data = readData(await invoke<unknown>("backend", { action }));
    applyResult(data, action === "status" ? revision : undefined);
    if (!background) {
      if (action === "invite") pushToast(t("inviteGenerated"));
      if (action === "collect") pushToast(t("scanDone"), "success");
      if (action === "discover") pushToast(t("discoverDone"));
    }
    return data;
  };
  if (action === "status") return query("status", run);
  return operate(action, run);
}

export async function setSourceEnabled(id: string | null, agent: string | null, enabled: boolean): Promise<boolean> {
  return (await operate("set_source_enabled", async () => {
    const data = readData(await invoke<unknown>("set_source_enabled", { id, agent, enabled }));
    applyResult(data);
    return true;
  })) === true;
}

export async function renameDevice(label: string): Promise<boolean> {
  return (
    (await operate("rename_device", async () => {
      const data = readData(await invoke<unknown>("rename_device", { label }));
      applyResult(data);
      return true;
    })) === true
  );
}

export async function removePeer(deviceId: string): Promise<boolean> {
  return (
    (await operate("remove_peer", async () => {
      const data = readData(await invoke<unknown>("remove_peer", { deviceId }));
      applyResult(data);
      return true;
    })) === true
  );
}

export interface PrefsPatch {
  theme?: string;
  contrast?: Preferences["contrast"];
  density?: string;
  language?: string;
  scan_interval_sec?: number;
  minimize_to_tray?: boolean;
  notify_events?: boolean;
  auto_check_updates?: boolean;
  search_include_thinking?: boolean;
  auto_follow_preview?: boolean;
  default_preview_mode?: "drawer" | "window";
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

function renderPrefs(): boolean {
  settingsRevision++;
  const prefs = queuedPrefs.reduce<Preferences>(
    (base, patch) => ({ ...base, ...patch }),
    confirmedPrefs ?? state.prefs,
  );
  if (state.data) state.data.preferences = prefs;
  const cached = applyPreferences(prefs);
  window.dispatchEvent(new Event("sessionatlas:preferences"));
  return cached;
}

export async function updateSettings({ contrast, ...patch }: PrefsPatch): Promise<boolean> {
  confirmedPrefs ??= state.prefs;
  // Keep local changes independent of pending IPC writes and their rollbacks.
  if (contrast !== undefined) {
    const previous = confirmedPrefs;
    confirmedPrefs = { ...confirmedPrefs, contrast };
    if (!renderPrefs()) {
      confirmedPrefs = previous;
      renderPrefs();
      pushToast(t("contrastSaveFailed"), "error");
      return false;
    }
    if (!Object.keys(patch).length) return true;
  }
  queuedPrefs.push(patch);
  renderPrefs();
  const saved = inDesktop() ? await operate("update_settings", async () => {
    return readData(await invoke<unknown>("update_settings", { settings: patch }));
  }) : null;
  if (saved) confirmedPrefs = { ...saved.preferences, contrast: confirmedPrefs.contrast };
  else if (!inDesktop()) confirmedPrefs = { ...confirmedPrefs, ...patch };
  queuedPrefs.shift();
  renderPrefs();
  if (saved?.lan_web && state.data) state.data.lan_web = saved.lan_web;
  return !!saved || !inDesktop();
}

let sessionsSeq = 0;

/** Payload mirror of the Rust/Go SessionListRequest contract. */
export interface SessionListRequestPayload {
  device_id: string | null;
  device_scope: string;
  agents: string[];
  account: string | null;
  project: string | null;
  q: string;
  search_mode: string;
  include_thinking_in_search: boolean;
  sort: string;
  sort_dir: string;
  since_days: number | null;
  formats: string[];
  hide_empty: boolean;
  hide_single: boolean;
  only_tools: boolean;
  only_thinking: boolean;
  include_aux: boolean;
  time_field: string;
  time_from_ms: number | null;
  time_to_ms: number | null;
  cond_logic: string;
  conditions: ReturnType<typeof conditionsPayload>;
  limit: number;
  offset: number;
}

/** Builds the list request shared by list-sessions and select-all exports. */
export function sessionListRequestPayload(
  offset = 0,
  limit = 100,
  filters: SessionFilters = state.sessions.filters,
): SessionListRequestPayload {
  const scope =
    filters.device === "local" || filters.device === "remote" || filters.device === "recovered"
      ? filters.device
      : "all";
  const deviceId = scope === "all" && filters.device !== "all" ? filters.device : null;
  const range = resolveTimeRange(filters);
  return {
    device_id: deviceId,
    device_scope: scope,
    agents: filters.agents,
    account: filters.account || null,
    project: filters.project || null,
    q: filters.query,
    search_mode: filters.searchMode,
    include_thinking_in_search: state.prefs.search_include_thinking === true,
    sort: filters.sort,
    sort_dir: filters.sortDir,
    // A concrete range supersedes the legacy since_days field.
    since_days: null,
    formats: filters.formats,
    hide_empty: filters.hideEmpty,
    hide_single: filters.hideSingle,
    only_tools: filters.onlyTools,
    only_thinking: filters.onlyThinking,
    include_aux: filters.includeAux,
    time_field: filters.timeField,
    time_from_ms: range.from,
    time_to_ms: range.to,
    cond_logic: filters.condLogic,
    conditions: conditionsPayload(filters.conditions),
    limit,
    offset,
  };
}

export async function fetchSessions(offset: number): Promise<SessionListResult | null> {
  // Latest-wins: a newer filter change always goes out and stale responses
  // (slow scans in between) never overwrite the fresher result.
  const seq = ++sessionsSeq;
  const result = await query(
    "list_sessions",
    async () => {
      const data = readData(
        await invoke<unknown>("list_sessions", {
          filters: sessionListRequestPayload(offset, 100),
        }),
      );
      if (seq !== sessionsSeq) return null;
      applyResult(data);
      if (!data.sessions) throw new Error("后端未返回会话列表。");
      state.sessions.facets = data.sessions.facets ?? null;
      notifyState();
      return data.sessions;
    },
    { concurrent: true },
  );
  return result;
}

let sessionCatalogSeq = 0;

/** Fetches the unfiltered, non-auxiliary browsable session count without touching the active list. */
export async function fetchSessionCatalog(): Promise<SessionFacets | null> {
  const seq = ++sessionCatalogSeq;
  return query(
    "list_session_catalog",
    async () => {
      const data = readData(
        await invoke<unknown>("list_sessions", {
          filters: sessionListRequestPayload(0, 1, defaultSessionFilters()),
        }),
      );
      if (seq !== sessionCatalogSeq) return null;
      return data.sessions?.facets ?? null;
    },
    { concurrent: true },
  );
}

export type PreviewOutcome =
  | { status: "applied"; preview: SessionPreview }
  | { status: "superseded" }
  | { status: "failed"; error: string };

let previewSeq = 0;

/**
 * Latest-wins preview fetch for the drawer and standalone preview window.
 * Supports paginated turn loading via offsetTurn / limit.
 */
export async function fetchPreview(
  key: SessionKey,
  options: { offsetTurn?: number; limit?: number } = {},
): Promise<PreviewOutcome> {
  const seq = ++previewSeq;
  const result = await query(
    "preview_session",
    async (): Promise<PreviewOutcome> => {
      const data = readData(
        await invoke<unknown>("preview_session", {
          deviceId: key.device_id,
          sourceId: key.source_id,
          relativePath: key.relative_path,
          offsetTurn: options.offsetTurn ?? null,
          limit: options.limit ?? null,
        }),
      );
      if (seq !== previewSeq) return { status: "superseded" };
      applyResult(data);
      if (!data.preview) throw new Error("后端未返回会话预览。");
      return { status: "applied", preview: data.preview };
    },
    { concurrent: true },
  );
  if (!result) {
    return { status: "failed", error: state.connectionError ?? t("previewFailed") };
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Standalone preview window plumbing                                  */
/* ------------------------------------------------------------------ */

export interface OpenPreviewWindowPayload {
  device_id: string;
  source_id: string;
  relative_path: string;
  title: string;
  keys: SessionKey[];
  index: number;
  total: number;
  /** sessions | overview — informational only. */
  source: string;
  /** Optional turn index to scroll to and highlight (e.g. from FTS5 search). */
  target_turn?: number;
  /** Resolved theme + remembered logical size for a flash-free native window. */
  resolved_theme?: "light" | "dark";
  width?: number;
  height?: number;
}

export async function openPreviewWindow(payload: OpenPreviewWindowPayload): Promise<void> {
  if (!inDesktop()) {
    pushToast("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。", "warning");
    return;
  }
  try {
    await invoke("open_preview_window", { payload });
  } catch (error) {
    pushToast(errorText(error), "error");
  }
}

export async function getPendingPreview(): Promise<OpenPreviewWindowPayload | null> {
  if (!inDesktop()) return null;
  try {
    const value = await invoke<unknown>("get_pending_preview");
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.device_id !== "string" || typeof record.relative_path !== "string") return null;
    return value as OpenPreviewWindowPayload;
  } catch {
    return null;
  }
}

async function onEvent<T>(name: string, callback: (payload: T) => void): Promise<UnlistenFn> {
  if (!inDesktop()) return () => {};
  try {
    return await listen<T>(name, (event) => callback(event.payload));
  } catch {
    return () => {};
  }
}

async function emit(target: string, name: string, payload?: unknown): Promise<void> {
  if (!inDesktop()) return;
  try {
    await emitTo(target, name, payload);
  } catch {
    // The target window may be closed; preference/session sync is best-effort.
  }
}

export function onPreviewLoad(callback: (payload: OpenPreviewWindowPayload) => void): Promise<UnlistenFn> {
  return onEvent("preview:load", callback);
}

export function onPreviewPreferences(callback: (prefs: Preferences) => void): Promise<UnlistenFn> {
  return onEvent<Preferences>("preview:prefs", (prefs) => {
    // A status request started before this broadcast may still be in flight.
    settingsRevision++;
    confirmedPrefs = prefs;
    if (state.data) state.data.preferences = prefs;
    callback(prefs);
  });
}

export function onPreviewActiveChanged(callback: (payload: { key: SessionKey }) => void): Promise<UnlistenFn> {
  return onEvent("preview:active-changed", callback);
}

export function onPreviewRequestMore(callback: () => void): Promise<UnlistenFn> {
  return onEvent("preview:request-more", callback);
}

export function onPreviewContextUpdated(
  callback: (payload: { keys: SessionKey[]; total: number }) => void,
): Promise<UnlistenFn> {
  return onEvent("preview:context-updated", callback);
}

export function onPreviewClosed(callback: () => void): Promise<UnlistenFn> {
  return onEvent("preview:closed", callback);
}

export function broadcastPreferences(prefs: Preferences): void {
  void emit("session-preview", "preview:prefs", prefs);
}

export function emitPreviewActiveChanged(key: SessionKey): void {
  void emit("main", "preview:active-changed", { key });
}

export function emitPreviewRequestMore(): void {
  void emit("main", "preview:request-more", {});
}

export function emitPreviewClosed(): void {
  void emit("main", "preview:closed", {});
}

export function sendPreviewContext(keys: SessionKey[], total: number): void {
  void emit("session-preview", "preview:context-updated", { keys, total });
}

/* ------------------------------------------------------------------ */
/* Export shell commands                                               */
/* ------------------------------------------------------------------ */

export interface ExportSessionsRequestPayload {
  select_all_matching: boolean;
  keys: SessionKey[];
  filter: SessionListRequestPayload | null;
  excluded_keys: SessionKey[];
  format: string;
  granularity?: string;
  decompress_zstd?: boolean;
  out_dir: string;
  filter_summary?: string;
}

export async function chooseExportDirectory(initialDir?: string | null): Promise<string | null> {
  try {
    if (!inDesktop()) {
      pushToast("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。", "warning");
      return null;
    }
    const picked = await invoke<unknown>("choose_export_directory", {
      initialDir: initialDir && initialDir.trim() ? initialDir : null,
    });
    if (typeof picked !== "string" || !picked.trim()) return null;
    return picked;
  } catch (error) {
    pushToast(errorText(error), "error");
    return null;
  }
}

export async function defaultExportDir(): Promise<string | null> {
  return query("default_export_dir", async () => {
    const data = readData(await invoke<unknown>("default_export_dir"));
    applyResult(data);
    if (!data.default_export_dir) throw new Error(t("exportDirLoadFailed"));
    return data.default_export_dir;
  });
}

export async function exportSessions(
  request: ExportSessionsRequestPayload,
): Promise<ExportSessionsResult | null> {
  return query(
    "export_sessions",
    async () => {
      const data = readData(await invoke<unknown>("export_sessions", { request }));
      applyResult(data);
      if (!data.export_result) throw new Error("后端未返回导出结果。");
      return data.export_result;
    },
    { concurrent: true },
  );
}

export async function openExportDir(path: string): Promise<void> {
  await query("open_export_dir", async () => {
    await invoke("open_export_dir", { path });
  });
}

export async function readLogs(level: string): Promise<void> {
  await query("read_logs", async () => {
    const data = readData(await invoke<unknown>("read_logs", { level }));
    applyResult(data);
    if (!data.logs) throw new Error("后端未返回日志。");
  });
}

export async function fetchTemplates(): Promise<void> {
  await query("get_templates", async () => {
    const data = readData(await invoke<unknown>("get_templates"));
    applyResult(data);
    if (!data.template) throw new Error("后端未返回模板。");
  });
}

export async function checkUpdate(): Promise<void> {
  state.settings.checkingUpdate = true;
  notifyState();
  await query("check_update", async () => {
    const data = readData(await invoke<unknown>("check_update"));
    applyResult(data);
    if (!data.update) throw new Error("后端未返回更新信息。");
  });
  state.settings.checkingUpdate = false;
  notifyState();
}

export async function setUpdateToken(token: string): Promise<boolean> {
  return (
    (await operate("set_update_token", async () => {
      const data = readData(await invoke<unknown>("set_update_token", { token }));
      applyResult(data);
      return true;
    })) === true
  );
}

export async function exportDiagnostics(): Promise<string | null> {
  const report = await query("export_diagnostics", async () => {
    const data = readData(await invoke<unknown>("export_diagnostics"));
    applyResult(data);
    if (!data.diagnostics) throw new Error("后端未返回诊断报告。");
    return data.diagnostics;
  });
  return report;
}

export async function openPath(path: string, reveal: boolean): Promise<void> {
  await operate("open_path", async () => {
    await invoke("open_path", { path, reveal });
  });
}

export async function openUrl(url: string): Promise<void> {
  await operate("open_url", async () => {
    await invoke("open_url", { url });
  });
}

export async function openArchive(): Promise<void> {
  await operate("open_archive", async () => {
    await invoke("open_archive");
  });
}

export async function getAutostart(): Promise<boolean | null> {
  // Pure Rust registry read: no backend lock involved, never blocked.
  try {
    if (!inDesktop()) return null;
    return (await invoke<boolean>("get_autostart")) === true;
  } catch (error) {
    pushToast(errorText(error), "error");
    return null;
  }
}

export async function setAutostart(enabled: boolean): Promise<boolean> {
  return (await operate("set_autostart", async () => {
    await invoke("set_autostart", { enabled });
    return true;
  })) === true;
}

export interface ChosenDirectory {
  path: string;
  normalized: boolean;
}

/** Detailed pick: final path plus whether a dedicated subdirectory was added. */
export async function chooseDirectoryDetailed(): Promise<ChosenDirectory | null> {
  try {
    if (!inDesktop()) {
      pushToast("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。", "warning");
      return null;
    }
    const picked = await invoke<unknown>("choose_directory");
    if (picked === null) return null;
    if (typeof picked === "string") {
      // Backward-compatible shape: treat as an un-normalized pick.
      if (!picked.trim()) throw new Error("未获取到有效的目录。");
      return { path: picked, normalized: false };
    }
    if (typeof picked === "object" && picked !== null) {
      const record = picked as Record<string, unknown>;
      const path = typeof record.path === "string" ? record.path : "";
      if (!path.trim()) throw new Error("未获取到有效的目录。");
      return { path, normalized: record.normalized === true };
    }
    throw new Error("未获取到有效的目录。");
  } catch (error) {
    pushToast(errorText(error), "error");
    return null;
  }
}

/** Simple pick returning just the final directory path. */
export async function chooseDirectory(): Promise<string | null> {
  const result = await chooseDirectoryDetailed();
  return result?.path ?? null;
}

export async function setDirectory(directory: string): Promise<boolean> {
  return (
    (await operate("set_directory", async () => {
      const data = readData(await invoke<unknown>("set_directory", { directory }));
      applyResult(data);
      return true;
    })) === true
  );
}

export async function joinBackup(link: string, directory: string): Promise<boolean> {
  return (
    (await operate("join_backup", async () => {
      const data = readData(await invoke<unknown>("join_backup", { link, directory }));
      applyResult(data);
      return true;
    })) === true
  );
}

/** Desktop notification, gated by the notify_events preference. */
export async function notify(title: string, body: string): Promise<void> {
  if (!state.prefs.notify_events || !inDesktop()) return;
  try {
    const notification = await import("@tauri-apps/plugin-notification");
    let granted = await notification.isPermissionGranted();
    if (!granted) {
      granted = (await notification.requestPermission()) === "granted";
    }
    if (granted) {
      notification.sendNotification({ title, body });
    }
  } catch {
    // Notifications are best-effort; never surface errors for them.
  }
}
