import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Download, ListEnd } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { PAGE_MAX_WIDTH_CLASS, PageHeader } from "@/components/page";
import { ChatDialog, HandoffDialog, SummaryDialog, triggerGenerateTitles } from "@/components/sessions/AIModals";
import { ExportModal, MAX_EXPORT_KEYS, type ExportScope } from "@/components/sessions/ExportModal";
import { DigestsDialog, FileSearchDialog } from "@/components/sessions/InsightsModals";
import { SessionCardView } from "@/components/sessions/SessionCardView";
import { SessionTableView } from "@/components/sessions/SessionTableView";
import { SessionsToolbar, type BatchBusyAction } from "@/components/sessions/SessionsToolbar";
import { aiCardsExtract, aiEstimateContext } from "@/aiApi";
import { fetchSessions, openPath, sessionListRequestPayload } from "@/api";
import { language, t } from "@/i18n";
import { numberFormat } from "@/lib/format";
import { openSessionPreview, openStandalonePreview } from "@/lib/previewActions";
import { openPreviewDrawerRequest } from "@/lib/previewController";
import { defaultSortDir, loadMoreSessionsData, refreshSessionsData } from "@/lib/sessionData";
import {
  captureSessionScope,
  describeActiveFilters,
  describeSessionScope,
  explicitSessionKeys,
  hasZstd,
  resolveSessionRows,
  sessionScope,
} from "@/lib/sessionFilters";
import { readTablePrefs, saveTablePrefs } from "@/lib/sessionTable";
import { titleLabel } from "@/lib/sessionDisplay";
import { useAppState } from "@/lib/store";
import {
  clearSelection,
  defaultSessionFilters,
  isRowSelected,
  keyOf,
  notifyState,
  pushToast,
  readStoredJson,
  readViewMode,
  sameSessionKey,
  selectionCount,
  setRowSelected,
  state,
  STORAGE_KEYS,
  writeViewMode,
  type SortField,
  type TableColPrefs,
  type ViewMode,
} from "@/state";
import type { SessionKey, SessionSummary } from "@/types";
import { cn } from "@/lib/utils";

interface AIDialogTarget {
  keys: SessionKey[];
  title: string;
}

function zh(): boolean {
  return language() === "zh";
}

function editing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(
    target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'),
  ));
}

function scopeUnavailable(total: number): void {
  pushToast(
    zh()
      ? `未能核对全部 ${total} 条会话，操作已停止。请检查选择后重试。`
      : `Could not verify all ${total} sessions. Check your selection and try again.`,
    "warning",
  );
}

async function checkAIContext(
  keys: SessionKey[],
  action: "summary" | "chat" | "handoff" | "cards",
  isCurrent: () => boolean,
): Promise<boolean> {
  // session_count echoes the request. Labels identify sessions that fit in the default compact context.
  const estimate = await aiEstimateContext(keys, true, action);
  if (!isCurrent() || !estimate) {
    scopeUnavailable(keys.length);
    return false;
  }
  const included = estimate.labels?.length ?? estimate.session_count;
  if (included < keys.length) {
    pushToast(
      zh()
        ? `已选 ${keys.length} 条会话，AI 上下文仅能容纳前 ${included} 条。请减少选择后重试。`
        : `Only the first ${included} of ${keys.length} selected sessions fit in the AI context. Select fewer and retry.`,
      "warning",
    );
    return false;
  }
  if (included !== keys.length || estimate.labels?.some((label, i) => !sameSessionKey(label.key, keys[i]))) {
    scopeUnavailable(keys.length);
    return false;
  }
  return true;
}

