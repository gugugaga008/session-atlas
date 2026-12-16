import {
  Activity,
  Archive,
  BookOpen,
  Cloud,
  Database,
  FileText,
  FolderOpen,
  Laptop,
  MessageSquareText,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/ui/tooltip";
import { openArchive, perform } from "@/api";
import { agentDisplayName } from "@/agents";
import { language, t } from "@/i18n";
import { copyText, formatBytes, formatRelative, numberFormat } from "@/lib/format";
import { setView } from "@/lib/navigation";
import { compactPath } from "@/lib/pathDisplay";
import { openSessionPreview } from "@/lib/previewActions";
import { titleLabel, titleTooltip } from "@/lib/sessionDisplay";
import { agentInfo, groupSourcesByAgent } from "@/lib/sources";
import { pushToast, state } from "@/state";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Source } from "@/types";

function KpiCard({
  label,
  icon: Icon,
  value,
  meta,
}: {
  label: string;
  icon: LucideIcon;
  value: string;
  meta: React.ReactNode;
}) {
  return (
    <Card className="min-w-0">
      <div className="p-[var(--card-pad)]">
        <div className="flex items-center justify-between gap-2 text-[length:var(--text-small)] text-muted-foreground">
          <span className="truncate">{label}</span>
          <Icon className="size-4 shrink-0" strokeWidth={1.75} />
        </div>
        <div className="mt-2 truncate font-mono text-[24px] font-semibold leading-none tracking-tight text-foreground">
          {value}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">{meta}</div>
      </div>
    </Card>
  );
}

function QuickAction({
  label,
  hint,
  icon: Icon,
  busy,
  onClick,
}: {
  label: string;
  hint: string;
  icon: LucideIcon;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <Hint label={hint} side="bottom">
      <Button variant="outline" size="sm" className="justify-start" onClick={onClick} disabled={busy}>
        <Icon className={busy ? "animate-spin" : undefined} strokeWidth={1.75} />
        <span>{label}</span>
      </Button>
    </Hint>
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

function AgentShare({ sources }: { sources: Source[] }) {
  const groups = groupSourcesByAgent(sources);
  const rows = Array.from(groups.entries())
    .map(([agent, list]) => ({
      agent,
      files: list.reduce((sum, source) => sum + source.files, 0),
      bytes: list.reduce((sum, source) => sum + source.bytes, 0),
    }))
    .sort((left, right) => right.bytes - left.bytes);
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);

  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="mb-2.5 text-[length:var(--text-small)] font-medium">
        {language() === "zh" ? "按 Agent 的本地来源体积" : "Local source size by agent"}
      </div>
      {rows.length ? (
        <div className="space-y-2">
          {rows.map((row) => {
            const info = agentInfo(row.agent);
            const share = total > 0 ? Math.max((row.bytes / total) * 100, row.bytes > 0 ? 2 : 0) : 0;
            return (
              <Hint
                key={row.agent}
                label={`${info.name} · ${numberFormat.format(row.files)} ${t("kpiLocal")} · ${formatBytes(row.bytes)} · ${share.toFixed(1)}%`}
                side="top"
              >
                <div className="grid grid-cols-[minmax(96px,1fr)_minmax(100px,2fr)_auto] items-center gap-2.5 text-[11.5px]">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <AgentBrandMark agent={row.agent} size={14} />
                    <span className="truncate">{agentDisplayName(row.agent)}</span>
                  </span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <span
                      className="block h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${share}%`, backgroundColor: info.color }}
                    />
                  </span>
                  <span className="whitespace-nowrap font-mono text-[10.5px] text-muted-foreground">
                    {numberFormat.format(row.files)} · {formatBytes(row.bytes)}
                  </span>
                </div>
              </Hint>
            );
          })}
        </div>
      ) : (
        <p className="text-[length:var(--text-small)] text-muted-foreground">{t("noData")}</p>
      )}
    </div>
  );
}

