// Two-row high-density filter toolbar + active-filter chips + cross-page
// batch selection bar. Every control applies immediately (debounced); there is
// no "apply" button and no duplicate dropdown export menu.
import {
  attachTooltip,
  button,
  el,
  icon,
  numberFormat,
  setButtonBusy,
} from "../../dom";
import { AGENT_IDS, agentBrandIcon, agentDisplayName, normalizeAgent } from "../../agents";
import { t } from "../../i18n";
import {
  clearSelection,
  isRowSelected,
  selectionCount,
  state,
  writeViewMode,
  type ConditionField,
  type SessionKey,
  type TimeField,
  type TimePreset,
  type ViewMode,
} from "../../state";
import { buildAdvancedDrawer, conditionFieldMeta, draftComplete, refreshAdvancedDrawer } from "./filterBuilder";
import {
  describeCustomRange,
  resolveTimeRange,
  timePresetRange,
  toDatetimeLocal,
} from "./timePresets";
import { togglePopover } from "./popover";
import { buildColumnsPopover } from "./tableView";

export interface ToolbarCallbacks {
  onFiltersChanged: (delay: number) => void;
  onRefresh: () => void;
  onViewModeChanged: (mode: ViewMode) => void;
  onExport: () => void;
  onToggleAdvanced: () => void;
  onSelectionChanged: () => void;
  onAISummarize?: () => void;
  onAIChat?: () => void;
  onAIHandoff?: () => void;
  onAIGenerateTitles?: () => void;
  onAIExtractCards?: () => void;
  onOpenFileSearch?: () => void;
  onOpenDigests?: () => void;
}

const TIME_FIELDS: { id: TimeField; labelKey: string; pillKey: string }[] = [
  { id: "activity", labelKey: "timeFieldActivity", pillKey: "timePillActivity" },
  { id: "last_activity", labelKey: "timeFieldLastActivity", pillKey: "timePillLastActivity" },
  { id: "last_message", labelKey: "timeFieldLastMessage", pillKey: "timePillLastMessage" },
  { id: "created", labelKey: "timeFieldCreated", pillKey: "timePillCreated" },
  { id: "mtime", labelKey: "timeFieldMtime", pillKey: "timePillMtime" },
];

const PRESETS: { id: TimePreset; labelKey: string }[] = [
  { id: "today", labelKey: "presetToday" },
  { id: "yesterday", labelKey: "presetYesterday" },
  { id: "7d", labelKey: "preset7d" },
  { id: "30d", labelKey: "preset30d" },
  { id: "all", labelKey: "presetAll" },
];

const FORMATS: { id: string; labelKey: string }[] = [
  { id: "jsonl", labelKey: "formatJsonl" },
  { id: "json", labelKey: "formatJson" },
  { id: "markdown", labelKey: "formatMarkdown" },
  { id: "text", labelKey: "formatText" },
  { id: "binary", labelKey: "formatBinary" },
];

interface ToolbarRefs {
  timeField: HTMLButtonElement;
  presets: Map<TimePreset, HTMLButtonElement>;
  custom: HTMLButtonElement;
  customLabel: HTMLElement;
  hit: HTMLElement;
  refresh: HTMLButtonElement;
  viewButtons: Map<ViewMode, HTMLButtonElement>;
  columns: HTMLButtonElement;
  agent: HTMLButtonElement;
  agentIcon: HTMLElement;
  account: HTMLButtonElement;
  device: HTMLButtonElement;
  project: HTMLButtonElement;
  formats: HTMLButtonElement;
  advanced: HTMLButtonElement;
  contentButtons: Map<string, HTMLButtonElement>;
  search: HTMLInputElement;
  searchClear: HTMLButtonElement;
  searchModeButtons: Map<"hybrid" | "fulltext" | "meta", HTMLButtonElement>;
  exportBtn: HTMLButtonElement;
  chips: HTMLElement;
  batch: HTMLElement;
}

let refs: ToolbarRefs | null = null;
let callbacks: ToolbarCallbacks | null = null;

function pillBase(
  className: string,
  iconName: Parameters<typeof icon>[0] | null,
  label: string,
): HTMLButtonElement {
  const btn = el("button", `tb-pill ${className}`);
  btn.type = "button";
  if (iconName) btn.append(icon(iconName, 13));
  btn.append(el("span", "tb-pill-label", label), icon("chevronDown", 11));
  return btn;
}

function menuItem(label: string, active: boolean, onPick: () => void, leading?: HTMLElement): HTMLButtonElement {
  const item = el("button", `popover-item${active ? " is-active" : ""}`);
  item.type = "button";
  if (leading) item.append(leading);
  item.append(el("span", "popover-item-label", label));
  if (active) item.append(icon("check", 12));
  item.addEventListener("click", onPick);
  return item;
}

function fieldLabel(field: TimeField): string {
  const meta = TIME_FIELDS.find((entry) => entry.id === field) ?? TIME_FIELDS[0];
  return t(meta.pillKey);
}

function applyFilters(mutate: () => void, delay = 0): void {
  mutate();
  clearSelection(state.sessions.selection);
  callbacks?.onFiltersChanged(delay);
}

/* ------------------------------------------------------------------ */
/* Row 1: time field, presets, hit count, refresh, view, columns      */
/* ------------------------------------------------------------------ */

