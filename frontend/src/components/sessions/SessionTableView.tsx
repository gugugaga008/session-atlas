import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  FolderOpen,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { formatBytes, numberFormat } from "@/lib/format";
import {
  formatFileFormat,
  projectLabel,
  projectTooltip,
  titleLabel,
  titleTooltip,
} from "@/lib/sessionDisplay";
import { visibleColumns, type SessionColumn } from "@/lib/sessionTable";
import { useAppState } from "@/lib/store";
import { isRowSelected, sameSessionKey, state, type SortField, type TableColPrefs } from "@/state";
import type { SessionSummary } from "@/types";
import { cn } from "@/lib/utils";
import {
  AccountPill,
  AgentCell,
  DevicePill,
  RowActionButton,
  SessionFlags,
  SnippetLine,
  TimeCell,
} from "./sessionAtoms";

function RowCheck({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: (shiftKey: boolean) => void;
}) {
  const shiftRef = useRef(false);
  return (
    <Hint label={t("selectRow")}>
      <span
        className="inline-flex"
        onClickCapture={(event) => {
          shiftRef.current = event.shiftKey;
        }}
      >
        <Checkbox
          checked={checked}
          aria-label={t("selectRow")}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => onToggle(shiftRef.current)}
        />
      </span>
    </Hint>
  );
}

function GridCheck({
  checked,
  indeterminate,
  onToggle,
}: {
  checked: boolean;
  indeterminate: boolean;
  onToggle: () => void;
}) {
  return (
    <Hint label={t("selectAllPage")}>
      <Checkbox
        checked={checked ? true : indeterminate ? "indeterminate" : false}
        aria-label={t("selectAllPage")}
        onCheckedChange={onToggle}
      />
    </Hint>
  );
}

