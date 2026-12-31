import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import {
  Archive,
  BookOpen,
  Cloud,
  Database,
  FolderOpen,
  Info,
  Laptop,
  MessageSquareText,
  MessagesSquare,
  MonitorSmartphone,
  RefreshCw,
  ScanSearch,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { AgentBrandMark } from "@/components/brand";
import { Page, PageHeader, SectionTitle } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { openArchive, perform } from "@/api";
import { agentDisplayName, normalizeAgent } from "@/agents";
import { language, t } from "@/i18n";
import { copyText, formatBytes, formatRelative, numberFormat } from "@/lib/format";
import { setView } from "@/lib/navigation";
import { compactPath } from "@/lib/pathDisplay";
import { openStandalonePreview } from "@/lib/previewActions";
import { openPreviewDrawerRequest } from "@/lib/previewController";
import { activityTime, overviewMetrics, overviewRevision, refreshOverviewData, type OverviewPeriod } from "@/lib/sessionData";
import { startOfDay } from "@/views/sessions/timePresets";
import { titleLabel, titleTooltip } from "@/lib/sessionDisplay";
import { agentInfo, groupSourcesByAgent } from "@/lib/sources";
import { keyOf, keyString, notifyState, pushToast, resolvedTheme, sameSessionKey, state } from "@/state";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { SessionKey, SessionSummary, Source } from "@/types";

const reducedMotion = "(prefers-reduced-motion: reduce)";

function updateGlow(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === "touch" || window.matchMedia(reducedMotion).matches) return;
  const tile = (event.target as Element).closest<HTMLElement>("[data-overview-tile]");
  if (!tile) return;
  const bounds = tile.getBoundingClientRect();
  tile.style.setProperty("--glow-x", `${event.clientX - bounds.left}px`);
  tile.style.setProperty("--glow-y", `${event.clientY - bounds.top}px`);
}

function Tile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card
      data-overview-tile=""
      className={cn(
        "relative min-w-0 before:pointer-events-none before:absolute before:-inset-px before:rounded-[inherit] before:opacity-0",
        "before:bg-[radial-gradient(170px_circle_at_var(--glow-x,-200px)_var(--glow-y,-200px),var(--brand),transparent)]",
        "before:p-px before:[mask-image:linear-gradient(black,black),linear-gradient(black,black)]",
        "before:[mask-clip:content-box,border-box] before:[mask-composite:exclude]",
        "motion-safe:before:transition-opacity motion-safe:before:duration-200 motion-safe:hover:before:opacity-60",
        className,
      )}
    >
      {children}
    </Card>
  );
}

function RollingNumber({ value, period }: { value: number; period: OverviewPeriod }) {
  const previous = useRef(period);
  const [display, setDisplay] = useState(value);
  const current = useRef(value);
  useLayoutEffect(() => {
    const switched = previous.current !== period;
    previous.current = period;
    const from = current.current;
    const motion = window.matchMedia(reducedMotion);
    if (!switched || motion.matches || from === value) {
      current.current = value;
      setDisplay(value);
      return;
    }
    const start = performance.now();
    let frame: number;
    function tick(now: number) {
      const progress = motion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 280));
      current.current = Math.round(value + (from - value) * (1 - progress) ** 3);
      setDisplay(current.current);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [period, value]);
  return <span className="tabular-nums">{numberFormat.format(display)}</span>;
}

function KpiCard({ label, icon: Icon, value, meta, className }: {
  label: string;
  icon: LucideIcon;
  value: ReactNode;
  meta: ReactNode;
  className: string;
}) {
  return (
    <Tile className={cn("flex flex-col gap-2 p-[var(--card-pad)]", className)}>
      <div className="flex items-center justify-between gap-1 text-[length:var(--text-small)] text-muted-foreground">
        <span>{label}</span>
        <Icon className="size-4 shrink-0" strokeWidth={1.75} />
      </div>
      <div className="truncate text-[23px] font-semibold leading-tight tabular-nums">{value}</div>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">{meta}</div>
    </Tile>
  );
}