function buildTimeField(): HTMLButtonElement {
  const btn = pillBase("tb-time-field", "clock", fieldLabel(state.sessions.filters.timeField));
  attachTooltip(btn, () => t("tipTimeField"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu");
        panel.append(el("div", "popover-title", t("timeFieldLabel")));
        for (const field of TIME_FIELDS) {
          panel.append(
            menuItem(
              t(field.labelKey),
              state.sessions.filters.timeField === field.id,
              () => {
                close();
                if (state.sessions.filters.timeField === field.id) return;
                applyFilters(() => {
                  state.sessions.filters.timeField = field.id;
                }, 0);
              },
            ),
          );
        }
        return panel;
      },
      { width: 250 },
    );
  });
  return btn;
}

function buildPresetGroup(): HTMLElement {
  const group = el("div", "seg-group tb-presets");
  attachTooltip(group, () => t("tipTimePreset"));
  const map = new Map<TimePreset, HTMLButtonElement>();
  for (const preset of PRESETS) {
    const btn = el("button", "seg-btn", t(preset.labelKey));
    btn.type = "button";
    btn.addEventListener("click", () => {
      if (state.sessions.filters.timePreset === preset.id) return;
      applyFilters(() => {
        state.sessions.filters.timePreset = preset.id;
        if (preset.id === "all") {
          state.sessions.filters.customFrom = "";
          state.sessions.filters.customTo = "";
        }
      }, 0);
    });
    map.set(preset.id, btn);
    group.append(btn);
  }
  refs!.presets = map;
  return group;
}

function buildCustomButton(): HTMLButtonElement {
  const btn = el("button", "seg-btn tb-custom");
  btn.type = "button";
  btn.append(icon("calendar", 12), el("span", "tb-custom-label", t("presetCustom")));
  attachTooltip(btn, () => t("tipTimePreset"));
  btn.addEventListener("click", () => {
    const filters = state.sessions.filters;
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "custom-range-panel");
        panel.append(el("div", "popover-title", t("customRangeTitle")));

        const quick = el("div", "custom-range-quick");
        const quickPresets: { id: TimePreset; labelKey: string }[] = [
          { id: "this_week", labelKey: "presetThisWeek" },
          { id: "last_week", labelKey: "presetLastWeek" },
          { id: "this_month", labelKey: "presetThisMonth" },
          { id: "last_month", labelKey: "presetLastMonth" },
        ];
        for (const preset of quickPresets) {
          const chip = el("button", `seg-btn${filters.timePreset === preset.id ? " is-active" : ""}`, t(preset.labelKey));
          chip.type = "button";
          chip.addEventListener("click", () => {
            close();
            applyFilters(() => {
              state.sessions.filters.timePreset = preset.id;
              const range = timePresetRange(preset.id, "", "");
              state.sessions.filters.customFrom = range.from ? toDatetimeLocal(range.from) : "";
              state.sessions.filters.customTo = range.to ? toDatetimeLocal(range.to) : "";
            }, 0);
          });
          quick.append(chip);
        }
        panel.append(quick);

        const inputs = el("div", "custom-range-inputs");
        const from = el("input", "input");
        from.type = "datetime-local";
        from.value = filters.customFrom;
        from.setAttribute("aria-label", t("customRangeFrom"));
        const to = el("input", "input");
        to.type = "datetime-local";
        to.value = filters.customTo;
        to.setAttribute("aria-label", t("customRangeTo"));
        const fromGroup = el("label", "custom-range-field");
        fromGroup.append(el("span", "", t("customRangeFrom")), from);
        const toGroup = el("label", "custom-range-field");
        toGroup.append(el("span", "", t("customRangeTo")), to);
        inputs.append(fromGroup, toGroup);
        panel.append(inputs);

        const actions = el("div", "custom-range-actions");
        const applyBtn = button(t("customRangeApply"), () => {
          close();
          applyFilters(() => {
            state.sessions.filters.timePreset = "custom";
            state.sessions.filters.customFrom = from.value;
            state.sessions.filters.customTo = to.value;
          }, 0);
        }, { small: true, primary: true });
        const clearBtn = button(t("customRangeClear"), () => {
          close();
          applyFilters(() => {
            state.sessions.filters.timePreset = "all";
            state.sessions.filters.customFrom = "";
            state.sessions.filters.customTo = "";
          }, 0);
        }, { small: true, ghost: true });
        actions.append(clearBtn, applyBtn);
        panel.append(actions);
        return panel;
      },
      { width: 360 },
    );
  });
  return btn;
}

/* ------------------------------------------------------------------ */
/* Row 2: multi-select dropdowns, advanced, content, search, export    */
/* ------------------------------------------------------------------ */

