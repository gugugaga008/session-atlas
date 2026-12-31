import { useEffect, useMemo, useRef, useState } from "react";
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
  accountFilterLabel,
  conditionChipLabel,
  describeTime,
  FORMATS,
  QUICK_TIME_PRESETS,
  TIME_FIELDS,
  TIME_PRESETS,
  timeFieldLabel,
} from "@/lib/sessionFilters";
import { defaultTablePrefs, TABLE_COLUMNS } from "@/lib/sessionTable";
import { useAppState } from "@/lib/store";
import {
  clearSelection,
  notifyState,
  selectionCount,
  state,
  STORAGE_KEYS,
  writeStoredJson,
  type ConditionOp,
  type FilterConditionDraft,
  type SessionFilters,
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

export type BatchBusyAction = "titles" | "cards" | null;

interface SessionsToolbarProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  tablePrefs: TableColPrefs;
  onTablePrefsChange: (prefs: TableColPrefs) => void;
  onFileSearch: () => void;
  onDigests: () => void;
  onSortChange: (sort: SortField, dir: "asc" | "desc") => void;
  onAISummarize: () => void;
  onAIChat: () => void;
  onAIHandoff: () => void;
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
        className={cn("max-h-[var(--radix-popover-content-available-height)] overflow-y-auto", contentClassName)}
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
    if (!needle) return CONDITION_FIELDS;
    return CONDITION_FIELDS.filter(
      (field) =>
        t(field.labelKey).toLowerCase().includes(needle) || field.id.toLowerCase().includes(needle),
    );
  }, [fieldQuery]);
  const ops = meta.ops.map((op) => ({ value: op, label: operatorLabel(op) }));

  return (
    <div className="grid grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-border bg-surface p-2 lg:grid-cols-[minmax(170px,1.1fr)_minmax(130px,0.8fr)_minmax(180px,1.5fr)_28px] lg:items-center">
      <Popover>
        <Hint label={t("conditionSearchField")} side="bottom" collisionPadding={12}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="justify-between font-normal">
              <span className="truncate">{t(meta.labelKey)}</span>
              <span className="ml-1 text-[10px] text-muted-foreground">{kindLabel(meta.kind)}</span>
              <ChevronDown className="size-3" strokeWidth={1.75} />
            </Button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent className="w-72 p-2" align="start">
          <Input
            value={fieldQuery}
            onChange={(event) => setFieldQuery(event.target.value)}
            placeholder={t("conditionSearchField")}
            aria-label={t("conditionSearchField")}
            className="mb-1.5 h-7 text-[11.5px]"
          />
          <div className="max-h-64 space-y-0.5 overflow-y-auto">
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
                      value: "",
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
        className="h-[26px] text-[11.5px]"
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
      <Hint label={t("conditionValuePlaceholder")}>
        <SelectField
          value={draft.value || "true"}
          onValueChange={(value) => onChange({ ...draft, value })}
          options={[
            { value: "true", label: t("conditionYes") },
            { value: "false", label: t("conditionNo") },
          ]}
          ariaLabel={t("conditionValuePlaceholder")}
          className="h-[26px] text-[11.5px]"
        />
      </Hint>
    );
  }
  if (draft.op === "between") {
    const type = metaKind === "date" || metaKind === "daterange" ? "datetime-local" : "text";
    return (
      <div className="flex min-w-0 items-center gap-1">
        <Input
          type={type}
          value={draft.value}
          onChange={(event) => onChange({ ...draft, value: event.target.value })}
          placeholder={t("from")}
          aria-label={t("from")}
          className="h-[26px] max-w-[240px] px-1.5 text-[11px]"
        />
        <span className="text-muted-foreground">–</span>
        <Input
          type={type}
          value={draft.value2}
          onChange={(event) => onChange({ ...draft, value2: event.target.value })}
          placeholder={t("to")}
          aria-label={t("to")}
          className="h-[26px] max-w-[240px] px-1.5 text-[11px]"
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
            ? t("conditionSizeUnit")
            : t("conditionValuePlaceholder")
        }
        aria-label={t("conditionValuePlaceholder")}
        className="h-[26px] max-w-[520px] text-[11px]"
      />
      {metaKind === "number" && draft.field === "size" ? (
        <span className="shrink-0 text-[10px] text-muted-foreground">KB</span>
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
  onAISummarize,
  onAIChat,
  onAIHandoff,
  onAIGenerateTitles,
  onAIExtractCards,
}: SessionsToolbarProps) {
  useAppState();
  const filters = state.sessions.filters;
  const [queryDraft, setQueryDraft] = useState(filters.query);
  const [projectQuery, setProjectQuery] = useState("");
  const [customFrom, setCustomFrom] = useState(filters.customFrom);
  const [customTo, setCustomTo] = useState(filters.customTo);
  const [actionBusy, setActionBusy] = useState<BatchBusyAction>(null);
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
  const selectedCount = selectionCount(state.sessions.selection, state.sessions.total);
  const allPageSelected =
    state.sessions.list.length > 0 &&
    state.sessions.list.every((session) => {
      const key = `${session.device_id.toLowerCase()}|${session.source_id.toLowerCase()}|${session.relative_path}`;
      const selection = state.sessions.selection;
      return selection.selectAllMatching
        ? !selection.excludedKeys.has(key)
        : selection.selectedKeys.has(key);
    });

  function clearAllFilters(): void {
    applyFilter(() => {
      const defaults = state.sessions.filters;
      state.sessions.filters = {
        ...defaults,
        timePreset: "all",
        customFrom: "",
        customTo: "",
        agents: [],
        account: "",
        device: "all",
        project: "",
        formats: [],
        hideEmpty: true,
        hideSingle: false,
        onlyTools: false,
        onlyThinking: false,
        includeAux: false,
        condLogic: "and",
        conditions: [],
      } satisfies SessionFilters;
    });
  }

  function removeChip(kind: string, value?: string, id?: number, delay = 0): void {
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
        case "onlyTools":
          current.onlyTools = false;
          break;
        case "onlyThinking":
          current.onlyThinking = false;
          break;
        case "includeAux":
          current.includeAux = false;
          break;
        case "showEmpty":
          current.hideEmpty = true;
          break;
        case "condition":
          current.conditions = current.conditions.filter((draft) => draft.id !== id);
          break;
      }
    }, delay);
  }

  function updateCondition(id: number, next: FilterConditionDraft, delay = 250): void {
    applyFilter(() => {
      const drafts = state.sessions.filters.conditions;
      const index = drafts.findIndex((draft) => draft.id === id);
      if (index >= 0) drafts[index] = next;
    }, delay);
  }

  async function runBatchAction(kind: Exclude<BatchBusyAction, null>, action: () => Promise<void> | void): Promise<void> {
    if (actionBusy) return;
    setActionBusy(kind);
    try {
      await action();
    } finally {
      setActionBusy(null);
    }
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
      label: `${t("filterAccount")}: ${accountFilterLabel(filters.account)}`,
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
    { key: "onlyTools", labelKey: "filterOnlyTools", active: filters.onlyTools },
    { key: "onlyThinking", labelKey: "filterOnlyThinking", active: filters.onlyThinking },
    { key: "includeAux", labelKey: "filterAux", active: filters.includeAux },
  ] as const;
  const advancedFilters: string[] = [];
  for (const item of qualityFilters) {
    if (!item.active) continue;
    const showEmpty = item.key === "hideEmpty";
    const label = t(showEmpty ? "filterShowEmpty" : item.labelKey);
    advancedFilters.push(label);
    chips.push({
      id: item.key,
      label,
      remove: () => removeChip(showEmpty ? "showEmpty" : item.key),
    });
  }
  for (const draft of filters.conditions) {
    const label = conditionChipLabel(draft);
    const complete = draftComplete(draft);
    if (complete) advancedFilters.push(label);
    chips.push({
      id: `condition-${draft.id}`,
      label,
      draft: !complete,
      remove: () => removeChip("condition", undefined, draft.id, 250),
    });
  }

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
  if (filters.onlyTools) moreFilters.push(t("segContentTools"));
  if (filters.onlyThinking) moreFilters.push(t("segContentThinking"));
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

  function renderContentSegment() {
    return (
      <div className="inline-flex h-[var(--control-h)] items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
        {[
          {
            id: "all",
            label: t("segContentAll"),
            active: !filters.onlyTools && !filters.onlyThinking,
            onClick: () =>
              applyFilter(() => {
                state.sessions.filters.onlyTools = false;
                state.sessions.filters.onlyThinking = false;
              }, 0),
          },
          {
            id: "tools",
            label: t("segContentTools"),
            active: filters.onlyTools,
            onClick: () =>
              applyFilter(() => {
                state.sessions.filters.onlyTools = true;
              }, 0),
          },
          {
            id: "thinking",
            label: t("segContentThinking"),
            active: filters.onlyThinking,
            onClick: () =>
              applyFilter(() => {
                state.sessions.filters.onlyThinking = true;
              }, 0),
          },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.active}
            onClick={item.onClick}
            className={cn(
              "h-[24px] rounded-[4px] px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              item.active
                ? "bg-surface text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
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
      <div className="inline-flex h-[var(--control-h)] items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
        {searchModes.map((mode) => (
          <button
            key={mode.id}
            type="button"
            aria-pressed={filters.searchMode === mode.id}
            onClick={() =>
              applyFilter(() => {
                state.sessions.filters.searchMode = mode.id;
              }, 0)
            }
            className={cn(
              "h-[24px] rounded-[4px] px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              filters.searchMode === mode.id
                ? "bg-surface text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {mode.label}
          </button>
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
          <div className="grid grid-cols-3 gap-1.5">
            {[...TIME_PRESETS, ...QUICK_TIME_PRESETS].map((preset) => (
              <Button
                key={preset.id}
                size="xs"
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
            <div className="grid grid-cols-2 gap-1.5">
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
    return (
      <section className="mx-auto w-full max-w-[1120px]">
        <div className="grid grid-cols-1 gap-2 border-b border-border pb-2.5 md:grid-cols-2 xl:grid-cols-5">
          {qualityFilters.map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5 text-[11.5px]"
            >
              <span>{t(item.labelKey)}</span>
              <Switch
                checked={filters[item.key]}
                onCheckedChange={(checked) =>
                  applyFilter(() => {
                    state.sessions.filters[item.key] = checked;
                  }, 0)
                }
              />
            </label>
          ))}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">{t("conditionLogic")}</span>
            <div className="inline-flex items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface p-0.5">
              {(
                [
                  { id: "and", labelKey: "conditionLogicAnd" },
                  { id: "or", labelKey: "conditionLogicOr" },
                ] as const
              ).map((logic) => (
                <button
                  key={logic.id}
                  type="button"
                  aria-pressed={filters.condLogic === logic.id}
                  onClick={() =>
                    applyFilter(() => {
                      state.sessions.filters.condLogic = logic.id;
                    }, 0)
                  }
                  className={cn(
                    "h-[22px] rounded-[4px] px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    filters.condLogic === logic.id
                      ? "bg-brand-soft text-brand-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(logic.labelKey)}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                applyFilter(() => {
                  state.sessions.filters.conditions.push(createConditionDraft());
                }, 0);
              }}
            >
              <Plus strokeWidth={1.75} />
              <span>{t("conditionAdd")}</span>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!filters.conditions.length}
              onClick={() =>
                applyFilter(() => {
                  state.sessions.filters.conditions = [];
                }, 0)
              }
            >
              {t("conditionClear")}
            </Button>
          </div>
        </div>

        <div className="mt-2 space-y-1.5">
          {filters.conditions.length ? (
            filters.conditions.map((draft) => (
              <ConditionRow
                key={draft.id}
                draft={draft}
                onChange={(next) => updateCondition(draft.id, next)}
                onRemove={() => removeChip("condition", undefined, draft.id, 250)}
              />
            ))
          ) : (
            <div className="rounded-[var(--radius)] border border-dashed border-border px-3 py-4 text-center text-[11.5px] text-muted-foreground">
              {t("filterQualityHint")}
            </div>
          )}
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

        <div data-toolbar-row="filters" className="flex items-center gap-1.5">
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
            count={advancedFilters.length}
            value={advancedFilters.join(" · ")}
            tip={advancedFilters.length ? undefined : t("tipAdvanced")}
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
            tip={moreFilters.length ? undefined : t("moreFiltersHint")}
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
                  {t("filterQuality")}
                </div>
                {renderContentSegment()}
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
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((item) => (
            <span
              key={item.id}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-[5px] border px-2 text-[10.5px]",
                item.draft
                  ? "border-dashed border-border-strong bg-surface-2 text-muted-foreground"
                  : "border-brand/25 bg-brand-soft text-brand-foreground",
              )}
            >
              <span className="max-w-[280px] truncate">{item.label}</span>
              <Hint label={t("chipRemove")}>
                <button
                  type="button"
                  aria-label={t("chipRemove")}
                  onClick={item.remove}
                  className="inline-flex size-4 items-center justify-center rounded-[3px] outline-none hover:bg-brand/15 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-2.5" strokeWidth={1.75} />
                </button>
              </Hint>
            </span>
          ))}
          {chips.length > 1 ? (
            <Button size="xs" variant="ghost" onClick={clearAllFilters}>
              {t("filterClearAll")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {selectedCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-brand/25 bg-brand-soft/45 px-2.5 py-2">
          <span className="text-[11.5px] font-medium text-brand-foreground">
            {state.sessions.selection.selectAllMatching
              ? t("batchAllSelected", { n: numberFormat.format(selectedCount) })
              : t("batchPageSelected", { n: numberFormat.format(selectedCount) })}
          </span>
          {!state.sessions.selection.selectAllMatching &&
          allPageSelected &&
          state.sessions.total > state.sessions.loaded &&
          state.sessions.loaded > 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                state.sessions.selection.selectAllMatching = true;
                state.sessions.selection.excludedKeys.clear();
                notifyState();
              }}
            >
              {t("batchSelectAll", { n: numberFormat.format(state.sessions.total) })}
            </Button>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <Hint label={zh() ? "为所选会话生成 AI 总结" : "Generate an AI summary for the selection"}>
              <Button size="xs" variant="outline" disabled={actionBusy !== null} onClick={onAISummarize}>
                <Sparkles strokeWidth={1.75} />
                <span>{zh() ? "AI 总结" : "Summary"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "与所选会话进行临时 AI 问答" : "Chat with the selected sessions"}>
              <Button size="xs" variant="outline" disabled={actionBusy !== null} onClick={onAIChat}>
                <MessageSquareText strokeWidth={1.75} />
                <span>{zh() ? "AI 对话" : "Chat"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "把所选会话整理成接力上下文" : "Build a handoff context from the selection"}>
              <Button size="xs" variant="outline" disabled={actionBusy !== null} onClick={onAIHandoff}>
                <Share2 strokeWidth={1.75} />
                <span>{zh() ? "接力上下文" : "Handoff"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "为所选会话生成 AI 短标题" : "Generate AI short titles for the selection"}>
              <Button
                size="xs"
                variant="outline"
                disabled={actionBusy !== null}
                onClick={() => void runBatchAction("titles", onAIGenerateTitles)}
              >
                {actionBusy === "titles" ? <Spinner /> : <WandSparkles strokeWidth={1.75} />}
                <span>{zh() ? "生成短标题" : "Titles"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "从所选会话提炼经验卡片草稿" : "Extract experience card drafts from the selection"}>
              <Button
                size="xs"
                variant="outline"
                disabled={actionBusy !== null}
                onClick={() => void runBatchAction("cards", onAIExtractCards)}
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
