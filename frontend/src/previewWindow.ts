// Standalone `session-preview` window: single reused native window that loads
// the session pushed by the main window, sharing the transcriptRenderer kernel
// with the slide-over drawer (Prompt TOC, Files Touched, Diff view, j/k turns,
// [/] prev/next session, in-page find, and live theme/language sync).
import "./styles/preview-window.css";
import { attachTooltip, button, copyText, el, emptyState, icon, setButtonLabel, skeleton } from "./dom";
import { t } from "./i18n";
import {
  STORAGE_KEYS,
  applyPreferences,
  hydrateCachedPreferences,
  pushToast,
  readStoredJson,
  sameSessionKey,
  writeStoredJson,
} from "./state";
import type { Preferences, SessionKey, SessionPreview } from "./types";
import {
  emitPreviewActiveChanged,
  emitPreviewClosed,
  emitPreviewRequestMore,
  fetchPreview,
  getPendingPreview,
  inDesktop,
  onPreviewContextUpdated,
  onPreviewLoad,
  onPreviewPreferences,
  openPath,
  perform,
  sendPreviewContext,
  type OpenPreviewWindowPayload,
} from "./api";
import {
  appendPreviewPage,
  buildSessionMarkdown,
  materializePreview,
  revealTurnAncestors,
  previewMetaBadges,
  previewOriginalTitle,
  previewTitle,
  renderFilesTouched,
  renderHtmlViewPane,
  renderMarkdownPane,
  renderMetadataPane,
  renderPromptTOC,
  renderRawPane,
  renderTranscriptPane,
  toggleAllBlocks,
} from "./views/sessions/transcriptRenderer";
import { openExportModal } from "./views/sessions/exportModal";
import { openAIHandoffModal, openAISummaryModal, triggerGenerateTitles } from "./views/sessions/aiModals";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";

type PreviewTab = "html" | "transcript" | "markdown" | "raw" | "metadata";

const DEFAULT_TAB: PreviewTab = "html";
const TAB_LABEL_KEYS: Record<PreviewTab, string> = {
  html: "tabHtml",
  transcript: "tabTranscript",
  markdown: "tabMarkdown",
  raw: "tabRaw",
  metadata: "tabMetadata",
};
const TAB_TIP_KEYS: Record<PreviewTab, string> = {
  html: "tipTabHtml",
  transcript: "tipTabTranscript",
  markdown: "tipTabMarkdown",
  raw: "tipTabRaw",
  metadata: "tipTabMetadata",
};
function isTurnTab(value: PreviewTab): boolean {
  return value === "html" || value === "transcript";
}

interface PreviewWindowRefs {
  title: HTMLElement;
  badges: HTMLElement;
  sub: HTMLElement;
  actions: HTMLElement;
  tabs: HTMLElement;
  ribbon: HTMLElement;
  findBar: HTMLElement;
  findInput: HTMLInputElement;
  findCount: HTMLElement;
  findPrev: HTMLButtonElement;
  findNext: HTMLButtonElement;
  findClose: HTMLButtonElement;
  filesHost: HTMLElement;
  tocHost: HTMLElement;
  scroll: HTMLElement;
  panes: Record<PreviewTab, HTMLElement>;
}

let refs: PreviewWindowRefs | null = null;
let prevBtn: HTMLButtonElement | null = null;
let nextBtn: HTMLButtonElement | null = null;
let positionEl: HTMLElement | null = null;
let tocBtn: HTMLButtonElement | null = null;
let filesBtn: HTMLButtonElement | null = null;
let expandBtn: HTMLButtonElement | null = null;
let narrowBtn: HTMLButtonElement | null = null;
let copyBtn: HTMLButtonElement | null = null;
let exportBtn: HTMLButtonElement | null = null;
let locateBtn: HTMLButtonElement | null = null;
let findBtn: HTMLButtonElement | null = null;

let contextKeys: SessionKey[] = [];
let contextTotal = 0;
let currentIndex = -1;
let currentKey: SessionKey | null = null;
let preview: SessionPreview | null = null;
let loading = false;
let loadError: string | null = null;
let tab: PreviewTab = DEFAULT_TAB;
let markdownMode: "rendered" | "source" = "rendered";
let narrow = false;
let expandedAll = false;
let tocOpen = false;
let filesOpen = false;
let activeTurnCursor = -1;
let tocInputRef: HTMLInputElement | null = null;
let pendingStep: 1 | -1 | 0 = 0;
let pendingTargetTurn: number | undefined;
let loadingMoreTurns = false;
let findQuery = "";
let findMarks: HTMLElement[] = [];
let findIndex = 0;
let findTimer: number | undefined;
let resizeTimer: number | undefined;

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