function buildAgentPill(): HTMLButtonElement {
  const btn = el("button", "tb-pill tb-agent");
  btn.type = "button";
  const iconSlot = el("span", "tb-pill-icon");
  iconSlot.hidden = true;
  btn.append(iconSlot, el("span", "tb-pill-label", t("filterAllAgentsPill")), icon("chevronDown", 11));
  (btn as HTMLButtonElement & { __iconSlot?: HTMLElement }).__iconSlot = iconSlot;
  attachTooltip(btn, () => t("filterAgentMultiHint"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu multi-menu");
        panel.append(el("div", "popover-title", t("filterAgents")));
        panel.append(
          menuItem(t("filterAllAgents"), state.sessions.filters.agents.length === 0, () => {
            close();
            applyFilters(() => {
              state.sessions.filters.agents = [];
            }, 0);
          }),
        );
        for (const agent of AGENT_IDS) {
          const wrapper = el("label", `multi-row${state.sessions.filters.agents.includes(agent) ? " is-active" : ""}`);
          const input = el("input");
          input.type = "checkbox";
          input.checked = state.sessions.filters.agents.includes(agent);
          input.addEventListener("change", () => {
            const set = new Set(state.sessions.filters.agents);
            if (input.checked) set.add(agent);
            else set.delete(agent);
            applyFilters(() => {
              state.sessions.filters.agents = Array.from(set);
            }, 0);
            wrapper.classList.toggle("is-active", input.checked);
          });
          const label = el("span", "multi-label");
          label.append(agentBrandIcon(agent, 16), el("span", "", agentDisplayName(agent)));
          const count = state.sessions.facets?.agents?.[normalizeAgent(agent)] ?? 0;
          wrapper.append(input, label, el("span", "multi-count", numberFormat.format(count)));
          panel.append(wrapper);
        }
        return panel;
      },
      { width: 260 },
    );
  });
  return btn;
}

function accountFilterLabel(value: string): string {
  if (!value) return t("filterAllAccounts");
  if (value === "__unassigned__") return t("filterAccountUnassigned");
  return value;
}

function buildAccountPill(): HTMLButtonElement {
  const btn = pillBase("tb-account", "user", t("filterAllAccounts"));
  attachTooltip(btn, () => t("tipFilterAccount"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu");
        panel.append(el("div", "popover-title", t("filterAccount")));
        panel.append(
          menuItem(t("filterAllAccounts"), !state.sessions.filters.account, () => {
            close();
            applyFilters(() => {
              state.sessions.filters.account = "";
            }, 0);
          }),
        );
        const accounts = state.sessions.facets?.accounts ?? [];
        for (const entry of accounts) {
          const item = menuItem(entry.name, state.sessions.filters.account === entry.name, () => {
            close();
            applyFilters(() => {
              state.sessions.filters.account = entry.name;
            }, 0);
          });
          item.append(el("span", "multi-count", numberFormat.format(entry.count)));
          panel.append(item);
        }
        panel.append(
          menuItem(
            t("filterAccountUnassigned"),
            state.sessions.filters.account === "__unassigned__",
            () => {
              close();
              applyFilters(() => {
                state.sessions.filters.account = "__unassigned__";
              }, 0);
            },
          ),
        );
        return panel;
      },
      { width: 280 },
    );
  });
  return btn;
}

function buildDevicePill(): HTMLButtonElement {
  const btn = pillBase("tb-device", null, t("filterDeviceAll"));
  attachTooltip(btn, () => t("tipFilterDevice"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu");
        panel.append(el("div", "popover-title", t("filterDevice")));
        const options: { id: string; label: string }[] = [
          { id: "all", label: t("filterDeviceAll") },
          { id: "local", label: t("filterDeviceLocal") },
          { id: "remote", label: t("filterDeviceRemote") },
          { id: "recovered", label: t("filterDeviceRecovered") },
        ];
        const seen = new Set<string>();
        for (const source of state.data?.index?.sources ?? []) {
          if (source.local || seen.has(source.device_id)) continue;
          seen.add(source.device_id);
          options.push({ id: source.device_id, label: t("filterDeviceRemoteNamed", { name: source.device_label || source.device_id }) });
        }
        for (const option of options) {
          panel.append(
            menuItem(option.label, state.sessions.filters.device === option.id, () => {
              close();
              applyFilters(() => {
                state.sessions.filters.device = option.id;
              }, 0);
            }),
          );
        }
        return panel;
      },
      { width: 240 },
    );
  });
  return btn;
}

function buildProjectPill(): HTMLButtonElement {
  const btn = pillBase("tb-project", null, t("filterAllProjects"));
  attachTooltip(btn, () => t("tipFilterProject"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu project-menu");
        panel.append(el("div", "popover-title", t("filterProject")));
        const search = el("input", "input project-search");
        search.type = "search";
        search.placeholder = t("searchProjectPlaceholder");
        const list = el("div", "project-list");
        const renderList = (query: string): void => {
          list.replaceChildren();
          const needle = query.trim().toLowerCase();
          const projects = state.sessions.facets?.projects ?? [];
          list.append(
            menuItem(t("filterAllProjects"), !state.sessions.filters.project, () => {
              close();
              applyFilters(() => {
                state.sessions.filters.project = "";
              }, 0);
            }),
          );
          for (const project of projects) {
            if (needle && !project.name.toLowerCase().includes(needle)) continue;
            const item = menuItem(
              project.name,
              state.sessions.filters.project === project.name,
              () => {
                close();
                applyFilters(() => {
                  state.sessions.filters.project = project.name;
                }, 0);
              },
            );
            item.append(el("span", "multi-count", numberFormat.format(project.count)));
            list.append(item);
          }
          if (list.childElementCount <= 1 && needle) list.append(el("div", "popover-empty", t("cmdNoMatch")));
        };
        search.addEventListener("input", () => renderList(search.value));
        renderList("");
        panel.append(search, list);
        window.setTimeout(() => search.focus(), 0);
        return panel;
      },
      { width: 300 },
    );
  });
  return btn;
}

