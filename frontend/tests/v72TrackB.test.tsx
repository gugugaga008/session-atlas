// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sessionListRequestPayload } from "../src/api";
import { ExportModal, MAX_EXPORT_KEYS } from "../src/components/sessions/ExportModal";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage, t } from "../src/i18n";
import { createConditionDraft } from "../src/lib/filterBuilder";
import { openSessionPreview } from "../src/lib/previewActions";
import { projectLabel, titleLabel, titleTooltip } from "../src/lib/sessionDisplay";
import { describeActiveFilters } from "../src/lib/sessionFilters";
import { defaultTablePrefs, readTablePrefs, saveTablePrefs } from "../src/lib/sessionTable";
import { SessionsPage } from "../src/pages/SessionsPage";
import {
  defaultSessionFilters,
  isRowSelected,
  keyOf,
  newSelection,
  notifyState,
  setRowSelected,
  state,
  STORAGE_KEYS,
} from "../src/state";
import type { SessionKey, SessionListResult, SessionSummary } from "../src/types";

const api = vi.hoisted(() => ({
  fetchSessions: vi.fn(),
  exportSessions: vi.fn(),
  pushToast: vi.fn(),
}));
const ai = vi.hoisted(() => ({
  aiEstimateContext: vi.fn(),
  aiGetSummary: vi.fn(),
  aiSummarize: vi.fn(),
  aiChat: vi.fn(),
  aiGenerateHandoff: vi.fn(),
  aiGenerateTitle: vi.fn(),
  aiCardsExtract: vi.fn(),
}));
vi.mock("../src/api", async (original) => ({
  ...await original<typeof import("../src/api")>(),
  fetchSessions: api.fetchSessions,
  exportSessions: api.exportSessions,
}));
vi.mock("../src/aiApi", () => ai);
vi.mock("../src/lib/previewActions", () => ({ openSessionPreview: vi.fn() }));
vi.mock("../src/state", async (original) => ({
  ...await original<typeof import("../src/state")>(),
  pushToast: api.pushToast,
}));
vi.mock("../src/lib/sessionData", async (original) => ({
  ...await original<typeof import("../src/lib/sessionData")>(),
  refreshSessionsData: vi.fn(),
}));

function session(index: number): SessionSummary {
  return {
    device_id: "local", device_label: "Local", local: true, source_id: "codex", agent: "codex",
    relative_path: `sessions/${index}.jsonl`, path: `C:/sessions/${index}.jsonl`,
    size: 4096, mtime_ns: 1_700_000_000_000_000_000, title: `Conversation ${index}`, project: "Atlas", turns: 3,
  };
}

const matches = [1, 2, 3, 4, 5].map(session);
const expected = [matches[0], matches[2], matches[4]].map(keyOf);

function page(offset: number): SessionListResult {
  return { offset, total: matches.length, limit: 2, sessions: matches.slice(offset, offset + 2) };
}

function estimate(keys: SessionKey[]) {
  return {
    session_count: keys.length,
    labels: keys.map((key, index) => ({ label: String.fromCharCode(65 + index), title: "", key })),
    estimated_tokens: 40, turn_count: 5, preview_text: "",
  };
}

const exported = { out_dir: "C:/Export", format: "md", count: 3, failures: [], items: [], manifest_path: "manifest.json" };

function selectAcrossPages() {
  state.sessions.selection.selectAllMatching = true;
  setRowSelected(state.sessions.selection, matches[1], false);
  setRowSelected(state.sessions.selection, matches[3], false);
}

function renderPage() {
  return render(<TooltipProvider {...TOOLTIP_PROVIDER_PROPS}><SessionsPage /></TooltipProvider>);
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  localStorage.setItem(STORAGE_KEYS.exportPrefs, JSON.stringify({ lastDir: exported.out_dir }));
  setLanguage("en");
  Object.assign(state.sessions, {
    filters: defaultSessionFilters(), selection: newSelection(), list: matches.slice(0, 2),
    total: matches.length, loaded: 2, listLoading: false, facets: null, advancedOpen: false, previewKey: null,
  });
  api.fetchSessions.mockImplementation(async (offset: number) => page(offset));
  api.exportSessions.mockResolvedValue(exported);
  ai.aiEstimateContext.mockImplementation(async (keys: SessionKey[]) => estimate(keys));
  ai.aiGetSummary.mockResolvedValue(null);
  ai.aiChat.mockResolvedValue({ reply: "No pending TODOs" });
  ai.aiCardsExtract.mockResolvedValue([]);
  ai.aiGenerateTitle.mockResolvedValue([]);
});

