// Session browser composition: thin controller over the toolbar, table/card
// views, advanced builder, export dialog and the standalone preview window.
import { button, el, emptyState, skeleton } from "../dom";
import { language, t } from "../i18n";
import {
  STORAGE_KEYS,
  clearSelection,
  isRowSelected,
  keyOf,
  keyString,
  readStoredJson,
  resolvedTheme,
  sameSessionKey,
  setRowSelected,
  state,
  type SortField,
} from "../state";
import type { SessionKey, SessionSummary } from "../types";
import {
  fetchSessions,
  onPreviewActiveChanged,
  onPreviewClosed,
  onPreviewRequestMore,
  openPath,
  openPreviewWindow,
  sendPreviewContext,
  sessionListRequestPayload,
} from "../api";
import { registerView, switchView } from "./nav";
import { openExportModal, type ExportScope } from "./sessions/exportModal";
import { renderCards } from "./sessions/cardView";
import { refreshAdvancedDrawer } from "./sessions/filterBuilder";
import { renderTable } from "./sessions/tableView";
import {
  buildToolbar,
  describeActiveFilters,
  refreshToolbar,
  type ToolbarCallbacks,
} from "./sessions/toolbar";
import { titleLabel } from "./sessions/sessionAtoms";
import { openPreviewDrawer, syncDrawerContext } from "./sessions/previewDrawer";
import {
  openAIChatModal,
  openAIHandoffModal,
  openAISummaryModal,
  triggerGenerateTitles,
} from "./sessions/aiModals";
import { aiCardsExtract } from "../aiApi";
import { openDigestsModal, openFileSearchModal } from "./sessions/insightsModals";
import { pushToast } from "../state";
import { normalizeAgent } from "../agents";

let built = false;
let signature = "";
let fetchTimer: number | undefined;
let toolbarHost: HTMLElement | null = null;
let contentHost: HTMLElement | null = null;
let footerHost: HTMLElement | null = null;
let listenersBound = false;

function defaultSortDir(field: SortField): "asc" | "desc" {
  switch (field) {
    case "title":
    case "project":
    case "agent":
    case "account":
    case "device":
    case "model":
    case "format":
      return "asc";
    default:
      return "desc";
  }
}

function currentSignature(): string {
  return JSON.stringify([
    state.sessions.list.map((session) => [
      session.device_id,
      session.source_id,
      session.relative_path,
      session.title,
      session.account ?? "",
      session.last_activity_ms,
      session.turns,
      session.size,
    ]),
    state.sessions.total,
    state.sessions.loaded,
    state.sessions.listLoading,
    state.sessions.viewMode,
    state.sessions.previewKey ? keyString(state.sessions.previewKey) : null,
    Array.from(state.sessions.selection.selectedKeys.keys()),
    Array.from(state.sessions.selection.excludedKeys.keys()),
    state.sessions.selection.selectAllMatching,
    language(),
  ]);
}