function buildFormatPill(): HTMLButtonElement {
  const btn = pillBase("tb-format", null, t("formatAll"));
  btn.addEventListener("click", () => {
    togglePopover(
      btn,
      (close) => {
        const panel = el("div", "popover-menu multi-menu");
        panel.append(el("div", "popover-title", t("filterFormats")));
        const all = el("label", "multi-row");
        const allInput = el("input");
        allInput.type = "checkbox";
        allInput.checked = state.sessions.filters.formats.length === 0;
        allInput.addEventListener("change", () => {
          applyFilters(() => {
            state.sessions.filters.formats = [];
          }, 0);
        });
        const allLabel = el("span", "multi-label");
        allLabel.append(el("span", "", t("formatAll")));
        all.append(allInput, allLabel);
        panel.append(all);
        for (const format of FORMATS) {
          const wrapper = el("label", "multi-row");
          const input = el("input");
          input.type = "checkbox";
          input.checked = state.sessions.filters.formats.includes(format.id);
          input.addEventListener("change", () => {
            const set = new Set(state.sessions.filters.formats);
            if (input.checked) set.add(format.id);
            else set.delete(format.id);
            applyFilters(() => {
              state.sessions.filters.formats = Array.from(set);
            }, 0);
          });
          const label = el("span", "multi-label");
          label.append(el("span", "", t(format.labelKey)));
          wrapper.append(input, label);
          panel.append(wrapper);
        }
        void close;
        return panel;
      },
      { width: 220 },
    );
  });
  return btn;
}

function buildAdvancedPill(): HTMLButtonElement {
  const btn = pillBase("tb-advanced", null, t("advancedButton"));
  attachTooltip(btn, () => t("tipAdvanced"));
  btn.addEventListener("click", () => {
    state.sessions.advancedOpen = !state.sessions.advancedOpen;
    callbacks?.onToggleAdvanced();
  });
  return btn;
}

function buildContentSegment(): HTMLElement {
  const group = el("div", "seg-group tb-content");
  attachTooltip(group, () => t("tipContentFilter"));
  const defs: { id: string; labelKey: string }[] = [
    { id: "all", labelKey: "segContentAll" },
    { id: "tools", labelKey: "segContentTools" },
    { id: "thinking", labelKey: "segContentThinking" },
  ];
  const map = new Map<string, HTMLButtonElement>();
  for (const def of defs) {
    const btn = el("button", "seg-btn", t(def.labelKey));
    btn.type = "button";
    btn.addEventListener("click", () => {
      applyFilters(() => {
        const filters = state.sessions.filters;
        if (def.id === "all") {
          filters.onlyTools = false;
          filters.onlyThinking = false;
        } else if (def.id === "tools") {
          filters.onlyTools = true;
          filters.onlyThinking = false;
        } else {
          filters.onlyThinking = true;
          filters.onlyTools = false;
        }
      }, 0);
    });
    map.set(def.id, btn);
    group.append(btn);
  }
  refs!.contentButtons = map;
  return group;
}

function buildSearch(): HTMLElement {
  const group = el("div", "tb-search-group");
  const wrap = el("div", "tb-search");
  const input = el("input", "input tb-search-input");
  input.type = "search";
  input.placeholder = t("searchPlaceholder");
  attachTooltip(input, () => t("tipSessionSearch"));
  const searchIcon = el("span", "tb-search-icon");
  searchIcon.append(icon("search", 12));
  const clear = el("button", "tb-search-clear");
  clear.type = "button";
  clear.append(icon("x", 12));
  attachTooltip(clear, () => t("searchClear"));
  let timer: number | undefined;
  input.addEventListener("input", () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      applyFilters(() => {
        state.sessions.filters.query = input.value;
      }, 0);
    }, 220);
  });
  clear.addEventListener("click", () => {
    input.value = "";
    applyFilters(() => {
      state.sessions.filters.query = "";
    }, 0);
    input.focus();
  });
  wrap.append(searchIcon, input, clear);
  refs!.search = input;
  refs!.searchClear = clear;

  const modeSeg = el("div", "seg-group tb-search-mode");
  attachTooltip(modeSeg, () => t("tipSearchMode"));
  const modeDefs: { id: "hybrid" | "fulltext" | "meta"; labelKey: string }[] = [
    { id: "hybrid", labelKey: "searchModeHybrid" },
    { id: "fulltext", labelKey: "searchModeFulltext" },
    { id: "meta", labelKey: "searchModeMeta" },
  ];
  const modeMap = new Map<"hybrid" | "fulltext" | "meta", HTMLButtonElement>();
  for (const def of modeDefs) {
    const btn = el("button", "seg-btn", t(def.labelKey));
    btn.type = "button";
    btn.addEventListener("click", () => {
      if (state.sessions.filters.searchMode === def.id) return;
      state.sessions.filters.searchMode = def.id;
      refreshToolbar();
      if (state.sessions.filters.query.trim()) {
        applyFilters(() => {
          state.sessions.filters.searchMode = def.id;
        }, 0);
      }
    });
    modeMap.set(def.id, btn);
    modeSeg.append(btn);
  }
  refs!.searchModeButtons = modeMap;
  group.append(wrap, modeSeg);
  return group;
}

