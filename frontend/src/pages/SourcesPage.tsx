import { useId, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FolderOpen,
  LockKeyhole,
  RefreshCw,
  ScanSearch,
  Search,
  X,
} from "lucide-react";
import { AgentBrandMark } from "@/components/brand";
import { Page, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { openPath, perform, setSourceEnabled } from "@/api";
import { language, t } from "@/i18n";
import { copyText, formatBytes, numberFormat } from "@/lib/format";
import { compactPath } from "@/lib/pathDisplay";
import { agentInfo, groupSourcesByAgent, sourceDisplayName } from "@/lib/sources";
import { pushToast, state } from "@/state";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Source } from "@/types";

type SourceFilter = "all" | "active" | "partial" | "missing";

function zh(): boolean {
  return language() === "zh";
}

function statusFor(sources: Source[]) {
  const errors = sources.filter((source) => source.error).length;
  const existingSources = sources.filter((source) => source.exists);
  const existing = existingSources.length;
  if (errors) return { variant: "destructive" as const, text: t("statusError"), icon: AlertTriangle };
  if (existing === 0) return { variant: "secondary" as const, text: t("statusMissing"), icon: FolderOpen };
  if (existing < sources.length) return { variant: "warning" as const, text: t("statusPartial"), icon: AlertTriangle };
  const emptySources = existingSources.filter((source) => source.files === 0).length;
  if (emptySources === existingSources.length) {
    return {
      variant: "secondary" as const,
      text: zh() ? "空目录" : "Empty directories",
      icon: FolderOpen,
    };
  }
  if (emptySources > 0) {
    return {
      variant: "secondary" as const,
      text: zh() ? "部分为空" : "Some empty",
      icon: FolderOpen,
    };
  }
  return { variant: "success" as const, text: t("statusReady"), icon: CheckCircle2 };
}

