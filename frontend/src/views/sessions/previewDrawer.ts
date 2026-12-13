// Slide-over right preview drawer: shares the transcriptRenderer kernel with
// the standalone preview window. Features dimmed backdrop (click or Esc to
// close), resizable left edge with persisted width, Prompt TOC, Files Touched,
// j/k turn navigation, [/] prev/next session switching, in-page find, live
// auto-follow updates, and one-click popout to the standalone window.
import { attachTooltip, button, copyText, el, emptyState, icon, setButtonLabel, skeleton } from "../../dom";
import { t } from "../../i18n";
import {
  STORAGE_KEYS,
  keyString,
  pushToast,
  readStoredJson,
  sameSessionKey,
  state,
  writeStoredJson,
} from "../../state";
import type { SessionKey, SessionPreview } from "../../types";
import { fetchPreview, openPath } from "../../api";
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
} from "./transcriptRenderer";
import { openExportModal } from "./exportModal";
import { openAIHandoffModal, openAISummaryModal, triggerGenerateTitles } from "./aiModals";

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

export interface OpenDrawerOptions {
  key: SessionKey;
  keys: SessionKey[];
  total: number;
  targetTurn?: number;
  onActiveChanged?: (key: SessionKey) => void;
  onRequestMore?: () => Promise<{ keys: SessionKey[]; total: number }>;
  onPopout?: (key: SessionKey, targetTurn?: number) => void;
  onClosed?: () => void;
}

interface DrawerRefs {
  backdrop: HTMLElement;
  panel: HTMLElement;
  resizer: HTMLElement;
  title: HTMLElement;
  badges: HTMLElement;
  sub: HTMLElement;
  actions: HTMLElement;
  tabs: HTMLElement;
  findBar: HTMLElement;
  findInput: HTMLInputElement;
  findCount: HTMLElement;
  bodyGrid: HTMLElement;
  tocHost: HTMLElement;
  filesHost: HTMLElement;
  scroll: HTMLElement;
  panes: Record<PreviewTab, HTMLElement>;
}

let refs: DrawerRefs | null = null;
let open = false;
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
let loadingMoreTurns = false;
let activeTurnCursor = -1;
let pendingTargetTurn: number | undefined;
let tocInputRef: HTMLInputElement | null = null;

let findQuery = "";
let findMarks: HTMLElement[] = [];
let findIndex = 0;
let findTimer: number | undefined;

let activeCallbacks: Pick<
  OpenDrawerOptions,
  "onActiveChanged" | "onRequestMore" | "onPopout" | "onClosed"
> = {};

let prevBtn: HTMLButtonElement | null = null;
let nextBtn: HTMLButtonElement | null = null;
let posEl: HTMLElement | null = null;
let tocBtn: HTMLButtonElement | null = null;
let filesBtn: HTMLButtonElement | null = null;
let expandBtn: HTMLButtonElement | null = null;
let narrowBtn: HTMLButtonElement | null = null;
let globalListenersBound = false;

function savedDrawerWidth(): number {
  const stored = readStoredJson<{ width?: number }>(STORAGE_KEYS.drawerWidth, {});
  const vw = window.innerWidth || 1280;
  const fallback = Math.round(vw * 0.68);
  const width = typeof stored.width === "number" && stored.width >= 480 ? stored.width : fallback;
  return Math.max(480, Math.min(width, Math.round(vw * 0.94)));
}

function applyDrawerWidth(width: number): void {
  if (!refs) return;
  const vw = window.innerWidth || 1280;
  const clamped = Math.max(480, Math.min(Math.round(width), Math.round(vw * 0.94)));
  refs.panel.style.width = `${clamped}px`;
}