function keyFromPayload(payload: OpenPreviewWindowPayload): SessionKey {
  return {
    device_id: payload.device_id,
    source_id: payload.source_id,
    relative_path: payload.relative_path,
  };
}

function buildShell(): void {
  const shell = el("div", "preview-win-shell");
  const header = el("header", "preview-win-header");
  const headMain = el("div", "preview-win-head-main");
  const titleRow = el("div", "preview-win-title-row");
  const title = el("h1", "preview-win-title", t("previewWinLoading"));
  title.id = "preview-win-title";
  const badges = el("div", "preview-meta-badges");
  titleRow.append(title, badges);
  const sub = el("div", "preview-sub");
  headMain.append(titleRow, sub);
  const actions = el("div", "preview-win-actions");
  header.append(headMain, actions);

  const tabsBar = el("div", "preview-win-tabsbar");
  const tabs = el("div", "tabs");
  const ribbon = el("span", "readonly-ribbon");
  ribbon.append(icon("shield", 13), el("span", "", t("readonlyRibbonWin")));
  tabsBar.append(tabs, ribbon);

  const findBar = el("div", "preview-findbar");
  findBar.hidden = true;
  const findIcon = el("span", "find-icon");
  findIcon.append(icon("search", 13));
  const findInput = el("input", "input preview-find-input");
  findInput.type = "search";
  findInput.placeholder = t("previewFindPlaceholder");
  const findCount = el("span", "preview-find-count", "");
  const findPrev = el("button", "icon-btn");
  findPrev.type = "button";
  findPrev.append(icon("chevronLeft", 13));
  attachTooltip(findPrev, () => t("previewFindPrev"));
  const findNext = el("button", "icon-btn");
  findNext.type = "button";
  findNext.append(icon("chevronRight", 13));
  attachTooltip(findNext, () => t("previewFindNext"));
  const findClose = el("button", "icon-btn");
  findClose.type = "button";
  findClose.append(icon("x", 13));
  attachTooltip(findClose, () => t("previewFindClose"));
  findBar.append(findIcon, findInput, findCount, findPrev, findNext, findClose);

  const filesHost = el("div", "preview-files-host");
  filesHost.hidden = true;

  const bodyGrid = el("div", "preview-drawer-body");
  const tocHost = el("div", "preview-toc-host");
  tocHost.hidden = true;

  const scroll = el("div", "preview-win-scroll");
  const panes: Record<PreviewTab, HTMLElement> = {
    html: el("div", "transcript-wrap"),
    transcript: el("div", "transcript-wrap"),
    markdown: el("div", "transcript-wrap"),
    raw: el("div", "transcript-wrap"),
    metadata: el("div", "transcript-wrap"),
  };
  panes.html.id = "preview-html";
  panes.transcript.id = "preview-transcript";
  panes.markdown.id = "preview-markdown";
  panes.raw.id = "preview-raw";
  panes.metadata.id = "preview-metadata";
  panes.transcript.hidden = true;
  panes.markdown.hidden = true;
  panes.raw.hidden = true;
  panes.metadata.hidden = true;
  scroll.append(panes.html, panes.transcript, panes.markdown, panes.raw, panes.metadata);
  bodyGrid.append(tocHost, scroll);

  shell.append(header, tabsBar, findBar, filesHost, bodyGrid);
  document.body.append(shell);

  refs = {
    title,
    badges,
    sub,
    actions,
    tabs,
    ribbon,
    findBar,
    findInput,
    findCount,
    findPrev,
    findNext,
    findClose,
    filesHost,
    tocHost,
    scroll,
    panes,
  };
  buildActions(actions);
  buildTabs(tabs);
  bindFindBar();
}