describe("session column widths", () => {
  function projectHandle() {
    return screen.getByRole("separator", { name: "Resize Project / directory column" });
  }

  it("provides labelled vertical separators, keyboard adjustments and per-column resets without sorting", () => {
    const prefs = defaultTablePrefs();
    prefs.widths.agent = 120;
    prefs.hidden.push("device");
    saveTablePrefs(prefs);
    renderPage();
    const handle = projectHandle();
    expect(screen.getAllByRole("separator")).toHaveLength(6);
    for (const separator of screen.getAllByRole("separator")) {
      expect(separator.tabIndex).toBe(0);
      expect(separator.getAttribute("aria-orientation")).toBe("vertical");
      expect(separator.getAttribute("aria-label")).toMatch(/^Resize .+ column$/);
      const width = Number(separator.getAttribute("aria-valuenow"));
      expect(width).toBeGreaterThanOrEqual(Number(separator.getAttribute("aria-valuemin")));
      expect(width).toBeLessThan(Number(separator.getAttribute("aria-valuemax")));
    }
    handle.focus();
    expect(fireEvent.keyDown(handle, { key: "ArrowRight" })).toBe(false);
    expect(handle.getAttribute("aria-valuenow")).toBe("168");
    expect(readTablePrefs().widths.project).toBe(168);
    fireEvent.keyDown(handle, { key: "Home" });
    expect(readTablePrefs()).toEqual(prefs);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(readTablePrefs().widths.project).toBe(152);
    fireEvent.doubleClick(handle);
    expect(readTablePrefs()).toEqual(prefs);
    expect(document.activeElement).toBe(handle);
    expect(state.sessions.filters.sort).toBe("last_activity");
  });

  it("drags from the rendered width, previews without saving, then persists the final width once", () => {
    const { container } = renderPage();
    const handle = projectHandle();
    const header = handle.closest("th")!;
    Object.defineProperty(header, "offsetWidth", { value: 250 });
    const col = container.querySelectorAll("col")[header.cellIndex];
    const table = screen.getByRole("table");
    const min = parseInt(table.style.minWidth);
    fireEvent.pointerDown(handle, { clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { clientX: 120 });
    expect(col.style.width).toBe("270px");
    expect(table.style.minWidth).toBe(`${min + 110}px`);
    expect(handle.getAttribute("aria-valuenow")).toBe("270");
    expect(localStorage.getItem(STORAGE_KEYS.tableCols)).toBeNull();
    fireEvent.pointerMove(window, { clientX: 110 });
    fireEvent.pointerUp(window, { clientX: 110 });
    expect(readTablePrefs().widths.project).toBe(260);
    expect(col.style.width).toBe("260px");
    expect(document.body.style.cursor).toBe("");
    fireEvent.pointerMove(window, { clientX: 360 });
    expect(col.style.width).toBe("260px");
    fireEvent.doubleClick(handle);
    expect(col.style.width).toBe("");
    expect(table.style.minWidth).toBe(`${min}px`);
  });

  it("saves column widths in layout pixels at reduced zoom", () => {
    const { style } = document.documentElement;
    const previous = style.zoom;
    try {
      style.zoom = "0.9";
      renderPage();
      fireEvent.pointerDown(projectHandle(), { clientX: 100, button: 0 });
      fireEvent.pointerMove(window, { clientX: 190 });
      fireEvent.pointerUp(window);
      expect(readTablePrefs().widths.project).toBe(260);
    } finally {
      style.zoom = previous;
    }
  });

  it.each(["pointercancel", "unmount", "blur"])("reverts a drag and releases window listeners on %s", (reason) => {
    const { unmount } = renderPage();
    const handle = projectHandle();
    const header = handle.closest("th")!;
    document.body.style.cursor = "help";
    document.body.style.userSelect = "text";
    try {
      fireEvent.pointerDown(handle, { button: 2 });
      expect(document.body.style.cursor).toBe("help");
      fireEvent.pointerDown(handle, { clientX: 100, button: 0 });
      expect(document.body.style.cursor).toBe("col-resize");
      expect(document.body.style.userSelect).toBe("none");
      fireEvent.pointerMove(window, { clientX: 200 });
      if (reason === "unmount") unmount();
      else if (reason === "blur") fireEvent.blur(window);
      else fireEvent.pointerCancel(window);
      fireEvent.pointerMove(window, { clientX: 300 });
      fireEvent.pointerUp(window);
      expect(localStorage.getItem(STORAGE_KEYS.tableCols)).toBeNull();
      expect(header.style.minWidth).toBe("160px");
      expect(handle.getAttribute("aria-valuenow")).toBe("160");
      expect(document.body.style.cursor).toBe("help");
      expect(document.body.style.userSelect).toBe("text");
    } finally {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }
  });

  it("shares bounds across drag, keyboard and restored widths, preserving fixed defaults", () => {
    renderPage();
    const handle = projectHandle();
    for (const [clientX, key, bound] of [[-2000, "ArrowLeft", "min"], [2000, "ArrowRight", "max"]] as const) {
      fireEvent.pointerDown(handle, { clientX: 0 });
      fireEvent.pointerMove(window, { clientX });
      fireEvent.pointerUp(window, { clientX });
      fireEvent.keyDown(handle, { key });
      expect(handle.getAttribute("aria-valuenow")).toBe(handle.getAttribute(`aria-value${bound}`));
    }
    const prefs = defaultTablePrefs();
    Object.assign(prefs.widths, { title: 1, select: 1000, project: 9000, agent: -1 });
    saveTablePrefs(prefs);
    expect(readTablePrefs().widths).toMatchObject({
      title: 280, select: 38, agent: 48, project: Number(handle.getAttribute("aria-valuemax")),
    });
  });
});

describe.each(["table", "card"] as const)("%s session navigation", (view) => {
  function renderList() {
    localStorage.setItem(STORAGE_KEYS.viewMode, view);
    const { container } = renderPage();
    return Array.from(container.querySelectorAll<HTMLElement>(view === "table" ? "tbody tr" : "article"));
  }

  it("moves focus within loaded sessions, preserves exclusions and acts only on the current row", () => {
    selectAcrossPages();
    const [first, second] = renderList();
    const selection = state.sessions.selection;
    fireEvent.keyDown(window, { key: "j" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "k" });
    expect(first.getAttribute("aria-current")).toBe("true");
    fireEvent.keyDown(first, { key: "j" });
    fireEvent.keyDown(second, { key: "j" });
    expect(document.activeElement).toBe(second);
    expect(first.hasAttribute("aria-current")).toBe(false);
    expect(second.getAttribute("aria-current")).toBe("true");
    expect(second.className).toContain("outline-ring");
    expect(selection.selectAllMatching).toBe(true);
    expect(selection.excludedKeys.size).toBe(2);
    expect(isRowSelected(selection, matches[1])).toBe(false);
    fireEvent.keyDown(second, { key: " " });
    expect(isRowSelected(selection, matches[1])).toBe(true);
    expect(selection.excludedKeys.size).toBe(1);
    fireEvent.keyDown(second, { key: "k" });
    fireEvent.keyDown(first, { key: "Enter" });
    expect(openSessionPreview).toHaveBeenCalledWith(matches[0], state.sessions.list, undefined);
    expect(api.fetchSessions).not.toHaveBeenCalled();
  });

  it("ignores focused editors and descendants, modifier shortcuts, composition and modal events", () => {
    const [first] = renderList();
    for (const tag of ["input", "textarea", "select", "div"]) {
      const editor = document.createElement(tag);
      editor.tabIndex = 0;
      if (tag === "div") editor.setAttribute("contenteditable", "true");
      document.body.append(editor);
      editor.focus();
      const target = tag === "div" ? editor.appendChild(document.createElement("span")) : editor;
      expect(fireEvent.keyDown(target, { key: "j" })).toBe(true);
      expect(fireEvent.keyDown(window, { key: "k" })).toBe(true);
      editor.remove();
    }
    for (const props of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
      { isComposing: true }, { keyCode: 229 }]) {
      expect(fireEvent.keyDown(window, { key: "k", ...props })).toBe(true);
    }
    fireEvent.compositionStart(document.body);
    expect(fireEvent.keyDown(window, { key: "j" })).toBe(true);
    fireEvent.compositionEnd(document.body);
    expect(first.hasAttribute("aria-current")).toBe(false);
    fireEvent.keyDown(window, { key: "k" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Enter", isComposing: true });
    fireEvent.keyDown(first, { key: " ", keyCode: 229 });
    expect(state.sessions.selection.selectedKeys.size).toBe(0);
    expect(openSessionPreview).not.toHaveBeenCalled();
    click(t("exportAllButton", { n: matches.length }));
    expect(fireEvent.keyDown(screen.getByRole("dialog"), { key: "j" })).toBe(true);
    expect(first.getAttribute("aria-current")).toBe("true");
  });

  it("staggers the first screen only with motion-safe CSS and skips animated scrolling under reduced motion", () => {
    state.sessions.list = Array.from({ length: 14 }, (_, index) => session(index));
    const rows = renderList();
    expect(rows[0].className).toContain("motion-safe:animate-[mira-fade-in");
    expect(rows[0].style.animationDelay).toBe("0ms");
    expect(rows[1].style.animationDelay).toBe("10ms");
    expect(rows[13].style.animationDelay).toBe("");
    expect(rows[13].className).not.toContain("mira-fade-in");
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mediaSpy = vi.spyOn(window, "matchMedia");
    try {
      fireEvent.keyDown(window, { key: "j" });
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }));
      mediaSpy.mockReturnValue({ ...media, matches: true });
      fireEvent.keyDown(window, { key: "j" });
      expect(mediaSpy).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
      expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "instant", block: "nearest" }));
    } finally {
      mediaSpy.mockRestore();
      scroll.mockRestore();
    }
  });
});

