import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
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
import { formatSizeKiB, layoutPixels, numberFormat } from "@/dom";
import { language, t } from "@/i18n";
import {
  formatFileFormat,
  projectLabel,
  projectTooltip,
  sessionEntrance,
  titleLabel,
  titleTooltip,
} from "@/lib/sessionDisplay";
import {
  clampColumnWidth,
  MAX_COLUMN_WIDTH,
  minColumnWidth,
  visibleColumns,
  type SessionColumn,
} from "@/lib/sessionTable";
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
  currentIndex = -1,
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
  currentIndex?: number;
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
  const cancelDrag = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => cancelDrag.current?.(), [prefs]);
  // Flexible columns and localised labels can take more space than the stored minimum.
  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const handle = target.querySelector('[role="separator"]');
        if (handle && target instanceof HTMLElement && target.offsetWidth) {
          handle.setAttribute("aria-valuenow", String(target.offsetWidth));
        }
      }
    });
    for (const header of tableRef.current?.querySelectorAll("th") ?? []) observer.observe(header);
    return () => observer.disconnect();
  }, [prefs]);
  const selection = state.sessions.selection;
  const allSelected = sessions.length > 0 && sessions.every((session) => isRowSelected(selection, session));
  const anySelected = sessions.some((session) => isRowSelected(selection, session));

  function widthOf(column: SessionColumn): number {
    return prefs.widths[column.id] ?? column.width;
  }

  function isFlexible(column: SessionColumn): boolean {
    return column.id === "title" || (column.id === "project" && widthOf(column) === column.width);
  }

  function setWidth(column: SessionColumn, width: number) {
    const next = clampColumnWidth(column, width);
    if (next === widthOf(column)) return;
    onPrefsChange({ ...prefs, widths: { ...prefs.widths, [column.id]: next } });
  }

  function startResize(event: ReactPointerEvent<HTMLSpanElement>, column: SessionColumn) {
    const handle = event.currentTarget;
    const header = handle.parentElement;
    const col = colRefs.current[column.id];
    const table = tableRef.current;
    if (event.button !== 0 || cancelDrag.current || !header || !col || !table) return;
    event.preventDefault();
    event.stopPropagation();
    const { clientX: startX, pointerId } = event;
    const startWidth = header.offsetWidth || widthOf(column);
    const startTableWidth = table.offsetWidth;
    const originalWidth = col.style.width;
    const originalMin = header.style.minWidth;
    const { cursor, userSelect } = document.body.style;
    let lastWidth = startWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    // Update only the column during the drag. Render the rows and persist once on release.
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      lastWidth = clampColumnWidth(column, startWidth + layoutPixels(moveEvent.clientX - startX));
      col.style.width = `${lastWidth}px`;
      header.style.minWidth = `${lastWidth}px`;
      // Keep the flexible title from absorbing the drag on a wide viewport.
      table.style.width = `${startTableWidth + lastWidth - startWidth}px`;
      table.style.minWidth = `${totalWidth - widthOf(column) + lastWidth}px`;
      handle.setAttribute("aria-valuenow", String(lastWidth));
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", cleanup);
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
      col.style.width = originalWidth;
      header.style.minWidth = originalMin;
      table.style.width = "";
      table.style.minWidth = `${totalWidth}px`;
      handle.setAttribute("aria-valuenow", String(startWidth));
      cancelDrag.current = null;
    };
    const finish = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      cleanup();
      if (endEvent.type === "pointerup" && lastWidth !== startWidth) setWidth(column, lastWidth);
    };
    cancelDrag.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", cleanup);
  }

  const totalWidth = columns.reduce((sum, column) => sum + widthOf(column), 0);

  return (
    <div className="h-full min-h-0 overflow-auto">
      <table
        ref={tableRef}
        className="w-full border-separate border-spacing-0 text-[12px]"
        style={{ minWidth: totalWidth }}
      >
        <colgroup>
          {columns.map((column) => (
            <col
              key={column.id}
              ref={(element) => {
                colRefs.current[column.id] = element;
              }}
              style={{ width: isFlexible(column) ? undefined : widthOf(column) }}
            />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-20 bg-surface-2">
          <tr>
            {columns.map((column) => {
              const active = column.sortable && sort === column.sortable;
              const label = (
                <span className="truncate text-[11px] font-medium text-muted-foreground">{t(column.labelKey)}</span>
              );
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-label={column.fixed ? undefined : t(column.labelKey)}
                  style={{ minWidth: widthOf(column), maxWidth: column.sortable ? 0 : undefined }}
                  className={cn(
                    "relative h-[32px] whitespace-nowrap border-b border-border bg-surface-2 px-2 text-left align-middle font-medium",
                    column.align === "right" && "text-right",
                    column.id === "select" && "w-[38px] px-0 text-center",
                    column.id === "actions" && "px-1",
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
                    <Hint label={language() === "zh"
                      ? "拖动或按左右方向键调整列宽，双击或按 Home 恢复默认宽度"
                      : "Drag or use ← / → to resize. Double-click or press Home to reset."}>
                      <span
                        role="separator"
                        tabIndex={0}
                        aria-label={language() === "zh" ? `调整「${t(column.labelKey)}」列宽` : `Resize ${t(column.labelKey)} column`}
                        aria-orientation="vertical"
                        aria-valuemin={minColumnWidth(column)}
                        aria-valuemax={MAX_COLUMN_WIDTH}
                        aria-valuenow={widthOf(column)}
                        onPointerDown={(event) => startResize(event, column)}
                        onDoubleClick={() => setWidth(column, column.width)}
                        onKeyDown={(event) => {
                          if (cancelDrag.current || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
                          if (!["Home", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
                          event.preventDefault();
                          const width = event.currentTarget.parentElement?.offsetWidth || widthOf(column);
                          const delta = event.key === "ArrowLeft" ? -8 : 8;
                          setWidth(column, event.key === "Home" ? column.width : width + delta);
                        }}
                        className="absolute right-0 top-0 h-full w-2 cursor-col-resize touch-none select-none outline-none hover:bg-brand/35 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      />
                    </Hint>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sessions.map((session, index) => {
            const entrance = sessionEntrance(index);
            const selected = isRowSelected(selection, session);
            const previewing = sameSessionKey(state.sessions.previewKey, session);
            const lastActivity = session.last_activity_ms ?? session.mtime_ns / 1e6;
            const rowBackground = selected
              ? "bg-brand-soft hover:bg-brand-soft"
              : previewing
                ? "bg-accent hover:bg-accent"
                : "bg-surface hover:bg-accent";
            return (
              <tr
                key={`${session.device_id}|${session.source_id}|${session.relative_path}`}
                tabIndex={index === currentIndex ? 0 : -1}
                aria-current={index === currentIndex || undefined}
                style={entrance?.style}
                onClick={() => onOpen(session)}
                className={cn(
                  "group scroll-mt-8 cursor-pointer border-b border-border/60 transition-colors",
                  entrance?.className,
                  rowBackground,
                  index === currentIndex && "bg-brand-soft outline-2 -outline-offset-2 outline-ring hover:bg-brand-soft",
                )}
              >
                {columns.map((column) => {
                  return (
                    <td
                      key={column.id}
                      className={cn(
                        "h-[var(--row-h)] max-w-0 truncate border-b border-border/60 px-2 py-1.5 align-middle",
                        column.align === "right" && "text-right",
                        column.id === "select" && "w-[38px] overflow-visible px-0 text-center",
                        column.id === "agent" && "px-1 [&>span]:max-w-full",
                        column.id === "device" && "px-1 [&>span]:gap-0.5 [&>span]:overflow-hidden [&>span]:px-0.5 [&>span>span]:truncate",
                        column.id === "size" && widthOf(column) === column.width && "max-w-none",
                        column.id === "last_activity" && session.time_fallback && widthOf(column) === column.width && "max-w-none",
                        column.id === "actions" && "overflow-visible px-1",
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
                        <Hint label={`${numberFormat.format(session.size)} B`}>
                          <span className="font-mono text-[11.5px] tabular-nums">{formatSizeKiB(session.size)}</span>
                        </Hint>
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