function buildActions(host: HTMLElement): void {
  prevBtn = button(t("previewPrev"), () => step(-1), { small: true, tooltip: t("tipPreviewPrev") });
  nextBtn = button(t("previewNext"), () => step(1), { small: true, tooltip: t("tipPreviewNext") });
  positionEl = el("span", "preview-position", "");
  tocBtn = button(t("previewTocToggle"), () => toggleToc(), {
    small: true,
    ghost: true,
    icon: "list",
    tooltip: t("tipPreviewToc"),
  });
  filesBtn = button(t("previewFilesToggle"), () => toggleFiles(), {
    small: true,
    ghost: true,
    icon: "file",
    tooltip: t("tipPreviewFiles"),
  });
  findBtn = button(t("previewFind"), () => openFind(), {
    small: true,
    ghost: true,
    icon: "search",
    tooltip: `${t("previewFind")} (${t("shortcutFind")})`,
  });
  expandBtn = button(t("previewExpandAll"), () => toggleExpand(), {
    small: true,
    tooltip: t("tipExpandAll"),
  });
  narrowBtn = button(t("narrowRead"), () => toggleNarrow(), {
    small: true,
    tooltip: t("tipNarrowToggle"),
  });
  copyBtn = button(t("previewCopyMarkdown"), async () => {
    if (!preview) return;
    const ok = await copyText(buildSessionMarkdown(preview));
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }, { small: true, tooltip: t("tipCopyMarkdown"), icon: "copy" });
  const zh = document.documentElement.lang !== "en";
  const aiSumBtn = button(zh ? "AI 总结" : "Summary", () => {
    if (currentKey && preview) openAISummaryModal([{ ...currentKey }], previewTitle(preview));
  }, { small: true, ghost: true });
  const aiHandoffBtn = button(zh ? "接力" : "Handoff", () => {
    if (currentKey && preview) openAIHandoffModal([{ ...currentKey }], previewTitle(preview));
  }, { small: true, ghost: true });
  const aiTitleBtn = button(zh ? "短标题" : "Title", () => {
    if (currentKey) {
      void triggerGenerateTitles([{ ...currentKey }], true, () => {
        if (currentKey) void loadKey(currentKey);
      });
    }
  }, { small: true, ghost: true });
  exportBtn = button(t("previewExportOne"), () => exportCurrent(), {
    small: true,
    primary: true,
    icon: "download",
    tooltip: t("tipExportButton"),
  });
  locateBtn = button(t("locateFile"), () => {
    if (preview) void openPath(preview.path, true);
  }, { small: true, ghost: true, tooltip: t("tipLocateFile"), icon: "external" });
  host.append(prevBtn, nextBtn, positionEl, tocBtn, filesBtn, findBtn, expandBtn, narrowBtn, aiSumBtn, aiHandoffBtn, aiTitleBtn, copyBtn, exportBtn, locateBtn);
}

function buildTabs(host: HTMLElement): void {
  const defs: PreviewTab[] = ["html", "transcript", "markdown", "raw", "metadata"];
  for (const id of defs) {
    const btn = el("button", "tab-btn", t(TAB_LABEL_KEYS[id]));
    btn.type = "button";
    btn.dataset.tab = id;
    attachTooltip(btn, () => t(TAB_TIP_KEYS[id]));
    btn.addEventListener("click", () => switchTab(id));
    host.append(btn);
  }
}

function bindFindBar(): void {
  if (!refs) return;
  refs.findInput.addEventListener("input", () => {
    if (findTimer !== undefined) window.clearTimeout(findTimer);
    findTimer = window.setTimeout(() => {
      findQuery = refs?.findInput.value ?? "";
      applyFind(findQuery, true);
    }, 120);
  });
  refs.findInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      jumpFind(event.shiftKey ? -1 : 1);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeFind();
    }
  });
  refs.findPrev.addEventListener("click", () => jumpFind(-1));
  refs.findNext.addEventListener("click", () => jumpFind(1));
  refs.findClose.addEventListener("click", () => closeFind());
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderChrome(): void {
  if (!refs) return;
  if (prevBtn) setButtonLabel(prevBtn, t("previewPrev"));
  if (nextBtn) setButtonLabel(nextBtn, t("previewNext"));
  if (tocBtn) {
    setButtonLabel(tocBtn, t("previewTocToggle"));
    tocBtn.classList.toggle("is-active", tocOpen);
  }
  if (filesBtn) {
    setButtonLabel(filesBtn, t("previewFilesToggle"));
    filesBtn.classList.toggle("is-active", filesOpen);
  }
  if (findBtn) setButtonLabel(findBtn, t("previewFind"));
  if (expandBtn) setButtonLabel(expandBtn, expandedAll ? t("previewCollapseAll") : t("previewExpandAll"));
  if (narrowBtn) setButtonLabel(narrowBtn, narrow ? t("standardWidth") : t("narrowRead"));
  if (copyBtn) setButtonLabel(copyBtn, t("previewCopyMarkdown"));
  if (exportBtn) setButtonLabel(exportBtn, t("previewExportOne"));
  if (locateBtn) setButtonLabel(locateBtn, t("locateFile"));
  for (const btn of Array.from(refs.tabs.querySelectorAll<HTMLButtonElement>(".tab-btn"))) {
    const id = btn.dataset.tab as PreviewTab | undefined;
    if (id) btn.textContent = t(TAB_LABEL_KEYS[id]);
  }
  refs.ribbon.lastElementChild!.textContent = t("readonlyRibbonWin");
  refs.findInput.placeholder = t("previewFindPlaceholder");
  renderPosition();
  for (const btn of Array.from(refs.tabs.querySelectorAll<HTMLButtonElement>(".tab-btn"))) {
    btn.classList.toggle("is-active", btn.dataset.tab === tab);
  }
}