export function SessionTableView({
  sessions,
  prefs,
  onPrefsChange,
  sort,
  sortDir,
  onSort,
  onOpen,
  onToggleRow,
  onTogglePage,
  onExportOne,
  onLocate,
}: {
  sessions: SessionSummary[];
  prefs: TableColPrefs;
  onPrefsChange: (prefs: TableColPrefs) => void;
  sort: SortField;
  sortDir: "asc" | "desc";
  onSort: (field: SortField) => void;
  onOpen: (session: SessionSummary, turnIndex?: number) => void;
  onToggleRow: (session: SessionSummary, index: number, shift: boolean) => void;
  onTogglePage: () => void;
  onExportOne: (session: SessionSummary) => void;
  onLocate: (session: SessionSummary) => void;
}) {
  useAppState();
  const columns = visibleColumns(prefs);
  const colRefs = useRef<Record<string, HTMLTableColElement | null>>({});
  const tableRef = useRef<HTMLTableElement>(null);
  const selection = state.sessions.selection;
  const allSelected = sessions.length > 0 && sessions.every((session) => isRowSelected(selection, session));
  const anySelected = sessions.some((session) => isRowSelected(selection, session));

  function widthOf(column: SessionColumn): number {
    return prefs.widths[column.id] ?? column.width;
  }

  const stickyLeftById: Record<string, number> = {};
  let runningStickyWidth = 0;
  for (const column of columns) {
    if (column.id !== "select" && column.id !== "title") continue;
    stickyLeftById[column.id] = runningStickyWidth;
    runningStickyWidth += widthOf(column);
  }

  function startResize(event: ReactPointerEvent<HTMLSpanElement>, column: SessionColumn) {
    if (column.fixed) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthOf(column);
    let lastWidth = startWidth;
    const otherWidth = columns
      .filter((item) => item.id !== column.id)
      .reduce((sum, item) => sum + widthOf(item), 0);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEvent: PointerEvent) => {
      lastWidth = Math.max(48, Math.round(startWidth + moveEvent.clientX - startX));
      const col = colRefs.current[column.id];
      if (col) col.style.width = `${lastWidth}px`;
      if (tableRef.current) {
        tableRef.current.style.minWidth = `${Math.max(otherWidth + lastWidth, 560)}px`;
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      onPrefsChange({
        widths: { ...prefs.widths, [column.id]: lastWidth },
        hidden: [...prefs.hidden],
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  const totalWidth = columns.reduce((sum, column) => sum + widthOf(column), 0);

  return (
    <div className="h-full min-h-0 overflow-auto">
      <table
        ref={tableRef}
        className="border-separate border-spacing-0 text-[12px]"
        style={{ minWidth: `${Math.max(totalWidth, 560)}px`, width: "100%" }}
      >
        <colgroup>
          {columns.map((column) => (
            <col
              key={column.id}
              ref={(element) => {
                colRefs.current[column.id] = element;
              }}
              style={{ width: `${widthOf(column)}px` }}
            />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-surface-2">
          <tr>
            {columns.map((column) => {
              const active = column.sortable && sort === column.sortable;
              const sticky = column.id === "select" || column.id === "title";
              const label = (
                <span className="truncate text-[11px] font-medium text-muted-foreground">{t(column.labelKey)}</span>
              );
              return (
                <th
                  key={column.id}
                  scope="col"
                  data-sticky-column={sticky ? column.id : undefined}
                  style={sticky ? { left: `${stickyLeftById[column.id]}px` } : undefined}
                  className={cn(
                    "relative h-[32px] border-b border-border bg-surface-2 px-2 text-left align-middle font-medium",
                    column.align === "right" && "text-right",
                    column.id === "select" && "w-[38px] px-0 text-center",
                    sticky && "sticky bg-surface-2",
                    column.id === "select" && "z-30",
                    column.id === "title" &&
                      "z-20 border-r border-border shadow-[2px_0_6px_-2px_rgba(24,24,27,0.16)]",
                  )}
                >
                  {column.id === "select" ? (
                    <GridCheck checked={allSelected} indeterminate={!allSelected && anySelected} onToggle={onTogglePage} />
                  ) : column.sortable ? (
                    <Hint
                      label={[
                        active && sortDir === "desc" ? t("sortAscTip") : t("sortDescTip"),
                        column.id === "turns" ? t("colTurnsHint") : "",
                      ]
                        .filter(Boolean)
                        .join("\n")}
                    >
                      <button
                        type="button"
                        onClick={() => onSort(column.sortable!)}
                        className={cn(
                          "inline-flex max-w-full items-center gap-1 rounded-[4px] outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                          active && "text-foreground",
                        )}
                      >
                        {label}
                        {active ? (
                          sortDir === "asc" ? (
                            <ArrowUp className="size-3 shrink-0" strokeWidth={1.75} />
                          ) : (
                            <ArrowDown className="size-3 shrink-0" strokeWidth={1.75} />
                          )
                        ) : null}
                      </button>
                    </Hint>
                  ) : (
                    label
                  )}
                  {!column.fixed ? (
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={(event) => startResize(event, column)}
                      className="absolute right-0 top-0 h-full w-[7px] cursor-col-resize touch-none select-none hover:bg-brand/35"
                    />
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sessions.map((session, index) => {
            const selected = isRowSelected(selection, session);
            const previewing = sameSessionKey(state.sessions.previewKey, session);
            const lastActivity = session.last_activity_ms ?? session.mtime_ns / 1e6;
            const rowBackground = selected
              ? "bg-brand-soft hover:bg-brand-soft"
              : previewing
                ? "bg-accent hover:bg-accent"
                : "bg-surface hover:bg-accent";
            const stickyRowBackground = selected
              ? "bg-brand-soft group-hover:bg-brand-soft"
              : previewing
                ? "bg-accent group-hover:bg-accent"
                : "bg-surface group-hover:bg-accent";
            return (
              <tr
                key={`${session.device_id}|${session.source_id}|${session.relative_path}`}
                onClick={() => onOpen(session)}
                className={cn(
                  "group cursor-pointer border-b border-border/60 transition-colors",
                  rowBackground,
                )}
              >
                {columns.map((column) => {
                  const width = widthOf(column);
                  const sticky = column.id === "select" || column.id === "title";
                  return (
                    <td
                      key={column.id}
                      data-sticky-column={sticky ? column.id : undefined}
                      style={{
                        maxWidth: `${width}px`,
                        ...(sticky ? { left: `${stickyLeftById[column.id]}px` } : {}),
                      }}
                      className={cn(
                        "h-[var(--row-h)] border-b border-border/60 px-2 py-1.5 align-middle",
                        column.align === "right" && "text-right",
                        column.id === "select" && "w-[38px] px-0 text-center",
                        sticky && "sticky",
                        column.id === "select" && "z-30",
                        column.id === "title" &&
                          "z-20 border-r border-border shadow-[2px_0_6px_-2px_rgba(24,24,27,0.16)]",
                        sticky && stickyRowBackground,
                      )}
                    >
                      {column.id === "select" ? (
                        <RowCheck
                          checked={selected}
                          onToggle={(shift) => onToggleRow(session, index, shift)}
                        />
                      ) : column.id === "agent" ? (
                        <AgentCell agent={session.agent} />
                      ) : column.id === "title" ? (
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <Hint label={titleTooltip(session)}>
                              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                                {titleLabel(session)}
                              </span>
                            </Hint>
                            <SessionFlags session={session} />
                            {!columns.some((item) => item.id === "account") && session.account ? (
                              <AccountPill account={session.account} />
                            ) : null}
                          </div>
                          {session.snippets && session.snippets.length > 0 ? (
                            <SnippetLine
                              snippet={session.snippets[0]}
                              onJump={(turnIndex) => onOpen(session, turnIndex)}
                            />
                          ) : null}
                        </div>
                      ) : column.id === "project" ? (
                        <Hint label={projectTooltip(session)}>
                          <span className="block truncate text-[11.5px] text-muted-foreground">
                            {projectLabel(session)}
                          </span>
                        </Hint>
                      ) : column.id === "device" ? (
                        <DevicePill session={session} />
                      ) : column.id === "account" ? (
                        <AccountPill account={session.account} />
                      ) : column.id === "last_activity" ? (
                        <TimeCell ms={lastActivity} fallback={session.time_fallback === true} />
                      ) : column.id === "created" ? (
                        <TimeCell
                          ms={session.created_ms ?? session.mtime_ns / 1e6}
                          fallback={session.time_fallback === true}
                        />
                      ) : column.id === "last_message" ? (
                        session.last_message_ms ? (
                          <TimeCell ms={session.last_message_ms} />
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )
                      ) : column.id === "mtime" ? (
                        <TimeCell ms={session.mtime_ns / 1e6} />
                      ) : column.id === "turns" ? (
                        <span className="font-mono text-[11.5px] tabular-nums">
                          {numberFormat.format(session.turns)}
                        </span>
                      ) : column.id === "size" ? (
                        <span className="font-mono text-[11.5px] tabular-nums">{formatBytes(session.size)}</span>
                      ) : column.id === "model" ? (
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {session.model || "-"}
                        </span>
                      ) : column.id === "format" ? (
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {formatFileFormat(session.file_format)}
                        </Badge>
                      ) : column.id === "actions" ? (
                        <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                          <RowActionButton icon={Eye} label={t("actionPreview")} onClick={() => onOpen(session)} />
                          <RowActionButton
                            icon={Download}
                            label={t("actionExportOne")}
                            onClick={() => onExportOne(session)}
                          />
                          <RowActionButton
                            icon={FolderOpen}
                            label={t("locateFile")}
                            onClick={() => onLocate(session)}
                          />
                        </div>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