it("keeps the cursor by session key across reordering and view changes and clears it on removal", () => {
  renderPage();
  fireEvent.keyDown(window, { key: "j" });
  act(() => {
    state.sessions.list = [matches[1], matches[0]];
    notifyState();
  });
  click(t("viewCard"));
  expect(screen.getByText("Conversation 1").closest("article")?.getAttribute("aria-current")).toBe("true");
  fireEvent.keyDown(window, { key: "k" });
  expect(document.activeElement?.textContent).toContain("Conversation 2");
  act(() => {
    state.sessions.list = [matches[0]];
    notifyState();
  });
  expect(document.querySelector('[aria-current="true"]')).toBeNull();
  fireEvent.keyDown(window, { key: "Enter" });
  expect(openSessionPreview).not.toHaveBeenCalled();
});

describe("Antigravity transcript display", () => {
  const uuid = "9d0cc8cb-91ca-4e8e-8ae5-a1ecfcc8b155";
  const source = {
    ...session(1), agent: "Antigravity", title: "  TrAnScRiPt ", project: uuid,
    relative_path: `${uuid}/.system_generated/logs/transcript.jsonl`, cwd: "C:\\data\\brain",
  };

  it("uses a readable snippet, including split search matches, before the workspace", () => {
    const row = { ...source, ai_title: "  ", project: "Atlas", snippets: [
      { turn_index: 0, role: "user", text: "  " },
      { turn_index: 1, role: "user", text: "", parts: [{ text: " Fix\n " }, { text: "sessions", match: true }] },
    ] };
    expect(titleLabel(row)).toBe("Fix sessions");
    expect(titleTooltip(row)).toBe("Fix sessions");
    expect(titleLabel({ ...row, snippets: [{ turn_index: 2, role: "user", text: "🧭".repeat(90) }] }))
      .toBe("🧭".repeat(79) + "…");
  });

  it("keeps technical paths out of both labels and uses a short ID only for the title", () => {
    expect(projectLabel(source)).toBe("-");
    expect(titleLabel(source)).toBe("Antigravity session · 9d0cc8cb");
    expect(titleLabel({ ...source, cwd: "C:\\work\\reports" })).toBe("reports · 9d0cc8cb");
    expect(titleLabel({ ...source, project: "Atlas", relative_path: "transcript.jsonl" })).toBe("Atlas");
    setLanguage("zh");
    expect(titleLabel(source)).toBe("Antigravity 会话 · 9d0cc8cb");
    expect(projectLabel(source)).toBe("-");
  });

  it("respects AI and original-title preferences and limits fallback to bare Antigravity placeholders", () => {
    const original = state.prefs.prefer_original_title;
    try {
      state.prefs.prefer_original_title = false;
      expect(titleLabel({ ...source, ai_title: " Weekly plan " })).toBe("Weekly plan");
      expect(titleLabel({ ...source, title: "Transcript review" })).toBe("Transcript review");
      expect(titleLabel({ ...source, agent: "codex" })).toBe(source.title);
      state.prefs.prefer_original_title = true;
      expect(titleLabel({ ...source, ai_title: "Weekly plan" })).toBe(source.title);
      expect(titleLabel(source)).toBe("Antigravity session · 9d0cc8cb");
    } finally {
      state.prefs.prefer_original_title = original;
    }
  });
});

