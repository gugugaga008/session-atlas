import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  Copy,
  FileSearch,
  Search,
  Trash2,
} from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import {
  aiDigestsDelete,
  aiDigestsGenerate,
  aiDigestsList,
  findSessionsByFile,
} from "@/aiApi";
import type { DigestItem, FileSearchMatch, FileSearchResult } from "@/aiTypes";
import { language, t } from "@/i18n";
import { copyText } from "@/lib/format";
import { pushToast } from "@/state";
import type { SessionKey } from "@/types";
import { cn } from "@/lib/utils";

function zh(): boolean {
  return language() === "zh";
}

function fmtDate(ms?: number, mtimeNs?: number): string {
  const value = ms && ms > 0 ? ms : mtimeNs ? Math.floor(mtimeNs / 1e6) : 0;
  if (!value) return "";
  return new Date(value).toLocaleString();
}

export function FileSearchDialog({
  open,
  onOpenChange,
  onJump,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJump: (key: SessionKey, turnIndex: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("all");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FileSearchResult | null>(null);
  const [searched, setSearched] = useState(false);

  async function runSearch(nextQuery = query, nextAction = action): Promise<void> {
    if (busy) return;
    setBusy(true);
    const response = await findSessionsByFile({
      q: nextQuery.trim(),
      action: nextAction,
      limit: 100,
    });
    setBusy(false);
    setSearched(true);
    if (response) setResult(response);
  }

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setAction("all");
    setResult(null);
    setSearched(false);
    setBusy(false);
    void findSessionsByFile({ q: "", action: "all", limit: 100 }).then((response) => {
      if (response) {
        setResult(response);
        setSearched(true);
      }
    });
  }, [open]);

  const actionOptions = [
    { value: "all", label: zh() ? "全部操作" : "All actions" },
    { value: "modified", label: zh() ? "仅修改（编辑/写入）" : "Modified (Edit/Write)" },
    { value: "edit", label: zh() ? "仅编辑" : "Edits only" },
    { value: "write", label: zh() ? "仅写入" : "Writes only" },
    { value: "read", label: zh() ? "仅读取" : "Reads only" },
  ];

  const matches: FileSearchMatch[] = result?.matches ?? [];
  const total = result?.total ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" closeLabel={zh() ? "关闭" : "Close"}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSearch className="size-4 text-brand" strokeWidth={1.75} />
            <span>{zh() ? "按文件反查会话" : "Find Sessions by File"}</span>
          </DialogTitle>
          <DialogDescription>
            {zh()
              ? "输入文件名或路径片段（如 daemon.go 或 internal/service/daemon.go），定位所有读取、编辑或写入过该文件的历史会话"
              : "Enter a filename or path fragment to find all sessions that read, edited, or wrote it"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Hint
              label={zh() ? "按文件名或路径片段搜索" : "Search by filename or path fragment"}
              focusable={false}
            >
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void runSearch();
                  }
                }}
                placeholder={zh() ? "输入文件名或路径片段…" : "Filename or path fragment…"}
                aria-label={zh() ? "文件名或路径片段" : "Filename or path fragment"}
                className="min-w-[230px] flex-1"
              />
            </Hint>
            <Hint label={zh() ? "按文件操作类型筛选" : "Filter by file action"}>
              <div className="w-[180px]">
                <SelectField
                  value={action}
                  onValueChange={(value) => {
                    setAction(value);
                    void runSearch(query, value);
                  }}
                  options={actionOptions}
                  ariaLabel={zh() ? "文件操作类型" : "File action"}
                />
              </div>
            </Hint>
            <Hint label={zh() ? "执行文件反查" : "Search sessions by file"}>
              <Button variant="brand" size="sm" disabled={busy} onClick={() => void runSearch()}>
                {busy ? <Spinner /> : <Search strokeWidth={1.75} />}
                <span>{busy ? (zh() ? "查询中…" : "Searching…") : zh() ? "反查会话" : "Search"}</span>
              </Button>
            </Hint>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              {busy
                ? zh()
                  ? "正在检索文件索引…"
                  : "Searching file index…"
                : searched
                  ? zh()
                    ? `命中 ${total} 条文件记录`
                    : `${total} matching file record(s)`
                  : ""}
            </span>
            {matches.length ? (
              <Badge variant="secondary">
                {zh() ? "点击结果直接定位到会话轮次" : "Click a result to jump to its turn"}
              </Badge>
            ) : null}
          </div>

          <div className="min-h-[340px] max-h-[54vh] space-y-1.5 overflow-y-auto">
            {matches.length ? (
              matches.map((match, index) => (
                <Hint
                  key={`${match.device_id}|${match.source_id}|${match.relative_path}|${match.file_path}|${index}`}
                  label={`${match.file_path}\n${match.ai_title || match.title || match.relative_path}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onJump(
                        {
                          device_id: match.device_id,
                          source_id: match.source_id,
                          relative_path: match.relative_path,
                        },
                        match.first_turn || 0,
                      );
                    }}
                    className="w-full rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-left outline-none transition-colors hover:border-brand/50 hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <code className="min-w-0 break-all font-mono text-[11.5px] text-foreground">
                        {match.file_path}
                      </code>
                      <div className="flex shrink-0 flex-wrap items-center gap-1">
                        <Badge variant="brand">{match.agent}</Badge>
                        {match.edits ? (
                          <Badge variant="success">
                            {zh() ? "编辑" : "Edit"} {match.edits}
                          </Badge>
                        ) : null}
                        {match.writes ? (
                          <Badge variant="warning">
                            {zh() ? "写入" : "Write"} {match.writes}
                          </Badge>
                        ) : null}
                        {match.reads ? (
                          <Badge variant="secondary">
                            {zh() ? "读取" : "Read"} {match.reads}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-1 truncate text-[11px] text-muted-foreground">
                      {[
                        match.ai_title || match.title || match.relative_path,
                        match.project,
                        match.device_label || match.device_id,
                        zh()
                          ? `第 ${match.first_turn + 1} 条消息起`
                          : `From message #${match.first_turn + 1}`,
                        fmtDate(match.last_activity_ms, match.mtime_ns),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </button>
                </Hint>
              ))
            ) : !busy && searched ? (
              <EmptyState
                title={zh() ? "未找到匹配的文件记录" : "No matching files found"}
                hint={
                  zh()
                    ? "试试输入更短的文件名，或切换为「全部操作」"
                    : "Try a shorter filename or switch to All actions"
                }
              />
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "关闭文件反查对话框" : "Close the file lookup dialog"}>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              {zh() ? "关闭" : "Close"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type DigestPreset = "today" | "yesterday" | "this_week" | "last_week";

export function DigestsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [digests, setDigests] = useState<DigestItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setSelectedId("");
    setKindFilter("all");
    void aiDigestsList("all").then((items) => {
      setLoading(false);
      if (items) {
        setDigests(items);
        if (items.length) setSelectedId(items[0].id);
      }
    });
  }, [open]);

  const filtered = useMemo(
    () => digests.filter((digest) => kindFilter === "all" || digest.kind === kindFilter),
    [digests, kindFilter],
  );
  const active = filtered.find((digest) => digest.id === selectedId) ?? filtered[0] ?? null;

  useEffect(() => {
    if (active && active.id !== selectedId) setSelectedId(active.id);
  }, [active, selectedId]);

  async function generate(
    kind: "daily" | "weekly",
    preset: DigestPreset,
  ): Promise<void> {
    const id = `${kind}-${preset}`;
    if (busyKey) return;
    setBusyKey(id);
    const response = await aiDigestsGenerate({ kind, preset });
    setBusyKey(null);
    if (!response?.list) return;
    setDigests(response.list);
    if (response.digest) setSelectedId(response.digest.id);
    pushToast(zh() ? "复盘已生成并保存" : "Digest generated and saved", "success");
  }

  async function removeDigest(id: string): Promise<void> {
    const updated = await aiDigestsDelete(id);
    if (!updated) return;
    setDigests(updated);
    setSelectedId("");
    pushToast(zh() ? "复盘已删除" : "Digest deleted", "success");
  }

  async function copyDigest(digest: DigestItem): Promise<void> {
    const ok = await copyText(`# ${digest.title}\n\n${digest.content}`);
    pushToast(
      ok ? (zh() ? "已复制复盘内容" : "Copied digest") : t("copyFailed"),
      ok ? "success" : "warning",
    );
  }

  const generationActions: { id: string; label: string; kind: "daily" | "weekly"; preset: DigestPreset; primary?: boolean }[] = [
    {
      id: "daily-today",
      label: zh() ? "生成今日日报" : "Today's Daily",
      kind: "daily",
      preset: "today",
      primary: true,
    },
    {
      id: "daily-yesterday",
      label: zh() ? "生成昨日日报" : "Yesterday's Daily",
      kind: "daily",
      preset: "yesterday",
    },
    {
      id: "weekly-this",
      label: zh() ? "生成本周周报" : "This Week",
      kind: "weekly",
      preset: "this_week",
    },
    {
      id: "weekly-last",
      label: zh() ? "生成上周周报" : "Last Week",
      kind: "weekly",
      preset: "last_week",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => !busyKey && onOpenChange(next)}>
      <DialogContent size="xl" closeLabel={zh() ? "关闭" : "Close"}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="size-4 text-brand" strokeWidth={1.75} />
            <span>{zh() ? "日报与周报工作流" : "Daily & Weekly Digests"}</span>
          </DialogTitle>
          <DialogDescription>
            {zh()
              ? "按时间窗口自动聚合有效会话（过滤短噪音）并按项目生成复盘；产物保存在 ai-meta/digests/ 并随 Syncthing 同步"
              : "Aggregate qualifying sessions by project into daily/weekly digests stored under ai-meta/digests/ and synced across devices"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {generationActions.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={item.primary ? "brand" : "outline"}
                disabled={busyKey !== null}
                onClick={() => void generate(item.kind, item.preset)}
              >
                {busyKey === `${item.kind}-${item.preset}` ? <Spinner /> : null}
                <span>{item.label}</span>
              </Button>
            ))}
            <Hint
              label={zh() ? "筛选日报或周报" : "Filter daily or weekly digests"}
              side="bottom"
              collisionPadding={12}
            >
              <div className="ml-auto w-[130px]">
                <SelectField
                  value={kindFilter}
                  onValueChange={setKindFilter}
                  options={[
                    { value: "all", label: zh() ? "全部" : "All" },
                    { value: "daily", label: zh() ? "仅日报" : "Daily" },
                    { value: "weekly", label: zh() ? "仅周报" : "Weekly" },
                  ]}
                  ariaLabel={zh() ? "复盘类型" : "Digest kind"}
                />
              </div>
            </Hint>
          </div>

          {loading ? (
            <Alert>
              <Spinner label={zh() ? "正在读取历史复盘…" : "Loading digests…"} />
            </Alert>
          ) : null}

          <div className="grid min-h-[360px] max-h-[56vh] grid-cols-1 gap-3 md:grid-cols-[240px_minmax(0,1fr)]">
            <div className="flex min-h-0 flex-col gap-1 overflow-y-auto border-b border-border pb-2 md:border-b-0 md:border-r md:pb-0 md:pr-3">
              {filtered.length ? (
                filtered.map((digest) => (
                  <Hint key={digest.id} label={digest.title}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(digest.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        digest.id === active?.id
                          ? "bg-brand-soft text-brand-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <span className="truncate font-mono">{digest.period_key}</span>
                      <Badge variant={digest.kind === "weekly" ? "info" : "success"}>
                        {digest.kind === "weekly" ? (zh() ? "周报" : "W") : zh() ? "日报" : "D"}
                      </Badge>
                    </button>
                  </Hint>
                ))
              ) : !loading ? (
                <div className="px-2 py-4 text-center text-[11.5px] text-muted-foreground">
                  {zh() ? "暂无历史复盘" : "No digests yet"}
                </div>
              ) : null}
            </div>

            <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden">
              {active ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-foreground">{active.title}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {[`${active.session_count} ${zh() ? "条会话" : "sessions"}`, ...(active.projects ?? [])].join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Hint label={zh() ? "复制 Markdown" : "Copy Markdown"}>
                        <Button size="iconSm" variant="outline" onClick={() => void copyDigest(active)}>
                          <Copy strokeWidth={1.75} />
                        </Button>
                      </Hint>
                      <Hint label={zh() ? "删除这份复盘" : "Delete this digest"}>
                        <Button size="iconSm" variant="ghost" onClick={() => void removeDigest(active.id)}>
                          <Trash2 strokeWidth={1.75} />
                        </Button>
                      </Hint>
                    </div>
                  </div>
                  <pre className="min-h-[240px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius)] border border-border bg-surface p-3 font-sans text-[12px] leading-relaxed text-foreground">
                    {active.content}
                  </pre>
                </>
              ) : !loading ? (
                <EmptyState
                  className="flex-1"
                  title={zh() ? "点击上方按钮一键生成日报或周报" : "Generate your first digest above"}
                  hint={
                    zh()
                      ? "可直接前往设置 → AI 数据同步 → 定时「日报与周报」自动生成，开启定时自动生成"
                      : "Enable scheduled generation in Settings → AI Sync → Scheduled Daily & Weekly Digests"
                  }
                />
              ) : null}
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "关闭日报与周报对话框" : "Close the digest dialog"}>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              {zh() ? "关闭" : "Close"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