function renderPosition(): void {
  if (!positionEl) return;
  const total = contextTotal || contextKeys.length;
  positionEl.textContent = total > 0 ? t("previewPosition", { i: currentIndex >= 0 ? currentIndex + 1 : 0, n: total }) : "";
  if (prevBtn) prevBtn.disabled = currentIndex <= 0 || loading;
  if (nextBtn) nextBtn.disabled = loading || (currentIndex + 1 >= contextKeys.length && contextKeys.length >= contextTotal);
}

function renderHeader(): void {
  if (!refs) return;
  if (loading) {
    refs.title.textContent = t("previewWinLoading");
    refs.badges.replaceChildren();
    refs.sub.replaceChildren();
    return;
  }
  if (loadError || !preview) {
    refs.title.textContent = loadError ? t("previewErrorTitle") : t("previewWinEmpty");
    refs.badges.replaceChildren();
    refs.sub.replaceChildren();
    return;
  }
  const display = previewTitle(preview);
  const orig = previewOriginalTitle(preview);
  refs.title.textContent = display;
  if (preview.ai_title && display !== orig) {
    attachTooltip(refs.title, () => `${t("originalTitlePrefix")}${orig}`);
  }
  const { badges, sub } = previewMetaBadges(preview);
  refs.badges.replaceChildren(...badges);
  refs.sub.replaceChildren();
  sub.forEach((part, index) => {
    if (index > 0) refs!.sub.append(el("span", "preview-dot", "·"));
    const span = el("span", part === preview!.cwd ? "preview-cwd" : "", part);
    refs!.sub.append(span);
  });
}

function renderSidePanels(): void {
  if (!refs) return;
  refs.tocHost.hidden = !tocOpen || !preview || !isTurnTab(tab);
  refs.filesHost.hidden = !filesOpen || !preview;
  tocInputRef = null;
  if (!preview) {
    refs.tocHost.replaceChildren();
    refs.filesHost.replaceChildren();
    return;
  }
  if (tocOpen && isTurnTab(tab)) {
    const { root, input } = renderPromptTOC(preview, (turnIndex) => {
      void jumpToTurn(turnIndex);
    });
    tocInputRef = input;
    refs.tocHost.replaceChildren(root);
  }
  if (filesOpen) {
    refs.filesHost.replaceChildren(
      renderFilesTouched(preview, (turnIndex) => {
        if (!isTurnTab(tab)) switchTab(DEFAULT_TAB);
        void jumpToTurn(turnIndex);
      }),
    );
  }
}

