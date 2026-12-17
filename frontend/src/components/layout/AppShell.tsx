import { useEffect, useRef, useState } from "react";
import {
  broadcastPreferences,
  checkUpdate,
  inDesktop,
  notify,
  onPreviewActiveChanged,
  onPreviewClosed,
  onPreviewRequestMore,
  perform,
} from "@/api";
import { startupFlow } from "@/changelog";
import { t } from "@/i18n";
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
import { updateSettings } from "@/api";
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

type Overlay = { kind: "news"; previous: string | null } | { kind: "onboarding" } | null;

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
    toggle: toggleSidebar,
  } = useResponsiveSidebar();
  const [commandOpen, setCommandOpen] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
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
    onPreferencesApplied((preferences) => broadcastPreferences(preferences));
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
    if (overlay || commandOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggleSidebar();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay, commandOpen, toggleSidebar]);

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
        onToggleCollapsed={toggleSidebar}
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        {data.view === "overview" ? <OverviewPage /> : null}
        {data.view === "sources" ? <SourcesPage /> : null}
        {data.view === "sessions" ? <SessionsPage /> : null}
        {data.view === "cards" ? <CardsPage /> : null}
        {data.view === "devices" ? <DevicesPage /> : null}
        {data.view === "settings" ? (
          <SettingsPage onOpenNews={openNews} onOpenOnboarding={openOnboarding} />
        ) : null}
      </main>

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
        onClose={() => setOverlay(null)}
      />
      <OnboardingDialog
        open={overlay?.kind === "onboarding"}
        onClose={() => setOverlay(null)}
      />
      <PreviewDrawerHost />
    </div>
  );
}