function previewSummary(): SessionSummary | null {
  const key = state.sessions.previewKey;
  if (!key) return null;
  return state.sessions.list.find((session) => sameSessionKey(session, key)) ?? null;
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

function scheduleFetch(delay: number): void {
  if (fetchTimer !== undefined) window.clearTimeout(fetchTimer);
  if (delay < 0) return;
  fetchTimer = window.setTimeout(() => {
    void refreshSessions();
  }, Math.max(0, delay));
}

export async function refreshSessions(): Promise<void> {
  state.sessions.listLoading = true;
  renderContent();
  refreshToolbar();
  const result = await fetchSessions(0);
  state.sessions.listLoading = false;
  if (result) {
    state.sessions.list = result.sessions;
    state.sessions.loaded = result.sessions.length;
    state.sessions.total = result.total;
  }
  renderContent();
  refreshToolbar();
  syncDrawerContext(state.sessions.list.map(keyOf), state.sessions.total);
}

async function loadMore(): Promise<void> {
  if (state.sessions.listLoading) return;
  state.sessions.listLoading = true;
  const result = await fetchSessions(state.sessions.loaded);
  state.sessions.listLoading = false;
  if (result) {
    const seen = new Set(state.sessions.list.map((session) => keyString(session)));
    for (const session of result.sessions) {
      if (seen.has(keyString(session))) continue;
      state.sessions.list.push(session);
    }
    state.sessions.loaded = state.sessions.list.length;
    state.sessions.total = result.total;
  }
  renderContent();
  refreshToolbar();
}

/** The preview window asked for the next page of its prev/next context. */
async function loadMoreForPreview(): Promise<void> {
  if (state.sessions.loaded < state.sessions.total) {
    await loadMore();
  }
  sendPreviewContext(state.sessions.list.map(keyOf), state.sessions.total);
}

/* ------------------------------------------------------------------ */
/* Selection                                                           */
/* ------------------------------------------------------------------ */

function toggleRow(session: SessionSummary, index: number, shiftKey: boolean): void {
  const selection = state.sessions.selection;
  const list = state.sessions.list;
  const target = !isRowSelected(selection, session);
  const anchor = selection.lastAnchorIndex;
  if (shiftKey && anchor !== null && anchor >= 0 && anchor < list.length) {
    const from = Math.min(anchor, index);
    const to = Math.max(anchor, index);
    for (let i = from; i <= to; i++) setRowSelected(selection, list[i], target);
  } else {
    setRowSelected(selection, session, target);
    selection.lastAnchorIndex = index;
  }
  renderContent();
  refreshToolbar();
}

function togglePage(): void {
  const selection = state.sessions.selection;
  const list = state.sessions.list;
  if (!list.length) return;
  const allSelected = list.every((session) => isRowSelected(selection, session));
  if (allSelected) {
    clearSelection(selection);
  } else {
    for (const session of list) setRowSelected(selection, session, true);
  }
  state.sessions.selection.lastAnchorIndex = null;
  renderContent();
  refreshToolbar();
}

/* ------------------------------------------------------------------ */
/* Preview window                                                      */
/* ------------------------------------------------------------------ */

function previewChrome(): { resolved_theme: "light" | "dark"; width: number; height: number } {
  const bounds = readStoredJson<{ width: number; height: number }>(STORAGE_KEYS.previewBounds, {
    width: 1080,
    height: 820,
  });
  return {
    resolved_theme: resolvedTheme(),
    width: Math.max(760, Math.round(bounds.width || 1080)),
    height: Math.max(560, Math.round(bounds.height || 820)),
  };
}

function openStandalonePreview(key: SessionKey, title: string, targetTurn?: number): void {
  state.sessions.previewKey = key;
  renderContent();
  refreshToolbar();
  void openPreviewWindow({
    device_id: key.device_id,
    source_id: key.source_id,
    relative_path: key.relative_path,
    title,
    keys: state.sessions.list.map(keyOf),
    index: state.sessions.list.findIndex((row) => sameSessionKey(row, key)),
    total: Math.max(state.sessions.total, state.sessions.list.length),
    source: "sessions",
    target_turn: typeof targetTurn === "number" ? targetTurn : undefined,
    ...previewChrome(),
  });
}

function openPreviewForSession(session: SessionSummary, turnIndex?: number): void {
  const key = keyOf(session);
  const targetTurn = turnIndex ?? session.first_match_turn;
  const mode = state.prefs.default_preview_mode === "window" ? "window" : "drawer";
  if (mode === "window") {
    openStandalonePreview(key, titleLabel(session), targetTurn);
    return;
  }
  state.sessions.previewKey = key;
  renderContent();
  refreshToolbar();
  openPreviewDrawer({
    key,
    keys: state.sessions.list.map(keyOf),
    total: Math.max(state.sessions.total, state.sessions.list.length),
    targetTurn: typeof targetTurn === "number" ? targetTurn : undefined,
    onActiveChanged: (activeKey) => {
      state.sessions.previewKey = activeKey;
      renderContent();
    },
    onRequestMore: async () => {
      if (state.sessions.loaded < state.sessions.total) {
        await loadMore();
      }
      return {
        keys: state.sessions.list.map(keyOf),
        total: state.sessions.total,
      };
    },
    onPopout: (popKey, turn) => {
      const matched = state.sessions.list.find((row) => sameSessionKey(row, popKey));
      openStandalonePreview(popKey, matched ? titleLabel(matched) : popKey.relative_path, turn);
    },
    onClosed: () => {
      state.sessions.previewKey = null;
      renderContent();
    },
  });
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

function hasZstd(list: SessionSummary[]): boolean {
  return list.some((session) => {
    const path = session.relative_path.toLowerCase();
    return path.endsWith(".zstd") || path.endsWith(".zst");
  });
}

function currentExportScope(): ExportScope {
  const selection = state.sessions.selection;
  const total = state.sessions.total;
  const selected = selection.selectAllMatching
    ? Math.max(0, total - selection.excludedKeys.size)
    : selection.selectedKeys.size;
  if (selection.selectAllMatching) {
    return {
      total: selected,
      selectAllMatching: true,
      keys: [],
      excludedKeys: Array.from(selection.excludedKeys.values()),
      filter: sessionListRequestPayload(0, 500),
      filterSummary: describeActiveFilters(),
      hasZstd: true,
    };
  }
  if (selected > 0) {
    return {
      total: selected,
      selectAllMatching: false,
      keys: Array.from(selection.selectedKeys.values()),
      excludedKeys: [],
      filter: null,
      filterSummary: describeActiveFilters(),
      hasZstd: hasZstd(state.sessions.list),
    };
  }
  // Nothing selected: export the whole current hit set (documented default).
  return {
    total,
    selectAllMatching: true,
    keys: [],
    excludedKeys: [],
    filter: sessionListRequestPayload(0, 500),
    filterSummary: describeActiveFilters(),
    hasZstd: true,
  };
}

function openExport(): void {
  openExportModal(currentExportScope());
}

function openExportOne(session: SessionSummary): void {
  const key = keyOf(session);
  openExportModal({
    total: 1,
    selectAllMatching: false,
    keys: [key],
    excludedKeys: [],
    filter: null,
    filterSummary: titleLabel(session),
    hasZstd: hasZstd([session]),
  });
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderFooter(): void {
  if (!footerHost) return;
  footerHost.replaceChildren();
  if (!state.sessions.list.length) return;
  if (state.sessions.total > state.sessions.loaded) {
    footerHost.append(
      button(t("loadMore", { n: state.sessions.total - state.sessions.loaded }), () => void loadMore(), {
        small: true,
      }),
    );
  } else {
    footerHost.append(el("div", "sessions-end", t("listEnd", { n: state.sessions.loaded })));
  }
}

function loadingPanel(): HTMLElement {
  const wrap = el("div", "sessions-loading");
  const head = el("div", "sessions-loading-head");
  const spinner = el("span", "sessions-spinner");
  head.append(spinner, el("span", "", t("sessionsIndexing")));
  wrap.append(head, skeleton(10));
  return wrap;
}

function renderContent(): void {
  if (!contentHost) return;
  const scrollTop = contentHost.scrollTop;
  contentHost.replaceChildren();
  const list = state.sessions.list;
  if (state.sessions.listLoading && !list.length) {
    contentHost.append(loadingPanel());
  } else if (!list.length) {
    contentHost.append(emptyState(t("noMatch"), t("filterEmptyHint")));
  } else if (state.sessions.viewMode === "table") {
    renderTable(contentHost, list, {
      sort: state.sessions.filters.sort,
      sortDir: state.sessions.filters.sortDir,
      onSort: (field) => {
        const filters = state.sessions.filters;
        const direction =
          filters.sort === field ? (filters.sortDir === "desc" ? "asc" : "desc") : defaultSortDir(field);
        filters.sort = field;
        filters.sortDir = direction;
        clearSelection(state.sessions.selection);
        refreshToolbar();
        renderContent();
        scheduleFetch(0);
      },
      onOpen: openPreviewForSession,
      onToggleRow: toggleRow,
      onTogglePage: togglePage,
      onExportOne: openExportOne,
      onLocate: (session) => void openPath(session.path, true),
      isSelected: (session) => isRowSelected(state.sessions.selection, session),
      previewKey: previewSummary(),
    });
  } else {
    renderCards(contentHost, list, {
      onOpen: openPreviewForSession,
      onToggleRow: toggleRow,
      onExportOne: openExportOne,
      onLocate: (session) => void openPath(session.path, true),
      isSelected: (session) => isRowSelected(state.sessions.selection, session),
      previewKey: previewSummary(),
    });
  }
  contentHost.scrollTop = scrollTop;
  renderFooter();
}

function applyFilterChange(delay: number): void {
  refreshToolbar();
  refreshAdvancedDrawer();
  renderContent();
  scheduleFetch(delay);
}

function buildWorkspace(container: HTMLElement): void {
  const root = el("div", "sessions-workspace");
  toolbarHost = el("div", "sessions-toolbar-wrap");
  contentHost = el("div", "sessions-content");
  footerHost = el("div", "sessions-footer");
  root.append(toolbarHost, contentHost, footerHost);
  container.append(root);

  const callbacks: ToolbarCallbacks = {
    onFiltersChanged: (delay) => applyFilterChange(delay),
    onRefresh: () => void refreshSessions(),
    onViewModeChanged: () => {
      renderContent();
      refreshToolbar();
    },
    onExport: openExport,
    onToggleAdvanced: () => {
      refreshAdvancedDrawer();
      refreshToolbar();
    },
    onSelectionChanged: () => {
      renderContent();
      refreshToolbar();
    },
    onAISummarize: () => {
      const picked = state.sessions.list.filter((s) => isRowSelected(state.sessions.selection, s));
      if (!picked.length) return;
      openAISummaryModal(
        picked.map(keyOf),
        picked.length === 1 ? titleLabel(picked[0]) : `${picked.length} ${language() === "zh" ? "条已选会话" : "selected sessions"}`,
        () => void refreshSessions(),
      );
    },
    onAIChat: () => {
      const picked = state.sessions.list.filter((s) => isRowSelected(state.sessions.selection, s));
      if (!picked.length) return;
      openAIChatModal(picked, state.sessions.list, (key, turnIdx) => {
        const matched = state.sessions.list.find((s) => sameSessionKey(s, key));
        if (matched) openPreviewForSession(matched, turnIdx);
        else {
          openPreviewDrawer({
            key,
            keys: state.sessions.list.map(keyOf),
            total: state.sessions.total,
            targetTurn: turnIdx,
          });
        }
      });
    },
    onAIHandoff: () => {
      const picked = state.sessions.list.filter((s) => isRowSelected(state.sessions.selection, s));
      if (!picked.length) return;
      openAIHandoffModal(
        picked.map(keyOf),
        picked.length === 1 ? titleLabel(picked[0]) : `${picked.length} ${language() === "zh" ? "条已选会话" : "selected sessions"}`,
      );
    },
    onAIGenerateTitles: () => {
      const picked = state.sessions.list.filter((s) => isRowSelected(state.sessions.selection, s));
      if (!picked.length) return;
      void triggerGenerateTitles(picked.map(keyOf), false, () => void refreshSessions());
    },
    onAIExtractCards: () => {
      const picked = state.sessions.list.filter((s) => isRowSelected(state.sessions.selection, s));
      if (!picked.length) return;
      pushToast(language() === "zh" ? "正在从所选对话提炼经验卡片草稿…" : "Extracting experience card drafts…", "neutral");
      void aiCardsExtract(picked.map(keyOf), true).then((cards) => {
        if (cards) {
          pushToast(
            language() === "zh"
              ? `已提取 ${cards.length} 条待审核草稿，请前往「经验卡片」页审核采纳`
              : `Extracted ${cards.length} draft card(s); review them on the Experience Cards page`,
            "success",
          );
        }
      });
    },
    onOpenFileSearch: () => {
      openFileSearchModal((key, turnIdx) => {
        const matched = state.sessions.list.find((s) => sameSessionKey(s, key));
        if (matched) openPreviewForSession(matched, turnIdx);
        else {
          openPreviewDrawer({
            key,
            keys: state.sessions.list.map(keyOf),
            total: state.sessions.total,
            targetTurn: turnIdx,
          });
        }
      });
    },
    onOpenDigests: () => {
      openDigestsModal();
    },
  };
  buildToolbar(toolbarHost, callbacks);
  refreshAdvancedDrawer();
}

function render(): void {
  const container = document.getElementById("view-sessions");
  if (!container) return;
  if (!built || container.childElementCount === 0) {
    container.replaceChildren();
    buildWorkspace(container);
    built = true;
    refreshAdvancedDrawer();
    void refreshSessions();
    return;
  }
  const next = currentSignature();
  if (next !== signature) {
    signature = next;
    refreshToolbar();
    refreshAdvancedDrawer();
    renderContent();
  } else {
    refreshToolbar();
    refreshAdvancedDrawer();
  }
}

/* ------------------------------------------------------------------ */
/* Public facade                                                       */
/* ------------------------------------------------------------------ */

export function registerSessions(): void {
  registerView("sessions", render);
  if (listenersBound) return;
  listenersBound = true;
  // The preview window drives prev/next and reports its active session so the
  // main list can highlight the same row.
  void onPreviewActiveChanged(({ key }) => {
    state.sessions.previewKey = key;
    renderContent();
  });
  void onPreviewRequestMore(() => {
    void loadMoreForPreview();
  });
  void onPreviewClosed(() => {
    state.sessions.previewKey = null;
    renderContent();
  });
  window.addEventListener("sessionatlas:session-updated", () => {
    if (built && document.getElementById("view-sessions")?.classList.contains("is-active")) {
      scheduleFetch(300);
    }
  });
}

/** Overview / command palette entry: opens the standalone preview window. */
export function openSessionFromSummary(session: SessionSummary): void {
  const key = keyOf(session);
  state.sessions.previewKey = key;
  const list = state.sessions.list.length ? state.sessions.list : [session];
  const index = Math.max(0, list.findIndex((row) => sameSessionKey(row, key)));
  void openPreviewWindow({
    device_id: key.device_id,
    source_id: key.source_id,
    relative_path: key.relative_path,
    title: titleLabel(session),
    keys: list.map(keyOf),
    index,
    total: Math.max(state.sessions.total, list.length),
    source: "overview",
    ...previewChrome(),
  });
}

/** Command-palette shortcut: focus one Agent in the session list. */
export function focusAgentSessions(agent: string): void {
  state.sessions.filters.agents = [normalizeAgent(agent)];
  clearSelection(state.sessions.selection);
  switchView("sessions");
  applyFilterChange(0);
}

export function resetSessionsCache(): void {
  built = false;
  signature = "";
  toolbarHost = null;
  contentHost = null;
  footerHost = null;
  const container = document.getElementById("view-sessions");
  if (container) container.replaceChildren();
}