function renderPanes(): void {
  if (!refs) return;
  const panes = refs.panes;
  for (const [id, pane] of Object.entries(panes) as [PreviewTab, HTMLElement][]) {
    pane.hidden = id !== tab;
    pane.classList.toggle("is-narrow", narrow);
  }
  const active = panes[tab];
  if (loading) {
    active.replaceChildren(skeleton(8));
    return;
  }
  if (loadError) {
    active.replaceChildren(emptyState(t("previewErrorTitle"), loadError));
    return;
  }
  if (!preview) {
    active.replaceChildren(emptyState(t("previewWinEmpty"), t("previewWinEmptyHint")));
    return;
  }
  switch (tab) {
    case "html": {
      const view = renderHtmlViewPane(preview);
      if (preview.has_more) {
        const remaining = Math.max(1, (preview.total_turns ?? preview.turns.length) - preview.turns.length);
        const moreBar = el("div", "preview-load-more");
        moreBar.append(
          el("span", "preview-turns-count", t("turnsLoadedCount", { loaded: preview.turns.length, total: preview.total_turns ?? preview.turns.length })),
          button(t("loadMoreTurns", { n: remaining }), () => void loadMoreTurns(), { small: true, primary: false }),
        );
        view.append(moreBar);
      }
      panes.html.replaceChildren(view);
      if (typeof pendingTargetTurn === "number") {
        const target = pendingTargetTurn;
        pendingTargetTurn = undefined;
        scrollToTurnElement(target);
      }
      break;
    }
    case "transcript": {
      const flow = renderTranscriptPane(preview);
      if (preview.has_more) {
        const remaining = Math.max(1, (preview.total_turns ?? preview.turns.length) - preview.turns.length);
        const moreBar = el("div", "preview-load-more");
        moreBar.append(
          el("span", "preview-turns-count", t("turnsLoadedCount", { loaded: preview.turns.length, total: preview.total_turns ?? preview.turns.length })),
          button(t("loadMoreTurns", { n: remaining }), () => void loadMoreTurns(), { small: true, primary: false }),
        );
        flow.append(moreBar);
      }
      panes.transcript.replaceChildren(flow);
      if (typeof pendingTargetTurn === "number") {
        const target = pendingTargetTurn;
        pendingTargetTurn = undefined;
        scrollToTurnElement(target);
      }
      break;
    }
    case "markdown":
      panes.markdown.replaceChildren(
        renderMarkdownPane(preview, markdownMode, (mode) => {
          markdownMode = mode;
          renderPanes();
          if (findQuery) applyFind(findQuery, true);
        }),
      );
      break;
    case "raw":
      panes.raw.replaceChildren(renderRawPane(preview));
      break;
    case "metadata":
      panes.metadata.replaceChildren(renderMetadataPane(preview));
      break;
  }
  if (isTurnTab(tab) && expandedAll) toggleAllBlocks(active, true);
  renderSidePanels();
}

function renderAll(): void {
  renderChrome();
  renderHeader();
  renderPanes();
  if (findQuery && refs && !refs.findBar.hidden) applyFind(findQuery, false);
}

/* ------------------------------------------------------------------ */
/* Turn navigation                                                     */
/* ------------------------------------------------------------------ */

function scrollToTurnElement(turnIndex: number): boolean {
  if (!refs) return false;
  const pane = isTurnTab(tab) ? refs.panes[tab] : refs.panes.transcript;
  const matches = Array.from(pane.querySelectorAll<HTMLElement>(`[data-turn-index="${turnIndex}"]`));
  if (!matches.length) return false;
  // Prefer an element that is already visible (e.g. the message wrapper); if the
  // turn index only exists inside a collapsed execution group, fall back to the
  // grouped step so we can expand its ancestors and reveal it.
  const targetEl = matches.find((el) => !el.closest("details.exec-group")) ?? matches[0];
  for (const prev of pane.querySelectorAll(".is-target-turn")) {
    prev.classList.remove("is-target-turn");
  }
  targetEl.classList.add("is-target-turn");
  activeTurnCursor = turnIndex;
  revealTurnAncestors(targetEl);
  window.requestAnimationFrame(() => targetEl.scrollIntoView({ behavior: "smooth", block: "center" }));
  return true;
}

async function jumpToTurn(turnIndex: number): Promise<void> {
  if (scrollToTurnElement(turnIndex)) return;
  if (!currentKey || !preview || !preview.has_more) return;
  const outcome = await fetchPreview(currentKey, { offsetTurn: 0, limit: Math.max(turnIndex + 40, 150) });
  if (outcome.status === "applied") {
    preview = outcome.preview;
    pendingTargetTurn = turnIndex;
    renderPanes();
  }
}

