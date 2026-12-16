import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, ListEnd } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { PAGE_MAX_WIDTH_CLASS, PageHeader } from "@/components/page";
import { ChatDialog, HandoffDialog, SummaryDialog, triggerGenerateTitles } from "@/components/sessions/AIModals";
import { ExportModal, type ExportScope } from "@/components/sessions/ExportModal";
import { DigestsDialog, FileSearchDialog } from "@/components/sessions/InsightsModals";
import { SessionCardView } from "@/components/sessions/SessionCardView";
import { SessionTableView } from "@/components/sessions/SessionTableView";
import { SessionsToolbar } from "@/components/sessions/SessionsToolbar";
import { aiCardsExtract } from "@/aiApi";
import { openPath, sessionListRequestPayload } from "@/api";
import { language, t } from "@/i18n";
import { numberFormat } from "@/lib/format";
import { openSessionPreview, openStandalonePreview } from "@/lib/previewActions";
import { openPreviewDrawerRequest } from "@/lib/previewController";
import { defaultSortDir, loadMoreSessionsData, refreshSessionsData } from "@/lib/sessionData";
import { describeActiveFilters, hasZstd } from "@/lib/sessionFilters";
import { readTablePrefs, saveTablePrefs } from "@/lib/sessionTable";
import { titleLabel } from "@/lib/sessionDisplay";
import { useAppState } from "@/lib/store";
import {
  clearSelection,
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

function selectedSummary(keys: SessionKey[]): string {
  if (keys.length === 1) {
    const match = state.sessions.list.find((session) => sameSessionKey(session, keys[0]));
    return match ? titleLabel(match) : keys[0].relative_path;
  }
  return zh() ? `${keys.length} 条已选会话` : `${keys.length} selected sessions`;
}

export function SessionsPage() {
  useAppState();
  const [viewMode, setViewModeState] = useState<ViewMode>(() => readViewMode());
  const [tablePrefs, setTablePrefsState] = useState<TableColPrefs>(() => readTablePrefs());
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScope | null>(null);
  const [summaryTarget, setSummaryTarget] = useState<AIDialogTarget | null>(null);
  const [handoffTarget, setHandoffTarget] = useState<AIDialogTarget | null>(null);
  const [chatTarget, setChatTarget] = useState<SessionSummary[] | null>(null);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [digestsOpen, setDigestsOpen] = useState(false);
  const updateTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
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

  function currentExportScope(): ExportScope {
    const selection = state.sessions.selection;
    const total = state.sessions.total;
    const selected = selection.selectAllMatching
      ? Math.max(0, total - selection.excludedKeys.size)
      : selection.selectedKeys.size;
    const filterSummary = describeActiveFilters();
    if (selection.selectAllMatching) {
      return {
        total: selected,
        selectAllMatching: true,
        keys: [],
        excludedKeys: Array.from(selection.excludedKeys.values()),
        filter: sessionListRequestPayload(0, 500),
        filterSummary,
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
        filterSummary,
        hasZstd: hasZstd(state.sessions.list),
      };
    }
    return {
      total,
      selectAllMatching: true,
      keys: [],
      excludedKeys: [],
      filter: sessionListRequestPayload(0, 500),
      filterSummary,
      hasZstd: true,
    };
  }

  function openExport(): void {
    const scope = currentExportScope();
    if (scope.total <= 0) {
      pushToast(t("exportNoSelection"), "warning");
      return;
    }
    setExportScope(scope);
    setExportOpen(true);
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
    setExportOpen(true);
  }

  function picked(): SessionSummary[] {
    return state.sessions.list.filter((session) => isRowSelected(state.sessions.selection, session));
  }

  function handleSummary(): void {
    const sessions = picked();
    if (!sessions.length) return;
    const keys = sessions.map(keyOf);
    setSummaryTarget({ keys, title: selectedSummary(keys) });
  }

  function handleHandoff(): void {
    const sessions = picked();
    if (!sessions.length) return;
    const keys = sessions.map(keyOf);
    setHandoffTarget({ keys, title: selectedSummary(keys) });
  }

  function handleChat(): void {
    const sessions = picked();
    if (!sessions.length) return;
    setChatTarget(sessions);
  }

  async function handleGenerateTitles(): Promise<void> {
    const sessions = picked();
    if (!sessions.length) return;
    await triggerGenerateTitles(sessions.map(keyOf), false, () => void refreshSessionsData());
  }

  async function handleExtractCards(): Promise<void> {
    const sessions = picked();
    if (!sessions.length) return;
    pushToast(
      zh() ? "正在从所选对话提炼经验卡片草稿…" : "Extracting experience card drafts…",
      "neutral",
    );
    const cards = await aiCardsExtract(sessions.map(keyOf), true);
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

  const list = state.sessions.list;
  const loadingInitial = state.sessions.listLoading && !list.length;
  const selectedExportCount = selectionCount(state.sessions.selection, state.sessions.total);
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
            description={t("sessionsPageSub")}
            actions={
              <Hint label={t("tipExportButton")}>
                <Button
                  variant="default"
                  size="sm"
                  disabled={state.sessions.total <= 0}
                  onClick={openExport}
                  className="shrink-0"
                >
                  <Download strokeWidth={1.75} />
                  <span>
                    {selectedExportCount > 0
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
            onAISummarize={handleSummary}
            onAIChat={handleChat}
            onAIHandoff={handleHandoff}
            onAIGenerateTitles={handleGenerateTitles}
            onAIExtractCards={handleExtractCards}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <div className={cn(PAGE_MAX_WIDTH_CLASS, "h-full px-[var(--page-pad)]")} data-sessions-content="">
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
                hint={t("filterEmptyHint")}
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      state.sessions.filters = {
                        ...state.sessions.filters,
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
                        query: "",
                      };
                      clearSelection(state.sessions.selection);
                      notifyState();
                      void refreshSessionsData();
                    }}
                  >
                    {t("filterClearAll")}
                  </Button>
                }
              />
            </div>
          ) : viewMode === "table" ? (
            <SessionTableView
              sessions={list}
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
        open={exportOpen}
        onOpenChange={(open) => {
          setExportOpen(open);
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
