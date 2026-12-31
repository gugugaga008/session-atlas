import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  BookOpenCheck,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  Clock3,
  Columns3,
  FileSearch,
  Filter,
  FolderKanban,
  History,
  LayoutGrid,
  Laptop,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  UserRound,
  WandSparkles,
  X,
} from "lucide-react";
import { AgentBrandMark } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelectField } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { AGENT_IDS, agentDisplayName } from "@/agents";
import { language, t } from "@/i18n";
import { numberFormat } from "@/lib/format";
import { refreshSessionsData } from "@/lib/sessionData";
import {
  accountChipLabel,
  accountFilterLabel,
  conditionChipLabel,
  conditionSummary,
  CONTENT_FIELDS,
  contentLabel,
  contentValue,
  describeSessionScope,
  describeTime,
  FORMATS,
  isContentField,
  QUICK_TIME_PRESETS,
  sessionScope,
  setContentValue,
  TIME_FIELDS,
  TIME_PRESETS,
  timeFieldLabel,
} from "@/lib/sessionFilters";
import { defaultTablePrefs, TABLE_COLUMNS } from "@/lib/sessionTable";
import { useAppState } from "@/lib/store";
import {
  clearSelection,
  defaultSessionFilters,
  notifyState,
  state,
  STORAGE_KEYS,
  writeStoredJson,
  type ConditionOp,
  type FilterConditionDraft,
  type SortField,
  type TableColPrefs,
  type ViewMode,
} from "@/state";
import {
  CONDITION_FIELDS,
  conditionFieldMeta,
  createConditionDraft,
  draftComplete,
  type ConditionKind,
} from "@/lib/filterBuilder";
import { cn } from "@/lib/utils";

export type BatchBusyAction = "summary" | "chat" | "handoff" | "titles" | "cards" | "export" | null;

interface SessionsToolbarProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  tablePrefs: TableColPrefs;
  onTablePrefsChange: (prefs: TableColPrefs) => void;
  onFileSearch: () => void;
  onDigests: () => void;
  onSortChange: (sort: SortField, dir: "asc" | "desc") => void;
  actionBusy?: BatchBusyAction;
  onAISummarize: () => Promise<void> | void;
  onAIChat: () => Promise<void> | void;
  onAIHandoff: () => Promise<void> | void;
  onAIGenerateTitles: () => Promise<void> | void;
  onAIExtractCards: () => Promise<void> | void;
}

function zh(): boolean {
  return language() === "zh";
}

function operatorLabel(op: ConditionOp): string {
  const key = `op${op.replace(/(^|_)([a-z])/g, (_, __, char: string) => char.toUpperCase())}`;
  return t(key);
}

function kindLabel(kind: ConditionKind): string {
  const key: Record<ConditionKind, string> = {
    daterange: "conditionKindDateRange",
    date: "conditionKindDate",
    text: "conditionKindText",
    number: "conditionKindNumber",
    boolean: "conditionKindBoolean",
  };
  return t(key[kind]);
}

function toggleInList<T extends string>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

const toggleableColumns = TABLE_COLUMNS.filter((column) => !column.fixed);
const customFields = CONDITION_FIELDS.filter((field) => !isContentField(field.id));
const popoverBounds = "max-h-[var(--radix-popover-content-available-height)] max-w-[var(--radix-popover-content-available-width)] overflow-y-auto overscroll-contain";