function stepTurn(delta: 1 | -1): void {
  if (!refs || !isTurnTab(tab)) return;
  const pane = refs.panes[tab];
  // A grouped step can share its turn index with its assistant message wrapper
  // (or with sibling steps), so deduplicate into a sorted unique sequence before
  // moving the cursor — otherwise findIndex() can trap j/k on a repeated index.
  const unique = Array.from(
    new Set(
      Array.from(pane.querySelectorAll<HTMLElement>("[data-turn-index]"))
        .map((el) => Number(el.dataset.turnIndex))
        .filter((n) => !Number.isNaN(n)),
    ),
  ).sort((a, b) => a - b);
  if (!unique.length) return;
  let pos = unique.indexOf(activeTurnCursor);
  if (pos < 0) pos = delta > 0 ? 0 : unique.length - 1;
  else pos = Math.max(0, Math.min(unique.length - 1, pos + delta));
  scrollToTurnElement(unique[pos]);
}

/* ------------------------------------------------------------------ */
/* Loading + prev/next                                                 */
/* ------------------------------------------------------------------ */

async function loadKey(key: SessionKey, targetTurn?: number): Promise<void> {
  currentKey = key;
  expandedAll = false;
  pendingTargetTurn = typeof targetTurn === "number" ? targetTurn : undefined;
  activeTurnCursor = typeof targetTurn === "number" ? targetTurn : -1;
  loading = true;
  loadError = null;
  preview = null;
  renderHeader();
  renderPanes();
  renderPosition();
  clearFindMarks();
  const limit = typeof targetTurn === "number" && targetTurn >= 100 ? targetTurn + 40 : 120;
  const outcome = await fetchPreview(key, { offsetTurn: 0, limit });
  if (outcome.status === "superseded") return;
  loading = false;
  if (outcome.status === "failed") {
    loadError = outcome.error;
    preview = null;
  } else {
    preview = outcome.preview;
    loadError = null;
  }
  emitPreviewActiveChanged(key);
  renderAll();
  void updateWindowTitle();
}

async function loadMoreTurns(): Promise<void> {
  if (!currentKey || !preview || !preview.has_more || loadingMoreTurns) return;
  const previous = preview;
  const key = currentKey;
  const scrollTop = refs?.scroll.scrollTop ?? 0;
  loadingMoreTurns = true;
  refs?.panes[tab].querySelectorAll<HTMLButtonElement>(".preview-load-more button").forEach((btn) => { btn.disabled = true; });
  const outcome = await fetchPreview(key, { offsetTurn: previous.turns.length, limit: 150 });
  loadingMoreTurns = false;
  if (preview !== previous || !sameSessionKey(currentKey, key)) return;
  if (outcome.status === "failed") pushToast(outcome.error, "warning");
  if (outcome.status === "applied") {
    preview = appendPreviewPage(previous, outcome.preview);
    renderAll();
    if (refs) refs.scroll.scrollTop = scrollTop;
  } else {
    refs?.panes[tab].querySelectorAll<HTMLButtonElement>(".preview-load-more button").forEach((btn) => { btn.disabled = false; });
  }
}

async function loadPayload(payload: OpenPreviewWindowPayload): Promise<void> {
  tab = DEFAULT_TAB;
  contextKeys = Array.isArray(payload.keys) ? payload.keys.map((key) => ({ ...key })) : [];
  contextTotal = payload.total || contextKeys.length;
  const key = keyFromPayload(payload);
  const index = contextKeys.findIndex((candidate) => sameSessionKey(candidate, key));
  if (index >= 0) currentIndex = index;
  else {
    contextKeys = [key, ...contextKeys];
    currentIndex = 0;
  }
  if (!contextKeys.length) contextKeys = [key];
  await loadKey(key, payload.target_turn);
}

function step(delta: 1 | -1): void {
  const next = currentIndex + delta;
  if (next < 0) return;
  if (next >= contextKeys.length) {
    if (contextKeys.length < contextTotal) {
      pendingStep = delta;
      emitPreviewRequestMore();
      if (refs) refs.sub.append(el("span", "preview-loading-more", t("previewReloadContext")));
    }
    return;
  }
  currentIndex = next;
  void loadKey(contextKeys[next]);
}

function switchTab(next: PreviewTab): void {
  if (tab === next) return;
  tab = next;
  clearFindMarks();
  renderAll();
}

function toggleToc(): void {
  tocOpen = !tocOpen;
  if (tocOpen && !isTurnTab(tab)) tab = DEFAULT_TAB;
  renderAll();
}

function toggleFiles(): void {
  filesOpen = !filesOpen;
  renderAll();
}