function StorageOverview({ sources }: { sources: Source[] }) {
  const data = state.data;
  const index = data?.index;
  const total = index ? index.local_bytes + index.remote_bytes + index.recovered_bytes : 0;
  const segments: [string, string, number, string][] = [
    ["local", t("segLocal"), index?.local_bytes ?? 0, "bg-brand"],
    ["remote", t("segRemote"), index?.remote_bytes ?? 0, "bg-info"],
    ["recovered", t("segRecovered"), index?.recovered_bytes ?? 0, "bg-warning"],
  ];

  async function copyRoot() {
    if (!data?.archive_root) return;
    const ok = await copyText(data.archive_root);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  return (
    <Card className="flex min-h-[360px] flex-col">
      <CardHeader className="pb-2">
        <SectionTitle
          title={t("storageTitle")}
          description={t("storageSub")}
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
        <Hint label={t("tipStorageBar")}>
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-3">
            {segments.map(([key, label, bytes, tone]) => {
              const width = total > 0 ? Math.max((bytes / total) * 100, bytes > 0 ? 1.5 : 0) : 0;
              return (
                <Hint key={key} label={`${label} ${formatBytes(bytes)}`}>
                  <span className={cn("h-full min-w-0", tone)} style={{ width: `${width}%` }} />
                </Hint>
              );
            })}
          </div>
        </Hint>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          {segments.map(([key, label, bytes, tone]) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", tone)} />
              {label} ({formatBytes(bytes)})
            </span>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-[8px] border border-border bg-surface-2 px-2.5 py-2">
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

        <AgentShare sources={sources} />
      </CardContent>
    </Card>
  );
}

function RecentSessions() {
  const recent = [...state.sessions.list]
    .filter((session) => session.mtime_ns > 0 || session.last_activity_ms)
    .sort((left, right) => {
      const leftTime = left.last_activity_ms ?? left.mtime_ns / 1e6;
      const rightTime = right.last_activity_ms ?? right.mtime_ns / 1e6;
      return rightTime - leftTime;
    })
    .slice(0, 6);

  return (
    <Card className="flex min-h-[360px] flex-col">
      <CardHeader className="pb-2">
        <SectionTitle
          title={t("recentTitle")}
          description={t("recentSub")}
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
        {recent.length ? (
          <div className="divide-y divide-border rounded-[8px] border border-border">
            {recent.map((session) => {
              const ms = session.last_activity_ms ?? session.mtime_ns / 1e6;
              return (
                <Hint key={`${session.device_id}|${session.source_id}|${session.relative_path}`} label={titleTooltip(session)} side="left">
                  <button
                    type="button"
                    onClick={() => openSessionPreview(session, state.sessions.list)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
          <EmptyState
            title={t("noSessions")}
            hint={language() === "zh" ? "索引完成后，最近活跃的会话会出现在这里。" : "Recent active sessions will appear here after indexing."}
            icon={<MessageSquareText className="size-4" strokeWidth={1.75} />}
          />
        )}
      </CardContent>
    </Card>
  );
}

function AgentCoverage({ sources }: { sources: Source[] }) {
  const groups = groupSourcesByAgent(sources);
  return (
    <Card>
      <CardHeader className="pb-2">
        <SectionTitle
          title={t("agentTitle")}
          description={t("agentSub")}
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
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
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
                    onClick={() => setView("sources")}
                    className="flex items-center gap-3 rounded-[9px] border border-border bg-surface p-3 text-left outline-none transition-colors hover:border-border-strong hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <AgentBrandMark agent={agent} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-semibold">{agentDisplayName(agent)}</span>
                        <Badge variant={status.variant}>{status.text}</Badge>
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                        {numberFormat.format(files)} · {formatBytes(bytes)}
                      </span>
                    </span>
                  </button>
                </Hint>
              );
            })}
          </div>
        ) : (
          <EmptyState title={t("noData")} icon={<FolderOpen className="size-4" strokeWidth={1.75} />} />
        )}
      </CardContent>
    </Card>
  );
}

export function OverviewPage() {
  const data = useAppState();
  if (!data.data) return <StartupOverview />;

  const archive = data.data;
  const index = archive.index;
  const sources = archive.sources ?? [];
  const peers = archive.lan?.peers ?? [];
  const online = peers.filter((peer) => peer.connected).length;
  const agentCount = new Set(sources.map((source) => source.agent.toLowerCase())).size;
  const remoteDevices = new Set((index?.sources ?? []).filter((source) => !source.local).map((source) => source.device_id)).size;
  const discoverBusy = data.pending.has("discover");
  const collectBusy = data.pending.has("collect");
  const indexedFiles = (index?.local_files ?? 0) + (index?.remote_files ?? 0);
  const catalogKnown = state.sessions.catalogLoaded;
  const browsableTotal = catalogKnown ? state.sessions.catalogTotal : 0;

  return (
    <Page>
      <PageHeader
        title={t("navOverview")}
        description={
          language() === "zh"
            ? "只读汇总本机 Agent 来源、归档健康度与局域网互备状态。"
            : "A read-only overview of local agent sources, archive health and LAN backup status."
        }
        actions={
          <>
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

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label={t("kpiLocal")}
          icon={FileText}
          value={numberFormat.format(index?.local_files ?? 0)}
          meta={
            <>
              <Badge variant="success">{t("kpiAgents", { n: agentCount })}</Badge>
              <span>{language() === "zh" ? "含辅助文件" : "Incl. auxiliary files"}</span>
              <span>{t("kpiNoCopy")}</span>
            </>
          }
        />
        <KpiCard
          label={t("kpiRemote")}
          icon={Cloud}
          value={numberFormat.format(index?.remote_files ?? 0)}
          meta={
            <>
              <Badge variant="info">latest/</Badge>
              <span>{language() === "zh" ? "含辅助文件" : "Incl. auxiliary files"}</span>
              <span>{t("kpiFromDevices", { n: remoteDevices })}</span>
            </>
          }
        />
        <KpiCard
          label={t("kpiSize")}
          icon={Database}
          value={formatBytes(index?.bytes ?? 0)}
          meta={
            <>
              <Badge variant={(index?.errors.length ?? 0) > 0 ? "warning" : "success"}>
                {t("kpiErrors", { n: index?.errors.length ?? 0 })}
              </Badge>
              <span>{t("kpiNoCopy")}</span>
            </>
          }
        />
        <KpiCard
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
              <span>{t("kpiOnline")}</span>
            </>
          }
        />
      </div>
      <div
        className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-[11.5px] text-muted-foreground"
        data-count-scope=""
      >
        <Badge variant="secondary">
          {catalogKnown
            ? language() === "zh"
              ? `可浏览会话 ${numberFormat.format(browsableTotal)} 条`
              : `${numberFormat.format(browsableTotal)} browsable sessions`
            : language() === "zh"
              ? "可浏览会话数待统计"
              : "Browsable sessions pending"}
        </Badge>
        <span>
          {catalogKnown
            ? language() === "zh"
              ? `共 ${numberFormat.format(indexedFiles)} 个已索引文件（含辅助文件）；会话列表与可浏览会话数不含辅助文件。`
              : `${numberFormat.format(indexedFiles)} indexed files (including auxiliary files); the session list and browsable count exclude auxiliary files.`
            : language() === "zh"
              ? `共 ${numberFormat.format(indexedFiles)} 个已索引文件（含辅助文件）；打开会话索引浏览后统计可浏览会话数。`
              : `${numberFormat.format(indexedFiles)} indexed files (including auxiliary files); open Session Browser to count browsable sessions.`}
        </span>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 p-3">
          <span className="mr-1 inline-flex items-center gap-1.5 text-[length:var(--text-small)] font-medium text-muted-foreground">
            <Activity className="size-3.5" strokeWidth={1.75} />
            {language() === "zh" ? "快速操作" : "Quick actions"}
          </span>
          <QuickAction
            label={t("btnDiscover")}
            hint={t("tipBtnDiscover")}
            icon={RefreshCw}
            busy={discoverBusy}
            onClick={() => void perform("discover")}
          />
          <QuickAction
            label={t("btnCollect")}
            hint={t("tipBtnCollect")}
            icon={ScanSearch}
            busy={collectBusy}
            onClick={() => void perform("collect")}
          />
          <QuickAction
            label={t("navSessions")}
            hint={t("tipViewAll")}
            icon={MessageSquareText}
            onClick={() => setView("sessions")}
          />
          <QuickAction
            label={t("navCards")}
            hint={t("navCards")}
            icon={BookOpen}
            onClick={() => setView("cards")}
          />
          <QuickAction
            label={t("navDevices")}
            hint={t("tipGenerateInvite")}
            icon={MonitorSmartphone}
            onClick={() => setView("devices")}
          />
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <StorageOverview sources={sources} />
        <RecentSessions />
      </div>

      <AgentCoverage sources={sources} />
    </Page>
  );
}
