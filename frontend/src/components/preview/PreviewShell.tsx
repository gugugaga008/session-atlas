import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileSearch,
  FileText,
  FolderOpen,
  ListTree,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PencilLine,
  Search,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { AgentBrandMark } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { agentDisplayName } from "@/agents";
import { fetchPreview, openPath } from "@/api";
import { language, t } from "@/i18n";
import { copyText, formatBytes, formatDateTime } from "@/lib/format";
import { type ExportScope, ExportModal } from "@/components/sessions/ExportModal";
import { HandoffDialog, SummaryDialog, triggerGenerateTitles } from "@/components/sessions/AIModals";
import { useAppState } from "@/lib/store";
import {
  pushToast,
  resolvedTheme,
  sameSessionKey,
  state,
} from "@/state";
import type { SessionKey, SessionPreview } from "@/types";
import { cn } from "@/lib/utils";
import {
  appendPreviewPage,
  buildSessionMarkdown,
  materializePreview,
  previewOriginalTitle,
  previewTitle,
  renderFilesTouched,
  renderHtmlViewPane,
  renderMarkdownPane,
  renderMetadataPane,
  renderPromptTOC,
  renderRawPane,
  renderTranscriptPane,
  revealTurnAncestors,
  toggleAllBlocks,
} from "@/views/sessions/transcriptRenderer";

type PreviewTab = "html" | "transcript" | "markdown" | "raw" | "metadata";

export interface PreviewShellRequest {
  key: SessionKey;
  keys: SessionKey[];
  total: number;
  targetTurn?: number;
  loadNonce?: number;
}

interface PreviewShellProps {
  variant: "drawer" | "window";
  request: PreviewShellRequest;
  onActiveChanged?: (key: SessionKey) => void;
  onRequestMore?: () => Promise<{ keys: SessionKey[]; total: number }>;
  onPopout?: (key: SessionKey, turnIndex?: number) => void;
  onClose?: () => void;
  onPreviewChange?: (preview: SessionPreview | null) => void;
}

const TAB_DEFS: { id: PreviewTab; labelKey: string; tipKey: string; icon: typeof BookOpen }[] = [
  { id: "html", labelKey: "tabHtml", tipKey: "tipTabHtml", icon: BookOpen },
  { id: "transcript", labelKey: "tabTranscript", tipKey: "tipTabTranscript", icon: FileText },
  { id: "markdown", labelKey: "tabMarkdown", tipKey: "tipTabMarkdown", icon: FileCode2 },
  { id: "raw", labelKey: "tabRaw", tipKey: "tipTabRaw", icon: FileCode2 },
  { id: "metadata", labelKey: "tabMetadata", tipKey: "tipTabMetadata", icon: ListTree },
];

function zh(): boolean {
  return language() === "zh";
}

function isTurnTab(tab: PreviewTab): boolean {
  return tab === "html" || tab === "transcript";
}

function keyCopy(key: SessionKey): SessionKey {
  return { device_id: key.device_id, source_id: key.source_id, relative_path: key.relative_path };
}

function topDialogIsNested(shell: HTMLElement | null): boolean {
  if (!shell) return false;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  return dialogs.some((dialog) => !dialog.contains(shell));
}