function ensureBuilt(): DrawerRefs {
  if (refs && refs.backdrop.isConnected) return refs;

  const backdrop = el("div", "preview-drawer-backdrop");
  backdrop.hidden = true;
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop && state.prefs.drawer_backdrop_close !== false) {
      closePreviewDrawer();
    }
  });

  const panel = el("section", "preview-drawer");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");

  const resizer = el("div", "preview-drawer-resizer");
  resizer.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    document.body.classList.add("is-resizing-drawer");
    const onMove = (moveEvent: MouseEvent): void => {
      const nextWidth = startWidth + (startX - moveEvent.clientX);
      applyDrawerWidth(nextWidth);
    };
    const onUp = (): void => {
      document.body.classList.remove("is-resizing-drawer");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      writeStoredJson(STORAGE_KEYS.drawerWidth, { width: Math.round(panel.getBoundingClientRect().width) });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  const header = el("header", "preview-drawer-header");
  const headMain = el("div", "preview-win-head-main");
  const titleRow = el("div", "preview-win-title-row");
  const title = el("h2", "preview-drawer-title", t("previewWinLoading"));
  const badges = el("div", "preview-meta-badges");
  titleRow.append(title, badges);
  const sub = el("div", "preview-sub");
  headMain.append(titleRow, sub);
  const actions = el("div", "preview-win-actions");
  header.append(headMain, actions);

  const tabsBar = el("div", "preview-win-tabsbar");
  const tabs = el("div", "tabs");
  const rightMeta = el("div", "preview-drawer-tabmeta");
  rightMeta.append(
    el("span", "preview-shortcuts-hint", t("previewShortcutsHint")),
    (() => {
      const r = el("span", "readonly-ribbon");
      r.append(icon("shield", 12), el("span", "", t("readonlyRibbon")));
      return r;
    })(),
  );
  tabsBar.append(tabs, rightMeta);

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
  const findNext = el("button", "icon-btn");
  findNext.type = "button";
  findNext.append(icon("chevronRight", 13));
  const findClose = el("button", "icon-btn");
  findClose.type = "button";
  findClose.append(icon("x", 13));
  findBar.append(findIcon, findInput, findCount, findPrev, findNext, findClose);

  findInput.addEventListener("input", () => {
    if (findTimer !== undefined) window.clearTimeout(findTimer);
    findTimer = window.setTimeout(() => {
      findQuery = findInput.value;
      applyFind(findQuery, true);
    }, 120);
  });
  findInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      jumpFind(event.shiftKey ? -1 : 1);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
    }
  });
  findPrev.addEventListener("click", () => jumpFind(-1));
  findNext.addEventListener("click", () => jumpFind(1));
  findClose.addEventListener("click", () => closeFind());

  const filesHost = el("div", "preview-files-host");
  filesHost.hidden = true;

  const bodyGrid = el("div", "preview-drawer-body");
  const tocHost = el("div", "preview-toc-host");
  tocHost.hidden = true;

  const scroll = el("div", "preview-drawer-scroll");
  const panes: Record<PreviewTab, HTMLElement> = {
    html: el("div", "transcript-wrap"),
    transcript: el("div", "transcript-wrap"),
    markdown: el("div", "transcript-wrap"),
    raw: el("div", "transcript-wrap"),
    metadata: el("div", "transcript-wrap"),
  };
  panes.transcript.hidden = true;
  panes.markdown.hidden = true;
  panes.raw.hidden = true;
  panes.metadata.hidden = true;
  scroll.append(panes.html, panes.transcript, panes.markdown, panes.raw, panes.metadata);
  bodyGrid.append(tocHost, scroll);

  panel.append(resizer, header, tabsBar, findBar, filesHost, bodyGrid);
  backdrop.append(panel);
  document.body.append(backdrop);

  refs = {
    backdrop,
    panel,
    resizer,
    title,
    badges,
    sub,
    actions,
    tabs,
    findBar,
    findInput,
    findCount,
    bodyGrid,
    tocHost,
    filesHost,
    scroll,
    panes,
  };

  buildActions(actions);
  buildTabs(tabs);
  bindGlobalListeners();
  return refs;
}

