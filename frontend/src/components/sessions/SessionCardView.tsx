import { useRef } from "react";
import { Download, Eye, FolderOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Hint } from "@/components/ui/tooltip";
import { formatRelative, formatSizeKiB, numberFormat } from "@/dom";
import { language, t } from "@/i18n";
import {
  formatFileFormat,
  projectLabel,
  projectTooltip,
  sessionEntrance,
  titleLabel,
  titleTooltip,
} from "@/lib/sessionDisplay";
import { useAppState } from "@/lib/store";
import { isRowSelected, sameSessionKey, state } from "@/state";
import type { SessionSummary } from "@/types";
import { cn } from "@/lib/utils";
import {
  AccountPill,
  AgentCell,
  DevicePill,
  RowActionButton,
  SessionFlags,
  SnippetLine,
} from "./sessionAtoms";

export function SessionCardView({
  sessions,
  currentIndex = -1,
  onOpen,
  onToggleRow,
  onExportOne,
  onLocate,
}: {
  sessions: SessionSummary[];
  currentIndex?: number;
  onOpen: (session: SessionSummary, turnIndex?: number) => void;
  onToggleRow: (session: SessionSummary, index: number, shift: boolean) => void;
  onExportOne: (session: SessionSummary) => void;
  onLocate: (session: SessionSummary) => void;
}) {
  useAppState();
  const selection = state.sessions.selection;
  const shiftRef = useRef(false);

  return (
    <div className="grid grid-cols-1 gap-2.5 p-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {sessions.map((session, index) => {
        const entrance = sessionEntrance(index);
        const selected = isRowSelected(selection, session);
        const previewing = sameSessionKey(state.sessions.previewKey, session);
        const lastActivity = session.last_activity_ms ?? session.mtime_ns / 1e6;
        return (
          <article
            key={`${session.device_id}|${session.source_id}|${session.relative_path}`}
            tabIndex={index === currentIndex ? 0 : -1}
            aria-current={index === currentIndex || undefined}
            style={entrance?.style}
            onClick={() => onOpen(session)}
            className={cn(
              "group flex min-w-0 cursor-pointer flex-col rounded-[var(--radius-lg)] border border-border bg-surface p-2.5 transition-colors hover:border-border-strong hover:bg-accent/45 focus-within:border-ring",
              entrance?.className,
              selected && "border-brand/50 bg-brand-soft/35",
              previewing && "border-brand/70 bg-accent/70",
              index === currentIndex && "bg-brand-soft outline-2 -outline-offset-2 outline-ring hover:bg-brand-soft",
            )}
          >
            <div className="flex min-w-0 items-start gap-2">
              <Hint label={t("selectRow")}>
                <span
                  className="inline-flex pt-0.5"
                  onClickCapture={(event) => {
                    shiftRef.current = event.shiftKey;
                  }}
                >
                  <Checkbox
                    checked={selected}
                    aria-label={t("selectRow")}
                    onClick={(event) => event.stopPropagation()}
                    onCheckedChange={() => onToggleRow(session, index, shiftRef.current)}
                  />
                </span>
              </Hint>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="min-w-0 truncate text-[12px] font-medium text-muted-foreground">
                    <AgentCell agent={session.agent} size={15} />
                  </div>
                  <Hint label={new Date(lastActivity).toLocaleString()}>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground">
                      {formatRelative(lastActivity, language())}
                    </span>
                  </Hint>
                </div>
                <Hint label={titleTooltip(session)}>
                  <h3 className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">
                    {titleLabel(session)}
                  </h3>
                </Hint>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                  <SessionFlags session={session} />
                  <DevicePill session={session} />
                  <AccountPill account={session.account} />
                </div>
              </div>
            </div>

            <Hint label={projectTooltip(session)}>
              <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="truncate font-medium">{projectLabel(session)}</span>
                {session.model ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-mono">{session.model}</span>
                  </>
                ) : null}
              </div>
            </Hint>

            {session.snippets?.length ? (
              <div className="mt-2 space-y-1">
                {session.snippets.slice(0, 2).map((snippet, snippetIndex) => (
                  <SnippetLine
                    key={`${snippet.turn_index}-${snippetIndex}`}
                    snippet={snippet}
                    onJump={(turnIndex) => onOpen(session, turnIndex)}
                  />
                ))}
              </div>
            ) : (
              <div className="mt-2 min-h-[30px] rounded-[5px] border border-dashed border-border px-2 py-1 text-[11px] text-muted-foreground/80">
                {projectLabel(session)}
              </div>
            )}

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                <span>{t("turns", { n: numberFormat.format(session.turns) })}</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">{formatSizeKiB(session.size)}</span>
                <Badge variant="secondary" className="h-[18px] font-mono text-[9.5px]">
                  {formatFileFormat(session.file_format)}
                </Badge>
              </div>
              <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                <RowActionButton icon={Eye} label={t("actionPreview")} onClick={() => onOpen(session)} />
                <RowActionButton icon={Download} label={t("actionExportOne")} onClick={() => onExportOne(session)} />
                <RowActionButton icon={FolderOpen} label={t("locateFile")} onClick={() => onLocate(session)} />
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
