import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  FolderOpen,
  Globe,
  LayoutGrid,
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
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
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
  const collapsed = collapsedProp ?? sidebarCollapsed();
  const toggleCollapsed = onToggleCollapsed ?? (() => setSidebarCollapsed(!collapsed));
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  // A mouse click leaves focus on the button even after the pointer exits.
  const pointerDown = useRef(false);
  const expanded = !collapsed || hovered || keyboardFocus;
  const dark = resolvedTheme() === "dark";
  const lanRunning = data.data?.lan?.running === true;
  const status = lanRunning ? t("lanReady") : t("lanStopped");
  const device = data.data?.device_label || data.data?.device_id || "—";
  const scan = scanSummary(data);
  const StatusIcon = lanRunning ? Radio : WifiOff;
  const PinIcon = collapsed ? Pin : PinOff;
  const details = cn(
    "transition-opacity duration-200 motion-reduce:transition-none",
    expanded ? "opacity-100" : "pointer-events-none opacity-0",
  );
  const rowDetails = cn("flex min-w-0 flex-1 items-center gap-2 pr-2", details);

  return (
    // Only pinning changes the flex footprint. Hover and focus resize the panel inside it.
    <div className={cn("relative h-full shrink-0", collapsed ? "w-[60px]" : "w-[236px]")}>
      <aside
        aria-label="Primary"
        data-collapsed={collapsed}
        data-expanded={expanded}
        onMouseEnter={() => setHovered(true)}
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
          if (!pointerDown.current) setKeyboardFocus(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false);
        }}
        className={cn(
          "flex h-full flex-col overflow-clip border-r border-border bg-sidebar text-sidebar-foreground transition-[width,box-shadow] duration-200 ease-out motion-reduce:transition-none",
          collapsed ? "absolute inset-y-0 left-0 z-40" : "relative",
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

        <div className="mx-4 flex h-9 shrink-0 items-center pt-1">
          <span className={cn("whitespace-nowrap text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground", details)}>
            {t("navGroup")}
          </span>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto px-2.5 py-1" aria-label={t("navGroup")}>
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
                : undefined;
            return (
              <Hint key={item.view} label={tooltipLabel} side="right">
                <Button
                  variant="ghost"
                  onClick={() => setView(item.view)}
                  aria-current={active ? "page" : undefined}
                  className={cn(row, "group/sidebar relative", active && "bg-sidebar-accent text-foreground")}
                >
                  {active && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-brand" />}
                  <span className={iconSlot}><Icon strokeWidth={1.75} /></span>
                  <span className={rowDetails}>
                    <span className="min-w-0 flex-1 truncate text-left transition-transform duration-200 motion-safe:group-hover/sidebar:translate-x-1">
                      {label}
                    </span>
                    {badge && (
                      <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {badge}
                      </span>
                    )}
                  </span>
                </Button>
              </Hint>
            );
          })}
        </nav>

        <div className="flex shrink-0 flex-col gap-1 border-t border-border p-2.5">
          <Hint label={[data.data?.device_label, data.data?.device_id, status, scan].filter(Boolean).join("\n")} side="right">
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