describe("compact session filters", () => {
  it.each([
    ["en", "alice+atlas@example.com", "Account: alice+atlas@example.com"],
    ["zh", "alice+atlas@example.com", "账号：alice+atlas@example.com"],
    ["en", "__unassigned__", "Account: Unassigned"],
    ["zh", "__unassigned__", "账号：未归属账号"],
  ] as const)("formats %s account %s once in the chip, export summary and request", (lang, account, label) => {
    setLanguage(lang);
    state.sessions.filters.account = account;
    renderPage();
    expect(screen.getByText(label)).toBeTruthy();
    expect(describeActiveFilters()).toBe(label);
    expect(sessionListRequestPayload().account).toBe(account);
    click(t("exportAllButton", { n: matches.length }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(t("exportFilterSummary", { summary: label }));
    expect(document.body.textContent).not.toMatch(/filterAccountChip|\{account\}|__unassigned__/);
  });

  it("keeps an incomplete field out of the count and applies the displayed boolean value immediately", async () => {
    const user = userEvent.setup();
    renderPage();
    const advanced = screen.getByRole("button", { name: "Advanced" });
    await user.click(advanced);
    const panel = screen.getByRole("dialog", { name: "Advanced" });
    expect(panel.className).toContain("max-h-[var(--radix-popover-content-available-height)]");
    expect(panel.className).toContain("max-w-[var(--radix-popover-content-available-width)]");
    expect(panel.className).toContain("overflow-y-auto");
    const add = within(panel).getByRole("button", { name: "Add condition" });
    expect(add.querySelectorAll("svg")).toHaveLength(1);
    expect(add.textContent).not.toMatch(/[+＋]/);
    await user.click(add);
    expect(advanced.textContent).toBe("");
    expect(screen.getByText("Incomplete")).toBeTruthy();
    expect(sessionListRequestPayload().conditions).toEqual([]);
    expect(describeActiveFilters()).toBe("");
    await user.click(within(panel).getByRole("button", { name: /Session title/ }));
    const picker = screen.getByPlaceholderText("Search fields…").closest('[role="dialog"]')!;
    expect(picker.className).toContain("radix-popover-content-available-height");
    expect(picker.textContent).not.toMatch(/Has tool calls|Has thinking/);
    await user.click(screen.getByRole("button", { name: /Is local/ }));
    const value = within(panel).getByRole("combobox", { name: "Is local" });
    expect(value.textContent).toBe("Yes");
    expect(advanced.textContent).toBe("1");
    expect(sessionListRequestPayload().conditions).toEqual([{ field: "local", op: "eq", value: "true" }]);
    expect(screen.queryByText("Incomplete")).toBeNull();
    await user.click(value);
    await user.click(await screen.findByRole("option", { name: "No" }));
    expect(sessionListRequestPayload().conditions).toEqual([{ field: "local", op: "eq", value: "false" }]);
    expect(describeActiveFilters()).toBe("Is local · No");
    await user.keyboard("{Escape}");
    expect(advanced.getAttribute("aria-label")).toContain("Is local · No");
    expect(screen.getByText("Is local · No")).toBeTruthy();
  });

  it("groups both content directions with custom conditions, keeping the collapsed summary and badges in sync", async () => {
    const user = userEvent.setup();
    state.sessions.filters.conditions = [{ ...createConditionDraft(), value: "needle" }];
    renderPage();
    const advanced = screen.getByRole("button", { name: /^Advanced/ });
    await user.click(advanced);
    const tools = within(screen.getByRole("group", { name: "Tool calls" }));
    const thinking = within(screen.getByRole("group", { name: "Thinking" }));
    expect(tools.getByRole("button", { name: "Any" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(tools.getByRole("button", { name: "Include" }));
    fireEvent.click(thinking.getByRole("button", { name: "Exclude" }));
    click("Match any (OR)");
    expect(advanced.textContent).toBe("3");
    expect(sessionListRequestPayload()).toMatchObject({
      only_tools: false, only_thinking: false, cond_logic: "or",
      conditions: [
        { field: "title", op: "contains", value: "needle" },
        { field: "has_tool_calls", op: "eq", value: "true" },
        { field: "has_thinking", op: "eq", value: "false" },
      ],
    });
    await user.keyboard("{Escape}");
    const summary = "Match any (OR) · Has tool calls · Without thinking · Session title contains needle";
    expect(advanced.getAttribute("aria-label")).toBe(`Advanced · ${summary}`);
    expect(describeActiveFilters()).toBe(summary);
    expect(screen.getByText("OR")).toBeTruthy();
    const more = screen.getByRole("button", { name: "More filters" });
    expect(more.textContent).toBe("");
    await user.click(more);
    expect(screen.getByRole("dialog", { name: "More filters" }).textContent).not.toMatch(/Tools|Thinking/);
    await user.keyboard("{Escape}");
    fireEvent.click(screen.getByRole("button", { name: "Remove this filter", description: "Has tool calls" }));
    expect(advanced.textContent).toBe("2");
    await user.click(advanced);
    const reopened = within(screen.getByRole("group", { name: "Tool calls" }));
    expect(reopened.getByRole("button", { name: "Any" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("switch", { name: t("filterHideSingle") }));
    click("Clear conditions");
    expect(sessionListRequestPayload()).toMatchObject({ conditions: [], cond_logic: "and", hide_single: true });
    expect(advanced.textContent).toBe("1");
  });

  it("replaces legacy positive filters without duplicating content controls or plus signs in Chinese", () => {
    setLanguage("zh");
    Object.assign(state.sessions.filters, { onlyTools: true, onlyThinking: true });
    renderPage();
    const advanced = screen.getByRole("button", { name: /^高级条件/ });
    fireEvent.click(advanced);
    const tools = within(screen.getByRole("group", { name: "工具调用" }));
    expect(tools.getByRole("button", { name: "包含" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "添加条件" }).textContent).toBe("添加条件");
    expect(screen.getAllByText("含工具调用")).toHaveLength(1);
    expect(screen.getAllByText("含思考过程")).toHaveLength(1);
    expect(screen.queryByText(/仅看含工具|仅看含思考/)).toBeNull();
    fireEvent.click(tools.getByRole("button", { name: "排除" }));
    expect(sessionListRequestPayload()).toMatchObject({
      only_tools: false, conditions: [{ field: "has_tool_calls", op: "eq", value: "false" }],
    });
    fireEvent.click(tools.getByRole("button", { name: "包含" }));
    expect(sessionListRequestPayload().conditions).toEqual([{ field: "has_tool_calls", op: "eq", value: "true" }]);
    fireEvent.click(tools.getByRole("button", { name: "不限" }));
    expect(sessionListRequestPayload().conditions).toEqual([]);
    expect(advanced.textContent).toBe("1");
    expect(describeActiveFilters()).toBe("含思考过程");
  });

  it("keeps long English chips in one 28px row and resets filters independently of pending search and sort", () => {
    const project = "a project with a very long name ".repeat(8).trim();
    Object.assign(state.sessions.filters, {
      project, hideSingle: true, timeField: "created", searchMode: "meta", sort: "title", sortDir: "asc",
      conditions: [createConditionDraft("title")],
    });
    selectAcrossPages();
    const { container } = renderPage();
    const chips = container.querySelectorAll("[data-filter-chip]");
    expect(chips).toHaveLength(3);
    for (const chip of chips) {
      expect(chip.classList.contains("h-7")).toBe(true);
      expect(chip.classList.contains("whitespace-nowrap")).toBe(true);
      expect(chip.querySelector(".truncate")).toBeTruthy();
    }
    const strip = container.querySelector("[data-filter-chips]")!;
    expect(strip.className).toContain("overflow-x-auto");
    expect(strip.className).not.toContain("flex-wrap");
    const reset = screen.getByRole("button", { name: "Clear all filters" });
    expect(strip.contains(reset)).toBe(false);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "keep this" } });
    fireEvent.click(reset);
    expect(state.sessions.filters).toEqual({ ...defaultSessionFilters(), query: "keep this", sort: "title", sortDir: "asc" });
    expect(state.sessions.selection.selectAllMatching).toBe(false);
    expect(container.querySelector("[data-filter-chips]")).toBeNull();
    expect(reset.hasAttribute("disabled")).toBe(true);
    expect(screen.getByDisplayValue("keep this")).toBeTruthy();
  });

  it("offers a reset for one filter and keeps that filter when clearing just the search", () => {
    Object.assign(state.sessions.filters, { account: "alice@example.com", query: "needle" });
    renderPage();
    click("Clear search");
    expect(sessionListRequestPayload()).toMatchObject({ account: "alice@example.com", q: "" });
    click("Clear all filters");
    expect(state.sessions.filters).toEqual(defaultSessionFilters());
  });

  it("keeps a blank boolean draft visibly incomplete without clearing the active selection", () => {
    selectAcrossPages();
    state.sessions.filters.conditions = [createConditionDraft("local")];
    renderPage();
    click("Advanced");
    expect(screen.getByRole("combobox", { name: "Is local" }).textContent).toBe("Incomplete");
    expect(sessionListRequestPayload().conditions).toEqual([]);
    click("Remove this condition");
    click("Add condition");
    expect(state.sessions.selection.selectAllMatching).toBe(true);
    expect(state.sessions.selection.excludedKeys.size).toBe(2);
    expect(screen.getByRole("button", { name: "Advanced" }).textContent).toBe("");
  });

  it("resets a non-default time field without a chip and exposes a distinct combined empty-state action", () => {
    Object.assign(state.sessions, { list: [], total: 0, loaded: 0 });
    Object.assign(state.sessions.filters, { query: "needle", timeField: "created", sort: "turns" });
    renderPage();
    expect(document.querySelector("[data-filter-chip]")).toBeNull();
    click("Clear all filters");
    expect(sessionListRequestPayload()).toMatchObject({ q: "needle", time_field: "activity", sort: "turns" });
    click("Clear search and filters");
    expect(state.sessions.filters).toEqual({ ...defaultSessionFilters(), sort: "turns" });
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });
});

describe("cross-page AI selection", () => {
  it("promotes the page selection, counts only loaded selections and can resolve a fully excluded first page", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select current page" }));
    click("Select all 5 sessions matching the current filter");
    expect(screen.getByText("All pages · 5 selected · 2 of 5 loaded")).toBeTruthy();
    const checks = screen.getAllByRole("checkbox", { name: "Select this session" });
    fireEvent.click(checks[0]);
    fireEvent.click(checks[1]);
    expect(screen.getByText("All pages · 3 selected · 2 excluded · 0 of 3 loaded")).toBeTruthy();
    click("Titles");
    await waitFor(() => expect(ai.aiGenerateTitle).toHaveBeenCalledWith(matches.slice(2).map(keyOf), { force: false }));
  });

  it.each([
    ["Summary", "Generate", ai.aiSummarize],
    ["Chat", "List all pending TODOs", ai.aiChat],
    ["Handoff", "Generate Handoff", ai.aiGenerateHandoff],
    ["Titles", null, ai.aiGenerateTitle],
    ["Extract cards", null, ai.aiCardsExtract],
  ] as const)("sends all remaining keys in list order for %s", async (action, submit, request) => {
    selectAcrossPages();
    renderPage();
    click(action);
    if (submit) {
      const dialog = within(await screen.findByRole("dialog"));
      if (action === "Chat") {
        expect(dialog.getAllByRole("button", { name: "Remove session context" })).toHaveLength(3);
        expect(dialog.getByText(/Conversation 5/)).toBeTruthy();
      } else {
        expect(dialog.getByText("All pages · 3 selected · 2 excluded · 1 of 3 loaded")).toBeTruthy();
      }
      fireEvent.click(dialog.getByRole("button", { name: submit }));
    }
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0][0]).toEqual(expected);
    expect(api.fetchSessions.mock.calls).toEqual([[2], [4]]);
    expect(state.sessions.list).toEqual(matches.slice(0, 2));
    expect(state.sessions.loaded).toBe(2);
  });

  it("keeps explicit keys after refresh hides one and never expands them into a matching selection", async () => {
    setRowSelected(state.sessions.selection, matches[0], true);
    setRowSelected(state.sessions.selection, matches[4], true);
    renderPage();
    expect(screen.getByText("2 selected · 1 of 2 loaded")).toBeTruthy();
    click("Extract cards");
    const keys = [matches[0], matches[4]].map(keyOf);
    await waitFor(() => expect(ai.aiCardsExtract).toHaveBeenCalledWith(keys, true));
    expect(api.fetchSessions).not.toHaveBeenCalled();
    click("Export selected (2)");
    click("Start export");
    expect(api.exportSessions).toHaveBeenCalledWith(expect.objectContaining({
      select_all_matching: false, keys, filter: null, excluded_keys: [],
    }));
    expect(await screen.findByText("Requested 2 sessions, exported 3")).toBeTruthy();
  });

  it("preserves list order for reverse checkbox selections without fetching unrelated pages", async () => {
    setRowSelected(state.sessions.selection, matches[1], true);
    setRowSelected(state.sessions.selection, matches[0], true);
    renderPage();
    click("Titles");
    await waitFor(() => expect(ai.aiGenerateTitle).toHaveBeenCalledWith(matches.slice(0, 2).map(keyOf), { force: false }));
    expect(api.fetchSessions).not.toHaveBeenCalled();
  });

  it("resolves just the remaining off-page session and uses its title for a single summary", async () => {
    state.sessions.selection.selectAllMatching = true;
    for (const row of matches.slice(0, 4)) setRowSelected(state.sessions.selection, row, false);
    renderPage();
    click("Summary");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Conversation 5")).toBeTruthy();
    expect(ai.aiGetSummary).toHaveBeenCalledWith(keyOf(matches[4]));
    expect(ai.aiEstimateContext).toHaveBeenCalledWith([keyOf(matches[4])], true, "summary");
  });

  it.each([
    ["failed", null],
    ["empty", { ...page(2), sessions: [] }],
    ["overlapping", { ...page(2), sessions: [matches[0], matches[2]] }],
    ["changed total", { ...page(2), total: 6 }],
    ["wrong offset", page(0)],
  ] as const)("stops on a %s page and lets the user retry", async (_, response) => {
    selectAcrossPages();
    api.fetchSessions.mockResolvedValueOnce(response);
    renderPage();
    click("Titles");
    await waitFor(() => expect(api.pushToast).toHaveBeenCalledWith(expect.stringContaining("verify all 3"), "warning"));
    expect(ai.aiGenerateTitle).not.toHaveBeenCalled();
    expect(api.fetchSessions).toHaveBeenCalledTimes(1);
    click("Titles");
    await waitFor(() => expect(ai.aiGenerateTitle).toHaveBeenCalledWith(expected, { force: false }));
  });

  it("prevents double submission and stops if the exclusions change during pagination", async () => {
    selectAcrossPages();
    let finish!: (result: SessionListResult) => void;
    api.fetchSessions.mockReturnValueOnce(new Promise<SessionListResult>((resolve) => { finish = resolve; }));
    renderPage();
    click("Extract cards");
    expect(screen.getByRole("button", { name: "Chat" }).hasAttribute("disabled")).toBe(true);
    click("Extract cards");
    act(() => {
      setRowSelected(state.sessions.selection, matches[1], true);
      setRowSelected(state.sessions.selection, matches[0], false);
      notifyState();
    });
    await act(async () => finish(page(2)));
    expect(api.fetchSessions).toHaveBeenCalledTimes(1);
    expect(ai.aiCardsExtract).not.toHaveBeenCalled();
    expect(api.pushToast).toHaveBeenCalledWith(expect.stringContaining("verify all 3"), "warning");
  });

  it.each(["Summary", "Chat", "Handoff", "Extract cards"])("reports the actual context cap for %s before sending", async (action) => {
    selectAcrossPages();
    ai.aiEstimateContext.mockResolvedValue({ ...estimate(expected.slice(0, 2)), session_count: 3 });
    renderPage();
    click(action);
    await waitFor(() => expect(api.pushToast).toHaveBeenCalledWith(expect.stringContaining("first 2 of 3"), "warning"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ai.aiCardsExtract).not.toHaveBeenCalled();
  });
});

describe("export scope", () => {
  it("keeps the filter and exclusions from opening, including unloaded rows, through progress and completion", async () => {
    selectAcrossPages();
    state.sessions.filters.agents = ["codex"];
    let finish!: (result: typeof exported) => void;
    api.exportSessions.mockReturnValueOnce(new Promise<typeof exported>((resolve) => { finish = resolve; }));
    renderPage();
    click("Export selected (3)");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Export 3 sessions")).toBeTruthy();
    expect(dialog.getByText("All pages · 3 selected · 2 excluded · 1 of 3 loaded")).toBeTruthy();
    state.sessions.filters.agents.push("claude");
    state.sessions.selection.excludedKeys.clear();
    click("Start export");
    expect(dialog.getByText("Exporting 3 sessions…")).toBeTruthy();
    expect(api.fetchSessions).not.toHaveBeenCalled();
    expect(api.exportSessions).toHaveBeenCalledWith(expect.objectContaining({
      select_all_matching: true, keys: [], excluded_keys: [matches[1], matches[3]].map(keyOf),
      filter: expect.objectContaining({ agents: ["codex"], offset: 0 }),
    }));
    await act(async () => finish({ ...exported, count: 2 }));
    expect(dialog.getByText("Requested 3 sessions, exported 2")).toBeTruthy();
    expect(api.pushToast).toHaveBeenCalledWith("Requested 3 sessions, exported 2", "warning");
  });

  it.each(["fulltext", "hybrid"] as const)("preserves %s matches by explicit keys", async (searchMode) => {
    selectAcrossPages();
    Object.assign(state.sessions.filters, { query: "text inside a session", searchMode });
    renderPage();
    click("Export selected (3)");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("All pages · 3 selected · 2 excluded · 1 of 3 loaded")).toBeTruthy();
    click("Start export");
    expect(api.exportSessions).toHaveBeenCalledWith(expect.objectContaining({
      select_all_matching: false, keys: expected, excluded_keys: [], filter: null,
    }));
    expect(await dialog.findByText("3 exported")).toBeTruthy();
  });

  it("distinguishes zero after exclusions from no selection, and allows large filtered exports", () => {
    state.sessions.total = 2;
    state.sessions.selection.selectAllMatching = true;
    for (const row of state.sessions.list) setRowSelected(state.sessions.selection, row, false);
    renderPage();
    expect(screen.getByRole("button", { name: "Export selected (0)" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Summary" }).hasAttribute("disabled")).toBe(true);
    click("Clear selection");
    act(() => {
      state.sessions.total = 6000;
      notifyState();
    });
    click("Export all (6,000)");
    expect(screen.getByText("Export 6000 sessions")).toBeTruthy();
    expect(screen.getByText("All 6,000 matches · 2 of 6,000 loaded")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start export" }).hasAttribute("disabled")).toBe(false);
  });

  it("reports an oversized full-text selection before fetching pages or starting a partial export", () => {
    setLanguage("zh");
    selectAcrossPages();
    state.sessions.filters.query = "主题";
    state.sessions.total = 5003;
    renderPage();
    expect(screen.getByText("跨页全选 · 已选 5,001 条 · 已排除 2 条 · 其中已加载 1 条")).toBeTruthy();
    click("导出所选 (5,001)");
    expect(api.pushToast).toHaveBeenCalledWith(expect.stringMatching(/5001.*5000/), "warning");
    expect(api.fetchSessions).not.toHaveBeenCalled();
    expect(api.exportSessions).not.toHaveBeenCalled();
  });

  it("exports one row independently of cross-page selection", async () => {
    selectAcrossPages();
    api.exportSessions.mockResolvedValue({ ...exported, count: 1 });
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: "Export this session" })[1]);
    expect(screen.getByText("Export 1 session")).toBeTruthy();
    click("Start export");
    expect(api.exportSessions).toHaveBeenCalledWith(expect.objectContaining({
      select_all_matching: false, keys: [keyOf(matches[1])], excluded_keys: [], filter: null,
    }));
    expect(await screen.findByText("1 exported")).toBeTruthy();
  });

  it("rejects oversized explicit payloads and bases the count on actual keys", () => {
    const keys = Array.from({ length: MAX_EXPORT_KEYS + 1 }, (_, index) => keyOf(session(index)));
    render(
      <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
        <ExportModal open onOpenChange={vi.fn()} scope={{
          total: 1, selectAllMatching: false, keys, excludedKeys: [], filter: null, filterSummary: "", hasZstd: false,
        }} />
      </TooltipProvider>,
    );
    expect(screen.getByText(/limit is 5000/)).toBeTruthy();
    expect(screen.getByText("Export 5001 sessions")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start export" }).hasAttribute("disabled")).toBe(true);
    expect(api.exportSessions).not.toHaveBeenCalled();
  });

  it("reports CSV file count separately from the number of selected sessions", async () => {
    selectAcrossPages();
    api.exportSessions.mockResolvedValue({ ...exported, format: "csv", count: 1 });
    renderPage();
    click("Export selected (3)");
    click("CSV index");
    click("Start export");
    expect(await screen.findByText("Created 1 CSV file")).toBeTruthy();
    expect(screen.getByText("Export 3 sessions")).toBeTruthy();
  });
});