export function PreviewShell({
  variant,
  request,
  onActiveChanged,
  onRequestMore,
  onPopout,
  onClose,
  onPreviewChange,
}: PreviewShellProps) {
  useAppState();
  const [contextKeys, setContextKeys] = useState<SessionKey[]>(() => {
    const normalized = (request.keys.length ? request.keys : [request.key]).map(keyCopy);
    return normalized.some((key) => sameSessionKey(key, request.key))
      ? normalized
      : [keyCopy(request.key), ...normalized];
  });
  const [contextTotal, setContextTotal] = useState(() =>
    Math.max(request.total, request.keys.length || 1),
  );
  const [currentIndex, setCurrentIndex] = useState(() => {
    const keys = request.keys.length ? request.keys : [request.key];
    const index = keys.findIndex((key) => sameSessionKey(key, request.key));
    return index >= 0 ? index : 0;
  });
  const [currentKey, setCurrentKey] = useState<SessionKey>(() => keyCopy(request.key));
  const [preview, setPreview] = useState<SessionPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stepping, setStepping] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<PreviewTab>("html");
  const [markdownMode, setMarkdownMode] = useState<"rendered" | "source">("rendered");
  const [narrow, setNarrow] = useState(false);
  const [expandedAll, setExpandedAll] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [findCount, setFindCount] = useState("");
  const [activeTurnCursor, setActiveTurnCursor] = useState(-1);
  const [copyBusy, setCopyBusy] = useState(false);
  const [titleBusy, setTitleBusy] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScope | null>(null);

  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const tocHostRef = useRef<HTMLDivElement>(null);
  const filesHostRef = useRef<HTMLDivElement>(null);
  const tocInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const findMarksRef = useRef<HTMLElement[]>([]);
  const findIndexRef = useRef(0);
  const findTimerRef = useRef<number | undefined>(undefined);
  const findOpenRef = useRef(false);
  const findTextRef = useRef("");
  const loadSeqRef = useRef(0);
  const restoreScrollRef = useRef<number | null>(null);
  const pendingTargetRef = useRef<number | undefined>(undefined);
  const activeTurnRef = useRef(-1);
  const tabRef = useRef<PreviewTab>("html");
  const previewRef = useRef<SessionPreview | null>(null);
  const currentKeyRef = useRef<SessionKey>(currentKey);
  const contextKeysRef = useRef(contextKeys);
  const contextTotalRef = useRef(contextTotal);
  const currentIndexRef = useRef(currentIndex);
  const onActiveRef = useRef(onActiveChanged);
  const onRequestMoreRef = useRef(onRequestMore);
  const onPopoutRef = useRef(onPopout);
  const onCloseRef = useRef(onClose);
  const onPreviewChangeRef = useRef(onPreviewChange);
  const locale = language();
  const theme = resolvedTheme();

  findOpenRef.current = findOpen;
  findTextRef.current = findText;
  tabRef.current = tab;
  previewRef.current = preview;
  currentKeyRef.current = currentKey;
  contextKeysRef.current = contextKeys;
  contextTotalRef.current = contextTotal;
  currentIndexRef.current = currentIndex;
  onActiveRef.current = onActiveChanged;
  onRequestMoreRef.current = onRequestMore;
  onPopoutRef.current = onPopout;
  onCloseRef.current = onClose;
  onPreviewChangeRef.current = onPreviewChange;

  const requestKeysId = useMemo(
    () => `${request.keys.map((key) => `${key.device_id}|${key.source_id}|${key.relative_path}`).join("¦")}|${request.total}`,
    [request.keys, request.total],
  );
  const requestId = `${request.key.device_id}|${request.key.source_id}|${request.key.relative_path}|${request.loadNonce ?? 0}`;

  useEffect(() => {
    const normalized = (request.keys.length ? request.keys : [request.key]).map(keyCopy);
    if (!normalized.some((key) => sameSessionKey(key, request.key))) normalized.unshift(keyCopy(request.key));
    setContextKeys(normalized);
    setContextTotal(Math.max(request.total, normalized.length));
    const index = normalized.findIndex((key) => sameSessionKey(key, currentKeyRef.current));
    if (index >= 0) setCurrentIndex(index);
  }, [requestKeysId]);

  useEffect(() => {
    const normalized = (request.keys.length ? request.keys : [request.key]).map(keyCopy);
    if (!normalized.some((key) => sameSessionKey(key, request.key))) normalized.unshift(keyCopy(request.key));
    const index = normalized.findIndex((key) => sameSessionKey(key, request.key));
    setContextKeys(normalized);
    setContextTotal(Math.max(request.total, normalized.length));
    setCurrentIndex(index >= 0 ? index : 0);
    setTab("html");
    setExpandedAll(false);
    void loadKey(request.key, request.targetTurn);
  }, [requestId, request.targetTurn]);

  useEffect(
    () => () => {
      loadSeqRef.current += 1;
      if (findTimerRef.current !== undefined) window.clearTimeout(findTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (preview) onPreviewChangeRef.current?.(preview);
    else onPreviewChangeRef.current?.(null);
  }, [preview, locale, theme, state.prefs.prefer_original_title]);

  useEffect(() => {
    const onSessionUpdated = (event: Event) => {
      if (state.prefs.auto_follow_preview === false) return;
      const detail = (event as CustomEvent<{ updated_sessions?: SessionKey[] }>).detail;
      const updated = detail?.updated_sessions ?? [];
      if (!updated.some((key) => sameSessionKey(key, currentKeyRef.current))) return;
      void reloadActiveSessionSilently();
    };
    window.addEventListener("sessionatlas:session-updated", onSessionUpdated);
    return () => window.removeEventListener("sessionatlas:session-updated", onSessionUpdated);
  }, []);

  useEffect(() => {
    const host = paneRef.current;
    if (!host || !preview) return;
    let node: HTMLElement;
    switch (tab) {
      case "html":
        node = renderHtmlViewPane(preview);
        break;
      case "transcript":
        node = renderTranscriptPane(preview);
        break;
      case "markdown":
        node = renderMarkdownPane(preview, markdownMode, (mode) => setMarkdownMode(mode));
        break;
      case "raw":
        node = renderRawPane(preview);
        break;
      case "metadata":
        node = renderMetadataPane(preview);
        break;
    }
    host.replaceChildren(node);
    if (isTurnTab(tab) && expandedAll) toggleAllBlocks(host, true);

    const scroll = scrollRef.current;
    if (scroll && restoreScrollRef.current !== null) {
      scroll.scrollTop = restoreScrollRef.current;
      restoreScrollRef.current = null;
    }

    if (pendingTargetRef.current !== undefined && isTurnTab(tab)) {
      const target = pendingTargetRef.current;
      pendingTargetRef.current = undefined;
      window.requestAnimationFrame(() => {
        scrollToTurnElement(target);
      });
    }

    if (findOpenRef.current && findTextRef.current.trim()) {
      const query = findTextRef.current;
      window.setTimeout(() => applyFind(query, true), 0);
    }
  }, [
    preview,
    tab,
    markdownMode,
    narrow,
    expandedAll,
    locale,
    theme,
    state.prefs.preview_expand_system_prompt,
    state.prefs.preview_expand_thinking,
    state.prefs.preview_expand_tools,
    state.prefs.prefer_original_title,
  ]);

  useEffect(() => {
    const tocHost = tocHostRef.current;
    const filesHost = filesHostRef.current;
    if (!preview) {
      tocHost?.replaceChildren();
      filesHost?.replaceChildren();
      tocInputRef.current = null;
      return;
    }
    if (tocHost) {
      if (tocOpen && isTurnTab(tab)) {
        const { root, input } = renderPromptTOC(preview, (turnIndex) => {
          void jumpToTurn(turnIndex);
        });
        tocInputRef.current = input;
        tocHost.replaceChildren(root);
      } else {
        tocInputRef.current = null;
        tocHost.replaceChildren();
      }
    }
    if (filesHost) {
      if (filesOpen) {
        filesHost.replaceChildren(
          renderFilesTouched(preview, (turnIndex) => {
            void jumpToTurn(turnIndex);
          }),
        );
      } else {
        filesHost.replaceChildren();
      }
    }
  }, [preview, tocOpen, filesOpen, tab, locale]);

  useEffect(() => {
    if (!findOpen) return;
    window.requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
    if (findText.trim()) {
      window.setTimeout(() => applyFind(findText, true), 0);
    }
  }, [findOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (topDialogIsNested(shellRef.current)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        openFind();
        return;
      }
      if (event.key === "Escape") {
        if (findOpenRef.current) {
          event.preventDefault();
          event.stopPropagation();
          closeFind();
          return;
        }
        if (variant === "drawer") {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current?.();
        }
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
        void stepSession(-1);
      } else if (event.key === "]" || (event.altKey && event.key === "ArrowRight")) {
        event.preventDefault();
        void stepSession(1);
      } else if (event.key === "t" && !mod && !event.altKey) {
        event.preventDefault();
        if (tabRef.current !== "html" && tabRef.current !== "transcript") setTab("html");
        setTocOpen(true);
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => tocInputRef.current?.focus());
        });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [variant]);

  async function loadKey(key: SessionKey, targetTurn?: number): Promise<void> {
    const seq = ++loadSeqRef.current;
    setCurrentKey(keyCopy(key));
    setExpandedAll(false);
    setFindCount("");
    findMarksRef.current = [];
    findIndexRef.current = 0;
    setActiveTurnCursor(typeof targetTurn === "number" ? targetTurn : -1);
    activeTurnRef.current = typeof targetTurn === "number" ? targetTurn : -1;
    pendingTargetRef.current = typeof targetTurn === "number" ? targetTurn : undefined;
    setLoading(true);
    setLoadingMore(false);
    setLoadError(null);
    setPreview(null);
    const limit = typeof targetTurn === "number" && targetTurn >= 100 ? targetTurn + 40 : 120;
    const outcome = await fetchPreview(key, { offsetTurn: 0, limit });
    if (seq !== loadSeqRef.current || outcome.status === "superseded") return;
    setLoading(false);
    if (outcome.status === "failed") {
      setPreview(null);
      setLoadError(outcome.error);
    } else {
      setPreview(outcome.preview);
      setLoadError(null);
    }
    onActiveRef.current?.(keyCopy(key));
  }

  async function reloadActiveSessionSilently(): Promise<void> {
    const key = currentKeyRef.current;
    const current = previewRef.current;
    if (!key || !current || loading) return;
    const seq = ++loadSeqRef.current;
    const previousTotal = current.total_turns ?? current.turns.length;
    restoreScrollRef.current = scrollRef.current?.scrollTop ?? 0;
    const outcome = await fetchPreview(key, {
      offsetTurn: 0,
      limit: Math.max(current.turns.length + 30, 120),
    });
    if (seq !== loadSeqRef.current || outcome.status !== "applied") return;
    const nextTotal = outcome.preview.total_turns ?? outcome.preview.turns.length;
    setPreview(outcome.preview);
    if (nextTotal > previousTotal) {
      pushToast(t("previewUpdatedNotice"), "neutral");
    }
  }

  async function loadMoreTurns(): Promise<void> {
    const key = currentKeyRef.current;
    const previous = previewRef.current;
    if (!key || !previous || !previous.has_more || loadingMore) return;
    const seq = loadSeqRef.current;
    restoreScrollRef.current = scrollRef.current?.scrollTop ?? 0;
    setLoadingMore(true);
    const outcome = await fetchPreview(key, { offsetTurn: previous.turns.length, limit: 150 });
    if (!sameSessionKey(currentKeyRef.current, key)) return;
    setLoadingMore(false);
    if (seq !== loadSeqRef.current) return;
    if (outcome.status === "failed") {
      pushToast(outcome.error, "warning");
      return;
    }
    if (outcome.status === "applied") {
      setPreview(appendPreviewPage(previous, outcome.preview));
    }
  }

  function clearFindMarks(): void {
    const root = paneRef.current;
    if (!root) return;
    findMarksRef.current = [];
    findIndexRef.current = 0;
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
    let index = haystack.indexOf(lower);
    while (index >= 0) {
      positions.push(index);
      index = haystack.indexOf(lower, index + lower.length);
    }
    if (!positions.length) return;
    for (let i = positions.length - 1; i >= 0; i -= 1) {
      const start = positions[i];
      const matchNode = start > 0 ? node.splitText(start) : node;
      const matchLength = Math.min(needle.length, (matchNode.nodeValue ?? "").length);
      if ((matchNode.nodeValue ?? "").length > matchLength) matchNode.splitText(matchLength);
      const mark = document.createElement("mark");
      mark.className = "preview-find-mark";
      mark.textContent = matchNode.nodeValue ?? "";
      matchNode.replaceWith(mark);
    }
  }

  function focusMark(index: number): void {
    const marks = findMarksRef.current;
    if (!marks.length) return;
    for (const mark of marks) mark.classList.remove("is-current");
    const mark = marks[index];
    mark.classList.add("is-current");
    let parent = mark.parentElement;
    while (parent) {
      if (parent instanceof HTMLDetailsElement && !parent.open) parent.open = true;
      parent = parent.parentElement;
    }
    mark.scrollIntoView({ behavior: "smooth", block: "center" });
    setFindCount(t("previewFindCount", { i: index + 1, n: marks.length }));
  }

  function applyFind(query: string, resetIndex: boolean): void {
    const root = paneRef.current;
    if (!root) return;
    clearFindMarks();
    const needle = query.trim();
    if (!needle) {
      setFindCount("");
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
    const marks = Array.from(root.querySelectorAll<HTMLElement>("mark.preview-find-mark"));
    findMarksRef.current = marks;
    if (!marks.length) {
      setFindCount(t("previewFindNone"));
      return;
    }
    const index = resetIndex ? 0 : Math.min(findIndexRef.current, marks.length - 1);
    findIndexRef.current = index;
    focusMark(index);
  }

  function openFind(): void {
    setFindOpen(true);
  }

  function closeFind(): void {
    if (findTimerRef.current !== undefined) window.clearTimeout(findTimerRef.current);
    setFindOpen(false);
    setFindText("");
    setFindCount("");
    clearFindMarks();
  }

  function jumpFind(delta: 1 | -1): void {
    const query = findTextRef.current;
    if (!query.trim()) return;
    const marks = findMarksRef.current;
    if (!marks.length) {
      applyFind(query, true);
      return;
    }
    const index = (findIndexRef.current + delta + marks.length) % marks.length;
    findIndexRef.current = index;
    focusMark(index);
  }

  function scrollToTurnElement(turnIndex: number): boolean {
    const pane = paneRef.current;
    if (!pane) return false;
    const matches = Array.from(pane.querySelectorAll<HTMLElement>(`[data-turn-index="${turnIndex}"]`));
    if (!matches.length) return false;
    const target = matches.find((element) => !element.closest("details.exec-group")) ?? matches[0];
    for (const previous of pane.querySelectorAll(".is-target-turn")) {
      previous.classList.remove("is-target-turn");
    }
    target.classList.add("is-target-turn");
    activeTurnRef.current = turnIndex;
    setActiveTurnCursor(turnIndex);
    revealTurnAncestors(target);
    window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "center" }));
    return true;
  }

  async function jumpToTurn(turnIndex: number): Promise<void> {
    if (!isTurnTab(tabRef.current)) {
      pendingTargetRef.current = turnIndex;
      setTab("html");
      return;
    }
    if (scrollToTurnElement(turnIndex)) return;
    const key = currentKeyRef.current;
    const current = previewRef.current;
    if (!key || !current?.has_more) return;
    const seq = ++loadSeqRef.current;
    setLoadingMore(true);
    const outcome = await fetchPreview(key, {
      offsetTurn: 0,
      limit: Math.max(turnIndex + 40, 150),
    });
    if (seq !== loadSeqRef.current) return;
    setLoadingMore(false);
    if (outcome.status === "applied") {
      pendingTargetRef.current = turnIndex;
      setPreview(outcome.preview);
    }
  }

  function stepTurn(delta: 1 | -1): void {
    if (!isTurnTab(tabRef.current)) return;
    const pane = paneRef.current;
    if (!pane) return;
    const unique = Array.from(
      new Set(
        Array.from(pane.querySelectorAll<HTMLElement>("[data-turn-index]"))
          .map((element) => Number(element.dataset.turnIndex))
          .filter((value) => !Number.isNaN(value)),
      ),
    ).sort((left, right) => left - right);
    if (!unique.length) return;
    let position = unique.indexOf(activeTurnRef.current);
    if (position < 0) position = delta > 0 ? 0 : unique.length - 1;
    else position = Math.max(0, Math.min(unique.length - 1, position + delta));
    scrollToTurnElement(unique[position]);
  }

  async function stepSession(delta: 1 | -1): Promise<void> {
    if (loading || stepping) return;
    const next = currentIndexRef.current + delta;
    if (next < 0) return;
    let keys = contextKeysRef.current;
    let total = contextTotalRef.current;
    if (next >= keys.length) {
      if (keys.length >= total || !onRequestMoreRef.current) return;
      setStepping(true);
      try {
        const more = await onRequestMoreRef.current();
        keys = more.keys.map(keyCopy);
        total = more.total || keys.length;
        setContextKeys(keys);
        setContextTotal(total);
      } finally {
        setStepping(false);
      }
    }
    if (next < 0 || next >= keys.length) return;
    setCurrentIndex(next);
    await loadKey(keys[next]);
  }

  function toggleToc(): void {
    if (!isTurnTab(tabRef.current)) return;
    setTocOpen((open) => !open);
  }

  async function copyMarkdown(): Promise<void> {
    if (!preview || copyBusy) return;
    setCopyBusy(true);
    const ok = await copyText(buildSessionMarkdown(preview));
    setCopyBusy(false);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  async function generateTitle(): Promise<void> {
    if (!currentKey || titleBusy) return;
    setTitleBusy(true);
    await triggerGenerateTitles([currentKey], true, () => {
      void reloadActiveSessionSilently();
    });
    setTitleBusy(false);
  }

  function openExport(): void {
    if (!currentKey || !preview) return;
    const path = currentKey.relative_path.toLowerCase();
    setExportScope({
      total: 1,
      selectAllMatching: false,
      keys: [keyCopy(currentKey)],
      excludedKeys: [],
      filter: null,
      filterSummary: previewTitle(preview),
      hasZstd: path.endsWith(".zstd") || path.endsWith(".zst"),
    });
    setExportOpen(true);
  }

  const title = loading
    ? t("previewWinLoading")
    : loadError
      ? t("previewErrorTitle")
      : preview
        ? previewTitle(preview)
        : t("previewWinEmpty");
  const originalTitle = preview ? previewOriginalTitle(preview) : "";
  const showOriginalTip = preview && preview.ai_title && title !== originalTitle;
  const totalContext = contextTotal || contextKeys.length;
  const remainingMessages = preview
    ? Math.max(1, (preview.total_turns ?? preview.turns.length) - preview.turns.length)
    : 0;
  const lastActivity = preview ? preview.last_activity_ms ?? preview.mtime_ns / 1e6 : 0;
  const tocAvailable = isTurnTab(tab);
  const tocVisible = tocOpen && tocAvailable;

  return (
    <div
      ref={shellRef}
      data-preview-shell={variant}
      className={cn(
        "preview-shell flex h-full min-h-0 flex-col bg-popover text-popover-foreground",
        variant === "window" ? "preview-win-shell" : "preview-drawer",
      )}
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border bg-surface px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Hint label={showOriginalTip ? `${t("originalTitlePrefix")}${originalTitle}` : undefined}>
              <h1 className="min-w-0 max-w-full truncate text-[14px] font-semibold tracking-tight text-foreground">
                {title}
              </h1>
            </Hint>
            {preview ? (
              <div className="preview-meta-badges flex flex-wrap items-center gap-1">
                <Badge variant="brand" className="gap-1">
                  <AgentBrandMark agent={preview.agent} size={12} />
                  <span>{agentDisplayName(preview.agent)}</span>
                </Badge>
                {preview.account ? <Badge variant="secondary">{preview.account}</Badge> : null}
                <Badge variant={preview.recovered ? "warning" : preview.local ? "success" : "info"}>
                  {preview.recovered
                    ? t("filterDeviceRecoveredShort")
                    : preview.local
                      ? t("localOnly")
                      : preview.device_label || t("remoteDevice")}
                </Badge>
                {preview.model ? <Badge variant="outline">{preview.model}</Badge> : null}
                {preview.thinking_level ? (
                  <Badge variant="info">{preview.thinking_level}</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
          {preview ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
              {preview.cwd ? (
                <span className="inline-flex min-w-0 max-w-[420px] items-center gap-1">
                  <FolderOpen className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="truncate font-mono">{preview.cwd}</span>
                </span>
              ) : null}
              <Hint label={t("tipPreviewMessages")} side="bottom" collisionPadding={12}>
                <span>
                  {t("turnsLoadedCount", {
                    loaded: preview.turns.length,
                    total: preview.total_turns ?? preview.turns.length,
                  })}
                </span>
              </Hint>
              <span>{formatBytes(preview.size)}</span>
              {lastActivity ? <span>{formatDateTime(lastActivity)}</span> : null}
            </div>
          ) : null}
        </div>

        <div className="preview-win-actions flex max-w-full flex-wrap items-center justify-end gap-1">
          <Hint label={t("tipPreviewPrev")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={t("previewPrev")}
              disabled={loading || currentIndex <= 0}
              onClick={() => void stepSession(-1)}
            >
              <ChevronLeft strokeWidth={1.75} />
            </Button>
          </Hint>
          <span className="px-1 font-mono text-[10.5px] text-muted-foreground">
            {totalContext > 0
              ? t("previewPosition", { i: currentIndex >= 0 ? currentIndex + 1 : 0, n: totalContext })
              : ""}
          </span>
          <Hint label={t("tipPreviewNext")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={t("previewNext")}
              disabled={
                loading ||
                stepping ||
                (currentIndex + 1 >= contextKeys.length && contextKeys.length >= contextTotal)
              }
              onClick={() => void stepSession(1)}
            >
              {stepping ? <Spinner /> : <ChevronRight strokeWidth={1.75} />}
            </Button>
          </Hint>

          <Hint
            label={tocAvailable ? t("tipPreviewToc") : t("tipPreviewTocUnavailable")}
            side="bottom"
            collisionPadding={12}
          >
            <span className="inline-flex">
              <Button
                variant={tocVisible ? "brand" : "ghost"}
                size="iconSm"
                aria-label={t("previewTocToggle")}
                aria-pressed={tocVisible}
                disabled={!tocAvailable}
                onClick={toggleToc}
              >
                {tocVisible ? <PanelLeftClose strokeWidth={1.75} /> : <PanelLeftOpen strokeWidth={1.75} />}
              </Button>
            </span>
          </Hint>
          <Hint label={t("tipPreviewFiles")}>
            <Button
              variant={filesOpen ? "brand" : "ghost"}
              size="iconSm"
              aria-label={t("previewFilesToggle")}
              aria-pressed={filesOpen}
              onClick={() => setFilesOpen((open) => !open)}
            >
              <ListTree strokeWidth={1.75} />
            </Button>
          </Hint>
          <Hint
            label={`${t("previewFind")} (${t("shortcutFind")})`}
            side="left"
            collisionPadding={12}
          >
            <Button variant={findOpen ? "brand" : "ghost"} size="iconSm" aria-label={t("previewFind")} onClick={openFind}>
              <Search strokeWidth={1.75} />
            </Button>
          </Hint>
          <Hint label={t("tipExpandAll")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={expandedAll ? t("previewCollapseAll") : t("previewExpandAll")}
              onClick={() => setExpandedAll((value) => !value)}
            >
              {expandedAll ? <Minimize2 strokeWidth={1.75} /> : <Maximize2 strokeWidth={1.75} />}
            </Button>
          </Hint>
          <Hint label={t("tipNarrowToggle")}>
            <Button
              variant={narrow ? "brand" : "ghost"}
              size="iconSm"
              aria-label={narrow ? t("standardWidth") : t("narrowRead")}
              onClick={() => setNarrow((value) => !value)}
            >
              <FileText strokeWidth={1.75} />
            </Button>
          </Hint>

          <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

          <Hint label={zh() ? "为当前会话生成 AI 总结" : "Generate an AI summary"}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!preview || loading}
              onClick={() => setSummaryOpen(true)}
            >
              <Sparkles strokeWidth={1.75} />
              <span>{zh() ? "总结" : "Summary"}</span>
            </Button>
          </Hint>
          <Hint label={zh() ? "生成跨设备接力上下文" : "Build a handoff context"}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!preview || loading}
              onClick={() => setHandoffOpen(true)}
            >
              <Share2 strokeWidth={1.75} />
              <span>{zh() ? "接力" : "Handoff"}</span>
            </Button>
          </Hint>
          <Hint label={zh() ? "生成 AI 短标题" : "Generate an AI short title"}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!currentKey || loading || titleBusy}
              onClick={() => void generateTitle()}
            >
              {titleBusy ? <Spinner /> : <PencilLine strokeWidth={1.75} />}
              <span>{zh() ? "短标题" : "Title"}</span>
            </Button>
          </Hint>
          <Hint label={t("tipCopyMarkdown")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={t("previewCopyMarkdown")}
              disabled={!preview || copyBusy}
              onClick={() => void copyMarkdown()}
            >
              {copyBusy ? <Spinner /> : <Copy strokeWidth={1.75} />}
            </Button>
          </Hint>
          <Hint label={t("tipExportButton")}>
            <Button variant="outline" size="iconSm" aria-label={t("previewExportOne")} disabled={!preview} onClick={openExport}>
              <Download strokeWidth={1.75} />
            </Button>
          </Hint>
          <Hint label={t("tipLocateFile")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={t("locateFile")}
              disabled={!preview}
              onClick={() => {
                if (preview) void openPath(preview.path, true);
              }}
            >
              <FolderOpen strokeWidth={1.75} />
            </Button>
          </Hint>
          {variant === "drawer" && onPopout ? (
            <Hint label={t("tipPreviewPopout")}>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={t("previewPopout")}
                onClick={() =>
                  onPopout(
                    currentKey,
                    activeTurnCursor >= 0 ? activeTurnCursor : undefined,
                  )
                }
              >
                <ExternalLink strokeWidth={1.75} />
              </Button>
            </Hint>
          ) : null}
          {variant === "drawer" ? (
            <Hint label={t("previewCloseDrawer")}>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={t("previewCloseDrawer")}
                onClick={onClose}
              >
                <X strokeWidth={1.75} />
              </Button>
            </Hint>
          ) : null}
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-1.5">
        <Tabs
          value={tab}
          onValueChange={(value) => {
            const next = value as PreviewTab;
            if (next === tab) return;
            clearFindMarks();
            setTab(next);
            if (findOpenRef.current && findTextRef.current.trim()) setFindCount("");
          }}
        >
          <TabsList className="h-7">
            {TAB_DEFS.map(({ id, labelKey, tipKey, icon: Icon }) => (
              <Hint key={id} label={t(tipKey)}>
                <TabsTrigger value={id} className="h-[22px] px-2 text-[11px]">
                  <Icon className="size-3" strokeWidth={1.75} />
                  <span>{t(labelKey)}</span>
                </TabsTrigger>
              </Hint>
            ))}
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-1.5">
          {tab === "markdown" && preview ? (
            <>
              <div className="inline-flex items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface p-0.5">
                {(
                  [
                    { id: "rendered" as const, label: t("previewMarkdownRendered") },
                    { id: "source" as const, label: t("previewMarkdownSource") },
                  ]
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={markdownMode === mode.id}
                    onClick={() => setMarkdownMode(mode.id)}
                    className={cn(
                      "h-[22px] rounded-[4px] px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      markdownMode === mode.id
                        ? "bg-brand-soft text-brand-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <Hint label={t("tipCopyMarkdown")}>
                <Button variant="outline" size="xs" disabled={copyBusy} onClick={() => void copyMarkdown()}>
                  {copyBusy ? <Spinner /> : <Copy strokeWidth={1.75} />}
                  <span>{t("previewCopyMarkdown")}</span>
                </Button>
              </Hint>
            </>
          ) : null}
          {!findOpen ? (
            <span className="preview-shortcuts-hint hidden items-center gap-1 text-[10px] text-muted-foreground xl:inline-flex">
              <kbd>{t("previewShortcutsHint")}</kbd>
            </span>
          ) : null}
          <Badge variant="secondary" className="gap-1">
            <FileSearch className="size-3" strokeWidth={1.75} />
            <span>{variant === "window" ? t("readonlyRibbonWin") : t("readonlyRibbon")}</span>
          </Badge>
        </div>
      </div>

      {findOpen ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-surface px-3 py-1.5">
          <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <Hint label={t("previewFindPlaceholder")} focusable={false} side="bottom">
            <Input
              ref={findInputRef}
              type="search"
              value={findText}
              onChange={(event) => {
                const value = event.target.value;
                setFindText(value);
                findTextRef.current = value;
                if (findTimerRef.current !== undefined) window.clearTimeout(findTimerRef.current);
                findTimerRef.current = window.setTimeout(() => applyFind(value, true), 120);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  jumpFind(event.shiftKey ? -1 : 1);
                }
              }}
              placeholder={t("previewFindPlaceholder")}
              aria-label={t("previewFindPlaceholder")}
              className="preview-find-input h-7 max-w-md text-[11.5px]"
            />
          </Hint>
          <span className="preview-find-count min-w-[90px] font-mono text-[10.5px] text-muted-foreground">
            {findCount}
          </span>
          <Hint label={t("previewFindPrev")} side="bottom" collisionPadding={12}>
            <Button variant="ghost" size="iconSm" aria-label={t("previewFindPrev")} onClick={() => jumpFind(-1)}>
              <ChevronLeft strokeWidth={1.75} />
            </Button>
          </Hint>
          <Hint label={t("previewFindNext")} side="bottom" collisionPadding={12}>
            <Button variant="ghost" size="iconSm" aria-label={t("previewFindNext")} onClick={() => jumpFind(1)}>
              <ChevronRight strokeWidth={1.75} />
            </Button>
          </Hint>
          <Hint label={t("previewFindClose")} side="bottom" collisionPadding={12}>
            <Button variant="ghost" size="iconSm" aria-label={t("previewFindClose")} onClick={closeFind}>
              <X strokeWidth={1.75} />
            </Button>
          </Hint>
        </div>
      ) : null}

      {filesOpen ? (
        <div ref={filesHostRef} className="preview-files-host max-h-44 shrink-0 overflow-y-auto border-b border-border bg-surface px-3 py-2" />
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {tocVisible ? (
          <div
            ref={tocHostRef}
            className="preview-toc-host w-[240px] shrink-0 overflow-hidden border-r border-border bg-surface"
          />
        ) : null}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            className={cn(
              "min-h-0 flex-1 overflow-y-auto bg-surface",
              variant === "drawer" ? "preview-drawer-scroll" : "preview-win-scroll",
            )}
          >
            {loading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-5 w-2/5" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-20 w-4/5" />
              </div>
            ) : loadError ? (
              <div className="p-4">
                <EmptyState title={t("previewErrorTitle")} hint={loadError} />
              </div>
            ) : !preview ? (
              <div className="p-4">
                <EmptyState title={t("previewWinEmpty")} hint={t("previewWinEmptyHint")} />
              </div>
            ) : (
              <>
                <div
                  ref={paneRef}
                  id={`preview-${tab}`}
                  className={cn("transcript-wrap", narrow && "is-narrow")}
                />
                {isTurnTab(tab) && preview.has_more ? (
                  <div className="preview-load-more sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-2/95 px-3 py-2 backdrop-blur-sm">
                    <Hint label={t("tipPreviewMessages")} side="top" collisionPadding={12}>
                      <span className="preview-turns-count text-[11px] text-muted-foreground">
                        {t("turnsLoadedCount", {
                          loaded: preview.turns.length,
                          total: preview.total_turns ?? preview.turns.length,
                        })}
                      </span>
                    </Hint>
                    <Hint label={t("tipPreviewMessages")} side="top" collisionPadding={12}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={loadingMore}
                        onClick={() => void loadMoreTurns()}
                      >
                        {loadingMore ? <Spinner /> : <ChevronRight strokeWidth={1.75} />}
                        <span>{t("loadMoreTurns", { n: remainingMessages })}</span>
                      </Button>
                    </Hint>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      <SummaryDialog
        open={summaryOpen}
        onOpenChange={setSummaryOpen}
        keys={[currentKey]}
        titleHint={preview ? previewTitle(preview) : currentKey.relative_path}
        onSaved={() => void reloadActiveSessionSilently()}
      />
      <HandoffDialog
        open={handoffOpen}
        onOpenChange={setHandoffOpen}
        keys={[currentKey]}
        titleHint={preview ? previewTitle(preview) : currentKey.relative_path}
      />
      <ExportModal
        open={exportOpen}
        onOpenChange={(open) => {
          setExportOpen(open);
          if (!open) setExportScope(null);
        }}
        scope={exportScope}
      />
    </div>
  );
}