function toggleExpand(): void {
  if (!refs) return;
  expandedAll = !expandedAll;
  const targets = tab === "html" ? [refs.panes.html] : tab === "transcript" ? [refs.panes.transcript] : [refs.panes.html, refs.panes.transcript];
  for (const target of targets) toggleAllBlocks(target, expandedAll);
  renderChrome();
}

function toggleNarrow(): void {
  narrow = !narrow;
  renderAll();
}

/* ------------------------------------------------------------------ */
/* In-page find (Ctrl+F)                                               */
/* ------------------------------------------------------------------ */

function activePane(): HTMLElement | null {
  return refs ? refs.panes[tab] : null;
}

function openFind(): void {
  if (!refs) return;
  refs.findBar.hidden = false;
  refs.findInput.focus();
  refs.findInput.select();
  if (findQuery) applyFind(findQuery, true);
}

function closeFind(): void {
  if (!refs) return;
  refs.findBar.hidden = true;
  findQuery = "";
  refs.findInput.value = "";
  refs.findCount.textContent = "";
  clearFindMarks();
}

function clearFindMarks(): void {
  const root = activePane();
  if (!root) return;
  findMarks = [];
  findIndex = 0;
  for (const mark of Array.from(root.querySelectorAll<HTMLElement>("mark.preview-find-mark"))) {
    const text = document.createTextNode(mark.textContent ?? "");
    mark.replaceWith(text);
  }
  root.normalize();
}

function highlightTextNode(node: Text, needle: string): void {
  const original = node.nodeValue ?? "";
  const haystack = original.toLowerCase();
  const lower = needle.toLowerCase();
  const positions: number[] = [];
  let index = haystack.indexOf(lower);
  while (index >= 0) {
    positions.push(index);
    index = haystack.indexOf(lower, index + lower.length);
  }
  if (!positions.length) return;
  for (let i = positions.length - 1; i >= 0; i--) {
    const start = positions[i];
    const matchNode = start > 0 ? node.splitText(start) : node;
    const matchLength = Math.min(needle.length, (matchNode.nodeValue ?? "").length);
    if ((matchNode.nodeValue ?? "").length > matchLength) matchNode.splitText(matchLength);
    const mark = el("mark", "preview-find-mark", matchNode.nodeValue ?? "");
    matchNode.replaceWith(mark);
  }
}