function SourceActions({ source }: { source: Source }) {
  const [opening, setOpening] = useState(false);
  const [copying, setCopying] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const name = sourceDisplayName(source);

  async function openSource() {
    setOpening(true);
    try {
      await openPath(source.path, false);
    } finally {
      setOpening(false);
    }
  }

  async function copyPath() {
    setCopying(true);
    setAnnouncement("");
    const ok = await copyText(source.path);
    const result = ok ? t("copied") : t("copyFailed");
    setCopying(false);
    setAnnouncement(name + " · " + result);
    pushToast(result, ok ? "success" : "warning");
  }

  return (
    <div className="source-actions flex items-center gap-2" aria-busy={opening || copying}>
      <Hint label={t("tipOpenDir")}>
        <Button
          size="iconSm"
          variant="ghost"
          disabled={!source.exists || opening}
          aria-label={t("open") + " · " + name}
          onClick={() => void openSource()}
        >
          {opening ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
        </Button>
      </Hint>
      <Hint label={t("tipCopyPathBtn")}>
        <Button
          size="iconSm"
          variant="ghost"
          disabled={copying}
          aria-label={t("copyPath") + " · " + name}
          liveMessage={announcement}
          onClick={() => void copyPath()}
        >
          {copying ? <Spinner /> : <Copy strokeWidth={1.75} />}
        </Button>
      </Hint>
    </div>
  );
}

function emptyPolicy(enabled: boolean) {
  if (enabled) {
    return language() === "zh" ? "当前 0 条会话 · 新会话自动互备已开启" : "0 sessions now · Auto-backup on for new sessions";
  }
  return language() === "zh" ? "当前 0 条会话 · 新会话自动互备已关闭" : "0 sessions now · Auto-backup off for new sessions";
}

export function SourcesPage() {
  const data = useAppState();
  const policyId = useId();
  const [filter, setFilter] = useState<SourceFilter>(
    ["all", "active", "partial", "missing"].includes(state.sourceFilter)
      ? (state.sourceFilter as SourceFilter)
      : "all",
  );
  const [query, setQuery] = useState(state.sourceQuery);
  const [agentBusy, setAgentBusy] = useState<Set<string>>(new Set());
  const [sourceBusy, setSourceBusy] = useState<Set<string>>(new Set());

  if (!data.data) {
    return (
      <Page>
        <PageHeader title={t("sourcesPageTitle")} />
        <div className="grid gap-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Card key={index}>
              <div className="space-y-3 p-[var(--card-pad)]">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="h-4 w-40" />
                </div>
                <Skeleton className="h-12 w-full" />
              </div>
            </Card>
          ))}
        </div>
      </Page>
    );
  }

  const discoverBusy = data.pending.has("discover");
  const collectBusy = data.pending.has("collect");
  const groups = groupSourcesByAgent(data.data.sources ?? []);
  const needle = query.trim().toLowerCase();

  const visibleGroups = Array.from(groups.entries()).filter(([agent, list]) => {
    const existing = list.filter((source) => source.exists).length;
    const enabledAny = list.some((source) => source.enabled);
    if (filter === "active" && !enabledAny) return false;
    if (filter === "partial" && !(existing > 0 && existing < list.length)) return false;
    if (filter === "missing" && !(existing === 0 || !enabledAny)) return false;
    if (needle) {
      const hit =
        agentInfo(agent).name.toLowerCase().includes(needle) ||
        list.some((source) => source.path.toLowerCase().includes(needle));
      if (!hit) return false;
    }
    return true;
  });

  async function toggleAgent(agent: string, sources: Source[], enabled: boolean) {
    setAgentBusy((previous) => new Set(previous).add(agent));
    const ok = await setSourceEnabled(null, sources[0].agent, enabled);
    setAgentBusy((previous) => {
      const next = new Set(previous);
      next.delete(agent);
      return next;
    });
    if (ok) {
      pushToast(
        t(enabled ? "agentSyncOn" : "agentSyncOff", { name: agentInfo(agent).name }),
        enabled ? "success" : "warning",
      );
    }
  }

  async function toggleSource(source: Source, enabled: boolean) {
    setSourceBusy((previous) => new Set(previous).add(source.id));
    const ok = await setSourceEnabled(source.id, null, enabled);
    setSourceBusy((previous) => {
      const next = new Set(previous);
      next.delete(source.id);
      return next;
    });
    if (ok) {
      pushToast(
        t(enabled ? "sourceSyncOn" : "sourceSyncOff", { name: sourceDisplayName(source) }),
        enabled ? "success" : "warning",
      );
    }
  }

  return (
    <Page>
      <PageHeader
        title={t("sourcesPageTitle")}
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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          value={filter}
          onValueChange={(value) => {
            const next = value as SourceFilter;
            setFilter(next);
            state.sourceFilter = next;
          }}
        >
          <TabsList>
            {[
              ["all", t("filterAll")],
              ["active", t("filterActive")],
              ["partial", t("filterPartial")],
              ["missing", t("filterMissing")],
            ].map(([value, label]) => (
              <Hint key={value} label={`${t("tipFilterPill")} · ${label}`}>
                <TabsTrigger value={value}>{label}</TabsTrigger>
              </Hint>
            ))}
          </TabsList>
        </Tabs>
        <Hint label={t("tipSourceSearch")} focusable={false} side="bottom">
          <div className="relative w-[min(100%,280px)]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
            <Input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                state.sourceQuery = event.target.value;
              }}
              placeholder={t("searchSources")}
              className="pl-8 pr-8"
              aria-label={t("searchSources")}
            />
            {query ? (
              <Hint label={t("searchClear")}>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    state.sourceQuery = "";
                  }}
                  className="absolute right-2 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t("searchClear")}
                >
                  <X className="size-3" strokeWidth={1.75} />
                </button>
              </Hint>
            ) : null}
          </div>
        </Hint>
      </div>

      {visibleGroups.length ? (
        <div className="grid gap-3">
          {visibleGroups.map(([agent, sources]) => {
            const info = agentInfo(agent);
            const status = statusFor(sources);
            const StatusIcon = status.icon;
            const files = sources.reduce((sum, source) => sum + source.files, 0);
            const bytes = sources.reduce((sum, source) => sum + source.bytes, 0);
            const maxFiles = Math.max(...sources.map((source) => source.files), 1);
            const enabledCount = sources.filter((source) => source.enabled).length;
            const agentEnabled = enabledCount === sources.length;
            const agentMixed = enabledCount > 0 && enabledCount < sources.length;
            const busy = agentBusy.has(agent);
            const agentSwitchTip = agentMixed
              ? zh()
                ? `当前部分开启 ${enabledCount}/${sources.length}；点击将全部开启`
                : `Partially on ${enabledCount}/${sources.length}; click to enable all`
              : t("tipAgentSwitch");

            return (
              <Card key={agent} className="overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border p-[var(--card-pad)]">
                  <div className="flex min-w-0 items-start gap-3">
                    <AgentBrandMark agent={agent} size={28} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[14px] font-semibold tracking-tight">{info.name}</h2>
                        {agent === "antigravity" ? <Badge variant="brand">{t("agentNewBadge")}</Badge> : null}
                        <Badge variant={status.variant}>
                          <StatusIcon strokeWidth={1.75} />
                          {status.text}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11.5px] text-muted-foreground">
                        {t("subdirCount", { n: sources.length, files: numberFormat.format(files), bytes: formatBytes(bytes) })}
                      </p>
                    </div>
                  </div>
                  <div className="flex min-w-[220px] flex-1 flex-col gap-2 sm:max-w-sm">
                    <Hint label={t("subdirCount", { n: sources.length, files: numberFormat.format(files), bytes: formatBytes(bytes) })}>
                      <div className="flex h-2 overflow-hidden rounded-full bg-surface-3">
                        {sources.map((source) => (
                          <span
                            key={source.id}
                            className="h-full min-w-0 border-r border-surface last:border-r-0"
                            style={{
                              width:
                                source.files > 0
                                  ? `${Math.max((source.files / maxFiles) * 100, 6)}%`
                                  : "0%",
                              backgroundColor: info.color,
                            }}
                          />
                        ))}
                      </div>
                    </Hint>
                    <div className="flex items-center justify-end gap-2 text-[length:var(--text-small)]">
                      <span className="text-muted-foreground">{t("syncSwitch")}</span>
                      {agentMixed ? (
                        <Badge variant="warning" className="whitespace-nowrap" data-agent-partial="">
                          {zh()
                            ? `部分开启 ${enabledCount}/${sources.length}`
                            : `Partially on ${enabledCount}/${sources.length}`}
                        </Badge>
                      ) : null}
                      <Hint label={agentSwitchTip}>
                        <span className="inline-flex">
                          <Switch
                            checked={agentEnabled}
                            mixed={agentMixed}
                            busy={busy}
                            onCheckedChange={(checked) => void toggleAgent(agent, sources, checked)}
                            aria-label={
                              agentMixed
                                ? zh()
                                  ? `${info.name} 部分开启 ${enabledCount}/${sources.length}，点击全部开启`
                                  : `${info.name} partially on ${enabledCount}/${sources.length}, click to enable all`
                                : `${info.name} ${t("syncSwitch")}`
                            }
                          />
                        </span>
                      </Hint>
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-border">
                  {sources.map((source) => {
                    const sourcePending = sourceBusy.has(source.id);
                    const empty = source.exists && !source.error && source.files === 0;
                    const descriptionId = empty ? policyId + "-" + source.id : undefined;
                    return (
                      <div
                        key={source.id}
                        className="source-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto_auto]"
                      >
                        <div className="flex min-w-0 items-center gap-2 max-md:col-span-full">
                          <span
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              source.error
                                ? "bg-destructive"
                                : source.exists && source.files > 0
                                  ? "bg-success"
                                  : "bg-muted-foreground",
                            )}
                          />
                          <span className="truncate text-[12.5px] font-medium">{sourceDisplayName(source)}</span>
                        </div>
                        <Hint label={source.path} side="bottom">
                          <code
                            className="min-w-0 truncate text-[length:var(--text-small)] text-muted-foreground max-md:col-span-full"
                          >
                            {compactPath(source.path)}
                          </code>
                        </Hint>
                        <span className="whitespace-nowrap font-mono text-[length:var(--text-small)] text-muted-foreground md:text-right">
                          {source.error
                            ? t("statusError")
                            : source.exists
                              ? source.files === 0
                                ? zh()
                                  ? "空目录 · 0 B"
                                  : "Empty · 0 B"
                                : `${numberFormat.format(source.files)} · ${formatBytes(source.bytes)}`
                              : t("statusMissing")}
                        </span>
                        <div className="flex items-center justify-end gap-2">
                          <SourceActions source={source} />
                          <Hint label={t("tipSourceSwitch")}>
                            <span className="ml-1 inline-flex">
                              <Switch
                                checked={source.enabled}
                                busy={sourcePending}
                                disabled={!source.exists}
                                aria-describedby={descriptionId}
                                onCheckedChange={(checked) => void toggleSource(source, checked)}
                                aria-label={`${sourceDisplayName(source)} ${t("syncSwitch")}`}
                              />
                            </span>
                          </Hint>
                        </div>
                        {empty && (
                          <p id={descriptionId} className="col-span-full text-[length:var(--text-small)] text-muted-foreground md:pl-4">
                            {emptyPolicy(source.enabled)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title={t("sourcesEmpty")}
          hint={needle || filter !== "all" ? t("sourcesFilterHint") : t("sourcesDiscoverHint")}
          icon={<LockKeyhole className="size-4" strokeWidth={1.75} />}
        />
      )}
    </Page>
  );
}