function FilterPopover({
  icon: Icon,
  label,
  value,
  tip,
  count = 0,
  children,
  contentClassName,
  open,
  onOpenChange,
}: {
  icon: typeof Filter;
  label: string;
  value?: string;
  tip?: string;
  count?: number;
  children: React.ReactNode;
  contentClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const name = value ? `${label} · ${value}` : label;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Hint
        label={
          <span className="[overflow-wrap:anywhere]">
            {name}
            {tip && <span className="block text-muted-foreground">{tip}</span>}
          </span>
        }
        side="bottom"
        collisionPadding={12}
      >
        <PopoverTrigger asChild>
          <Button
            size="icon"
            aria-label={name}
            className={cn(
              "relative [&_svg]:size-4 aria-expanded:border-brand/60",
              count > 0
                ? "border-brand/45 bg-brand-soft text-brand-foreground hover:bg-brand/15"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon
              aria-hidden="true"
              strokeWidth={1.75}
              className={cn(count > 0 && "-translate-x-px translate-y-px")}
            />
            {count > 0 ? (
              <Badge
                aria-hidden="true"
                className="pointer-events-none absolute -right-1 -top-1.5 h-3 min-w-3 justify-center rounded-full border-0 bg-brand-foreground px-0.5 text-[10px] tabular-nums text-brand-soft"
              >
                {count}
              </Badge>
            ) : null}
          </Button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        aria-label={label}
        collisionPadding={12}
        className={cn(popoverBounds, contentClassName)}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

function MenuOption({
  label,
  active,
  onClick,
  leading,
  trailing,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  return (
    <PopoverClose asChild>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex min-h-7 w-full items-center gap-2 rounded-[5px] px-2 text-left text-[12px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-accent text-foreground" : "text-muted-foreground",
        )}
      >
        {leading}
        <span className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">{label}</span>
        {trailing}
        {active ? <Check className="size-3.5 shrink-0 text-brand" strokeWidth={1.75} /> : null}
      </button>
    </PopoverClose>
  );
}

function CheckFilterOption({
  checked,
  label,
  count,
  onToggle,
  leading,
}: {
  checked: boolean;
  label: string;
  count?: number;
  onToggle: () => void;
  leading?: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-[5px] px-2 py-1.5 text-[12px] transition-colors hover:bg-accent">
      <Checkbox checked={checked} onCheckedChange={onToggle} aria-label={label} />
      {leading}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
      {typeof count === "number" ? (
        <span className="font-mono text-[10px] text-muted-foreground">{numberFormat.format(count)}</span>
      ) : null}
    </label>
  );
}

export function isColumnListOverflowing(element: Pick<HTMLElement, "clientHeight" | "scrollHeight"> | null): boolean {
  return Boolean(element && element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1);
}

function ColumnSettings({
  tablePrefs,
  onTablePrefsChange,
}: {
  tablePrefs: TableColPrefs;
  onTablePrefsChange: (prefs: TableColPrefs) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const node = listRef.current;
    if (!node) {
      setOverflowing(false);
      return;
    }
    const measure = () => setOverflowing(isColumnListOverflowing(node));
    measure();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [tablePrefs.hidden.length]);

  return (
    <>
      <div className="mb-1 flex items-center justify-between gap-2 px-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          {t("columnSettingsTitle")}
        </span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onTablePrefsChange(defaultTablePrefs())}
        >
          {zh() ? "恢复默认列设置" : "Reset to defaults"}
        </Button>
      </div>
      <div className="relative">
        <div
          ref={listRef}
          data-column-list=""
          className="max-h-[min(60vh,520px)] space-y-0.5 overflow-y-auto pr-0.5"
        >
          {toggleableColumns.map((column) => (
            <CheckFilterOption
              key={column.id}
              checked={!tablePrefs.hidden.includes(column.id)}
              label={t(column.labelKey)}
              onToggle={() => {
                const hidden = toggleInList(tablePrefs.hidden, column.id);
                onTablePrefsChange({ ...tablePrefs, hidden });
              }}
            />
          ))}
        </div>
        {overflowing ? (
          <div
            aria-hidden="true"
            data-column-scroll-fade=""
            className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-popover to-transparent"
          />
        ) : null}
      </div>
      {overflowing ? (
        <div
          data-column-scroll-hint=""
          className="mt-1 flex items-center justify-center gap-1 border-t border-border pt-1 text-[10.5px] text-muted-foreground"
        >
          <ChevronDown className="size-3" strokeWidth={1.75} />
          <span>{t("columnScrollHint")}</span>
        </div>
      ) : null}
    </>
  );
}

function ConditionRow({
  draft,
  onChange,
  onRemove,
}: {
  draft: FilterConditionDraft;
  onChange: (next: FilterConditionDraft) => void;
  onRemove: () => void;
}) {
  const meta = conditionFieldMeta(draft.field);
  const [fieldQuery, setFieldQuery] = useState("");
  const fields = useMemo(() => {
    const needle = fieldQuery.trim().toLowerCase();
    if (!needle) return customFields;
    return customFields.filter(
      (field) =>
        t(field.labelKey).toLowerCase().includes(needle) || field.id.toLowerCase().includes(needle),
    );
  }, [fieldQuery]);
  const ops = meta.ops.map((op) => ({ value: op, label: operatorLabel(op) }));

  return (
    <div className="grid min-w-0 grid-cols-1 items-center gap-1.5 rounded-[var(--radius)] bg-surface p-2 @min-[740px]:grid-cols-[minmax(0,1.1fr)_minmax(140px,0.8fr)_minmax(0,1.8fr)_28px]">
      <Popover onOpenChange={() => setFieldQuery("")}>
        <Hint label={t("conditionSearchField")} side="bottom" collisionPadding={12}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 min-w-0 justify-between font-normal">
              <span className="truncate">{t(meta.labelKey)}</span>
              <span className="ml-1 text-[10px] text-muted-foreground">{kindLabel(meta.kind)}</span>
              <ChevronDown className="size-3" strokeWidth={1.75} />
            </Button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent className={cn(popoverBounds, "flex w-72 flex-col p-2")} align="start" collisionPadding={12}>
          <Input
            value={fieldQuery}
            onChange={(event) => setFieldQuery(event.target.value)}
            placeholder={t("conditionSearchField")}
            aria-label={t("conditionSearchField")}
            className="mb-1.5 h-7 shrink-0 text-[11.5px]"
          />
          <div className="min-h-0 max-h-64 space-y-0.5 overflow-y-auto">
            {fields.length ? (
              fields.map((field) => (
                <MenuOption
                  key={field.id}
                  label={t(field.labelKey)}
                  active={field.id === draft.field}
                  trailing={<span className="text-[10px] text-muted-foreground">{kindLabel(field.kind)}</span>}
                  onClick={() => {
                    if (field.id === draft.field) return;
                    onChange({
                      ...draft,
                      field: field.id,
                      op: field.ops[0],
                      value: field.kind === "boolean" ? "true" : "",
                      value2: "",
                    });
                  }}
                />
              ))
            ) : (
              <div className="px-2 py-3 text-center text-[11px] text-muted-foreground">{t("cmdNoMatch")}</div>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <SelectField
        value={draft.op}
        onValueChange={(op) =>
          onChange({
            ...draft,
            op: op as ConditionOp,
            value: op === "empty" || op === "not_empty" ? "" : draft.value,
            value2: op === "between" ? draft.value2 : "",
          })
        }
        options={ops}
        ariaLabel={operatorLabel(draft.op)}
        className="h-7 min-w-0 text-[11.5px]"
      />

      <ConditionValue draft={draft} metaKind={meta.kind} onChange={onChange} />

      <Hint label={t("conditionRemove")}>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label={t("conditionRemove")}
          onClick={onRemove}
        >
          <Trash2 strokeWidth={1.75} />
        </Button>
      </Hint>
    </div>
  );
}

function ConditionValue({
  draft,
  metaKind,
  onChange,
}: {
  draft: FilterConditionDraft;
  metaKind: ConditionKind;
  onChange: (next: FilterConditionDraft) => void;
}) {
  if (draft.op === "empty" || draft.op === "not_empty") {
    return (
      <div className="flex h-[26px] items-center px-1 text-[11px] text-muted-foreground">
        {zh() ? "无需填写值" : "No value needed"}
      </div>
    );
  }
  if (metaKind === "boolean") {
    return (
      <SelectField
        value={draft.value}
        placeholder={t("conditionPending")}
        onValueChange={(value) => onChange({ ...draft, value })}
        options={[
          { value: "true", label: t("conditionYes") },
          { value: "false", label: t("conditionNo") },
        ]}
        ariaLabel={t(conditionFieldMeta(draft.field).labelKey)}
        className="h-7 min-w-0 text-[11.5px]"
      />
    );
  }
  if (draft.op === "between") {
    const type = metaKind === "date" || metaKind === "daterange" ? "datetime-local" : "text";
    return (
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] items-center gap-1">
        <Input
          type={type}
          value={draft.value}
          onChange={(event) => onChange({ ...draft, value: event.target.value })}
          placeholder={t("from")}
          aria-label={t("from")}
          className="h-7 px-1.5 text-[11px]"
        />
        <Input
          type={type}
          value={draft.value2}
          onChange={(event) => onChange({ ...draft, value2: event.target.value })}
          placeholder={t("to")}
          aria-label={t("to")}
          className="h-7 px-1.5 text-[11px]"
        />
      </div>
    );
  }
  const type =
    metaKind === "date" || metaKind === "daterange"
      ? "datetime-local"
      : metaKind === "number"
        ? "number"
        : "text";
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Input
        type={type}
        value={draft.value}
        onChange={(event) => onChange({ ...draft, value: event.target.value })}
        placeholder={
          metaKind === "number" && draft.field === "size"
            ? "KiB"
            : t("conditionValuePlaceholder")
        }
        aria-label={t("conditionValuePlaceholder")}
        className="h-7 max-w-[520px] text-[11px]"
      />
      {metaKind === "number" && draft.field === "size" ? (
        <span className="shrink-0 text-[10px] text-muted-foreground">KiB</span>
      ) : null}
    </div>
  );
}

export function SessionsToolbar({
  viewMode,
  onViewModeChange,
  tablePrefs,
  onTablePrefsChange,
  onFileSearch,
  onDigests,
  onSortChange,
  actionBusy = null,
  onAISummarize,
  onAIChat,
  onAIHandoff,
  onAIGenerateTitles,
  onAIExtractCards,
}: SessionsToolbarProps) {
  useAppState();
  const filters = state.sessions.filters;
  const chipPrefix = useId();
  const [queryDraft, setQueryDraft] = useState(filters.query);
  const [projectQuery, setProjectQuery] = useState("");
  const [customFrom, setCustomFrom] = useState(filters.customFrom);
  const [customTo, setCustomTo] = useState(filters.customTo);
  const toolbarGrid = useRef<HTMLDivElement>(null);
  const [primaryHintOffset, setPrimaryHintOffset] = useState(6);
  const refreshTimer = useRef<number | undefined>(undefined);

  // Keep hints below the view controls when the grid places them on a second row.
  useEffect(() => {
    const grid = toolbarGrid.current;
    const primary = grid?.firstElementChild;
    if (!grid || !primary || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      const extraHeight = grid.getBoundingClientRect().bottom - primary.getBoundingClientRect().bottom;
      setPrimaryHintOffset(6 + extraHeight);
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  useEffect(() => setQueryDraft(filters.query), [filters.query]);
  useEffect(() => {
    setCustomFrom(filters.customFrom);
    setCustomTo(filters.customTo);
  }, [filters.customFrom, filters.customTo]);
  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  function scheduleFetch(delay = 0): void {
    if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      void refreshSessionsData();
    }, Math.max(0, delay));
  }

  function applyFilter(mutate: () => void, delay = 0): void {
    clearSelection(state.sessions.selection);
    // A filter change supersedes the search debounce, so commit the pending query too.
    state.sessions.filters.query = queryDraft.trim();
    mutate();
    notifyState();
    scheduleFetch(delay);
  }

  const facets = state.sessions.facets;
  const agentCounts = facets?.agents ?? {};
  const accounts = facets?.accounts ?? [];
  const projects = facets?.projects ?? [];
  const catalogKnown = state.sessions.catalogLoaded;
  const catalogTotal = catalogKnown ? state.sessions.catalogTotal : state.sessions.total;
  const indexedFiles =
    (state.data?.index?.local_files ?? 0) + (state.data?.index?.remote_files ?? 0);
  const hitCountTotal = filters.includeAux ? indexedFiles : catalogTotal;
  const hitCountTooltip = filters.includeAux
    ? language() === "zh"
      ? `当前筛选命中 ${numberFormat.format(state.sessions.total)} / ${numberFormat.format(indexedFiles)} 个索引文件（含辅助文件）；${catalogKnown ? `其中可浏览会话 ${numberFormat.format(catalogTotal)} 条` : "可浏览会话数待统计"}`
      : `Current filter matches ${numberFormat.format(state.sessions.total)} / ${numberFormat.format(indexedFiles)} indexed files (including auxiliary files); ${catalogKnown ? `${numberFormat.format(catalogTotal)} browsable sessions` : "browsable session count pending"}`
    : [
        t("tipHitCount", {
          x: numberFormat.format(state.sessions.total),
          y: numberFormat.format(catalogTotal),
        }),
        language() === "zh"
          ? `已索引文件 ${numberFormat.format(indexedFiles)} 个（含辅助文件，另计）`
          : `${numberFormat.format(indexedFiles)} indexed files (including auxiliary files, counted separately)`,
      ].join("\n");
  const remoteDevices = useMemo(() => {
    const map = new Map<string, string>();
    for (const source of state.data?.index?.sources ?? []) {
      if (!source.local && source.device_id) {
        map.set(source.device_id, source.device_label || source.device_id);
      }
    }
    return Array.from(map.entries());
  }, [state.data?.index?.sources]);
  const filteredProjects = useMemo(() => {
    const needle = projectQuery.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((project) => project.name.toLowerCase().includes(needle));
  }, [projects, projectQuery]);
  const scope = sessionScope();
  const batchDisabled = !scope.total || actionBusy !== null || state.sessions.listLoading;

  function clearAllFilters(): void {
    setProjectQuery("");
    setCustomFrom("");
    setCustomTo("");
    applyFilter(() => {
      const { query, sort, sortDir } = state.sessions.filters;
      state.sessions.filters = { ...defaultSessionFilters(), query, sort, sortDir };
    });
  }

  function removeChip(kind: string, value?: string): void {
    applyFilter(() => {
      const current = state.sessions.filters;
      switch (kind) {
        case "time":
          current.timePreset = "all";
          current.customFrom = "";
          current.customTo = "";
          break;
        case "agent":
          current.agents = current.agents.filter((agent) => agent !== value);
          break;
        case "account":
          current.account = "";
          break;
        case "device":
          current.device = "all";
          break;
        case "project":
          current.project = "";
          break;
        case "format":
          current.formats = current.formats.filter((format) => format !== value);
          break;
        case "hideSingle":
          current.hideSingle = false;
          break;
        case "includeAux":
          current.includeAux = false;
          break;
        case "showEmpty":
          current.hideEmpty = true;
          break;
      }
    });
  }

  function removeCondition(draft: FilterConditionDraft): void {
    const remove = () => {
      filters.conditions = filters.conditions.filter((item) => item.id !== draft.id);
    };
    if (draftComplete(draft)) return applyFilter(remove);
    remove();
    notifyState();
  }

  function updateCondition(next: FilterConditionDraft): void {
    const index = filters.conditions.findIndex((draft) => draft.id === next.id);
    if (index < 0) return;
    const previous = filters.conditions[index];
    if (!draftComplete(previous) && !draftComplete(next)) {
      filters.conditions[index] = next;
      notifyState();
      return;
    }
    applyFilter(() => {
      filters.conditions[index] = next;
    }, conditionFieldMeta(next.field).kind === "boolean" ? 0 : 250);
  }

  const deviceLabel =
    filters.device === "all"
      ? t("filterDeviceAll")
      : filters.device === "local"
        ? t("filterDeviceLocal")
        : filters.device === "remote"
          ? t("filterDeviceRemote")
          : filters.device === "recovered"
            ? t("filterDeviceRecovered")
            : (remoteDevices.find(([id]) => id === filters.device)?.[1] ?? filters.device);
  const timeLabel = filters.timePreset === "all" ? t("filterTimeAll") : describeTime(filters);
  const timeDetail = filters.timePreset === "custom"
    ? [filters.customFrom || "…", filters.customTo || "…"].join(" – ").replaceAll("T", " ")
    : timeLabel;
  const chips: { id: string; label: string; draft?: boolean; remove: () => void }[] = [];
  if (filters.timePreset !== "all") {
    chips.push({
      id: "time",
      label: `${t("chipTime")}: ${timeLabel}`,
      remove: () => removeChip("time"),
    });
  }
  for (const agent of filters.agents) {
    chips.push({
      id: `agent-${agent}`,
      label: agentDisplayName(agent),
      remove: () => removeChip("agent", agent),
    });
  }
  if (filters.account) {
    chips.push({
      id: "account",
      label: accountChipLabel(filters.account),
      remove: () => removeChip("account"),
    });
  }
  if (filters.device !== "all") {
    chips.push({
      id: "device",
      label: `${t("filterDeviceChip")}: ${deviceLabel}`,
      remove: () => removeChip("device"),
    });
  }
  if (filters.project) {
    chips.push({
      id: "project",
      label: `${t("filterProjectChip")}: ${filters.project}`,
      remove: () => removeChip("project"),
    });
  }
  for (const format of filters.formats) {
    chips.push({
      id: `format-${format}`,
      label: `${t("chipFormat")}: ${format}`,
      remove: () => removeChip("format", format),
    });
  }
  const qualityFilters = [
    { key: "hideEmpty", labelKey: "filterHideEmpty", active: !filters.hideEmpty },
    { key: "hideSingle", labelKey: "filterHideSingle", active: filters.hideSingle },
    { key: "includeAux", labelKey: "filterAux", active: filters.includeAux },
  ] as const;
  const qualityLabels: string[] = [];
  for (const item of qualityFilters) {
    if (!item.active) continue;
    const showEmpty = item.key === "hideEmpty";
    const label = t(showEmpty ? "filterShowEmpty" : item.labelKey);
    qualityLabels.push(label);
    chips.push({
      id: item.key,
      label,
      remove: () => removeChip(showEmpty ? "showEmpty" : item.key),
    });
  }
  const customConditions = filters.conditions.filter((draft) => !isContentField(draft.field));
  const conditionStart = chips.length;
  for (const field of CONTENT_FIELDS) {
    const value = contentValue(filters, field);
    if (value === "any") continue;
    chips.push({
      id: field,
      label: contentLabel(field, value),
      remove: () => applyFilter(() => setContentValue(filters, field, "any")),
    });
  }
  const contentCount = chips.length - conditionStart;
  const conditionCount = contentCount + customConditions.filter(draftComplete).length;
  for (const draft of customConditions) {
    chips.push({
      id: `condition-${draft.id}`,
      label: conditionChipLabel(draft),
      draft: !draftComplete(draft),
      remove: () => removeCondition(draft),
    });
  }
  const conditionLimitReached = contentCount + customConditions.length >= 32;
  const logicLabel = filters.condLogic === "and" ? (zh() ? "且" : "AND") : (zh() ? "或" : "OR");
  const advancedCount = qualityLabels.length + conditionCount;
  const advancedSummary = [...qualityLabels, conditionSummary(filters)].filter(Boolean).join(" · ");
  const canReset =
    chips.length > 0 || filters.timeField !== "activity" || filters.searchMode !== "hybrid" ||
    filters.condLogic !== "and" || Boolean(customFrom || customTo || projectQuery);

  const searchModes = [
    { id: "hybrid", label: t("searchModeHybrid") },
    { id: "fulltext", label: t("searchModeFulltext") },
    { id: "meta", label: t("searchModeMeta") },
  ] as const;
  const sortOptions: { id: SortField; label: string }[] = [
    { id: "last_activity", label: t("sortRecent") },
    { id: "turns", label: t("sortTurns") },
    { id: "size", label: t("sortSize") },
    { id: "project", label: t("sortProject") },
    { id: "title", label: zh() ? "标题 A-Z" : "Title A-Z" },
  ];
  const moreFilters = filters.formats.map((format) => {
    const option = FORMATS.find((item) => item.id === format);
    return option ? t(option.labelKey) : format;
  });
  if (filters.searchMode !== "hybrid") {
    const mode = searchModes.find((item) => item.id === filters.searchMode);
    if (mode) moreFilters.push(mode.label);
  }
  if (filters.sort !== "last_activity" || filters.sortDir !== "desc") {
    const column = TABLE_COLUMNS.find((item) => item.sortable === filters.sort);
    if (column) moreFilters.push(t(column.labelKey) + (filters.sortDir === "asc" ? " ↑" : " ↓"));
  }

  function renderFormatOptions() {
    return (
      <div className="space-y-0.5">
        {FORMATS.map((format) => (
          <CheckFilterOption
            key={format.id}
            checked={filters.formats.includes(format.id)}
            label={t(format.labelKey)}
            onToggle={() =>
              applyFilter(() => {
                state.sessions.filters.formats = toggleInList(state.sessions.filters.formats, format.id);
              }, 0)
            }
          />
        ))}
      </div>
    );
  }

  function renderContentFilters() {
    const options = [
      { value: "any", label: zh() ? "不限" : "Any" },
      { value: "true", label: zh() ? "包含" : "Include" },
      { value: "false", label: zh() ? "排除" : "Exclude" },
    ] as const;
    return (
      <div className="grid gap-2 @min-[670px]:grid-cols-2">
        {CONTENT_FIELDS.map((field) => {
          const label = field === "has_tool_calls"
            ? (zh() ? "工具调用" : "Tool calls")
            : (zh() ? "思考过程" : "Thinking");
          const current = contentValue(filters, field);
          return (
            <div key={field} role="group" aria-label={label} className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11.5px] font-medium">{label}</span>
              <div className="inline-flex items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface p-0.5">
                {options.map((option) => (
                  <Button
                    key={option.value}
                    size="xs"
                    variant="ghost"
                    aria-pressed={current === option.value}
                    disabled={conditionLimitReached && current === "any" && option.value !== "any"}
                    className={cn("h-7", current === option.value && "bg-brand-soft text-brand-foreground")}
                    onClick={() => {
                      if (current === option.value) return;
                      applyFilter(() => setContentValue(filters, field, option.value));
                    }}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function renderSortOptions() {
    return (
      <div className="space-y-0.5">
        {sortOptions.map((option) => (
          <MenuOption
            key={option.id}
            label={option.label}
            active={filters.sort === option.id}
            onClick={() => {
              const textSort = option.id === "title" || option.id === "project";
              const dir =
                filters.sort === option.id
                  ? filters.sortDir === "desc"
                    ? "asc"
                    : "desc"
                  : textSort
                    ? "asc"
                    : "desc";
              onSortChange(option.id, dir);
            }}
          />
        ))}
        <div className="mt-1 grid grid-cols-2 gap-1 border-t border-border pt-1.5">
          <Button
            size="xs"
            variant={filters.sortDir === "asc" ? "brand" : "outline"}
            onClick={() => onSortChange(filters.sort, "asc")}
          >
            {zh() ? "升序" : "Asc"}
          </Button>
          <Button
            size="xs"
            variant={filters.sortDir === "desc" ? "brand" : "outline"}
            onClick={() => onSortChange(filters.sort, "desc")}
          >
            {zh() ? "降序" : "Desc"}
          </Button>
        </div>
      </div>
    );
  }

  function renderSearchModeSegment() {
    return (
      <div className="flex flex-wrap items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
        {searchModes.map((mode) => (
          <Button
            key={mode.id}
            variant="ghost"
            size="xs"
            aria-pressed={filters.searchMode === mode.id}
            onClick={() =>
              applyFilter(() => {
                state.sessions.filters.searchMode = mode.id;
              }, 0)
            }
            className={cn(
              "h-7 grow",
              filters.searchMode === mode.id
                ? "bg-surface text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {mode.label}
          </Button>
        ))}
      </div>
    );
  }

  function renderTimePicker() {
    return (
      <FilterPopover
        icon={CalendarClock}
        label={t("filterTime")}
        value={timeDetail}
        count={Number(filters.timePreset !== "all")}
        tip={t("tipTimePreset")}
        contentClassName="w-[420px]"
      >
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-muted-foreground">{t("filterTime")}</div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(112px,1fr))] gap-1.5">
            {[...TIME_PRESETS, ...QUICK_TIME_PRESETS].map((preset) => (
              <Button
                key={preset.id}
                size="xs"
                className="h-7"
                aria-pressed={filters.timePreset === preset.id}
                variant={filters.timePreset === preset.id ? "brand" : "outline"}
                onClick={() =>
                  applyFilter(() => {
                    state.sessions.filters.timePreset = preset.id;
                    state.sessions.filters.customFrom = "";
                    state.sessions.filters.customTo = "";
                  }, 0)
                }
              >
                {t(preset.labelKey)}
              </Button>
            ))}
          </div>
          <div className="border-t border-border pt-2">
            <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
              {t("customRangeTitle")}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-1.5">
              <label className="min-w-0 space-y-1">
                <span className="block text-[10.5px] text-muted-foreground">{t("customRangeFrom")}</span>
                <Input
                  type="datetime-local"
                  value={customFrom}
                  onChange={(event) => setCustomFrom(event.target.value)}
                  aria-label={t("customRangeFrom")}
                  className="h-7 px-1.5 text-[11px]"
                />
              </label>
              <label className="min-w-0 space-y-1">
                <span className="block text-[10.5px] text-muted-foreground">{t("customRangeTo")}</span>
                <Input
                  type="datetime-local"
                  value={customTo}
                  onChange={(event) => setCustomTo(event.target.value)}
                  aria-label={t("customRangeTo")}
                  className="h-7 px-1.5 text-[11px]"
                />
              </label>
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setCustomFrom("");
                setCustomTo("");
                applyFilter(() => {
                  state.sessions.filters.timePreset = "all";
                  state.sessions.filters.customFrom = "";
                  state.sessions.filters.customTo = "";
                }, 0);
              }}
            >
              {t("customRangeClear")}
            </Button>
            <Button
              size="xs"
              variant="brand"
              onClick={() =>
                applyFilter(() => {
                  state.sessions.filters.timePreset = "custom";
                  state.sessions.filters.customFrom = customFrom;
                  state.sessions.filters.customTo = customTo;
                }, 0)
              }
            >
              {t("customRangeApply")}
            </Button>
          </div>
        </div>
      </FilterPopover>
    );
  }

  function renderAdvancedFilters() {
    const logicOptions = [
      { id: "and", labelKey: "conditionLogicAnd" },
      { id: "or", labelKey: "conditionLogicOr" },
    ] as const;
    return (
      <section className="@container mx-auto w-full max-w-[1120px] space-y-3">
        <fieldset className="min-w-0 border-b border-border pb-2.5">
          <legend className="mb-1.5 text-[11.5px] font-medium">{t("qualitySection")}</legend>
          <div className="grid gap-2 @min-[740px]:grid-cols-3">
            {qualityFilters.map((item) => (
              <label
                key={item.key}
                className="flex h-7 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius)] bg-surface px-2.5 text-[11.5px]"
              >
                <span className="truncate">{t(item.labelKey)}</span>
                <Switch
                  checked={filters[item.key]}
                  onCheckedChange={(checked) => applyFilter(() => { filters[item.key] = checked; })}
                />
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={t("conditionLogic")} className="flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] font-medium">{t("conditionLogic")}</span>
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface p-0.5">
              {logicOptions.map((logic) => (
                <Button
                  key={logic.id}
                  size="xs"
                  variant="ghost"
                  aria-pressed={filters.condLogic === logic.id}
                  onClick={() => applyFilter(() => {
                    filters.condLogic = logic.id;
                    if (filters.onlyTools) setContentValue(filters, "has_tool_calls", "true");
                    if (filters.onlyThinking) setContentValue(filters, "has_thinking", "true");
                  })}
                  className={cn("h-7", filters.condLogic === logic.id && "bg-brand-soft text-brand-foreground")}
                >
                  {t(logic.labelKey)}
                </Button>
              ))}
            </div>
          </div>
          <Button
            size="xs"
            variant="ghost"
            className="h-7"
            disabled={!filters.conditions.length && !contentCount && filters.condLogic === "and"}
            onClick={() => applyFilter(() => {
              filters.conditions = [];
              filters.onlyTools = false;
              filters.onlyThinking = false;
              filters.condLogic = "and";
            })}
          >
            {t("conditionClear")}
          </Button>
        </div>
        {renderContentFilters()}
        <div className="space-y-1.5">
          {customConditions.map((draft) => (
            <ConditionRow
              key={draft.id}
              draft={draft}
              onChange={updateCondition}
              onRemove={() => removeCondition(draft)}
            />
          ))}
          <Button
            size="xs"
            variant="outline"
            className="h-7"
            disabled={conditionLimitReached}
            onClick={() => {
              filters.conditions.push(createConditionDraft());
              notifyState();
            }}
          >
            <Plus strokeWidth={1.75} aria-hidden="true" />
            <span>{zh() ? "添加条件" : "Add condition"}</span>
          </Button>
          {conditionLimitReached ? (
            <span role="status" className="ml-2 text-[11px] text-muted-foreground">
              {zh() ? "已达到 32 个条件的上限" : "Maximum of 32 conditions reached"}
            </span>
          ) : null}
        </div>
      </section>
    );
  }

  const changedColumns = toggleableColumns.filter(
    (column) => tablePrefs.hidden.includes(column.id) !== Boolean(column.defaultHidden),
  );
  const columnHint = changedColumns.length
    ? (zh() ? "已调整的列" : "Changed columns") + " · " + changedColumns.map((column) => t(column.labelKey)).join(", ")
    : t("tipColumns");

  return (
    <div className="@container flex flex-col gap-2">
      <div
        ref={toolbarGrid}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 @min-[960px]:grid-cols-[minmax(0,1fr)_auto_auto]"
      >
        <div data-toolbar-row="primary" className="col-span-full flex items-center gap-1.5 @min-[960px]:col-span-1">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <Input
              type="search"
              value={queryDraft}
              onChange={(event) => {
                const value = event.target.value;
                setQueryDraft(value);
                if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
                refreshTimer.current = window.setTimeout(() => {
                  if (state.sessions.filters !== filters) return;
                  clearSelection(state.sessions.selection);
                  state.sessions.filters.query = value.trim();
                  notifyState();
                  scheduleFetch(0);
                }, 220);
              }}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              className="h-[var(--control-h)] pl-7 pr-7 text-[11.5px]"
            />
            {queryDraft ? (
              <Hint label={t("searchClear")} side="bottom" sideOffset={primaryHintOffset + 6} collisionPadding={12}>
                <button
                  type="button"
                  aria-label={t("searchClear")}
                  onClick={() => {
                    setQueryDraft("");
                    clearSelection(state.sessions.selection);
                    state.sessions.filters.query = "";
                    notifyState();
                    scheduleFetch(0);
                  }}
                  className="absolute right-1.5 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" strokeWidth={1.75} />
                </button>
              </Hint>
            ) : null}
          </div>
          <Hint label={hitCountTooltip} side="bottom" sideOffset={primaryHintOffset + 3} collisionPadding={12}>
            <Badge variant="secondary" className="h-[26px] gap-1 px-2 font-mono" data-session-count-badge="">
              <span>
                {t("hitCount", {
                  x: numberFormat.format(state.sessions.total),
                  y: numberFormat.format(hitCountTotal),
                })}
              </span>
            </Badge>
          </Hint>
          <Hint label={t("tipRefreshList")} side="bottom" sideOffset={primaryHintOffset} collisionPadding={12}>
            <Button
              variant="outline"
              size="icon"
              aria-label={t("tipRefreshList")}
              disabled={state.sessions.listLoading}
              onClick={() => void refreshSessionsData()}
            >
              <RefreshCw
                className={state.sessions.listLoading ? "animate-spin" : undefined}
                strokeWidth={1.75}
              />
            </Button>
          </Hint>
        </div>

        <div data-toolbar-row="filters" className="flex flex-wrap items-center gap-1.5">
          <FilterPopover
            icon={Bot}
            label={t("filterAgents")}
            value={filters.agents.map(agentDisplayName).join(", ") || t("filterAllAgentsPill")}
            count={filters.agents.length}
          >
            <div className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">{t("filterAgents")}</div>
            <div className="space-y-0.5">
              {AGENT_IDS.map((agent) => (
                <CheckFilterOption
                  key={agent}
                  checked={filters.agents.includes(agent)}
                  label={agentDisplayName(agent)}
                  count={agentCounts[agent] ?? 0}
                  leading={<AgentBrandMark agent={agent} size={15} />}
                  onToggle={() =>
                    applyFilter(() => {
                      state.sessions.filters.agents = toggleInList(state.sessions.filters.agents, agent);
                    }, 0)
                  }
                />
              ))}
            </div>
          </FilterPopover>

          {accounts.length > 0 || filters.account ? (
            <FilterPopover
              icon={UserRound}
              label={t("filterAccount")}
              value={accountFilterLabel(filters.account)}
              count={filters.account ? 1 : 0}
              tip={t("tipFilterAccount")}
            >
              <div className="space-y-0.5">
                <MenuOption
                  label={t("filterAllAccounts")}
                  active={!filters.account}
                  onClick={() => applyFilter(() => { state.sessions.filters.account = ""; }, 0)}
                />
                {accounts.map((account) => (
                  <MenuOption
                    key={account.name}
                    label={account.name}
                    trailing={<span className="text-[10px] text-muted-foreground">{numberFormat.format(account.count)}</span>}
                    active={filters.account === account.name}
                    onClick={() => applyFilter(() => { state.sessions.filters.account = account.name; }, 0)}
                  />
                ))}
                <MenuOption
                  label={t("filterAccountUnassigned")}
                  active={filters.account === "__unassigned__"}
                  onClick={() => applyFilter(() => { state.sessions.filters.account = "__unassigned__"; }, 0)}
                />
              </div>
            </FilterPopover>
          ) : null}

          <FilterPopover
            icon={Laptop}
            label={t("filterDevice")}
            value={deviceLabel}
            count={Number(filters.device !== "all")}
          >
            <div className="space-y-0.5">
              <MenuOption
                label={t("filterDeviceAll")}
                active={filters.device === "all"}
                onClick={() => applyFilter(() => { state.sessions.filters.device = "all"; }, 0)}
              />
              <MenuOption
                label={t("filterDeviceLocal")}
                active={filters.device === "local"}
                trailing={<span className="font-mono text-[10px] text-muted-foreground">{facets?.local ?? 0}</span>}
                onClick={() => applyFilter(() => { state.sessions.filters.device = "local"; }, 0)}
              />
              <MenuOption
                label={t("filterDeviceRemote")}
                active={filters.device === "remote"}
                trailing={<span className="font-mono text-[10px] text-muted-foreground">{facets?.remote ?? 0}</span>}
                onClick={() => applyFilter(() => { state.sessions.filters.device = "remote"; }, 0)}
              />
              <MenuOption
                label={t("filterDeviceRecovered")}
                active={filters.device === "recovered"}
                trailing={<span className="font-mono text-[10px] text-muted-foreground">{facets?.recovered ?? 0}</span>}
                onClick={() => applyFilter(() => { state.sessions.filters.device = "recovered"; }, 0)}
              />
              {remoteDevices.map(([id, label]) => (
                <MenuOption
                  key={id}
                  label={t("filterDeviceRemoteNamed", { name: label })}
                  active={filters.device === id}
                  onClick={() => applyFilter(() => { state.sessions.filters.device = id; }, 0)}
                />
              ))}
            </div>
          </FilterPopover>

          <FilterPopover
            icon={FolderKanban}
            label={t("filterProject")}
            value={filters.project || t("filterAllProjects")}
            count={filters.project ? 1 : 0}
          >
            <Input
              type="search"
              value={projectQuery}
              onChange={(event) => setProjectQuery(event.target.value)}
              placeholder={t("searchProjectPlaceholder")}
              aria-label={t("searchProjectPlaceholder")}
              className="mb-1.5 h-7 text-[11.5px]"
            />
            <div className="max-h-64 space-y-0.5 overflow-y-auto">
              <MenuOption
                label={t("filterAllProjects")}
                active={!filters.project}
                onClick={() => applyFilter(() => { state.sessions.filters.project = ""; }, 0)}
              />
              {filteredProjects.map((project) => (
                <MenuOption
                  key={project.name}
                  label={project.name}
                  trailing={<span className="font-mono text-[10px] text-muted-foreground">{project.count}</span>}
                  active={filters.project === project.name}
                  onClick={() => applyFilter(() => { state.sessions.filters.project = project.name; }, 0)}
                />
              ))}
            </div>
          </FilterPopover>

          <FilterPopover
            icon={Clock3}
            label={t("timeFieldLabel")}
            value={timeFieldLabel(filters.timeField)}
            count={Number(filters.timeField !== "activity")}
            tip={t("tipTimeField")}
          >
            <div className="px-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
              {t("timeFieldLabel")}
            </div>
            <div className="space-y-0.5">
              {TIME_FIELDS.map((field) => (
                <MenuOption
                  key={field.id}
                  label={t(field.labelKey)}
                  active={filters.timeField === field.id}
                  onClick={() => {
                    if (filters.timeField !== field.id) {
                      applyFilter(() => {
                        state.sessions.filters.timeField = field.id;
                      }, 0);
                    }
                  }}
                />
              ))}
            </div>
          </FilterPopover>
          {renderTimePicker()}

          <FilterPopover
            icon={Filter}
            label={t("advancedButton")}
            count={advancedCount}
            value={advancedSummary}
            tip={advancedCount ? undefined : t("tipAdvanced")}
            open={state.sessions.advancedOpen}
            onOpenChange={(open) => {
              state.sessions.advancedOpen = open;
              writeStoredJson(STORAGE_KEYS.advancedOpen, open);
              notifyState();
            }}
            contentClassName="w-[min(1120px,calc(100vw-48px))] bg-surface-2 p-2.5"
          >
            {renderAdvancedFilters()}
          </FilterPopover>

          <FilterPopover
            icon={SlidersHorizontal}
            label={t("moreFilters")}
            value={moreFilters.join(" · ")}
            count={moreFilters.length}
            tip={moreFilters.length ? undefined : (zh() ? "文件格式、搜索范围与排序" : "File format, search scope and sort order")}
            contentClassName="w-[340px]"
          >
            <div className="space-y-2">
              <div>
                <div className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("filterFormats")}
                </div>
                {renderFormatOptions()}
              </div>
              <div className="border-t border-border pt-2">
                <div className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("tipSearchMode")}
                </div>
                {renderSearchModeSegment()}
              </div>
              <div className="border-t border-border pt-2">
                <div className="mb-1 px-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("tipFilterSort")}
                </div>
                {renderSortOptions()}
              </div>
            </div>
          </FilterPopover>
          <Button variant="ghost" size="xs" className="h-7" disabled={!canReset} onClick={clearAllFilters}>
            <RotateCcw strokeWidth={1.75} aria-hidden="true" />
            {t("filterClearAll")}
          </Button>
        </div>

        <div className="flex items-center gap-1.5 border-l border-border pl-3">
          <div className="inline-flex h-[var(--control-h)] items-center rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
            {([
              { mode: "table", label: t("viewTable"), tip: t("tipViewTable"), icon: Table2 },
              { mode: "card", label: t("viewCard"), tip: t("tipViewCard"), icon: LayoutGrid },
            ] as const).map(({ mode, label, tip, icon: Icon }) => (
              <Hint key={mode} label={tip} side="bottom" collisionPadding={12}>
                <Button
                  variant="ghost"
                  size="iconSm"
                  aria-label={label}
                  aria-pressed={viewMode === mode}
                  onClick={() => onViewModeChange(mode)}
                  className={cn(
                    "h-full rounded-[4px] text-[11px] @min-[1160px]:w-auto @min-[1160px]:px-2",
                    viewMode === mode ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground",
                  )}
                >
                  <Icon strokeWidth={1.75} />
                  <span className="hidden @min-[1160px]:inline">{label}</span>
                </Button>
              </Hint>
            ))}
          </div>
          <div className="flex shrink-0" data-columns-control="" data-view-mode={viewMode}>
            {viewMode === "table" ? (
              <FilterPopover
                icon={Columns3}
                label={t("columnsButton")}
                tip={columnHint}
                count={changedColumns.length}
              >
                <ColumnSettings
                  tablePrefs={tablePrefs}
                  onTablePrefsChange={onTablePrefsChange}
                />
              </FilterPopover>
            ) : (
              <Hint label={t("columnsCardHint")} side="bottom" collisionPadding={12}>
                <span className="inline-flex">
                  <Button size="icon" disabled aria-label={t("columnsButton")} className="[&_svg]:size-4">
                    <Columns3 strokeWidth={1.75} />
                  </Button>
                </span>
              </Hint>
            )}
          </div>
          <Hint
            label={zh() ? "按文件反查引用该文件的会话" : "Find sessions that touched a file"}
            side="bottom"
            collisionPadding={10}
          >
            <Button
              variant="outline"
              size="icon"
              className="@min-[1160px]:w-auto @min-[1160px]:px-2"
              onClick={onFileSearch}
              aria-label={zh() ? "按文件反查" : "By file"}
            >
              <FileSearch strokeWidth={1.75} />
              <span className="hidden @min-[1160px]:inline">{zh() ? "按文件反查" : "By file"}</span>
            </Button>
          </Hint>
          <Hint
            label={zh() ? "生成并查看日报 / 周报" : "Generate and review daily / weekly digests"}
            side="bottom"
            collisionPadding={10}
          >
            <Button
              variant="outline"
              size="icon"
              className="@min-[1160px]:w-auto @min-[1160px]:px-2"
              onClick={onDigests}
              aria-label={zh() ? "日报 / 周报" : "Digests"}
            >
              <History strokeWidth={1.75} />
              <span className="hidden @min-[1160px]:inline">{zh() ? "日报 / 周报" : "Digests"}</span>
            </Button>
          </Hint>
        </div>
      </div>

      {chips.length ? (
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto py-0.5" data-filter-chips="">
          {chips.map((item, index) => (
            <Badge
              key={item.id}
              data-filter-chip={item.id}
              className={cn(
                "h-7 max-w-full flex-nowrap gap-1 whitespace-nowrap pl-2 pr-0.5",
                item.draft
                  ? "border-dashed border-border-strong bg-surface-2 text-muted-foreground"
                  : "border-brand/25 bg-brand-soft text-brand-foreground",
              )}
            >
              {index === conditionStart && conditionCount > 1 ? (
                <span className="font-semibold">{logicLabel}</span>
              ) : null}
              {item.draft ? <span>{t("conditionPending")}</span> : null}
              <span id={`${chipPrefix}-${index}`} className="min-w-0 max-w-[280px] truncate">{item.label}</span>
              <Hint label={<span className="[overflow-wrap:anywhere]">{t("chipRemove")} · {item.label}</span>} collisionPadding={12}>
                <Button
                  size="iconSm"
                  variant="ghost"
                  aria-label={t("chipRemove")}
                  aria-describedby={`${chipPrefix}-${index}`}
                  onClick={item.remove}
                  className="size-6 rounded-[4px] text-inherit hover:bg-brand/15 focus-visible:ring-inset focus-visible:ring-offset-0"
                >
                  <X strokeWidth={1.75} />
                </Button>
              </Hint>
            </Badge>
          ))}
        </div>
      ) : null}

      {scope.total > 0 || scope.selectAllMatching ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-brand/25 bg-brand-soft/45 px-2.5 py-2">
          <span role="status" className="text-[11.5px] font-medium text-brand-foreground">
            {describeSessionScope(scope)}
          </span>
          {!scope.selectAllMatching &&
          scope.loadedCount === state.sessions.list.length &&
          state.sessions.total > state.sessions.loaded &&
          state.sessions.loaded > 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                clearSelection(state.sessions.selection);
                state.sessions.selection.selectAllMatching = true;
                notifyState();
              }}
            >
              {t("batchSelectAll", { n: numberFormat.format(state.sessions.total) })}
            </Button>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <Hint label={zh() ? "为所选会话生成 AI 总结" : "Generate an AI summary for the selection"}>
              <Button size="xs" variant="outline" disabled={batchDisabled} onClick={onAISummarize}>
                {actionBusy === "summary" ? <Spinner /> : <Sparkles strokeWidth={1.75} />}
                <span>{zh() ? "AI 总结" : "Summary"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "与所选会话进行临时 AI 问答" : "Chat with the selected sessions"}>
              <Button size="xs" variant="outline" disabled={batchDisabled} onClick={onAIChat}>
                {actionBusy === "chat" ? <Spinner /> : <MessageSquareText strokeWidth={1.75} />}
                <span>{zh() ? "AI 对话" : "Chat"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "把所选会话整理成接力上下文" : "Build a handoff context from the selection"}>
              <Button size="xs" variant="outline" disabled={batchDisabled} onClick={onAIHandoff}>
                {actionBusy === "handoff" ? <Spinner /> : <Share2 strokeWidth={1.75} />}
                <span>{zh() ? "接力上下文" : "Handoff"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "为所选会话生成 AI 短标题" : "Generate AI short titles for the selection"}>
              <Button
                size="xs"
                variant="outline"
                disabled={batchDisabled}
                onClick={onAIGenerateTitles}
              >
                {actionBusy === "titles" ? <Spinner /> : <WandSparkles strokeWidth={1.75} />}
                <span>{zh() ? "生成短标题" : "Titles"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "从所选会话提炼经验卡片草稿" : "Extract experience card drafts from the selection"}>
              <Button
                size="xs"
                variant="outline"
                disabled={batchDisabled}
                onClick={onAIExtractCards}
              >
                {actionBusy === "cards" ? <Spinner /> : <BookOpenCheck strokeWidth={1.75} />}
                <span>{zh() ? "提取卡片" : "Extract cards"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "清除当前选择" : "Clear selection"}>
              <Button
                size="iconSm"
                variant="ghost"
                aria-label={zh() ? "清除当前选择" : "Clear selection"}
                onClick={() => {
                  clearSelection(state.sessions.selection);
                  notifyState();
                }}
              >
                <X strokeWidth={1.75} />
              </Button>
            </Hint>
          </div>
        </div>
      ) : null}
    </div>
  );
}
