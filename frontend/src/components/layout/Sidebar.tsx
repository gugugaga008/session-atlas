import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  BookOpen,
  FolderOpen,
  Globe,
  LayoutGrid,
  Menu,
  MessageSquareText,
  MonitorSmartphone,
  Moon,
  Pin,
  PinOff,
  Radio,
  Search,
  Settings,
  Sun,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { BrandLogo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
import { layoutPixels } from "@/dom";
import { updateSettings } from "@/api";
import { isMacOS } from "@/platform";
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

// Keep the icon centers fixed at 30px as labels appear beside them.
const iconSlot = "grid w-[38px] shrink-0 place-items-center";
const row = cn(
  "h-9 w-full justify-start gap-0 overflow-hidden rounded-lg px-0 text-muted-foreground",
  "hover:bg-sidebar-accent hover:text-foreground [&_svg]:size-[17px]",
);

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
  return typeof window !== "undefined" && layoutPixels(window.innerWidth) < SIDEBAR_NARROW_MAX_WIDTH;
}

/**
 * Keeps narrow windows usable by collapsing the sidebar at runtime without
 * overwriting the user's saved desktop preference. A manual narrow toggle is
 * remembered only for the current narrow session.
 */
export function useResponsiveSidebar() {
  const { uiZoom } = useAppState();
  const [persistedCollapsed, setPersistedCollapsed] = useState(() => sidebarCollapsed());
  const [narrow, setNarrow] = useState(isNarrowSidebarViewport);
  const [narrowExpanded, setNarrowExpanded] = useState(false);
  const narrowRef = useRef(narrow);

  useLayoutEffect(() => {
    const onResize = () => {
      const next = isNarrowSidebarViewport();
      if (next === narrowRef.current) return;
      narrowRef.current = next;
      setNarrow(next);
      setNarrowExpanded(false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [uiZoom]);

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

function useSessionCounts(data: AppState) {
  const { catalogLoaded, catalogTotal, listLoading } = data.sessions;
  const index = data.data?.index;
  const indexed = index ? index.local_files + index.remote_files : undefined;
  const refreshing = listLoading || data.stale || data.pending.has("collect") ||
    data.pending.has("discover") || data.pending.has("status");
  // Index revisions invalidate the catalog before its replacement arrives. An
  // indexed file count includes auxiliary files and cannot replace a known total.
  const [confirmed, setConfirmed] = useState(catalogLoaded ? catalogTotal : undefined);
  const [lastIndexed, setLastIndexed] = useState(indexed);
  useEffect(() => {
    if (refreshing) return;
    if (catalogLoaded) setConfirmed(catalogTotal);
    if (indexed !== undefined) setLastIndexed(indexed);
  }, [refreshing, catalogLoaded, catalogTotal, indexed]);

  return {
    sessions: !refreshing && catalogLoaded ? catalogTotal : confirmed,
    files: (refreshing ? lastIndexed : indexed ?? lastIndexed) ?? 0,
  };
}

function badgeText(view: ViewId, data: AppState, count: number): string {
  if (view === "sources") {
    return String(new Set((data.data?.sources ?? []).map((source) => source.agent.toLowerCase())).size);
  }
  if (view === "sessions") {
    return count.toLocaleString("en-US");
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

function resetProximity(event: PointerEvent<HTMLElement>) {
  for (const item of event.currentTarget.querySelectorAll<HTMLElement>(".sidebar-item")) {
    item.style.removeProperty("--nav-proximity");
  }
}

function trackProximity(event: PointerEvent<HTMLElement>) {
  if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const items = event.currentTarget.querySelectorAll<HTMLElement>(".sidebar-item");
  const proximity = Array.from(items, (item) => {
    const { top, height } = item.getBoundingClientRect();
    const distance = Math.abs(event.clientY - top - height / 2);
    return height ? Math.max(0, 1 - distance / (height * 1.6)) : 0;
  });
  items.forEach((item, index) => {
    item.style.setProperty("--nav-proximity", proximity[index].toFixed(3));
  });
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
  narrow = false,
  onToggleCollapsed,
}: {
  onOpenNews: () => void;
  onOpenCommand: () => void;
  collapsed?: boolean;
  narrow?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const data = useAppState();
  const counts = useSessionCounts(data);
  const collapsed = collapsedProp ?? sidebarCollapsed();
  const toggleCollapsed = onToggleCollapsed ?? (() => setSidebarCollapsed(!collapsed));
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  // The trigger and sheet disappear on resize without sending a blur event.
  useEffect(() => {
    if (narrow) {
      setHovered(false);
      setKeyboardFocus(false);
    }
  }, [narrow]);
  // A mouse click leaves focus on the button even after the pointer exits.
  const pointerDown = useRef(false);
  const expanded = !narrow && (!collapsed || hovered || keyboardFocus);
  const rail = narrow || collapsed;
  const drawerLabel = language() === "zh" ? "打开导航菜单" : "Open navigation menu";
  const dark = resolvedTheme() === "dark";
  const lanRunning = data.data?.lan?.running === true;
  const status = lanRunning ? t("lanReady") : t("lanStopped");
  const deviceName = data.data?.device_label?.trim();
  const device = deviceName && deviceName !== data.data?.device_id ? deviceName : t("localOnly");
  const scan = scanSummary(data);
  const StatusIcon = lanRunning ? Radio : WifiOff;
  const PinIcon = collapsed ? Pin : PinOff;
  const details = cn(
    "transition-opacity duration-200 motion-reduce:transition-none",
    expanded ? "opacity-100" : "pointer-events-none opacity-0",
  );
  const rowDetails = cn("flex min-w-0 flex-1 items-center gap-2 pr-2", details);

  function navigation(drawer = false) {
    const indexedFiles = counts.files.toLocaleString("en-US");
    const sessions = counts.sessions?.toLocaleString("en-US");
    const sessionHint = sessions !== undefined
      ? language() === "zh"
        ? `${t("navSessions")} · 可浏览会话 ${sessions} 条（不含辅助文件） · 已索引文件 ${indexedFiles} 个（含辅助文件）`
        : `${t("navSessions")} · ${sessions} browsable sessions (excluding auxiliary files) · ${indexedFiles} indexed files (including auxiliary files)`
      : language() === "zh"
        ? `${t("navSessions")} · 已索引文件 ${indexedFiles} 个（含辅助文件）；可浏览会话数将在加载会话列表后显示`
        : `${t("navSessions")} · ${indexedFiles} indexed files (including auxiliary files); browsable session count appears after the session list loads`;
    return (
      <nav
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto px-2.5 py-1"
        aria-label={t("navGroup")}
        onPointerMove={trackProximity}
        onPointerLeave={resetProximity}
        onPointerCancel={resetProximity}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = data.view === item.view;
          const badge = badgeText(item.view, data, counts.sessions ?? counts.files);
          const label = t(item.labelKey);
          const hint = item.view === "sessions" ? sessionHint : narrow && !drawer ? label : undefined;
          return (
            <Hint key={item.view} label={hint} side="right" focusable={!drawer}>
              <Button
                variant="ghost"
                onClick={() => {
                  setView(item.view);
                  if (drawer && !collapsed) toggleCollapsed();
                }}
                aria-current={active ? "page" : undefined}
                className={cn(row, "sidebar-item relative", active && "bg-sidebar-accent text-foreground")}
              >
                <span aria-hidden="true" className="sidebar-accent-line absolute inset-y-2 left-0 w-0.5 rounded-full bg-brand" />
                <span className={iconSlot}><Icon strokeWidth={1.75} /></span>
                <span className={cn("flex min-w-0 flex-1 items-center gap-2 pr-2", !drawer && details)}>
                  <span className="sidebar-label min-w-0 flex-1 truncate text-left">{label}</span>
                  {badge && (
                    <span
                      aria-live={item.view === "sessions" ? "polite" : undefined}
                      aria-atomic={item.view === "sessions" || undefined}
                      className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[length:var(--text-small)] text-muted-foreground"
                    >
                      {badge}
                    </span>
                  )}
                </span>
              </Button>
            </Hint>
          );
        })}
      </nav>
    );
  }

  return (
    // Only pinning changes the flex footprint. Hover and focus resize the panel inside it.
    <div className={cn("relative h-full shrink-0", rail ? "w-[60px]" : "w-[236px]")}>
      <aside
        aria-label="Primary"
        data-collapsed={collapsed}
        data-expanded={narrow ? !collapsed : expanded}
        onMouseEnter={() => setHovered(!narrow)}
        onMouseLeave={() => {
          pointerDown.current = false;
          setHovered(false);
        }}
        onPointerDownCapture={() => {
          pointerDown.current = true;
          setKeyboardFocus(false);
        }}
        onPointerUpCapture={() => {
          pointerDown.current = false;
        }}
        onPointerCancel={() => {
          pointerDown.current = false;
        }}
        onFocusCapture={() => {
          if (!narrow && !pointerDown.current) setKeyboardFocus(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false);
        }}
        className={cn(
          "flex h-full flex-col overflow-clip border-r border-border bg-sidebar text-sidebar-foreground transition-[width,box-shadow] duration-200 ease-out motion-reduce:transition-none",
          rail ? "absolute inset-y-0 left-0 z-40" : "relative",
          expanded ? "w-[236px]" : "w-[60px]",
          collapsed && expanded && "shadow-[var(--shadow-panel)]",
        )}
      >
        <div className="flex h-16 shrink-0 items-center gap-1 px-2.5">
          <Hint label={t("whatsNew")} side="right">
            <Button
              variant="ghost"
              onClick={onOpenNews}
              aria-label={t("whatsNew")}
              className="h-11 min-w-10 flex-1 justify-start gap-1 overflow-hidden rounded-lg px-0 text-left hover:bg-sidebar-accent"
            >
              <span className={iconSlot}><BrandLogo size={32} /></span>
              <span className={cn("flex min-w-0 flex-col gap-0.5", details)}>
                <span className="text-[13px] font-semibold tracking-tight">SessionAtlas</span>
                <span className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                  {t("brandSub")}
                  <span className="rounded border border-border bg-surface px-1 font-mono text-[10px]">v{APP_VERSION}</span>
                </span>
              </span>
            </Button>
          </Hint>
          <Hint label={t(collapsed ? "tipSidebarPin" : "tipSidebarUnpin")} side="right">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleCollapsed}
              aria-label={t(collapsed ? "sidebarPin" : "sidebarUnpin")}
              aria-keyshortcuts={isMacOS() ? "Meta+B" : "Control+B"}
              aria-expanded={expanded}
              aria-pressed={!collapsed}
              hidden={!expanded}
              className={cn("text-muted-foreground", details, !expanded && "hidden")}
            >
              <PinIcon strokeWidth={1.75} />
            </Button>
          </Hint>
        </div>

        <div className="shrink-0 px-2.5">
          <Hint label={t("tipCmdTrigger")} side="right">
            <Button
              variant="ghost"
              onClick={onOpenCommand}
              aria-label={t("quickCmd")}
              className={cn(row, "border-border bg-surface text-[length:var(--text-small)] hover:border-border-strong")}
            >
              <span className={iconSlot}><Search strokeWidth={1.75} /></span>
              <span className={cn(rowDetails, "gap-1")}>
                <span className="flex-1 truncate text-left">{t("quickCmd")}</span>
                <kbd className="rounded border border-border bg-surface-2 px-1 py-px font-mono text-[10px]">
                  {isMacOS() ? "⌘K" : "Ctrl K"}
                </kbd>
              </span>
            </Button>
          </Hint>
        </div>

        {narrow ? (
          <Sheet open={!collapsed} onOpenChange={toggleCollapsed}>
            <Hint label={drawerLabel} side="right" focusable={false}>
              <SheetTrigger asChild>
                <Button
                  className="my-1 h-9 w-[38px] self-center text-muted-foreground"
                  variant="ghost"
                  aria-label={drawerLabel}
                  aria-keyshortcuts={isMacOS() ? "Meta+B" : "Control+B"}
                >
                  <Menu aria-hidden="true" strokeWidth={1.75} />
                </Button>
              </SheetTrigger>
            </Hint>
            <SheetContent
              side="left"
              data-navigation-drawer=""
              className="w-[min(86vw,236px)] bg-sidebar text-sidebar-foreground"
              aria-describedby={undefined}
            >
              <SheetTitle className="px-4 py-4 pr-12 font-semibold">{t("navGroup")}</SheetTitle>
              {navigation(true)}
            </SheetContent>
          </Sheet>
        ) : (
          <div className="mx-4 flex h-9 shrink-0 items-center pt-1">
            <span className={cn("whitespace-nowrap text-[length:var(--text-small)] font-medium uppercase tracking-[0.08em] text-muted-foreground", details)}>
              {t("navGroup")}
            </span>
          </div>
        )}
        {navigation()}

        <div className="flex shrink-0 flex-col gap-1 border-t border-border p-2.5">
          <Hint label={[device, status, scan].join("\n")} side="right">
            <div
              className={cn(
                "mb-1 flex items-center overflow-hidden rounded-lg border border-border bg-surface transition-[height] duration-200 motion-reduce:transition-none",
                expanded ? "h-16" : "h-10",
              )}
            >
              <span className={cn(iconSlot, lanRunning ? "text-success" : "text-muted-foreground")}>
                <StatusIcon className="size-[17px]" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className={cn("min-w-0 flex-1 whitespace-nowrap pr-2", details)}>
                <div className="truncate text-[12px] font-medium">{device}</div>
                <div className="flex justify-between gap-1 text-[10.5px] text-muted-foreground">
                  <span>Syncthing</span>
                  <span className={lanRunning ? "text-success" : undefined}>{status}</span>
                </div>
                <div className={cn("truncate text-[10.5px]", data.stale || !lanRunning ? "text-warning" : "text-muted-foreground")}>
                  {scan}
                </div>
              </div>
            </div>
          </Hint>
          <Hint label={t("tipThemeToggle")} side="right">
            <Button
              variant="ghost"
              onClick={() => void updateSettings({ theme: dark ? "light" : "dark" })}
              className={row}
              aria-label={t("tipThemeToggle")}
            >
              <span className={iconSlot}>{dark ? <Sun strokeWidth={1.75} /> : <Moon strokeWidth={1.75} />}</span>
              <span className={details}>{dark ? t("themeLight") : t("themeDark")}</span>
            </Button>
          </Hint>
          <Hint label={t("tipLangToggle")} side="right">
            <Button
              variant="ghost"
              onClick={() => void updateSettings({ language: data.prefs.language === "zh" ? "en" : "zh" })}
              className={row}
              aria-label={t("tipLangToggle")}
            >
              <span className={iconSlot}><Globe strokeWidth={1.75} /></span>
              <span className={details}>{data.prefs.language === "zh" ? "English" : "简体中文"}</span>
            </Button>
          </Hint>
        </div>
      </aside>
    </div>
  );
}