export function SessionsPage() {
  useAppState();
  const [viewMode, setViewModeState] = useState<ViewMode>(() => readViewMode());
  const [tablePrefs, setTablePrefsState] = useState<TableColPrefs>(() => readTablePrefs());
  const [actionBusy, setActionBusy] = useState<BatchBusyAction>(null);
  const mounted = useRef(false);
  const [exportScope, setExportScope] = useState<ExportScope | null>(null);
  const [summaryTarget, setSummaryTarget] = useState<AIDialogTarget | null>(null);
  const [handoffTarget, setHandoffTarget] = useState<AIDialogTarget | null>(null);
  const [chatTarget, setChatTarget] = useState<SessionSummary[] | null>(null);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [digestsOpen, setDigestsOpen] = useState(false);
  const updateTimer = useRef<number | undefined>(undefined);
  const content = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<SessionKey | null>(null);
  const list = state.sessions.list;
  const currentIndex = cursor ? list.findIndex((row) => sameSessionKey(cursor, row)) : -1;

  useEffect(() => {
    if (currentIndex < 0) setCursor(null);
  }, [currentIndex]);

  useLayoutEffect(() => {
    if (!cursor) return;
    const current = content.current?.querySelector<HTMLElement>('[aria-current="true"]');
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [cursor]);

  // Browsing changes the cursor only. Space uses the same cross-page selection as the checkboxes.
  const navigate = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !list.length) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!["j", "k", "Enter", " "].includes(event.key)) return;
    if (editing(event.target) || editing(document.activeElement)) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
    if (event.key === "j" || event.key === "k") {
      event.preventDefault();
      const next = event.key === "j" ? Math.min(list.length - 1, currentIndex + 1) : Math.max(0, currentIndex - 1);
      setCursor(keyOf(list[next]));
      return;
    }
    const focused = document.activeElement;
    if (currentIndex < 0 || !content.current?.contains(focused) || !focused?.matches('[aria-current="true"]')) return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.key === "Enter") openSession(list[currentIndex]);
    else toggleRow(list[currentIndex], currentIndex, false);
  });

  useEffect(() => {
    let composing = false;
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!composing) navigate(event);
    };
    window.addEventListener("compositionstart", start, true);
    window.addEventListener("compositionend", end, true);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("compositionstart", start, true);
      window.removeEventListener("compositionend", end, true);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    mounted.current = true;
    state.sessions.viewMode = viewMode;
    state.sessions.advancedOpen = readStoredJson<boolean>(STORAGE_KEYS.advancedOpen, false);
    notifyState();
    if (!state.sessions.list.length) void refreshSessionsData();

    const onSessionUpdated = () => {
      if (updateTimer.current !== undefined) window.clearTimeout(updateTimer.current);
      updateTimer.current = window.setTimeout(() => {
        void refreshSessionsData();
      }, 300);
    };
    window.addEventListener("sessionatlas:session-updated", onSessionUpdated);
    return () => {
      mounted.current = false;
      window.removeEventListener("sessionatlas:session-updated", onSessionUpdated);
      if (updateTimer.current !== undefined) window.clearTimeout(updateTimer.current);
    };
  }, []);

  function setViewMode(mode: ViewMode): void {
    setViewModeState(mode);
    state.sessions.viewMode = mode;
    writeViewMode(mode);
    notifyState();
  }

  function setTablePrefs(prefs: TableColPrefs): void {
    setTablePrefsState(prefs);
    saveTablePrefs(prefs);
  }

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
    notifyState();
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
    selection.lastAnchorIndex = null;
    notifyState();
  }

  function applySort(sort: SortField, sortDir?: "asc" | "desc"): void {
    const filters = state.sessions.filters;
    const direction =
      sortDir ??
      (filters.sort === sort ? (filters.sortDir === "desc" ? "asc" : "desc") : defaultSortDir(sort));
    filters.sort = sort;
    filters.sortDir = direction;
    clearSelection(state.sessions.selection);
    notifyState();
    void refreshSessionsData();
  }

  function openKey(key: SessionKey, turnIndex?: number): void {
    const matched = state.sessions.list.find((session) => sameSessionKey(session, key));
    if (matched) {
      openSession(matched, turnIndex);
      return;
    }
    const keys = state.sessions.list.map(keyOf);
    const total = Math.max(state.sessions.total, keys.length || 1);
    if (state.prefs.default_preview_mode === "window") {
      openStandalonePreview(key, key.relative_path, turnIndex, { keys, total, source: "sessions" });
      return;
    }
    state.sessions.previewKey = key;
    notifyState();
    openPreviewDrawerRequest({
      key,
      keys,
      total,
      targetTurn: turnIndex,
      onActiveChanged: (activeKey) => {
        state.sessions.previewKey = activeKey;
        notifyState();
      },
      onRequestMore: async () => {
        await loadMoreSessionsData();
        return { keys: state.sessions.list.map(keyOf), total: state.sessions.total };
      },
      onPopout: (popKey, turn) => {
        openStandalonePreview(popKey, popKey.relative_path, turn, {
          keys: state.sessions.list.map(keyOf),
          total: state.sessions.total,
          source: "sessions",
        });
      },
      onClosed: () => {
        state.sessions.previewKey = null;
        notifyState();
      },
    });
  }

  function openSession(session: SessionSummary, turnIndex?: number): void {
    state.sessions.previewKey = keyOf(session);
    notifyState();
    openSessionPreview(session, state.sessions.list, turnIndex);
  }

  async function runBatch(action: NonNullable<BatchBusyAction>): Promise<void> {
    const scope = sessionScope(action === "export");
    if (!scope.total || actionBusy || state.sessions.listLoading) return;
    const current = captureSessionScope();
    const isCurrent = () => mounted.current && current();
    const { selection, filters } = state.sessions;
    // Filter-based exports don't run the list's full-text search. Preserve those hits by key.
    const searchByContent = filters.query.trim() !== "" && filters.searchMode !== "meta";
    const byFilter = action === "export" && scope.selectAllMatching && !searchByContent;
    if (action === "export" && scope.selectAllMatching && searchByContent && scope.total > MAX_EXPORT_KEYS) {
      pushToast(
        zh()
          ? `本次共 ${scope.total} 条，全文检索结果每次最多导出 ${MAX_EXPORT_KEYS} 条。请缩小筛选范围。`
          : `This export covers ${scope.total} sessions. Full-text exports support up to ${MAX_EXPORT_KEYS}. Narrow the filter.`,
        "warning",
      );
      return;
    }
    const needsRows = action === "chat" || (scope.selectAllMatching && !byFilter);
    setActionBusy(action);
    try {
      const rows = needsRows ? await resolveSessionRows(scope, fetchSessions, isCurrent) : null;
      if (!mounted.current) return;
      if (!isCurrent() || (needsRows && !rows)) {
        scopeUnavailable(scope.total);
        return;
      }
      const keys = byFilter ? [] : rows?.map(keyOf) ?? explicitSessionKeys();
      if (action === "export") {
        setExportScope({
          total: scope.total,
          selectAllMatching: byFilter,
          keys,
          excludedKeys: byFilter ? Array.from(selection.excludedKeys.values()) : [],
          filter: byFilter ? structuredClone(sessionListRequestPayload(0, 500)) : null,
          filterSummary: describeActiveFilters(),
          selection: scope,
          hasZstd: byFilter || hasZstd(keys),
        });
        return;
      }
      if (action === "titles") {
        await triggerGenerateTitles(keys, false, () => void refreshSessionsData());
        return;
      }
      if (keys.length > 1 && !(await checkAIContext(keys, action, isCurrent))) return;
      if (action === "chat") {
        setChatTarget(rows);
      } else if (action === "cards") {
        await handleExtractCards(keys);
      } else {
        const single = keys.length === 1 && (rows ?? state.sessions.list).find((row) => sameSessionKey(row, keys[0]));
        const target = { keys, title: single ? titleLabel(single) : describeSessionScope(scope) };
        if (action === "summary") setSummaryTarget(target);
        else setHandoffTarget(target);
      }
    } finally {
      setActionBusy(null);
    }
  }

  function openExportOne(session: SessionSummary): void {
    setExportScope({
      total: 1,
      selectAllMatching: false,
      keys: [keyOf(session)],
      excludedKeys: [],
      filter: null,
      filterSummary: titleLabel(session),
      hasZstd: hasZstd([session]),
    });
  }

  async function handleExtractCards(keys: SessionKey[]): Promise<void> {
    pushToast(
      zh() ? `正在从 ${keys.length} 条会话提炼经验卡片草稿…` : `Extracting card drafts from ${keys.length} session(s)…`,
      "neutral",
    );
    const cards = await aiCardsExtract(keys, true);
    if (!cards) return;
    state.cards.loaded = false;
    notifyState();
    pushToast(
      zh()
        ? `已提取 ${cards.length} 条待审核草稿，请前往「经验卡片」页审核采纳`
        : `Extracted ${cards.length} draft card(s); review them on the Experience Cards page`,
      "success",
    );
  }

  const loadingInitial = state.sessions.listLoading && !list.length;
  const selectedExportCount = selectionCount(state.sessions.selection, state.sessions.total);
  const hasSelection = state.sessions.selection.selectAllMatching || selectedExportCount > 0;
  const exportCount = hasSelection ? selectedExportCount : state.sessions.total;
  const catalogKnown = state.sessions.catalogLoaded;
  const catalogTotal = catalogKnown ? state.sessions.catalogTotal : state.sessions.total;
  const indexedFiles =
    (state.data?.index?.local_files ?? 0) + (state.data?.index?.remote_files ?? 0);
  const countSummary = state.sessions.filters.includeAux
    ? zh()
      ? `筛选命中 ${numberFormat.format(state.sessions.total)} / ${numberFormat.format(indexedFiles)} 个索引文件（含辅助文件） · ${catalogKnown ? `其中可浏览会话 ${numberFormat.format(catalogTotal)} 条` : "可浏览会话数待统计"}`
      : `Matched ${numberFormat.format(state.sessions.total)} / ${numberFormat.format(indexedFiles)} indexed files (including auxiliary files) · ${catalogKnown ? `${numberFormat.format(catalogTotal)} browsable sessions` : "browsable session count pending"}`
    : zh()
      ? `筛选命中 ${numberFormat.format(state.sessions.total)} / 可浏览会话 ${numberFormat.format(catalogTotal)} 条 · 共 ${numberFormat.format(indexedFiles)} 个已索引文件（含辅助文件）`
      : `Matched ${numberFormat.format(state.sessions.total)} / ${numberFormat.format(catalogTotal)} browsable sessions · ${numberFormat.format(indexedFiles)} indexed files (including auxiliary files)`;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
      <div className="shrink-0 border-b border-border/70 bg-canvas">
        <div className={cn(PAGE_MAX_WIDTH_CLASS, "px-[var(--page-pad)] py-3")} data-sessions-header="">
          <PageHeader
            title={t("navSessions")}
            actions={
              <Hint label={t("tipExportButton")}>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!exportCount || actionBusy !== null || state.sessions.listLoading}
                  onClick={() => void runBatch("export")}
                  className="shrink-0"
                >
                  {actionBusy === "export" ? <Spinner /> : <Download strokeWidth={1.75} />}
                  <span>
                    {hasSelection
                      ? t("exportSelectedButton", { n: numberFormat.format(selectedExportCount) })
                      : t("exportAllButton", { n: numberFormat.format(state.sessions.total) })}
                  </span>
                </Button>
              </Hint>
            }
          />
        </div>
      </div>

      <div className="shrink-0 border-b border-border bg-surface">
        <div className={cn(PAGE_MAX_WIDTH_CLASS, "px-[var(--page-pad)] py-2")} data-sessions-toolbar="">
          <SessionsToolbar
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            tablePrefs={tablePrefs}
            onTablePrefsChange={setTablePrefs}
            onFileSearch={() => setFileSearchOpen(true)}
            onDigests={() => setDigestsOpen(true)}
            onSortChange={applySort}
            actionBusy={actionBusy}
            onAISummarize={() => runBatch("summary")}
            onAIChat={() => runBatch("chat")}
            onAIHandoff={() => runBatch("handoff")}
            onAIGenerateTitles={() => runBatch("titles")}
            onAIExtractCards={() => runBatch("cards")}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <div ref={content} className={cn(PAGE_MAX_WIDTH_CLASS, "h-full px-[var(--page-pad)]")} data-sessions-content="">
          {loadingInitial ? (
            <div className="space-y-2 py-3">
              <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                <Spinner label={t("sessionsIndexing")} />
              </div>
              {Array.from({ length: 10 }).map((_, index) => (
                <div
                  key={index}
                  className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-surface px-3 py-2"
                >
                  <Skeleton className="size-4 shrink-0" />
                  <Skeleton className="h-3.5 w-20 shrink-0" />
                  <Skeleton className="h-3.5 flex-1" />
                  <Skeleton className="h-3 w-28 shrink-0" />
                  <Skeleton className="h-5 w-12 shrink-0" />
                </div>
              ))}
            </div>
          ) : !list.length ? (
            <div className="py-3">
              <EmptyState
                title={t("noMatch")}
                hint={state.sessions.filters.query
                  ? (zh() ? "尝试更换搜索词或放宽筛选条件" : "Try a different search or broaden the filters")
                  : t("filterEmptyHint")}
                action={state.sessions.filters.query ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const { sort, sortDir } = state.sessions.filters;
                      state.sessions.filters = { ...defaultSessionFilters(), sort, sortDir };
                      clearSelection(state.sessions.selection);
                      notifyState();
                      void refreshSessionsData();
                    }}
                  >
                    {zh() ? "清空搜索和筛选" : "Clear search and filters"}
                  </Button>
                ) : null}
              />
            </div>
          ) : viewMode === "table" ? (
            <SessionTableView
              sessions={list}
              currentIndex={currentIndex}
              prefs={tablePrefs}
              onPrefsChange={setTablePrefs}
              sort={state.sessions.filters.sort}
              sortDir={state.sessions.filters.sortDir}
              onSort={(field) => applySort(field)}
              onOpen={openSession}
              onToggleRow={toggleRow}
              onTogglePage={togglePage}
              onExportOne={openExportOne}
              onLocate={(session) => void openPath(session.path, true)}
            />
          ) : (
            <div className="h-full overflow-y-auto">
              <SessionCardView
                sessions={list}
                currentIndex={currentIndex}
                onOpen={openSession}
                onToggleRow={toggleRow}
                onExportOne={openExportOne}
                onLocate={(session) => void openPath(session.path, true)}
              />
            </div>
          )}
        </div>
      </div>

      {list.length ? (
        <footer className="flex min-h-10 shrink-0 items-center justify-center border-t border-border bg-surface">
          <div
            className={cn(
              PAGE_MAX_WIDTH_CLASS,
              "flex min-h-10 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-[var(--page-pad)] py-1.5",
            )}
          >
            <span
              className="text-center text-[11px] text-muted-foreground"
              data-session-count-summary=""
            >
              {countSummary}
            </span>
            {state.sessions.total > state.sessions.loaded ? (
              <Button
                size="sm"
                variant="outline"
                disabled={state.sessions.listLoading}
                onClick={() => void loadMoreSessionsData()}
              >
                {state.sessions.listLoading ? <Spinner /> : <ChevronDown strokeWidth={1.75} />}
                <span>
                  {t("loadMore", {
                    n: numberFormat.format(state.sessions.total - state.sessions.loaded),
                  })}
                </span>
              </Button>
            ) : (
              <div className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ListEnd className="size-3.5" strokeWidth={1.75} />
                <span>{t("listEnd", { n: state.sessions.loaded })}</span>
              </div>
            )}
          </div>
        </footer>
      ) : null}

      <ExportModal
        open={exportScope !== null}
        onOpenChange={(open) => {
          if (!open) setExportScope(null);
        }}
        scope={exportScope}
      />
      <SummaryDialog
        open={summaryTarget !== null}
        onOpenChange={(open) => {
          if (!open) setSummaryTarget(null);
        }}
        keys={summaryTarget?.keys ?? []}
        titleHint={summaryTarget?.title ?? ""}
        onSaved={() => void refreshSessionsData()}
      />
      <HandoffDialog
        open={handoffTarget !== null}
        onOpenChange={(open) => {
          if (!open) setHandoffTarget(null);
        }}
        keys={handoffTarget?.keys ?? []}
        titleHint={handoffTarget?.title ?? ""}
      />
      <ChatDialog
        open={chatTarget !== null}
        onOpenChange={(open) => {
          if (!open) setChatTarget(null);
        }}
        initialSessions={chatTarget ?? []}
        allCandidates={list}
        onJumpToSessionTurn={(key, turnIndex) => openKey(key, turnIndex)}
      />
      <FileSearchDialog
        open={fileSearchOpen}
        onOpenChange={setFileSearchOpen}
        onJump={(key, turnIndex) => openKey(key, turnIndex)}
      />
      <DigestsDialog open={digestsOpen} onOpenChange={setDigestsOpen} />
    </div>
  );
}
