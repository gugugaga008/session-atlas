import {
  Archive,
  Bot,
  Cloud,
  Database,
  Laptop,
  User,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { AgentBrandMark } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { agentDisplayName } from "@/agents";
import { language, t } from "@/i18n";
import { formatTimeCell, formatTimeFull } from "@/lib/sessionDisplay";
import type { SearchSnippet, SessionSummary } from "@/types";
import { cn } from "@/lib/utils";

export function AgentCell({ agent, size = 16 }: { agent: string; size?: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <AgentBrandMark agent={agent} size={size} />
      <span className="truncate">{agentDisplayName(agent)}</span>
    </span>
  );
}

export function DevicePill({ session }: { session: Pick<SessionSummary, "local" | "device_label" | "recovered"> }) {
  const recovered = session.recovered === true;
  const localLabel = language() === "zh" ? "本机" : "This device";
  const label = recovered
    ? t("filterDeviceRecoveredShort")
    : session.local
      ? localLabel
      : session.device_label || t("remoteDevice");
  const tip = recovered
    ? t("tipPillRecovered")
    : session.local
      ? t("tipPillLocal")
      : t("tipPillRemote", { name: session.device_label || t("remoteDevice") });
  const Icon: LucideIcon = recovered ? Archive : session.local ? Laptop : Cloud;
  return (
    <Hint label={tip}>
      <Badge variant={recovered ? "warning" : session.local ? "success" : "info"} className="max-w-full gap-1">
        <Icon strokeWidth={1.75} />
        <span className="truncate">{label}</span>
      </Badge>
    </Hint>
  );
}

export function AccountPill({ account }: { account?: string }) {
  const value = account?.trim();
  if (!value) return <span className="text-muted-foreground">-</span>;
  return (
    <Hint label={`${t("metaAccount")}: ${value}`}>
      <Badge variant="secondary" className="account-pill max-w-full gap-1">
        <User strokeWidth={1.75} />
        <span className="max-w-[140px] truncate">{value}</span>
      </Badge>
    </Hint>
  );
}

export function SessionFlags({ session }: { session: SessionSummary }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {session.has_thinking ? (
        <Hint label={t("sessionHasThinking")}>
          <span className="inline-flex size-[16px] items-center justify-center rounded-[4px] bg-info-soft text-info">
            <Bot className="size-3" strokeWidth={1.75} />
          </span>
        </Hint>
      ) : null}
      {session.has_tool_calls ? (
        <Hint label={t("sessionHasTools")}>
          <span className="inline-flex size-[16px] items-center justify-center rounded-[4px] bg-surface-2 text-muted-foreground">
            <Wrench className="size-3" strokeWidth={1.75} />
          </span>
        </Hint>
      ) : null}
      {session.auxiliary ? (
        <Hint label={t("sessionAux")}>
          <span className="inline-flex size-[16px] items-center justify-center rounded-[4px] bg-warning-soft text-warning">
            <Database className="size-3" strokeWidth={1.75} />
          </span>
        </Hint>
      ) : null}
    </span>
  );
}

export function SnippetLine({
  snippet,
  onJump,
}: {
  snippet: SearchSnippet;
  onJump?: (turnIndex: number) => void;
}) {
  const content = (
    <>
      <span className="inline-flex shrink-0 items-center rounded-[4px] bg-brand-soft px-1.5 font-mono text-[10px] font-semibold text-brand-foreground">
        {t("snippetTurn", { n: snippet.turn_index + 1 })}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
        {snippet.parts && snippet.parts.length > 0
          ? snippet.parts.map((part, index) =>
              part.match ? (
                <mark key={index} className="rounded-[2px] bg-warning-soft px-0.5 font-semibold text-foreground">
                  {part.text}
                </mark>
              ) : (
                <span key={index}>{part.text}</span>
              ),
            )
          : snippet.text}
      </span>
    </>
  );
  if (!onJump) {
    return (
      <div className="flex min-w-0 items-baseline gap-1.5 rounded-[5px] border border-border bg-surface-2 px-1.5 py-1">
        {content}
      </div>
    );
  }
  return (
    <Hint label={t("tipFeedItem")}>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onJump(snippet.turn_index);
        }}
        className="flex min-w-0 items-baseline gap-1.5 rounded-[5px] border border-border bg-surface-2 px-1.5 py-1 text-left outline-none transition-colors hover:border-brand hover:bg-brand-soft/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {content}
      </button>
    </Hint>
  );
}

export function TimeCell({ ms, fallback }: { ms: number; fallback?: boolean }) {
  const value = formatTimeCell(ms);
  return (
    <Hint label={fallback ? `${formatTimeFull(ms)}\n${t("timeFallbackTip")}` : formatTimeFull(ms)}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
        {value}
        {fallback ? (
          <span className="rounded-[4px] bg-warning-soft px-1 text-[9.5px] font-medium text-warning">
            {t("timeFallbackShort")}
          </span>
        ) : null}
      </span>
    </Hint>
  );
}

export function RowActionButton({
  icon: Icon,
  label,
  onClick,
  className,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Hint label={label}>
      <Button
        variant="ghost"
        size="iconSm"
        aria-label={label}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onClick();
        }}
        className={cn("size-6 rounded-[5px]", className)}
      >
        <Icon strokeWidth={1.75} />
      </Button>
    </Hint>
  );
}
