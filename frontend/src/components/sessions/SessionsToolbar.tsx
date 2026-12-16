import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  BookOpenCheck,
  CalendarClock,
  Check,
  ChevronDown,
  Columns3,
  Download,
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  FORMATS,
  QUICK_TIME_PRESETS,
  TIME_FIELDS,
  TIME_PRESETS,
  timeFieldLabel,
} from "@/lib/sessionFilters";
import {
  defaultTablePrefs,
  saveTablePrefs,
  TABLE_COLUMNS,
} from "@/lib/sessionTable";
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
  draftsUsableCount,
  type ConditionKind,
} from "@/lib/filterBuilder";
import { cn } from "@/lib/utils";

export type BatchBusyAction = "titles" | "cards" | null;

interface SessionsToolbarProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  tablePrefs: TableColPrefs;
  onTablePrefsChange: (prefs: TableColPrefs) => void;
  onExport: () => void;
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

const PopoverCloseContext = createContext<() => void>(() => undefined);

function FilterPill({
  icon: Icon,
  label,
  active,
  count,
  tip,
  children,
  className,
}: {
  icon?: typeof Filter;
  label: string;
  active?: boolean;
  count?: number;
  tip?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={tip ?? label}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-expanded={open}
            className={cn(
              "inline-flex h-[var(--control-h)] items-center gap-1.5 rounded-[var(--radius)] border px-2 text-[11.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "border-brand/45 bg-brand-soft text-brand-foreground"
                : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground",
              className,
            )}
          >
            {Icon ? <Icon className="size-3.5 shrink-0" strokeWidth={1.75} /> : null}
            <span className="max-w-[150px] truncate">{label}</span>
            {typeof count === "number" && count > 0 ? (
              <span className="rounded-[4px] bg-brand px-1 font-mono text-[9.5px] leading-4 text-white">
                {count}
              </span>
            ) : null}
            <ChevronDown className="size-3 shrink-0 opacity-65" strokeWidth={1.75} />
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent className="w-72 p-2">
        <PopoverCloseContext.Provider value={() => setOpen(false)}>{children}</PopoverCloseContext.Provider>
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
  const close = useContext(PopoverCloseContext);
  return (
    <Hint label={label}>
      <button
        type="button"
        onClick={() => {
          close();
          onClick();
        }}
        className={cn(
          "flex h-7 w-full items-center gap-2 rounded-[5px] px-2 text-left text-[12px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-accent text-foreground" : "text-muted-foreground",
        )}
      >
        {leading}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {trailing}
        {active ? <Check className="size-3.5 shrink-0 text-brand" strokeWidth={1.75} /> : null}
      </button>
    </Hint>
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
    <Hint label={label}>
      <label className="flex cursor-pointer items-center gap-2 rounded-[5px] px-2 py-1.5 text-[12px] transition-colors hover:bg-accent">
        <Checkbox checked={checked} onCheckedChange={onToggle} aria-label={label} />
        {leading}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {typeof count === "number" ? (
          <span className="font-mono text-[10px] text-muted-foreground">{numberFormat.format(count)}</span>
        ) : null}
      </label>
    </Hint>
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
  const [fieldOpen, setFieldOpen] = useState(false);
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
      <Popover open={fieldOpen} onOpenChange={setFieldOpen}>
        <Hint label={t("conditionSearchField")}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="justify-between font-normal">
              <span className="truncate">{t(meta.labelKey)}</span>
              <span className="ml-1 text-[10px] text-muted-foreground">{kindLabel(meta.kind)}</span>
              <ChevronDown className="size-3" strokeWidth={1.75} />
            </Button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent className="w-72 p-2" align="start">
          <PopoverCloseContext.Provider value={() => setFieldOpen(false)}>
          <Hint label={t("conditionSearchField")}>
            <Input
              value={fieldQuery}
              onChange={(event) => setFieldQuery(event.target.value)}
              placeholder={t("conditionSearchField")}
              aria-label={t("conditionSearchField")}
              className="mb-1.5 h-7 text-[11.5px]"
            />
          </Hint>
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
          </PopoverCloseContext.Provider>
        </PopoverContent>
      </Popover>

      <Hint label={operatorLabel(draft.op)}>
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
      </Hint>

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
        <Hint label={t("from")}>
          <Input
            type={type}
            value={draft.value}
            onChange={(event) => onChange({ ...draft, value: event.target.value })}
            placeholder={t("from")}
            aria-label={t("from")}
            className="h-[26px] px-1.5 text-[11px]"
          />
        </Hint>
        <span className="text-muted-foreground">–</span>
        <Hint label={t("to")}>
          <Input
            type={type}
            value={draft.value2}
            onChange={(event) => onChange({ ...draft, value2: event.target.value })}
            placeholder={t("to")}
            aria-label={t("to")}
            className="h-[26px] px-1.5 text-[11px]"
          />
        </Hint>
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
      <Hint
        label={
          metaKind === "number" && draft.field === "size"
            ? t("conditionSizeUnit")
            : t("conditionValuePlaceholder")
        }
      >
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
          className="h-[26px] text-[11px]"
        />
      </Hint>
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
  onExport,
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
  const refreshTimer = useRef<number | undefined>(undefined);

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
  const usableConditions = draftsUsableCount(filters.conditions);
  function toggleInList<T extends string>(list: T[], item: T): T[] {
    return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
  }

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

  const chips: { id: string; label: string; draft?: boolean; remove: () => void }[] = [];
  if (filters.timePreset !== "all") {
    const preset = [...TIME_PRESETS, ...QUICK_TIME_PRESETS].find((item) => item.id === filters.timePreset);
    let timeLabel = preset ? t(preset.labelKey) : t("chipCustomRange");
    if (filters.timePreset === "custom") {
      const from = filters.customFrom ? filters.customFrom.slice(0, 10) : "…";
      const to = filters.customTo ? filters.customTo.slice(0, 10) : "…";
      timeLabel = `${from} – ${to}`;
    }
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
      label: `${t("filterAccountChip")}: ${accountFilterLabel(filters.account)}`,
      remove: () => removeChip("account"),
    });
  }
  if (filters.device !== "all") {
    const deviceLabel =
      filters.device === "local"
        ? t("filterDeviceLocal")
        : filters.device === "remote"
          ? t("filterDeviceRemote")
          : filters.device === "recovered"
            ? t("filterDeviceRecovered")
            : (remoteDevices.find(([id]) => id === filters.device)?.[1] ?? filters.device);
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
  if (filters.hideSingle) {
    chips.push({ id: "hideSingle", label: t("filterHideSingle"), remove: () => removeChip("hideSingle") });
  }
  if (filters.onlyTools) {
    chips.push({ id: "onlyTools", label: t("filterOnlyTools"), remove: () => removeChip("onlyTools") });
  }
  if (filters.onlyThinking) {
    chips.push({ id: "onlyThinking", label: t("filterOnlyThinking"), remove: () => removeChip("onlyThinking") });
  }
  if (filters.includeAux) {
    chips.push({ id: "includeAux", label: t("filterAux"), remove: () => removeChip("includeAux") });
  }
  if (!filters.hideEmpty) {
    chips.push({ id: "showEmpty", label: t("filterShowEmpty"), remove: () => removeChip("showEmpty") });
  }
  for (const draft of filters.conditions) {
    chips.push({
      id: `condition-${draft.id}`,
      label: conditionChipLabel(draft),
      draft: !draftComplete(draft),
      remove: () => removeChip("condition", undefined, draft.id, 250),
    });
  }

  const presetGroups = (items: typeof TIME_PRESETS) =>
    items.map((preset) => (
      <Hint key={preset.id} label={t("tipTimePreset")}>
        <button
          type="button"
          aria-pressed={filters.timePreset === preset.id}
          onClick={() =>
            applyFilter(() => {
              state.sessions.filters.timePreset = preset.id;
              state.sessions.filters.customFrom = "";
              state.sessions.filters.customTo = "";
            }, 0)
          }
          className={cn(
            "h-[24px] rounded-[4px] px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            filters.timePreset === preset.id
              ? "bg-surface text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(preset.labelKey)}
        </button>
      </Hint>
    ));

  const sortOptions: { id: SortField; label: string }[] = [
    { id: "last_activity", label: t("sortRecent") },
    { id: "turns", label: t("sortTurns") },
    { id: "size", label: t("sortSize") },
    { id: "project", label: t("sortProject") },
    { id: "title", label: zh() ? "标题 A-Z" : "Title A-Z" },
  ];
  const currentSortLabel = sortOptions.find((option) => option.id === filters.sort)?.label ?? t("sortRecent");

  return (
    <div className="shrink-0 border-b border-border bg-surface">
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterPill
            icon={CalendarClock}
            label={timeFieldLabel(filters.timeField)}
            tip={t("tipTimeField")}
            className="w-[112px]"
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
          </FilterPill>

          <div className="inline-flex h-[var(--control-h)] items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
            {presetGroups(TIME_PRESETS)}
          </div>

          <FilterPill
            icon={CalendarClock}
            label={
              filters.timePreset === "custom"
                ? t("presetCustom")
                : filters.timePreset === "this_week" ||
                    filters.timePreset === "last_week" ||
                    filters.timePreset === "this_month" ||
                    filters.timePreset === "last_month"
                  ? t(
                      QUICK_TIME_PRESETS.find((item) => item.id === filters.timePreset)?.labelKey ??
                        "presetCustom",
                    )
                  : t("presetCustom")
            }
            active={
              filters.timePreset === "custom" ||
              filters.timePreset === "this_week" ||
              filters.timePreset === "last_week" ||
              filters.timePreset === "this_month" ||
              filters.timePreset === "last_month"
            }
            tip={t("tipTimePreset")}
          >
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-muted-foreground">{t("customRangeTitle")}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {QUICK_TIME_PRESETS.map((preset) => (
                  <Hint key={preset.id} label={t(preset.labelKey)}>
                    <Button
                      size="xs"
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
                  </Hint>
                ))}
              </div>
              <div className="space-y-1">
                <div className="text-[10.5px] text-muted-foreground">{t("customRangeFrom")}</div>
                <Hint label={t("customRangeFrom")}>
                  <Input
                    type="datetime-local"
                    value={customFrom}
                    onChange={(event) => setCustomFrom(event.target.value)}
                    aria-label={t("customRangeFrom")}
                    className="h-7 text-[11px]"
                  />
                </Hint>
                <div className="text-[10.5px] text-muted-foreground">{t("customRangeTo")}</div>
                <Hint label={t("customRangeTo")}>
                  <Input
                    type="datetime-local"
                    value={customTo}
                    onChange={(event) => setCustomTo(event.target.value)}
                    aria-label={t("customRangeTo")}
                    className="h-7 text-[11px]"
                  />
                </Hint>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <Hint label={t("customRangeClear")}>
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
                </Hint>
                <Hint label={t("customRangeApply")}>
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
                </Hint>
              </div>
            </div>
          </FilterPill>

          <Hint
            label={t("tipHitCount", {
              x: numberFormat.format(state.sessions.total),
              y: numberFormat.format(state.sessions.facets?.total ?? state.sessions.total),
            })}
          >
            <Badge variant="secondary" className="h-[26px] gap-1 px-2 font-mono">
              <span>
                {t("hitCount", {
                  x: numberFormat.format(state.sessions.total),
                  y: numberFormat.format(state.sessions.facets?.total ?? state.sessions.total),
                })}
              </span>
            </Badge>
          </Hint>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Hint label={t("tipRefreshList")}>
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
            <div className="inline-flex h-[var(--control-h)] items-center rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
              <Hint label={t("tipViewTable")}>
                <button
                  type="button"
                  aria-pressed={viewMode === "table"}
                  onClick={() => onViewModeChange("table")}
                  className={cn(
                    "inline-flex h-[24px] items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    viewMode === "table"
                      ? "bg-surface text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Table2 className="size-3.5" strokeWidth={1.75} />
                  <span>{t("viewTable")}</span>
                </button>
              </Hint>
              <Hint label={t("tipViewCard")}>
                <button
                  type="button"
                  aria-pressed={viewMode === "card"}
                  onClick={() => onViewModeChange("card")}
                  className={cn(
                    "inline-flex h-[24px] items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    viewMode === "card"
                      ? "bg-surface text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <LayoutGrid className="size-3.5" strokeWidth={1.75} />
                  <span>{t("viewCard")}</span>
                </button>
              </Hint>
            </div>
            {viewMode === "table" ? (
              <FilterPill icon={Columns3} label={t("columnsButton")} tip={t("tipColumns")}>
                <div className="mb-1 flex items-center justify-between gap-2 px-1.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("columnSettingsTitle")}
                  </span>
                  <Hint label={t("columnResetWidths")}>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        const next = {
                          widths: defaultTablePrefs().widths,
                          hidden: [...tablePrefs.hidden],
                        };
                        saveTablePrefs(next);
                        onTablePrefsChange(next);
                      }}
                    >
                      {t("columnResetWidths")}
                    </Button>
                  </Hint>
                </div>
                <div className="max-h-72 space-y-0.5 overflow-y-auto">
                  {TABLE_COLUMNS.map((column) => {
                    const checked = column.fixed || !tablePrefs.hidden.includes(column.id);
                    return (
                      <Hint
                        key={column.id}
                        label={column.fixed ? t("columnLocked") : t(column.labelKey)}
                      >
                        <label
                          className={cn(
                            "flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[12px]",
                            column.fixed ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-accent",
                          )}
                        >
                          <Checkbox
                            checked={checked}
                            disabled={column.fixed}
                            aria-label={t(column.labelKey)}
                            onCheckedChange={() => {
                              if (column.fixed || column.id === "select" || column.id === "actions") return;
                              const hidden = checked
                                ? [...tablePrefs.hidden, column.id]
                                : tablePrefs.hidden.filter((id) => id !== column.id);
                              const next = { widths: { ...tablePrefs.widths }, hidden };
                              saveTablePrefs(next);
                              onTablePrefsChange(next);
                            }}
                          />
                          <span className="min-w-0 flex-1 truncate">{t(column.labelKey)}</span>
                          {column.fixed ? (
                            <span className="text-[10px] text-muted-foreground">{t("columnLocked")}</span>
                          ) : null}
                        </label>
                      </Hint>
                    );
                  })}
                </div>
              </FilterPill>
            ) : null}
            <Hint label={zh() ? "按文件反查引用该文件的会话" : "Find sessions that touched a file"}>
              <Button variant="outline" size="sm" onClick={onFileSearch}>
                <FileSearch strokeWidth={1.75} />
                <span>{zh() ? "按文件反查" : "By file"}</span>
              </Button>
            </Hint>
            <Hint label={zh() ? "生成并查看日报 / 周报" : "Generate and review daily / weekly digests"}>
              <Button variant="outline" size="sm" onClick={onDigests}>
                <History strokeWidth={1.75} />
                <span>{zh() ? "日报 / 周报" : "Digests"}</span>
              </Button>
            </Hint>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <FilterPill
            icon={Sparkles}
            label={
              filters.agents.length
                ? filters.agents.map(agentDisplayName).join(", ")
                : t("filterAgents")
            }
            active={filters.agents.length > 0}
            count={filters.agents.length}
            tip={t("filterAgentMultiHint")}
            className="w-[118px]"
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
          </FilterPill>

          {accounts.length > 0 || filters.account ? (
            <FilterPill
              icon={UserRound}
              label={accountFilterLabel(filters.account)}
              active={Boolean(filters.account)}
              tip={t("tipFilterAccount")}
              className="w-[100px]"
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
            </FilterPill>
          ) : null}

          <FilterPill
            icon={Laptop}
            label={
              filters.device === "all"
                ? t("filterDevice")
                : filters.device === "local"
                  ? t("filterDeviceLocal")
                  : filters.device === "remote"
                    ? t("filterDeviceRemote")
                    : filters.device === "recovered"
                      ? t("filterDeviceRecovered")
                      : (remoteDevices.find(([id]) => id === filters.device)?.[1] ?? filters.device)
            }
            active={filters.device !== "all"}
            tip={t("tipFilterDevice")}
            className="w-[106px]"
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
          </FilterPill>

          <FilterPill
            icon={FolderKanban}
            label={filters.project || t("filterProject")}
            active={Boolean(filters.project)}
            tip={t("tipFilterProject")}
            className="w-[106px]"
          >
            <Hint label={t("searchProjectPlaceholder")}>
              <Input
                type="search"
                value={projectQuery}
                onChange={(event) => setProjectQuery(event.target.value)}
                placeholder={t("searchProjectPlaceholder")}
                aria-label={t("searchProjectPlaceholder")}
                className="mb-1.5 h-7 text-[11.5px]"
              />
            </Hint>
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
          </FilterPill>

          <FilterPill
            icon={SlidersHorizontal}
            label={t("filterFormats")}
            active={filters.formats.length > 0}
            count={filters.formats.length}
            tip={t("filterFormats")}
            className="w-[96px]"
          >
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
          </FilterPill>

          <FilterPill
            icon={ArrowUpDown}
            label={currentSortLabel}
            active={filters.sort !== "last_activity" || filters.sortDir === "asc"}
            tip={t("tipFilterSort")}
            className="w-[112px]"
          >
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
                <Hint label={t("sortAscTip")}>
                  <Button
                    size="xs"
                    variant={filters.sortDir === "asc" ? "brand" : "outline"}
                    onClick={() => onSortChange(filters.sort, "asc")}
                  >
                    {zh() ? "升序" : "Asc"}
                  </Button>
                </Hint>
                <Hint label={t("sortDescTip")}>
                  <Button
                    size="xs"
                    variant={filters.sortDir === "desc" ? "brand" : "outline"}
                    onClick={() => onSortChange(filters.sort, "desc")}
                  >
                    {zh() ? "降序" : "Desc"}
                  </Button>
                </Hint>
              </div>
            </div>
          </FilterPill>

          <Hint label={t("tipAdvanced")}>
            <Button
              variant={state.sessions.advancedOpen ? "brand" : "outline"}
              size="sm"
              aria-expanded={state.sessions.advancedOpen}
              onClick={() => {
                state.sessions.advancedOpen = !state.sessions.advancedOpen;
                writeStoredJson(STORAGE_KEYS.advancedOpen, state.sessions.advancedOpen);
                notifyState();
              }}
            >
              <Filter strokeWidth={1.75} />
              <span>
                {filters.conditions.length
                  ? t("advancedButtonCount", { n: usableConditions })
                  : t("advancedButton")}
              </span>
            </Button>
          </Hint>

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
              <Hint key={item.id} label={t("tipContentFilter")}>
                <button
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
              </Hint>
            ))}
          </div>

          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <Hint label={t("searchPlaceholder")}>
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
            </Hint>
            {queryDraft ? (
              <Hint label={t("searchClear")}>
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

          <div className="inline-flex h-[var(--control-h)] items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
            {(
              [
                { id: "hybrid", label: t("searchModeHybrid") },
                { id: "fulltext", label: t("searchModeFulltext") },
                { id: "meta", label: t("searchModeMeta") },
              ] as const
            ).map((mode) => (
              <Hint key={mode.id} label={t("tipSearchMode")}>
                <button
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
              </Hint>
            ))}
          </div>

          <Hint label={t("tipExportButton")}>
            <Button variant="default" size="sm" onClick={onExport}>
              <Download strokeWidth={1.75} />
              <span>
                {selectedCount > 0
                  ? t("exportSelectedButton", { n: numberFormat.format(selectedCount) })
                  : t("exportAllButton", { n: numberFormat.format(state.sessions.total) })}
              </span>
            </Button>
          </Hint>
        </div>

        {state.sessions.advancedOpen ? (
          <section className="rounded-[var(--radius-lg)] border border-border bg-surface-2 p-2.5">
            <div className="grid grid-cols-1 gap-2 border-b border-border pb-2.5 md:grid-cols-2 xl:grid-cols-5">
              {(
                [
                  { labelKey: "filterHideEmpty", key: "hideEmpty" as const },
                  { labelKey: "filterHideSingle", key: "hideSingle" as const },
                  { labelKey: "filterOnlyTools", key: "onlyTools" as const },
                  { labelKey: "filterOnlyThinking", key: "onlyThinking" as const },
                  { labelKey: "filterAux", key: "includeAux" as const },
                ]
              ).map((item) => (
                <Hint key={item.key} label={t(item.labelKey)}>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5 text-[11.5px]">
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
                </Hint>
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
                    <Hint key={logic.id} label={t(logic.labelKey)}>
                      <button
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
                    </Hint>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Hint label={t("conditionAdd")}>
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
                </Hint>
                <Hint label={t("conditionClear")}>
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
                </Hint>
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
        ) : null}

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
              <Hint label={t("filterClearAll")}>
                <Button size="xs" variant="ghost" onClick={clearAllFilters}>
                  {t("filterClearAll")}
                </Button>
              </Hint>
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
              <Hint label={t("batchSelectAll", { n: numberFormat.format(state.sessions.total) })}>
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
              </Hint>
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
    </div>
  );
}