function buildExportButton(): HTMLButtonElement {
  const btn = el("button", "btn tb-export");
  btn.type = "button";
  btn.id = "session-export";
  btn.append(icon("download", 14), el("span", "btn-label", t("exportButton")));
  attachTooltip(btn, () => t("tipExportButton"));
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    callbacks?.onExport();
  });
  return btn;
}

/* ------------------------------------------------------------------ */
/* Row 3: chips + batch bar                                            */
/* ------------------------------------------------------------------ */

function chip(label: string, onRemove: () => void): HTMLElement {
  const wrap = el("span", "active-chip");
  wrap.append(el("span", "chip-text", label));
  const remove = el("button", "chip-remove");
  remove.type = "button";
  remove.append(icon("x", 11));
  attachTooltip(remove, () => t("chipRemove"));
  remove.addEventListener("click", onRemove);
  wrap.append(remove);
  return wrap;
}

function describeTime(filters = state.sessions.filters): string {
  if (filters.timePreset === "all") return t("presetAll");
  if (filters.timePreset === "custom") return describeCustomRange(filters) || t("chipCustomRange");
  const preset = [...PRESETS, { id: "this_week" as TimePreset, labelKey: "presetThisWeek" },
    { id: "last_week" as TimePreset, labelKey: "presetLastWeek" },
    { id: "this_month" as TimePreset, labelKey: "presetThisMonth" },
    { id: "last_month" as TimePreset, labelKey: "presetLastMonth" }].find((entry) => entry.id === filters.timePreset);
  return preset ? t(preset.labelKey) : t("chipCustomRange");
}

function conditionChipLabel(draft: (typeof state.sessions.filters.conditions)[number]): string {
  const meta = conditionFieldMeta(draft.field as ConditionField);
  const field = t(meta.labelKey);
  const opLabel = t(`op${draft.op.replace(/(^|_)([a-z])/g, (_, __, char: string) => char.toUpperCase())}`);
  if (draft.op === "empty" || draft.op === "not_empty") return `${field} ${opLabel}`;
  const value = draft.value;
  return `${field} ${opLabel} ${value}${draft.value2 ? ` – ${draft.value2}` : ""}`.trim();
}

function buildChips(): void {
  if (!refs) return;
  const filters = state.sessions.filters;
  const chips: HTMLElement[] = [];
  if (filters.timePreset !== "all") {
    chips.push(chip(`${t("chipTime")}: ${describeTime()}`, () => {
      applyFilters(() => {
        filters.timePreset = "all";
        filters.customFrom = "";
        filters.customTo = "";
      }, 0);
    }));
  }
  for (const agent of filters.agents) {
    chips.push(chip(`${agentDisplayName(agent)}`, () => {
      applyFilters(() => {
        filters.agents = filters.agents.filter((item) => item !== agent);
      }, 0);
    }));
  }
  if (filters.account) {
    chips.push(chip(`${t("filterAccountChip")}: ${accountFilterLabel(filters.account)}`, () => {
      applyFilters(() => {
        filters.account = "";
      }, 0);
    }));
  }
  if (filters.device !== "all") {
    const deviceLabel =
      filters.device === "local"
        ? t("filterDeviceLocal")
        : filters.device === "remote"
          ? t("filterDeviceRemote")
          : filters.device === "recovered"
            ? t("filterDeviceRecovered")
            : filters.device;
    chips.push(chip(`${t("filterDeviceChip")}: ${deviceLabel}`, () => {
      applyFilters(() => {
        filters.device = "all";
      }, 0);
    }));
  }
  if (filters.project) {
    chips.push(chip(`${t("filterProjectChip")}: ${filters.project}`, () => {
      applyFilters(() => {
        filters.project = "";
      }, 0);
    }));
  }
  for (const format of filters.formats) {
    chips.push(chip(`${t("chipFormat")}: ${format}`, () => {
      applyFilters(() => {
        filters.formats = filters.formats.filter((item) => item !== format);
      }, 0);
    }));
  }
  if (filters.hideSingle) {
    chips.push(chip(t("filterHideSingle"), () => applyFilters(() => { filters.hideSingle = false; }, 0)));
  }
  if (filters.onlyTools) {
    chips.push(chip(t("filterOnlyTools"), () => applyFilters(() => { filters.onlyTools = false; }, 0)));
  }
  if (filters.onlyThinking) {
    chips.push(chip(t("filterOnlyThinking"), () => applyFilters(() => { filters.onlyThinking = false; }, 0)));
  }
  if (filters.includeAux) {
    chips.push(chip(t("filterAux"), () => applyFilters(() => { filters.includeAux = false; }, 0)));
  }
  if (!filters.hideEmpty) {
    chips.push(chip(t("filterShowEmpty"), () => applyFilters(() => { filters.hideEmpty = true; }, 0)));
  }
  for (const draft of filters.conditions) {
    const complete = draftComplete(draft);
    chips.push(chip(conditionChipLabel(draft), () => {
      applyFilters(() => {
        filters.conditions = filters.conditions.filter((item) => item.id !== draft.id);
      }, 250);
      refreshAdvancedDrawer();
    }));
    if (!complete) chips[chips.length - 1].classList.add("is-draft");
  }

  refs.chips.replaceChildren();
  refs.chips.hidden = chips.length === 0;
  if (!chips.length) return;
  if (chips.length > 1) {
    const clearAll = el("button", "chip-clear-all", t("filterClearAll"));
    clearAll.type = "button";
    clearAll.addEventListener("click", () => {
      applyFilters(() => {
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
        };
      }, 0);
      refreshAdvancedDrawer();
    });
    refs.chips.append(clearAll);
  }
  refs.chips.append(...chips);
}

