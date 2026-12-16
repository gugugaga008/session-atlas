import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  FolderOpen,
  Globe,
  LayoutGrid,
  MessageSquareText,
  MonitorSmartphone,
  Moon,
  PanelLeft,
  Search,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { BrandLogo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
import { updateSettings } from "@/api";
import { isMacOS, modKeyLabel } from "@/platform";
import {
  resolvedTheme,
  setSidebarCollapsed,
  sidebarCollapsed,
  state as appState,
} from "@/state";
import { useAppState } from "@/lib/store";
import { setView } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { APP_VERSION } from "@/version";
import type { ViewId } from "@/types";

type AppState = typeof appState;

const NAV_ITEMS: { view: ViewId; icon: LucideIcon; labelKey: string }[] = [
  { view: "overview", icon: LayoutGrid, labelKey: "navOverview" },
  { view: "sources", icon: FolderOpen, labelKey: "navSources" },
  { view: "sessions", icon: MessageSquareText, labelKey: "navSessions" },
  { view: "cards", icon: BookOpen, labelKey: "navCards" },
  { view: "devices", icon: MonitorSmartphone, labelKey: "navDevices" },
  { view: "settings", icon: Settings, labelKey: "navSettings" },
];

export const SIDEBAR_NARROW_MAX_WIDTH = 1160;

function isNarrowSidebarViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < SIDEBAR_NARROW_MAX_WIDTH;
}

/**
 * Keeps narrow windows usable by collapsing the sidebar at runtime without
 * overwriting the user's saved desktop preference. A manual narrow toggle is
 * remembered only for the current narrow session.
 */