function Coverage({ files }: { files: number }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1 rounded text-left text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {t("overviewCoverage", { n: numberFormat.format(files) })}
          <Info className="size-3.5 shrink-0" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={t("overviewCoverageTitle")} className="space-y-1 p-3 text-[length:var(--text-small)]">
        <div className="font-semibold">{t("overviewCoverageTitle")}</div>
        <p className="leading-relaxed text-muted-foreground">{t("overviewCoverageHint")}</p>
      </PopoverContent>
    </Popover>
  );
}

function StartupOverview() {
  return (
    <Page>
      <PageHeader
        title={t("navOverview")}
        description={language() === "zh" ? "正在读取本地归档与索引状态…" : "Loading local archive and index status…"}
      />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Card key={index}>
            <div className="space-y-3 p-[var(--card-pad)]">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-32" />
            </div>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 2 }).map((_, index) => (
          <Card key={index}>
            <div className="space-y-3 p-[var(--card-pad)]">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </Card>
        ))}
      </div>
    </Page>
  );
}

type Metrics = ReturnType<typeof overviewMetrics>;

function ActivityTrend({ metrics, period }: { metrics: Metrics; period: OverviewPeriod }) {
  const { points, monthly, delta, length } = metrics;
  const [cursor, setCursor] = useState<number | null>(null);
  const last = points.length - 1;
  const index = Math.min(cursor ?? last, last);
  const locale = language();
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    month: "short", day: monthly ? undefined : "numeric", year: monthly ? "numeric" : undefined,
  }), [monthly, locale]);
  const max = points.reduce((peak, point) => Math.max(peak, point.count), 1);
  const x = (i: number) => last ? 6 + (i / last) * 588 : 300;
  const y = (count: number) => 94 - (count / max) * 86;
  const line = points.map((point, i) => `${x(i)},${y(point.count)}`).join(" ");
  const point = points[index];
  const readout = t(point.count === 1 ? "overviewOnePoint" : "overviewPoint", {
    date: dateFormat.format(point.date), n: numberFormat.format(point.count),
  });
  const difference = (delta > 0 ? "+" : "") + numberFormat.format(delta);

  return (
    <CardContent className="flex flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[length:var(--text-small)]">
        <span className="font-medium tabular-nums" aria-live="polite">{readout}</span>
        <Badge variant={delta > 0 ? "success" : delta < 0 ? "warning" : "secondary"}>
          {t(period === "all" ? "overviewMonthDelta" : "overviewDelta", { days: length, delta: difference })}
        </Badge>
      </div>
      <svg
        viewBox="0 0 600 100"
        preserveAspectRatio="none"
        className="h-28 w-full flex-1 cursor-crosshair touch-pan-y rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="slider"
        tabIndex={0}
        aria-label={t("overviewTrend")}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={readout}
        onPointerMove={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          if (!width) return;
          const position = ((event.clientX - left) * 600 / width - 6) / 588;
          setCursor(Math.round(Math.min(1, Math.max(0, position)) * last));
        }}
        onPointerLeave={() => setCursor(null)}
        onBlur={() => setCursor(null)}
        onKeyDown={(event) => {
          switch (event.key) {
            case "Home": setCursor(0); break;
            case "End": setCursor(last); break;
            case "ArrowLeft": case "ArrowDown": setCursor(Math.max(0, index - 1)); break;
            case "ArrowRight": case "ArrowUp": setCursor(Math.min(last, index + 1)); break;
            default: return;
          }
          event.preventDefault();
        }}
      >
        {[8, 51, 94].map((height) => (
          <line key={height} x1="6" x2="594" y1={height} y2={height} stroke="var(--border)" strokeDasharray="3 4" />
        ))}
        {last > 0 ? <polygon points={`6,94 ${line} 594,94`} fill="var(--brand)" fillOpacity="0.08" /> : null}
        <polyline points={line} stroke="var(--brand)" fill="none" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <line x1={x(index)} x2={x(index)} y1="4" y2="96" stroke="var(--border-strong)" strokeDasharray="3 3" />
        <line x1="6" x2="594" y1={y(point.count)} y2={y(point.count)} stroke="var(--border-strong)" strokeDasharray="3 3" />
        <path d={`M${x(index)},${y(point.count)}h0`} stroke="var(--brand)" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{dateFormat.format(points[0].date)}</span>
        <span>{t(monthly ? "overviewMonth" : "overviewDay")}</span>
        {last > 0 ? <span>{dateFormat.format(points[last].date)}</span> : null}
      </div>
    </CardContent>
  );
}