function buildBatchBar(): void {
  if (!refs) return;
  const selection = state.sessions.selection;
  const total = state.sessions.total;
  const count = selectionCount(selection, total);
  refs.batch.replaceChildren();
  refs.batch.hidden = count === 0;
  if (count === 0) return;
  const text = el("span", "batch-text");
  if (selection.selectAllMatching) {
    text.textContent = t("batchAllSelected", { n: numberFormat.format(count) });
  } else {
    text.textContent = t("batchPageSelected", { n: numberFormat.format(count) });
  }
  const actions = el("div", "batch-actions");
  if (!selection.selectAllMatching && total > state.sessions.loaded && selection.selectedKeys.size >= state.sessions.loaded) {
    actions.append(
      button(t("batchSelectAll", { n: numberFormat.format(total) }), () => {
        selection.selectAllMatching = true;
        selection.excludedKeys.clear();
        callbacks?.onSelectionChanged();
      }, { small: true }),
    );
  }
  if (!selection.selectAllMatching && total > count && selection.selectedKeys.size > 0) {
    actions.append(
      button(t("batchSelectAll", { n: numberFormat.format(total) }), () => {
        selection.selectAllMatching = true;
        selection.selectedKeys.clear();
        selection.excludedKeys.clear();
        callbacks?.onSelectionChanged();
      }, { small: true, ghost: true }),
    );
  }
  const zh = document.documentElement.lang !== "en";
  if (callbacks?.onAISummarize) {
    actions.append(button(zh ? "AI 总结" : "AI Summary", () => callbacks?.onAISummarize?.(), { small: true, primary: true }));
  }
  if (callbacks?.onAIChat) {
    actions.append(button(zh ? "与 AI 对话" : "AI Chat", () => callbacks?.onAIChat?.(), { small: true }));
  }
  if (callbacks?.onAIHandoff) {
    actions.append(button(zh ? "接力上下文" : "Handoff", () => callbacks?.onAIHandoff?.(), { small: true }));
  }
  if (callbacks?.onAIGenerateTitles) {
    actions.append(button(zh ? "生成短标题" : "Short Titles", () => callbacks?.onAIGenerateTitles?.(), { small: true }));
  }
  if (callbacks?.onAIExtractCards) {
    actions.append(button(zh ? "提取经验" : "Extract Cards", () => callbacks?.onAIExtractCards?.(), { small: true }));
  }
  actions.append(
    button(t("batchClear"), () => {
      clearSelection(selection);
      callbacks?.onSelectionChanged();
    }, { small: true, ghost: true }),
  );
  refs.batch.append(text, actions);
}

/* ------------------------------------------------------------------ */
/* Build + refresh                                                     */
/* ------------------------------------------------------------------ */