function applyFind(query: string, resetIndex: boolean): void {
  const root = activePane();
  if (!refs || !root) return;
  clearFindMarks();
  const needle = query.trim();
  if (!needle) {
    refs.findCount.textContent = "";
    return;
  }
  materializePreview(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const text = node.nodeValue ?? "";
      if (!text.trim()) return NodeFilter.FILTER_REJECT;
      const parent = (node as Text).parentElement;
      if (!parent || parent.closest("mark.preview-find-mark")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) highlightTextNode(node, needle);
  findMarks = Array.from(root.querySelectorAll<HTMLElement>("mark.preview-find-mark"));
  if (!findMarks.length) {
    refs.findCount.textContent = t("previewFindNone");
    return;
  }
  findIndex = resetIndex ? 0 : Math.min(findIndex, findMarks.length - 1);
  focusMark(findIndex);
}

function focusMark(index: number): void {
  if (!refs || !findMarks.length) return;
  for (const mark of findMarks) mark.classList.remove("is-current");
  const mark = findMarks[index];
  mark.classList.add("is-current");
  let parent = mark.parentElement;
  while (parent) {
    if (parent instanceof HTMLDetailsElement && !parent.open) parent.open = true;
    parent = parent.parentElement;
  }
  mark.scrollIntoView({ behavior: "smooth", block: "center" });
  refs.findCount.textContent = t("previewFindCount", { i: index + 1, n: findMarks.length });
}

function jumpFind(delta: 1 | -1): void {
  if (!refs) return;
  const query = refs.findInput.value;
  if (!query.trim()) return;
  if (!findMarks.length) {
    applyFind(query, true);
    return;
  }
  findIndex = (findIndex + delta + findMarks.length) % findMarks.length;
  focusMark(findIndex);
}

/* ------------------------------------------------------------------ */
/* Export + window chrome                                              */
/* ------------------------------------------------------------------ */

function exportCurrent(): void {
  if (!currentKey || !preview) return;
  const path = preview.relative_path.toLowerCase();
  openExportModal({
    total: 1,
    selectAllMatching: false,
    keys: [{ ...currentKey }],
    excludedKeys: [],
    filter: null,
    filterSummary: previewTitle(preview),
    hasZstd: path.endsWith(".zstd") || path.endsWith(".zst"),
  });
}

async function updateWindowTitle(): Promise<void> {
  if (!inDesktop()) return;
  try {
    const title = preview ? previewTitle(preview) : t("previewWindowTitle");
    await getCurrentWindow().setTitle(`${title} · SessionAtlas`);
  } catch {
    // Title updates are cosmetic.
  }
}

const DEFAULT_BOUNDS = { width: 1080, height: 820 };

async function restoreBounds(): Promise<void> {
  if (!inDesktop()) return;
  const bounds = readStoredJson<{ width: number; height: number }>(STORAGE_KEYS.previewBounds, DEFAULT_BOUNDS);
  const width = Math.max(760, Math.round(bounds.width || DEFAULT_BOUNDS.width));
  const height = Math.max(560, Math.round(bounds.height || DEFAULT_BOUNDS.height));
  try {
    await getCurrentWindow().setSize(new LogicalSize(width, height));
  } catch {
    // Default size still applies.
  }
}

function persistBoundsDebounced(): void {
  if (resizeTimer !== undefined) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(async () => {
    if (!inDesktop()) return;
    try {
      const size = await getCurrentWindow().innerSize();
      const ratio = window.devicePixelRatio || 1;
      writeStoredJson(STORAGE_KEYS.previewBounds, {
        width: Math.max(760, Math.round(size.width / ratio)),
        height: Math.max(560, Math.round(size.height / ratio)),
      });
    } catch {
      // Ignore size read failures.
    }
  }, 400);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

export async function bootPreviewWindow(): Promise<void> {
  document.body.dataset.window = "preview";
  hydrateCachedPreferences();
  document.querySelector(".shell")?.remove();
  buildShell();
  renderChrome();
  renderHeader();
  renderPanes();

  if (!inDesktop()) {
    loadError = "此界面需要在 Tauri 桌面应用中运行。";
    renderAll();
    return;
  }

  void onPreviewLoad((payload) => {
    void loadPayload(payload);
  });
  void onPreviewPreferences((prefs: Preferences) => {
    applyPreferences(prefs);
    renderAll();
  });
  void onPreviewContextUpdated(({ keys, total }) => {
    contextKeys = keys.map((key) => ({ ...key }));
    contextTotal = total || contextKeys.length;
    if (currentKey) {
      const index = contextKeys.findIndex((candidate) => sameSessionKey(candidate, currentKey));
      if (index >= 0) currentIndex = index;
    }
    renderPosition();
    if (pendingStep !== 0) {
      const direction = pendingStep;
      pendingStep = 0;
      step(direction);
    }
  });

  window.addEventListener("beforeunload", () => emitPreviewClosed());
  window.addEventListener("resize", persistBoundsDebounced, { passive: true });
  window.addEventListener("keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
      return;
    }
    if (event.key === "Escape" && refs && !refs.findBar.hidden) {
      event.preventDefault();
      closeFind();
      return;
    }
    const target = event.target as HTMLElement | null;
    const typing =
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);
    if (typing) return;

    if (event.key === "j" && !mod && !event.altKey) {
      event.preventDefault();
      stepTurn(1);
    } else if (event.key === "k" && !mod && !event.altKey) {
      event.preventDefault();
      stepTurn(-1);
    } else if (event.key === "[" || (event.altKey && event.key === "ArrowLeft")) {
      event.preventDefault();
      step(-1);
    } else if (event.key === "]" || (event.altKey && event.key === "ArrowRight")) {
      event.preventDefault();
      step(1);
    } else if (event.key === "t" && !mod && !event.altKey) {
      event.preventDefault();
      if (!tocOpen) toggleToc();
      window.requestAnimationFrame(() => tocInputRef?.focus());
    }
  });

  const pendingPromise = getPendingPreview();
  void restoreBounds();
  void perform("status", true).then((data) => {
    if (data) applyPreferences(data.preferences);
    renderAll();
  });

  const pending = await pendingPromise;
  if (pending) {
    await loadPayload(pending);
  } else {
    loading = false;
    renderAll();
  }
  if (contextKeys.length) sendPreviewContext(contextKeys, contextTotal);
}
