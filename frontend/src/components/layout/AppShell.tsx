import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowLeftRight, ChevronDown, RefreshCw, ScanSearch, Search, type LucideIcon } from "lucide-react";
import {
  broadcastPreferences,
  checkUpdate,
  inDesktop,
  notify,
  onPreviewActiveChanged,
  onPreviewClosed,
  onPreviewRequestMore,
  perform,
  updateSettings,
} from "@/api";
import { startupFlow } from "@/changelog";
import { language, t } from "@/i18n";
import { modKeyLabel } from "@/platform";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import {
  applyPreferences,
  notifyState,
  onPreferencesApplied,
  pushToast,
  resolvedTheme,
  state,
} from "@/state";
import { APP_VERSION } from "@/version";
import { useAppState } from "@/lib/store";
import { focusAgentSessions } from "@/lib/navigation";
import { answerPreviewRequestMore, refreshSessionsData } from "@/lib/sessionData";
import { CardsPage } from "@/pages/CardsPage";
import { DevicesPage } from "@/pages/DevicesPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { SessionsPage } from "@/pages/SessionsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SourcesPage } from "@/pages/SourcesPage";
import { CommandPalette } from "./CommandPalette";
import { OnboardingDialog, ONBOARDING_KEY } from "./OnboardingDialog";
import { Sidebar, useResponsiveSidebar } from "./Sidebar";
import { LAST_SEEN_VERSION_KEY, WhatsNewDialog } from "./WhatsNewDialog";
import { PreviewDrawerHost } from "@/components/preview/PreviewDrawerHost";

type Overlay = { kind: "news"; previous: string | null } | { kind: "onboarding" | "shortcuts" } | null;