export function buildToolbar(host: HTMLElement, options: ToolbarCallbacks): void {
  callbacks = options;
  host.replaceChildren();
  const timeField = buildTimeField();
  const presetRefs = new Map<TimePreset, HTMLButtonElement>();
  refs = {
    timeField,
    presets: presetRefs,
    custom: el("button"),
    customLabel: el("span"),
    hit: el("span"),
    refresh: el("button"),
    viewButtons: new Map(),
    columns: el("button"),
    agent: el("button"),
    agentIcon: el("span"),
    account: el("button"),
    device: el("button"),
    project: el("button"),
    formats: el("button"),
    advanced: el("button"),
    contentButtons: new Map(),
    search: el("input"),
    searchClear: el("button"),
    searchModeButtons: new Map(),
    exportBtn: el("button"),
    chips: el("div"),
    batch: el("div"),
  };

  const row1 = el("div", "tb-row tb-row-1");
  const presets = buildPresetGroup();
  const custom = buildCustomButton();
  refs.custom = custom;
  refs.customLabel = custom.querySelector(".tb-custom-label") as HTMLElement;
  // `📅 自定义` lives inside the same segmented bar as the quick presets.
  presets.append(custom);

  const right1 = el("div", "tb-right-1");
  const hit = el("span", "tb-hit");
  attachTooltip(hit, () =>
    t("tipHitCount", {
      x: numberFormat.format(state.sessions.total),
      y: numberFormat.format(state.sessions.facets?.total ?? state.sessions.total),
    }),
  );
  refs.hit = hit;

  const refresh = el("button", "icon-btn tb-refresh");
  refresh.type = "button";
  refresh.append(icon("refresh", 14));
  attachTooltip(refresh, () => t("tipRefreshList"));
  refresh.addEventListener("click", () => {
    setButtonBusy(refresh, true);
    callbacks?.onRefresh();
    window.setTimeout(() => setButtonBusy(refresh, false), 600);
  });
  refs.refresh = refresh;

  const viewSwitch = el("div", "seg-group tb-view");
  const viewButtons = new Map<ViewMode, HTMLButtonElement>();
  for (const mode of ["table", "card"] as ViewMode[]) {
    const btn = el("button", `seg-btn seg-btn-icon${state.sessions.viewMode === mode ? " is-active" : ""}`);
    btn.type = "button";
    btn.append(icon(mode === "table" ? "table" : "cards", 13), el("span", "", t(mode === "table" ? "viewTable" : "viewCard")));
    attachTooltip(btn, () => t(mode === "table" ? "tipViewTable" : "tipViewCard"));
    btn.addEventListener("click", () => {
      if (state.sessions.viewMode === mode) return;
      state.sessions.viewMode = mode;
      writeViewMode(mode);
      callbacks?.onViewModeChanged(mode);
    });
    viewButtons.set(mode, btn);
    viewSwitch.append(btn);
  }
  refs.viewButtons = viewButtons;

  const columns = el("button", "icon-btn tb-columns");
  columns.type = "button";
  columns.append(icon("columns", 14));
  attachTooltip(columns, () => t("tipColumns"));
  columns.addEventListener("click", () => {
    togglePopover(columns, () => buildColumnsPopover(() => callbacks?.onFiltersChanged(-1)), { width: 232, align: "end" });
  });
  refs.columns = columns;

  const zhLang = document.documentElement.lang !== "en";
  const fileSearchBtn = button(zhLang ? "按文件查" : "By File", () => callbacks?.onOpenFileSearch?.(), {
    small: true,
    ghost: true,
  });
  const digestsBtn = button(zhLang ? "日报/周报" : "Digests", () => callbacks?.onOpenDigests?.(), {
    small: true,
    ghost: true,
  });
  right1.append(fileSearchBtn, digestsBtn, hit, refresh, viewSwitch, columns);
  row1.append(timeField, presets, el("span", "tb-spacer"), right1);

  const row2 = el("div", "tb-row tb-row-2");
  const left2 = el("div", "tb-left-2");
  const agent = buildAgentPill();
  refs.agentIcon = (agent as HTMLButtonElement & { __iconSlot?: HTMLElement }).__iconSlot ?? el("span");
  const account = buildAccountPill();
  const device = buildDevicePill();
  const project = buildProjectPill();
  const formats = buildFormatPill();
  const advanced = buildAdvancedPill();
  refs.agent = agent;
  refs.account = account;
  refs.device = device;
  refs.project = project;
  refs.formats = formats;
  refs.advanced = advanced;
  left2.append(agent, account, device, project, formats, advanced);

  const content = buildContentSegment();
  const search = buildSearch();
  const exportBtn = buildExportButton();
  refs.exportBtn = exportBtn;
  const right2 = el("div", "tb-right-2");
  right2.append(content, search, exportBtn);
  row2.append(left2, right2);

  const advancedDrawer = buildAdvancedDrawer({
    onChange: (delay) => {
      // Advanced edits also clear the selection: exporting stale rows after a
      // filter change is exactly what the spec forbids.
      clearSelection(state.sessions.selection);
      callbacks?.onFiltersChanged(delay);
    },
  });

  const chips = el("div", "tb-chips");
  chips.id = "filter-chips";
  refs.chips = chips;
  const batch = el("div", "tb-batch");
  refs.batch = batch;

  host.append(row1, row2, advancedDrawer, chips, batch);
  refreshToolbar();
}

export function toolbarRefs(): ToolbarRefs | null {
  return refs;
}