interface Segment {
  label: string;
  bytes: number;
  color: string;
  agent?: string;
}

function Breakdown({ segments, label }: { segments: Segment[]; label: string }) {
  const total = segments.reduce((sum, segment) => sum + segment.bytes, 0);
  const [active, setActive] = useState<string | null>(null);
  const share = (bytes: number) => total ? (bytes / total) * 100 : 0;
  function highlight(name: string) {
    return {
      onPointerEnter: () => setActive(name),
      onPointerLeave: () => setActive(null),
      className: cn("motion-safe:transition-opacity motion-safe:duration-200", active && active !== name && "opacity-70"),
    };
  }
  return (
    <div role="group" aria-label={label} className="space-y-2">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-3">
        {segments.map((segment) => {
          const percent = share(segment.bytes);
          const ratio = percent > 0 && percent < 0.1 ? "<0.1" : percent.toFixed(1);
          return (
            <Hint key={segment.label} label={`${segment.label} · ${formatBytes(segment.bytes)} · ${ratio}%`}>
              <span
                {...highlight(segment.label)}
                style={{ width: `${percent}%`, backgroundColor: segment.color }}
                data-segment={segment.label}
              />
            </Hint>
          );
        })}
      </div>
      <div className={cn("gap-x-3 gap-y-1.5 text-[11px] text-foreground", segments[0]?.agent ? "grid" : "flex flex-wrap")}>
        {segments.map((segment) => {
          const attrs = highlight(segment.label);
          return (
            <div
              key={segment.label}
              {...attrs}
              data-legend={segment.label}
              className={cn(attrs.className, "flex items-center gap-1.5 rounded-[var(--radius)] px-1 py-0.5", active === segment.label && "bg-surface-2")}
            >
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
              {segment.agent ? <AgentBrandMark agent={segment.agent} size={14} /> : null}
              <span className="min-w-0 flex-1 truncate">{segment.label}</span>
              <span className="tabular-nums">{formatBytes(segment.bytes)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Keep the small swatches distinct on both card surfaces, independently of logo colors.
const agentColors: Record<string, [string, string]> = {
  antigravity: ["#1d4ed8", "#93c5fd"],
  claude: ["#a5441b", "#fdba74"],
  codex: ["#0f766e", "#5eead4"],
  "deepseek-harness": ["#9d174d", "#f9a8d4"],
  pi: ["#5b21b6", "#c4b5fd"],
};

function StorageOverview({ sources }: { sources: Source[] }) {
  const data = state.data;
  const index = data?.index;
  const segments = [
    { label: t("segLocal"), bytes: index?.local_bytes ?? 0, color: "var(--brand)" },
    { label: t("segRemote"), bytes: index?.remote_bytes ?? 0, color: "var(--info)" },
    { label: t("segRecovered"), bytes: index?.recovered_bytes ?? 0, color: "var(--success)" },
  ];
  const theme = resolvedTheme() === "dark" ? 1 : 0;
  const agents = Array.from(groupSourcesByAgent(sources), ([agent, list], i) => ({
    agent,
    label: agentDisplayName(agent),
    bytes: list.reduce((sum, source) => sum + source.bytes, 0),
    color: agentColors[normalizeAgent(agent)]?.[theme] ?? `hsl(${(i * 137) % 360} 50% ${theme ? 75 : 30}%)`,
  })).sort((left, right) => right.bytes - left.bytes);

  async function copyRoot() {
    if (!data?.archive_root) return;
    const ok = await copyText(data.archive_root);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  return (
    <Tile className="col-span-full lg:col-span-5">
      <CardHeader className="block pb-2">
        <SectionTitle
          title={t("storageTitle")}
          action={
            <Hint label={t("tipManageDir")}>
              <Button size="sm" variant="ghost" onClick={() => setView("devices")}>
                {t("manageDir")}
              </Button>
            </Hint>
          }
        />
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <Breakdown segments={segments} label={t("tipStorageBar")} />
        <div className="mt-3 flex items-center gap-2 rounded-[8px] bg-surface-2 px-2.5 py-2">
          <Archive className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <Hint label={data?.archive_root ?? t("noData")} side="bottom">
            <code
              className="min-w-0 flex-1 truncate text-[11.5px]"
            >
              {compactPath(data?.archive_root ?? t("noData"), 34)}
            </code>
          </Hint>
          <Hint label={t("tipCopyPathBtn")}>
            <Button size="xs" variant="outline" onClick={() => void copyRoot()}>
              {t("copyPath")}
            </Button>
          </Hint>
          <Hint label={t("tipOpenArchive")}>
            <Button size="xs" variant="ghost" onClick={() => void openArchive()}>
              <FolderOpen strokeWidth={1.75} />
              {t("openDir")}
            </Button>
          </Hint>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
          <span>{t("kpiLocal")} · {numberFormat.format(index?.local_files ?? 0)}</span>
          <span>{t("kpiRemote")} · {numberFormat.format(index?.remote_files ?? 0)}</span>
          <span>{t("overviewAux")}</span>
        </div>
        {agents.length ? (
          <div className="mt-4 space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-small)]">
              <span className="font-medium">{t("overviewSources")}</span>
            </div>
            <Breakdown segments={agents} label={t("overviewSources")} />
          </div>
        ) : null}
      </CardContent>
    </Tile>
  );
}

function openRecent(session: SessionSummary, recent: SessionSummary[]) {
  const keys = recent.map(keyOf);
  const context = { keys, total: keys.length, source: "overview" };
  function popout(key: SessionKey, turn?: number) {
    const target = recent.find((item) => sameSessionKey(item, key)) ?? session;
    openStandalonePreview(key, titleLabel(target), turn, context);
  }
  const key = keyOf(session);
  if (state.prefs.default_preview_mode === "window") return popout(key);
  openPreviewDrawerRequest({
    key, keys, total: keys.length, onPopout: popout,
    onRequestMore: async () => context,
    onClosed: () => {
      state.sessions.previewKey = null;
      notifyState();
    },
  });
}

function RecentSessions({ recent, failed }: { recent?: SessionSummary[]; failed: boolean }) {
  return (
    <Tile className="col-span-full lg:col-span-7">
      <CardHeader className="block pb-2">
        <SectionTitle
          title={t("recentTitle")}
          action={
            <Hint label={t("tipViewAll")}>
              <Button size="sm" variant="ghost" onClick={() => setView("sessions")}>
                {t("viewAll")}
              </Button>
            </Hint>
          }
        />
      </CardHeader>
      <CardContent className="min-h-0 flex-1">
        {!recent ? (
          failed ? <span className="text-muted-foreground">—</span> : <Skeleton className="h-32" />
        ) : recent.length ? (
          <div className="divide-y divide-border">
            {recent.map((session) => {
              const ms = activityTime(session);
              return (
                <Hint key={keyString(session)} label={titleTooltip(session)} side="left">
                  <button
                    type="button"
                    onClick={() => openRecent(session, recent)}
                    className="flex w-full items-center gap-3 rounded-[var(--radius)] px-1.5 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-[12.5px] font-medium">{titleLabel(session)}</span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <AgentBrandMark agent={session.agent} size={14} />
                          {agentDisplayName(session.agent)}
                        </span>
                        <span>·</span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-px",
                            session.local ? "bg-success-soft text-success" : "bg-info-soft text-info",
                          )}
                        >
                          {session.local ? (
                            <Laptop className="size-2.5" strokeWidth={1.75} />
                          ) : (
                            <Cloud className="size-2.5" strokeWidth={1.75} />
                          )}
                          {session.local ? t("localOnly") : session.device_label || t("remoteDevice")}
                        </span>
                        <span>·</span>
                        <span>{t("turns", { n: session.turns })}</span>
                      </span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">
                      {formatRelative(ms, language())}
                    </span>
                  </button>
                </Hint>
              );
            })}
          </div>
        ) : (
          <EmptyState title={t("overviewNoRecent")} icon={<MessageSquareText className="size-4" strokeWidth={1.75} />} />
        )}
      </CardContent>
    </Tile>
  );
}

function AgentCoverage({ sources }: { sources: Source[] }) {
  const groups = groupSourcesByAgent(sources);
  return (
    <Tile className="col-span-full lg:col-span-5">
      <CardHeader className="block pb-2">
        <SectionTitle
          title={t("agentTitle")}
          action={
            <Hint label={t("tipManageSources")}>
              <Button size="sm" variant="ghost" onClick={() => setView("sources")}>
                {t("manageSources")}
              </Button>
            </Hint>
          }
        />
      </CardHeader>
      <CardContent>
        {groups.size ? (
          <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {Array.from(groups.entries()).map(([agent, list]) => {
              const exists = list.some((source) => source.exists);
              const enabled = list.some((source) => source.enabled);
              const errors = list.some((source) => source.error);
              const files = list.reduce((sum, source) => sum + source.files, 0);
              const bytes = list.reduce((sum, source) => sum + source.bytes, 0);
              const status = errors
                ? { variant: "destructive" as const, text: t("statusError") }
                : exists && enabled
                  ? { variant: "success" as const, text: t("statusReady") }
                  : exists
                    ? { variant: "secondary" as const, text: t("statusPaused") }
                    : { variant: "secondary" as const, text: t("statusMissing") };
              return (
                <Hint key={agent} label={`${agentInfo(agent).name} · ${t("tipAgentMini")}`} side="top">
                  <button
                    type="button"
                    onClick={() => {
                      state.sourceQuery = agentInfo(agent).name;
                      state.sourceFilter = "all";
                      setView("sources");
                    }}
                    className="flex min-w-0 items-center gap-2 rounded-[var(--radius)] p-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AgentBrandMark agent={agent} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1">
                        <span className="truncate text-[12.5px] font-semibold">{agentDisplayName(agent)}</span>
                        <Badge variant={status.variant}>{status.text}</Badge>
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {t(files === 1 ? "overviewOneFile" : "overviewFileCount", { n: numberFormat.format(files) })} · {formatBytes(bytes)}
                      </span>
                    </span>
                  </button>
                </Hint>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={t("sourcesEmpty")}
            hint={t("sourcesDiscoverHint")}
            icon={<FolderOpen className="size-4" strokeWidth={1.75} />}
          />
        )}
      </CardContent>
    </Tile>
  );
}

export function OverviewPage() {
  const data = useAppState();
  const [period, setPeriod] = useState<OverviewPeriod>("all");
  const archive = data.data;
  const revision = archive && overviewRevision(archive);
  useEffect(() => {
    if (revision) void refreshOverviewData();
  }, [revision]);
  const cache = data.overview;
  const snapshot = cache.archiveRoot === archive?.archive_root ? cache.snapshot : null;
  const today = startOfDay();
  const metrics = useMemo(() => snapshot && overviewMetrics(snapshot, period, today), [snapshot, period, today]);
  if (!archive) return <StartupOverview />;

  const index = archive.index;
  const sources = archive.sources ?? [];
  const peers = archive.lan?.peers ?? [];
  const online = peers.filter((peer) => peer.connected).length;
  const discoverBusy = data.pending.has("discover");
  const collectBusy = data.pending.has("collect");
  const indexedFiles = (index?.local_files ?? 0) + (index?.remote_files ?? 0);
  const firstPage = revision === cache.revision ? cache.firstPage : null;
  const catalogCount = data.sessions.catalogLoaded ? data.sessions.catalogTotal : null;
  const count = metrics?.count ?? (period === "all" ? firstPage?.total ?? catalogCount : null);

  return (
    <Page className="gap-3">
      <PageHeader
        title={t("navOverview")}
        actions={
          <>
            <div role="group" aria-label={t("overviewPeriod")} className="flex items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
              {(["7d", "30d", "all"] as const).map((range) => (
                <Button
                  key={range}
                  size="xs"
                  variant="ghost"
                  aria-pressed={period === range}
                  disabled={!metrics}
                  onClick={() => setPeriod(range)}
                  className="text-muted-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
                >
                  {t(range === "all" ? "presetAll" : `preset${range}`)}
                </Button>
              ))}
            </div>
            <Hint label={t("tipBtnDiscover")}>
              <Button size="sm" onClick={() => void perform("discover")} disabled={discoverBusy}>
                <RefreshCw className={discoverBusy ? "animate-spin" : undefined} strokeWidth={1.75} />
                {discoverBusy ? t("discovering") : t("btnDiscover")}
              </Button>
            </Hint>
            <Hint label={t("tipBtnCollect")}>
              <Button size="sm" variant="default" onClick={() => void perform("collect")} disabled={collectBusy}>
                <ScanSearch className={collectBusy ? "animate-spin" : undefined} strokeWidth={1.75} />
                {collectBusy ? t("collecting") : t("btnCollect")}
              </Button>
            </Hint>
          </>
        }
      />

      {cache.failed ? (
        <div role="alert" className="flex items-center gap-2 text-[length:var(--text-small)] text-destructive">
          {t("overviewLoadFailed")}
          <Button size="sm" onClick={() => void refreshOverviewData()}>{t("retry")}</Button>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-12" onPointerMove={updateGlow} data-overview-grid="">
        <Tile className="flex flex-col gap-2 p-[var(--card-pad)] lg:col-span-4">
          <div className="flex items-center justify-between gap-1 text-[length:var(--text-small)] font-medium">
            {t("overviewSessions")}
            <MessageSquareText className="size-4 shrink-0 text-brand" strokeWidth={1.75} />
          </div>
          <div data-count-scope="" className="flex flex-1 flex-col justify-between gap-2">
            <div className="text-[26px] font-semibold leading-tight tracking-tight">
              {count === null ? "—" : (
                <>
                  <RollingNumber value={count} period={period} />
                  <span className="sr-only">{language() === "zh" ? " 条可浏览会话" : " browsable sessions"}</span>
                </>
              )}
            </div>
            <Coverage files={indexedFiles} />
          </div>
        </Tile>
        <KpiCard
          className="lg:col-span-3"
          label={t("overviewTurns")}
          icon={MessagesSquare}
          value={metrics ? <RollingNumber value={metrics.turns} period={period} /> : "—"}
          meta={t("overviewTurnHint")}
        />
        <KpiCard
          className="lg:col-span-3"
          label={t("kpiSize")}
          icon={Database}
          value={formatBytes(index?.bytes ?? 0)}
          meta={
            <>
              <span>{t("overviewAux")}</span>
              {index?.errors.length ? <Badge variant="warning">{t("kpiErrors", { n: index.errors.length })}</Badge> : null}
            </>
          }
        />
        <KpiCard
          className="lg:col-span-2"
          label={t("kpiPeers")}
          icon={Wifi}
          value={`${online} / ${peers.length}`}
          meta={
            <>
              {peers.length === 0 ? (
                <Badge variant="secondary">{t("kpiNoPeers")}</Badge>
              ) : archive.lan && archive.lan.completion < 99.999 ? (
                <Badge variant="warning">{t("kpiSyncing", { n: Math.round(archive.lan.completion) })}</Badge>
              ) : (
                <Badge variant="success">{t("peerOnline")}</Badge>
              )}
            </>
          }
        />
        <AgentCoverage sources={sources} />
        <Tile className="col-span-full flex flex-col justify-between lg:col-span-7">
          <CardHeader>
            <SectionTitle title={t("overviewTrend")} />
            {cache.loading && !metrics ? <Spinner label={t("noData")} /> : null}
          </CardHeader>
          {metrics ? <ActivityTrend key={period} metrics={metrics} period={period} /> : (
            <CardContent>{cache.failed ? "—" : <Skeleton className="h-36" />}</CardContent>
          )}
        </Tile>
        <StorageOverview sources={sources} />
        <RecentSessions recent={metrics?.recent ?? firstPage?.recent} failed={cache.failed} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setView("sessions")}>
          <MessageSquareText strokeWidth={1.75} />{t("navSessions")}
        </Button>
        <Button size="sm" onClick={() => setView("cards")}>
          <BookOpen strokeWidth={1.75} />{t("navCards")}
        </Button>
        <Button size="sm" onClick={() => setView("devices")}>
          <MonitorSmartphone strokeWidth={1.75} />{t("navDevices")}
        </Button>
      </div>
    </Page>
  );
}