export function useResponsiveSidebar() {
  const [persistedCollapsed, setPersistedCollapsed] = useState(() => sidebarCollapsed());
  const [narrow, setNarrow] = useState(isNarrowSidebarViewport);
  const [narrowExpanded, setNarrowExpanded] = useState(false);
  const narrowRef = useRef(narrow);

  useEffect(() => {
    const onResize = () => {
      const next = isNarrowSidebarViewport();
      if (next === narrowRef.current) return;
      narrowRef.current = next;
      setNarrow(next);
      setNarrowExpanded(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const toggle = useCallback(() => {
    if (narrow) {
      setNarrowExpanded((expanded) => !expanded);
      return;
    }
    const next = !persistedCollapsed;
    setPersistedCollapsed(next);
    setSidebarCollapsed(next);
  }, [narrow, persistedCollapsed]);

  return {
    collapsed: narrow ? !narrowExpanded : persistedCollapsed,
    narrow,
    toggle,
  };
}

function badgeText(view: ViewId, data: AppState): string {
  if (view === "sources") {
    return String(new Set((data.data?.sources ?? []).map((source) => source.agent.toLowerCase())).size);
  }
  if (view === "sessions") {
    const total = (data.data?.index?.local_files ?? 0) + (data.data?.index?.remote_files ?? 0);
    const count = data.sessions.catalogLoaded ? data.sessions.catalogTotal : total;
    return count > 0 ? count.toLocaleString("en-US") : "0";
  }
  if (view === "cards") {
    const drafts = data.cards.items.filter((card) => card.status === "draft").length;
    const active = data.cards.items.filter((card) => card.status === "active").length;
    return data.cards.loaded ? (drafts > 0 ? `${drafts}/${active}` : String(active)) : "";
  }
  if (view === "devices") {
    const peers = data.data?.lan?.peers ?? [];
    return `${peers.filter((peer) => peer.connected).length}/${peers.length}`;
  }
  return "";
}

function scanSummary(data: AppState): string {
  const interval = data.prefs.scan_interval_sec;
  const finished = data.data?.last_run?.finished_at;
  if (!finished) return t("lastScanNever", { sec: interval });
  const ago = Math.max(0, Math.round((Date.now() - Date.parse(finished)) / 1000));
  return t("lastScan", {
    sec: interval,
    ago: ago === 0 ? t("syncJustNow") : t("syncAgo", { n: ago }),
  });
}

export function Sidebar({
  onOpenNews,
  onOpenCommand,
  collapsed: collapsedProp,
  onToggleCollapsed,
}: {
  onOpenNews: () => void;
  onOpenCommand: () => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const data = useAppState();
  const persistedCollapsed = sidebarCollapsed();
  const collapsed = collapsedProp ?? persistedCollapsed;
  const toggleCollapsed =
    onToggleCollapsed ?? (() => setSidebarCollapsed(!persistedCollapsed));
  const dark = resolvedTheme() === "dark";
  const lanRunning = data.data?.lan?.running === true;

  function toggleTheme() {
    void updateSettings({ theme: dark ? "light" : "dark" });
  }

  function toggleLanguage() {
    void updateSettings({ language: data.prefs.language === "zh" ? "en" : "zh" });
  }

  return (
    <aside
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-[width] duration-200",
        collapsed ? "w-16" : "w-[236px]",
      )}
      aria-label="Primary"
    >
      <div className={cn("flex h-14 items-center gap-2 border-b border-border px-3", collapsed && "justify-center px-0")}>
        {!collapsed ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <BrandLogo size={32} />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold tracking-tight">SessionAtlas</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className="truncate">{t("brandSub")}</span>
                <Hint label={t("whatsNew")}>
                  <button
                    type="button"
                    onClick={onOpenNews}
                    className="rounded-[4px] border border-border bg-surface px-1.5 py-px font-mono text-[10px] text-muted-foreground outline-none transition-colors hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    v{APP_VERSION}
                  </button>
                </Hint>
              </div>
            </div>
          </div>
        ) : (
          <Hint label={t("whatsNew")} side="right">
            <button
              type="button"
              onClick={onOpenNews}
              className="rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("whatsNew")}
            >
              <BrandLogo size={32} />
            </button>
          </Hint>
        )}
        <Hint label={`${collapsed ? t("sidebarExpand") : t("sidebarCollapse")} · ${modKeyLabel()}B`} side="right">
          <Button
            variant="ghost"
            size="iconSm"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("sidebarExpand") : t("sidebarCollapse")}
            className="text-muted-foreground"
          >
            <PanelLeft strokeWidth={1.75} />
          </Button>
        </Hint>
      </div>

      <div className={cn("px-3 pt-3", collapsed && "px-2")}>
        <Hint label={t("tipCmdTrigger")} side="right">
          <button
            type="button"
            onClick={onOpenCommand}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-[6px] border border-border bg-surface px-2.5 text-left text-[length:var(--text-small)] text-muted-foreground outline-none transition-colors hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              collapsed && "justify-center px-0",
            )}
            aria-label={t("quickCmd")}
          >
            <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
            {!collapsed ? (
              <>
                <span className="min-w-0 flex-1 truncate">{t("quickCmd")}</span>
                <kbd className="rounded-[4px] border border-border bg-surface-2 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                  {isMacOS() ? "⌘K" : "Ctrl K"}
                </kbd>
              </>
            ) : null}
          </button>
        </Hint>
      </div>

      <div className={cn("px-3 pb-1 pt-4 text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground", collapsed && "sr-only")}>
        {t("navGroup")}
      </div>
      <nav className={cn("flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-1", collapsed && "items-center px-2")} aria-label={t("navGroup")}>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = data.view === item.view;
          const badge = badgeText(item.view, data);
          const label = t(item.labelKey);
          const indexedFiles =
            (data.data?.index?.local_files ?? 0) + (data.data?.index?.remote_files ?? 0);
          const catalogKnown = data.sessions.catalogLoaded;
          const tooltipLabel =
            item.view === "sessions"
              ? catalogKnown
                ? language() === "zh"
                  ? `${label} · 可浏览会话 ${data.sessions.catalogTotal.toLocaleString("en-US")} 条（不含辅助文件） · 已索引文件 ${indexedFiles.toLocaleString("en-US")} 个（含辅助文件）`
                  : `${label} · ${data.sessions.catalogTotal.toLocaleString("en-US")} browsable sessions (excluding auxiliary files) · ${indexedFiles.toLocaleString("en-US")} indexed files (including auxiliary files)`
                : language() === "zh"
                  ? `${label} · 已索引文件 ${indexedFiles.toLocaleString("en-US")} 个（含辅助文件）；可浏览会话数将在加载会话列表后显示`
                  : `${label} · ${indexedFiles.toLocaleString("en-US")} indexed files (including auxiliary files); browsable session count appears after the session list loads`
              : badge
                ? `${label} · ${badge}`
                : label;
          return (
            <Hint key={item.view} label={tooltipLabel} side="right">
              <button
                type="button"
                onClick={() => setView(item.view)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex h-8 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-[length:var(--text-ui)] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-sidebar-accent text-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                  collapsed && "size-8 justify-center p-0",
                )}
              >
                {active ? <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand" /> : null}
                <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                {!collapsed ? <span className="min-w-0 flex-1 truncate text-left">{label}</span> : null}
                {!collapsed && badge ? (
                  <span className="rounded-[4px] bg-surface-2 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                    {badge}
                  </span>
                ) : null}
              </button>
            </Hint>
          );
        })}
      </nav>

      <div className={cn("border-t border-border p-3", collapsed && "px-2")}>
        <div
          className={cn(
            "rounded-[8px] border border-border bg-surface px-2.5 py-2",
            collapsed && "flex justify-center px-0 py-2.5",
          )}
        >
          {!collapsed ? (
            <>
              <div className="flex items-center gap-2">
                <Hint label={`${t("tipDeviceChip")}\n${data.data?.device_id ?? ""}`} side="right">
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                    {data.data?.device_label || data.data?.device_id || "—"}
                  </span>
                </Hint>
                <Hint label={t("tipStatusDot")} side="right">
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      lanRunning ? "bg-success" : "bg-muted-foreground",
                    )}
                    aria-label={lanRunning ? t("lanReady") : t("lanStopped")}
                  />
                </Hint>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                <span>Syncthing</span>
                <span className={lanRunning ? "text-success" : undefined}>
                  {lanRunning ? t("lanReady") : t("lanStopped")}
                </span>
              </div>
              <div className={cn("mt-1 truncate text-[10.5px]", data.stale || !lanRunning ? "text-warning" : "text-muted-foreground")}>
                {scanSummary(data)}
              </div>
            </>
          ) : (
            <Hint label={`${data.data?.device_label || data.data?.device_id || "—"} · ${lanRunning ? t("lanReady") : t("lanStopped")}`} side="right">
              <span
                className={cn(
                  "block size-2.5 rounded-full",
                  lanRunning ? "bg-success" : "bg-muted-foreground",
                )}
                aria-label={lanRunning ? t("lanReady") : t("lanStopped")}
              />
            </Hint>
          )}
        </div>

        <div className={cn("mt-2 grid gap-1", collapsed ? "grid-cols-1" : "grid-cols-2")}>
          <Hint label={t("tipThemeToggle")} side="right">
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleTheme}
              className={cn("w-full justify-start gap-1.5 text-muted-foreground", collapsed && "justify-center px-0")}
              aria-label={t("tipThemeToggle")}
            >
              {dark ? <Sun strokeWidth={1.75} /> : <Moon strokeWidth={1.75} />}
              {!collapsed ? <span>{dark ? t("themeLight") : t("themeDark")}</span> : null}
            </Button>
          </Hint>
          <Hint label={t("tipLangToggle")} side="right">
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleLanguage}
              className={cn("w-full justify-start gap-1.5 text-muted-foreground", collapsed && "justify-center px-0")}
              aria-label={t("tipLangToggle")}
            >
              <Globe strokeWidth={1.75} />
              {!collapsed ? <span>{data.prefs.language === "zh" ? "EN" : "中文"}</span> : null}
            </Button>
          </Hint>
        </div>
      </div>
    </aside>
  );
}