/** Re-syncs every control with the current filter/selection state. */
export function refreshToolbar(): void {
  if (!refs) return;
  const filters = state.sessions.filters;
  const total = state.sessions.total;
  const selection = state.sessions.selection;
  const count = selectionCount(selection, total);

  refs.timeField.querySelector(".tb-pill-label")!.textContent = fieldLabel(filters.timeField);

  for (const [preset, btn] of refs.presets) {
    btn.classList.toggle("is-active", filters.timePreset === preset);
  }
  const customActive =
    filters.timePreset === "custom" ||
    filters.timePreset === "this_week" ||
    filters.timePreset === "last_week" ||
    filters.timePreset === "this_month" ||
    filters.timePreset === "last_month";
  refs.custom.classList.toggle("is-active", customActive);
  refs.customLabel.textContent = customActive
    ? filters.timePreset === "custom"
      ? describeCustomRange(filters) || t("presetCustom")
      : describeTime(filters)
    : t("presetCustom");

  refs.hit.textContent = t("hitCount", {
    x: numberFormat.format(total),
    y: numberFormat.format(state.sessions.facets?.total ?? total),
  });
  refs.hit.classList.toggle("is-busy", state.sessions.listLoading);

  for (const [mode, btn] of refs.viewButtons) btn.classList.toggle("is-active", state.sessions.viewMode === mode);
  refs.columns.hidden = state.sessions.viewMode !== "table";

  const singleAgent = filters.agents.length === 1 ? filters.agents[0] : null;
  const agentLabel =
    filters.agents.length === 0
      ? t("filterAllAgentsPill")
      : singleAgent
        ? agentDisplayName(singleAgent)
        : `${t("filterAllAgentsPill")} (${filters.agents.length})`;
  refs.agent.querySelector(".tb-pill-label")!.textContent = agentLabel;
  refs.agentIcon.replaceChildren(...(singleAgent ? [agentBrandIcon(singleAgent, 14)] : []));
  refs.agentIcon.hidden = !singleAgent;
  refs.agent.classList.toggle("is-active", filters.agents.length > 0);

  const hasAccounts = (state.sessions.facets?.accounts?.length ?? 0) > 0;
  refs.account.hidden = !hasAccounts && !filters.account;
  refs.account.querySelector(".tb-pill-label")!.textContent = accountFilterLabel(filters.account);
  refs.account.classList.toggle("is-active", Boolean(filters.account));

  const deviceLabel =
    filters.device === "all"
      ? t("filterDeviceAll")
      : filters.device === "local"
        ? t("filterDeviceLocal")
        : filters.device === "remote"
          ? t("filterDeviceRemote")
          : filters.device === "recovered"
            ? t("filterDeviceRecovered")
            : filters.device;
  refs.device.querySelector(".tb-pill-label")!.textContent = deviceLabel;
  refs.device.classList.toggle("is-active", filters.device !== "all");

  refs.project.querySelector(".tb-pill-label")!.textContent = filters.project || t("filterAllProjects");
  refs.project.classList.toggle("is-active", Boolean(filters.project));

  refs.formats.querySelector(".tb-pill-label")!.textContent =
    filters.formats.length === 0
      ? t("formatAll")
      : filters.formats.length === 1
        ? filters.formats[0].toUpperCase()
        : `${t("formatAll")} (${filters.formats.length})`;
  refs.formats.classList.toggle("is-active", filters.formats.length > 0);

  const advancedCount = filters.conditions.filter(draftComplete).length;
  refs.advanced.querySelector(".tb-pill-label")!.textContent =
    advancedCount > 0 ? t("advancedButtonCount", { n: advancedCount }) : t("advancedButton");
  refs.advanced.classList.toggle("is-active", advancedCount > 0 || state.sessions.advancedOpen);
  refs.advanced.classList.toggle("is-open", state.sessions.advancedOpen);

  const allActive = !filters.onlyTools && !filters.onlyThinking;
  refs.contentButtons.get("all")?.classList.toggle("is-active", allActive);
  refs.contentButtons.get("tools")?.classList.toggle("is-active", filters.onlyTools);
  refs.contentButtons.get("thinking")?.classList.toggle("is-active", filters.onlyThinking);

  if (document.activeElement !== refs.search && refs.search.value !== filters.query) {
    refs.search.value = filters.query;
  }
  refs.search.placeholder = t("searchPlaceholder");
  refs.searchClear.hidden = !refs.search.value;
  for (const [mode, btn] of refs.searchModeButtons) {
    btn.classList.toggle("is-active", filters.searchMode === mode);
    btn.textContent = t(mode === "hybrid" ? "searchModeHybrid" : mode === "fulltext" ? "searchModeFulltext" : "searchModeMeta");
  }

  const exportLabel = refs.exportBtn.querySelector(".btn-label");
  if (exportLabel) {
    exportLabel.textContent =
      count > 0 ? t("exportSelectedButton", { n: numberFormat.format(count) }) : t("exportButton");
  }
  refs.exportBtn.classList.toggle("is-selected", count > 0);
  refs.exportBtn.disabled = total === 0;

  buildChips();
  buildBatchBar();
}

/** Aggregate description of the active filter, written into manifest.json. */
export function describeActiveFilters(): string {
  const filters = state.sessions.filters;
  const parts: string[] = [];
  if (filters.timePreset !== "all") {
    const range = resolveTimeRange(filters);
    const from = range.from ? toDatetimeLocal(range.from) : "-";
    const to = range.to ? toDatetimeLocal(range.to) : "-";
    parts.push(`${t(fieldLabelKey(filters.timeField))} ${from} ~ ${to}`);
  }
  if (filters.agents.length) parts.push(`Agent: ${filters.agents.map(agentDisplayName).join(", ")}`);
  if (filters.account) parts.push(`${t("filterAccountChip")}: ${accountFilterLabel(filters.account)}`);
  if (filters.device !== "all") parts.push(`${t("filterDeviceChip")}: ${filters.device}`);
  if (filters.project) parts.push(`${t("filterProjectChip")}: ${filters.project}`);
  if (filters.formats.length) parts.push(`${t("chipFormat")}: ${filters.formats.join(", ")}`);
  if (filters.query) parts.push(`q: ${filters.query}`);
  if (filters.onlyTools) parts.push(t("filterOnlyTools"));
  if (filters.onlyThinking) parts.push(t("filterOnlyThinking"));
  if (filters.hideSingle) parts.push(t("filterHideSingle"));
  if (filters.includeAux) parts.push(t("filterAux"));
  for (const draft of filters.conditions) {
    if (draftComplete(draft)) parts.push(conditionChipLabel(draft));
  }
  return parts.join(" · ");
}

function fieldLabelKey(field: TimeField): string {
  const meta = TIME_FIELDS.find((entry) => entry.id === field) ?? TIME_FIELDS[0];
  return meta.labelKey;
}

export function isSessionSelected(key: SessionKey): boolean {
  return isRowSelected(state.sessions.selection, key);
}