function buildActions(host: HTMLElement): void {
  prevBtn = button(t("previewPrev"), () => void step(-1), { small: true, tooltip: t("tipPreviewPrev") });
  nextBtn = button(t("previewNext"), () => void step(1), { small: true, tooltip: t("tipPreviewNext") });
  posEl = el("span", "preview-position", "");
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
  const findBtn = button(t("previewFind"), () => openFind(), {
    small: true,
    ghost: true,
    icon: "search",
    tooltip: `${t("previewFind")} (${t("shortcutFind")})`,
  });
  expandBtn = button(t("previewExpandAll"), () => toggleExpand(), {
    small: true,
    ghost: true,
    tooltip: t("tipExpandAll"),
  });
  narrowBtn = button(t("narrowRead"), () => toggleNarrow(), {
    small: true,
    ghost: true,
    tooltip: t("tipNarrowToggle"),
  });
  const copyBtn = button(
    t("previewCopyMarkdown"),
    async () => {
      if (!preview) return;
      const ok = await copyText(buildSessionMarkdown(preview));
      pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
    },
    { small: true, ghost: true, icon: "copy", tooltip: t("tipCopyMarkdown") },
  );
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
  const exportBtn = button(t("previewExportOne"), () => exportCurrent(), {
    small: true,
    ghost: true,
    icon: "download",
    tooltip: t("tipExportButton"),
  });
  const locateBtn = button(
    t("locateFile"),
    () => {
      if (preview) void openPath(preview.path, true);
    },
    { small: true, ghost: true, icon: "folder", tooltip: t("tipLocateFile") },
  );
  const popoutBtn = button(
    t("previewPopout"),
    () => {
      if (!currentKey) return;
      const key = { ...currentKey };
      const turn = activeTurnCursor >= 0 ? activeTurnCursor : undefined;
      const cb = activeCallbacks.onPopout;
      closePreviewDrawer();
      cb?.(key, turn);
    },
    { small: true, primary: true, icon: "external", tooltip: t("tipPreviewPopout") },
  );
  const closeBtn = el("button", "icon-btn preview-drawer-close");
  closeBtn.type = "button";
  closeBtn.append(icon("x", 15));
  attachTooltip(closeBtn, () => t("previewCloseDrawer"));
  closeBtn.addEventListener("click", () => closePreviewDrawer());

  host.append(
    prevBtn,
    nextBtn,
    posEl,
    tocBtn,
    filesBtn,
    findBtn,
    expandBtn,
    narrowBtn,
    aiSumBtn,
    aiHandoffBtn,
    aiTitleBtn,
    copyBtn,
    exportBtn,
    locateBtn,
    popoutBtn,
    closeBtn,
  );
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

function bindGlobalListeners(): void {
  if (globalListenersBound) return;
  globalListenersBound = true;

  window.addEventListener("keydown", (event) => {
    if (!open || !refs) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (!refs.findBar.hidden) closeFind();
      else closePreviewDrawer();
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
      void step(-1);
    } else if (event.key === "]" || (event.altKey && event.key === "ArrowRight")) {
      event.preventDefault();
      void step(1);
    } else if (event.key === "t" && !mod && !event.altKey) {
      event.preventDefault();
      if (!tocOpen) toggleToc();
      window.requestAnimationFrame(() => tocInputRef?.focus());
    }
  });

  window.addEventListener("sessionatlas:session-updated", (event) => {
    if (!open || !currentKey || state.prefs.auto_follow_preview === false) return;
    const detail = (event as CustomEvent<{ updated_sessions?: SessionKey[] }>).detail;
    const updated = detail?.updated_sessions ?? [];
    if (updated.some((item) => sameSessionKey(item, currentKey))) {
      void reloadActiveSessionSilently();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderChrome(): void {
  if (!refs) return;
  if (expandBtn) setButtonLabel(expandBtn, expandedAll ? t("previewCollapseAll") : t("previewExpandAll"));
  if (narrowBtn) setButtonLabel(narrowBtn, narrow ? t("standardWidth") : t("narrowRead"));
  if (tocBtn) tocBtn.classList.toggle("is-active", tocOpen);
  if (filesBtn) filesBtn.classList.toggle("is-active", filesOpen);
  for (const btn of Array.from(refs.tabs.querySelectorAll<HTMLButtonElement>(".tab-btn"))) {
    const id = btn.dataset.tab as PreviewTab | undefined;
    if (id) btn.textContent = t(TAB_LABEL_KEYS[id]);
    btn.classList.toggle("is-active", btn.dataset.tab === tab);
  }
  renderPosition();
}

function renderPosition(): void {
  if (!posEl) return;
  const total = contextTotal || contextKeys.length;
  posEl.textContent = total > 0 ? t("previewPosition", { i: currentIndex >= 0 ? currentIndex + 1 : 0, n: total }) : "";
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
    refs!.sub.append(el("span", part === preview!.cwd ? "preview-cwd" : "", part));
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
          el(
            "span",
            "preview-turns-count",
            t("turnsLoadedCount", { loaded: preview.turns.length, total: preview.total_turns ?? preview.turns.length }),
          ),
          button(t("loadMoreTurns", { n: remaining }), () => void loadMoreTurns(), { small: true }),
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
          el(
            "span",
            "preview-turns-count",
            t("turnsLoadedCount", { loaded: preview.turns.length, total: preview.total_turns ?? preview.turns.length }),
          ),
          button(t("loadMoreTurns", { n: remaining }), () => void loadMoreTurns(), { small: true }),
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
/* Turn navigation (j / k & TOC / Files jump)                          */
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
  // Load up to the target turn on demand.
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
/* Loading + live reload                                               */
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
  activeCallbacks.onActiveChanged?.(key);
  renderAll();
}

async function reloadActiveSessionSilently(): Promise<void> {
  if (!currentKey || !preview || loading) return;
  const prevTotal = preview.total_turns ?? preview.turns.length;
  const scrollTop = refs?.scroll.scrollTop ?? 0;
  const outcome = await fetchPreview(currentKey, {
    offsetTurn: 0,
    limit: Math.max(preview.turns.length + 30, 120),
  });
  if (outcome.status === "applied" && outcome.preview) {
    const nextTotal = outcome.preview.total_turns ?? outcome.preview.turns.length;
    preview = outcome.preview;
    renderAll();
    if (refs) refs.scroll.scrollTop = scrollTop;
    if (nextTotal > prevTotal) {
      pushToast(t("previewUpdatedNotice"), "neutral");
    }
  }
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

async function step(delta: 1 | -1): Promise<void> {
  const next = currentIndex + delta;
  if (next < 0) return;
  if (next >= contextKeys.length) {
    if (contextKeys.length < contextTotal && activeCallbacks.onRequestMore) {
      const more = await activeCallbacks.onRequestMore();
      contextKeys = more.keys.map((k) => ({ ...k }));
      contextTotal = more.total;
      if (next >= contextKeys.length) return;
    } else {
      return;
    }
  }
  currentIndex = next;
  await loadKey(contextKeys[next]);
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

/* ------------------------------------------------------------------ */
/* Pure-DOM in-page find                                               */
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
    mark.replaceWith(document.createTextNode(mark.textContent ?? ""));
  }
  root.normalize();
}

function highlightTextNode(node: Text, needle: string): void {
  const original = node.nodeValue ?? "";
  const haystack = original.toLowerCase();
  const lower = needle.toLowerCase();
  const positions: number[] = [];
  let idx = haystack.indexOf(lower);
  while (idx >= 0) {
    positions.push(idx);
    idx = haystack.indexOf(lower, idx + lower.length);
  }
  if (!positions.length) return;
  for (let i = positions.length - 1; i >= 0; i--) {
    const start = positions[i];
    const matchNode = start > 0 ? node.splitText(start) : node;
    const matchLength = Math.min(needle.length, (matchNode.nodeValue ?? "").length);
    if ((matchNode.nodeValue ?? "").length > matchLength) matchNode.splitText(matchLength);
    matchNode.replaceWith(el("mark", "preview-find-mark", matchNode.nodeValue ?? ""));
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
      if (!(node.nodeValue ?? "").trim()) return NodeFilter.FILTER_REJECT;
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
  const q = refs.findInput.value;
  if (!q.trim()) return;
  if (!findMarks.length) {
    applyFind(q, true);
    return;
  }
  findIndex = (findIndex + delta + findMarks.length) % findMarks.length;
  focusMark(findIndex);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export function isPreviewDrawerOpen(): boolean {
  return open;
}

export function openPreviewDrawer(options: OpenDrawerOptions): void {
  const r = ensureBuilt();
  activeCallbacks = {
    onActiveChanged: options.onActiveChanged,
    onRequestMore: options.onRequestMore,
    onPopout: options.onPopout,
    onClosed: options.onClosed,
  };
  contextKeys = options.keys.length ? options.keys.map((k) => ({ ...k })) : [{ ...options.key }];
  contextTotal = Math.max(options.total, contextKeys.length);
  const idx = contextKeys.findIndex((k) => sameSessionKey(k, options.key));
  if (idx >= 0) {
    currentIndex = idx;
  } else {
    contextKeys.unshift({ ...options.key });
    currentIndex = 0;
  }
  applyDrawerWidth(savedDrawerWidth());
  tab = DEFAULT_TAB;
  r.backdrop.hidden = false;
  open = true;
  window.requestAnimationFrame(() => r.backdrop.classList.add("is-open"));
  void loadKey(options.key, options.targetTurn);
}

export function closePreviewDrawer(): void {
  if (!open || !refs) return;
  open = false;
  closeFind();
  refs.backdrop.classList.remove("is-open");
  const backdrop = refs.backdrop;
  window.setTimeout(() => {
    if (!open) backdrop.hidden = true;
  }, 180);
  const closedCb = activeCallbacks.onClosed;
  currentKey = null;
  preview = null;
  closedCb?.();
}

export function syncDrawerContext(keys: SessionKey[], total: number): void {
  if (!open) return;
  contextKeys = keys.map((k) => ({ ...k }));
  contextTotal = Math.max(total, contextKeys.length);
  if (currentKey) {
    const idx = contextKeys.findIndex((k) => keyString(k) === keyString(currentKey!));
    if (idx >= 0) currentIndex = idx;
  }
  renderPosition();
}