function isEditing(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

function ignoreShortcut(event: KeyboardEvent, composing: boolean) {
  return event.defaultPrevented || composing || event.isComposing || event.keyCode === 229 ||
    isEditing(event.target) || isEditing(document.activeElement);
}

type Activity = { icon: LucideIcon; label: string; detail: string };

function activeTasks(data: typeof state) {
  const tasks: Activity[] = [];
  const lan = data.data?.lan;
  if (data.pending.has("collect")) {
    tasks.push({
      icon: ScanSearch,
      label: t("collecting"),
      detail: language() === "zh" ? "正在更新会话索引" : "Updating the session index",
    });
  }
  if (data.pending.has("discover")) {
    tasks.push({
      icon: Search,
      label: t("discovering"),
      detail: language() === "zh" ? "正在查找本机 Agent 来源" : "Finding local agent sources",
    });
  }
  if (!data.stale && lan?.running && lan.state === "syncing") {
    const online = lan.peers.filter((peer) => peer.connected).length;
    tasks.push({
      icon: ArrowLeftRight,
      label: t("peerSyncing", { n: Math.floor(lan.completion) }),
      detail: language() === "zh" ? `${online} 台设备在线` : `Online devices: ${online}`,
    });
  }
  if (data.settings.checkingUpdate) {
    tasks.push({
      icon: RefreshCw,
      label: language() === "zh" ? "正在检查更新…" : "Checking for updates…",
      detail: language() === "zh" ? `当前版本 v${APP_VERSION}` : `Current version v${APP_VERSION}`,
    });
  }
  return tasks;
}

function StatusNotch({ tasks }: { tasks: Activity[] }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  return (
    <div className="mira-notch" data-expanded={expanded}>
      <Button
        variant="ghost"
        className="w-full rounded-full text-[length:var(--text-small)]"
        aria-controls={detailsId}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Spinner className="text-brand" />
        <span className="truncate" role="status" aria-atomic="true">
          {tasks[0].label}{tasks.length > 1 && ` +${tasks.length - 1}`}
        </span>
        <ChevronDown aria-hidden="true" className="transition-transform duration-200" />
      </Button>
      <div id={detailsId} aria-hidden={!expanded} inert={!expanded} className="mira-notch-details">
        <div className="min-h-0 overflow-hidden">
          <ul className="max-h-[28vh] space-y-2 overflow-y-auto border-t border-border p-3 text-[length:var(--text-small)]">
            {tasks.map(({ icon: Icon, label, detail }) => (
              <li key={label} className="flex items-center gap-2">
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-brand" />
                <span className="font-medium tabular-nums">{label}</span>
                <span className="ml-auto text-right text-muted-foreground">{detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function shortcutKey(event: KeyboardEvent) {
  if (event.altKey) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === "k") return "palette";
    if (key === "b") return "sidebar";
    return;
  }
  if (event.shiftKey && key === "/") return "?";
  if (key === "escape") return "Esc";
  if (key === "t") return "T";
  if (["j", "k", "[", "]", "?"].includes(key)) return key;
}

function ShortcutMatrix({ open, onClose, composing }: {
  open: boolean;
  onClose: () => void;
  composing: React.RefObject<boolean>;
}) {
  const [pressed, setPressed] = useState("");
  const releaseTimer = useRef<number | undefined>(undefined);
  const previousFocus = useRef<HTMLElement | null>(null);

  function flash(key: string) {
    window.clearTimeout(releaseTimer.current);
    setPressed(key);
    releaseTimer.current = window.setTimeout(() => setPressed(""), 220);
  }

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (ignoreShortcut(event, composing.current)) return;
      const key = shortcutKey(event);
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      window.clearTimeout(releaseTimer.current);
      setPressed(key);
      if (key === "Esc") onClose();
    };
    const release = () => setPressed("");
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    return () => {
      window.clearTimeout(releaseTimer.current);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
    };
  }, [open, onClose, composing]);

  const groups = [
    {
      title: language() === "zh" ? "全局" : "Global",
      rows: [
        ["palette", language() === "zh" ? "打开命令面板" : "Open command palette", modKeyLabel() + "K"],
        ["sidebar", language() === "zh" ? "切换侧栏固定状态" : "Toggle sidebar pin", modKeyLabel() + "B"],
        ["?", language() === "zh" ? "查看快捷键" : "Show shortcuts"],
        ["Esc", language() === "zh" ? "关闭浮层" : "Close overlay"],
      ],
    },
    {
      title: language() === "zh" ? "会话预览" : "Session preview",
      rows: [
        ["j", language() === "zh" ? "下一轮" : "Next turn"],
        ["k", language() === "zh" ? "上一轮" : "Previous turn"],
        ["[", language() === "zh" ? "上一条会话" : "Previous session"],
        ["]", language() === "zh" ? "下一条会话" : "Next session"],
        ["T", language() === "zh" ? "打开提问目录" : "Open prompt outline"],
      ],
    },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        onOpenAutoFocus={() => {
          previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setPressed("");
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => { if (composing.current) event.preventDefault(); }}
      >
        <DialogHeader>
          <DialogTitle>{language() === "zh" ? "键盘快捷键" : "Keyboard shortcuts"}</DialogTitle>
          <DialogDescription>
            {language() === "zh" ? "按下快捷键或点击键帽试用，按 Esc 关闭。" : "Press a shortcut or click a keycap to try it. Esc closes this guide."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5 sm:grid-cols-2">
          {groups.map(({ title, rows }) => (
            <section key={title}>
              <h3 className="mb-2 text-[length:var(--text-small)] font-medium text-muted-foreground">{title}</h3>
              {rows.map(([key, description, display = key]) => (
                <Button
                  key={key}
                  variant="ghost"
                  className="h-10 w-full justify-between gap-3 px-1.5"
                  aria-pressed={pressed === key}
                  onClick={() => flash(key)}
                >
                  <span>{description}</span>
                  <kbd className="mira-keycap">{display}</kbd>
                </Button>
              ))}
            </section>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Local storage may be unavailable.
  }
}

export function AppShell() {
  const data = useAppState();
  const {
    collapsed: sidebarIsCollapsed,
    narrow: narrowSidebar,
    toggle: toggleSidebar,
  } = useResponsiveSidebar();
  const [commandOpen, setCommandOpen] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const composing = useRef(false);
  const tasks = activeTasks(data);
  const introChecked = useRef(false);
  const refreshTimer = useRef<number | undefined>(undefined);

  function openNews() {
    setOverlay({ kind: "news", previous: null });
  }

  function openOnboarding() {
    setOverlay({ kind: "onboarding" });
  }

  function checkIntro() {
    if (!state.data || introChecked.current) return;
    introChecked.current = true;
    const seen = readStorage(LAST_SEEN_VERSION_KEY);
    const completed = readStorage(ONBOARDING_KEY) === "1";
    const flow = startupFlow(seen, APP_VERSION, state.data.created_version, completed);
    if (flow.kind === "news") {
      setOverlay({ kind: "news", previous: flow.previous });
      return;
    }
    if (!seen) writeStorage(LAST_SEEN_VERSION_KEY, APP_VERSION);
    if (flow.kind === "welcome") setOverlay({ kind: "onboarding" });
  }

  useEffect(() => {
    document.body.dataset.sidebar = sidebarIsCollapsed ? "collapsed" : "expanded";
  }, [sidebarIsCollapsed]);

  useEffect(() => {
    onPreferencesApplied(broadcastPreferences);
    void onPreviewRequestMore(() => {
      void answerPreviewRequestMore();
    });
    void onPreviewActiveChanged(({ key }) => {
      state.sessions.previewKey = key;
      notifyState();
    });
    void onPreviewClosed(() => {
      state.sessions.previewKey = null;
      notifyState();
    });

    if (!inDesktop()) {
      pushToast(
        "此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。",
        "warning",
      );
      return;
    }

    let disposed = false;
    let pollTimer: number | undefined;

    const poll = async () => {
      if (disposed || document.hidden) return;
      const before = state.data?.index?.updated_at;
      const errorsBefore = state.data?.index?.errors.length ?? 0;
      await perform("status", true);
      if (disposed) return;
      checkIntro();
      const after = state.data?.index?.updated_at;
      if (after && after !== before) void refreshSessionsData();
      const errors = state.data?.index?.errors.length ?? 0;
      if (errors > errorsBefore) void notify("SessionAtlas", t("kpiErrors", { n: errors }));
    };

    const onSessionUpdated = () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        if (!disposed) void refreshSessionsData();
      }, 350);
    };
    window.addEventListener("sessionatlas:session-updated", onSessionUpdated);

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMediaChange = () => {
      if (state.prefs.theme === "system") applyPreferences(state.prefs);
    };
    media?.addEventListener("change", onMediaChange);

    void perform("status", true).then((initial) => {
      if (disposed) return;
      if (initial) {
        checkIntro();
        void refreshSessionsData();
        if (initial.preferences.auto_check_updates) void checkUpdate();
      }
      pollTimer = window.setInterval(() => {
        void poll();
      }, 5000);
      void perform("discover", true);
    });

    return () => {
      disposed = true;
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
      window.removeEventListener("sessionatlas:session-updated", onSessionUpdated);
      media?.removeEventListener("change", onMediaChange);
    };
  }, []);

  useEffect(() => {
    const start = () => { composing.current = true; };
    const end = () => { composing.current = false; };
    window.addEventListener("compositionstart", start, true);
    window.addEventListener("compositionend", end, true);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("compositionstart", start, true);
      window.removeEventListener("compositionend", end, true);
      window.removeEventListener("blur", end);
    };
  }, []);

  useEffect(() => {
    if (overlay || commandOpen) return;
    // A hovered count tooltip becomes Radix's top layer. Escape still belongs
    // to the navigation drawer while it owns focus.
    const closeDrawer = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || ignoreShortcut(event, composing.current)) return;
      if (!document.activeElement?.closest('[data-navigation-drawer][data-state="open"]')) return;
      event.preventDefault();
      event.stopPropagation();
      toggleSidebar();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (ignoreShortcut(event, composing.current)) return;
      const key = shortcutKey(event);
      if (key !== "?" && key !== "sidebar" && key !== "palette") return;
      event.preventDefault();
      if (event.repeat) return;
      if (key === "?") setOverlay({ kind: "shortcuts" });
      else if (key === "sidebar") toggleSidebar();
      else setCommandOpen(true);
    };
    if (narrowSidebar && !sidebarIsCollapsed) window.addEventListener("keydown", closeDrawer, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", closeDrawer, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [overlay, commandOpen, toggleSidebar, narrowSidebar, sidebarIsCollapsed]);

  function toggleTheme() {
    void updateSettings({ theme: resolvedTheme() === "dark" ? "light" : "dark" });
  }

  function toggleLanguage() {
    void updateSettings({ language: state.prefs.language === "zh" ? "en" : "zh" });
  }

  function generateInvite() {
    if (state.data?.lan?.running !== true) {
      pushToast(
        state.prefs.language === "zh" ? "局域网互备尚未运行，请先检查设备状态。" : "LAN backup is not running yet.",
        "warning",
      );
      return;
    }
    void perform("invite");
  }

  function focusAgent(agent: string) {
    focusAgentSessions(agent);
    void refreshSessionsData();
  }

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-canvas">
      <Sidebar
        onOpenNews={openNews}
        onOpenCommand={() => setCommandOpen(true)}
        collapsed={sidebarIsCollapsed}
        narrow={narrowSidebar}
        onToggleCollapsed={toggleSidebar}
      />
      <main className="isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        {tasks.length > 0 && <StatusNotch tasks={tasks} />}
        {data.view === "overview" ? <OverviewPage /> : null}
        {data.view === "sources" ? <SourcesPage /> : null}
        {data.view === "sessions" ? <SessionsPage /> : null}
        {data.view === "cards" ? <CardsPage /> : null}
        {data.view === "devices" ? <DevicesPage /> : null}
        {data.view === "settings" ? (
          <SettingsPage onOpenNews={openNews} onOpenOnboarding={openOnboarding} />
        ) : null}
      </main>

      <ShortcutMatrix open={overlay?.kind === "shortcuts"} onClose={closeOverlay} composing={composing} />
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        onOpenNews={openNews}
        onCollect={() => void perform("collect")}
        onDiscover={() => void perform("discover")}
        onInvite={generateInvite}
        onToggleTheme={toggleTheme}
        onToggleLanguage={toggleLanguage}
        onFocusAgent={focusAgent}
      />
      <WhatsNewDialog
        open={overlay?.kind === "news"}
        previous={overlay?.kind === "news" ? overlay.previous : null}
        onClose={closeOverlay}
      />
      <OnboardingDialog
        open={overlay?.kind === "onboarding"}
        onClose={closeOverlay}
      />
      <PreviewDrawerHost />
    </div>
  );
}
