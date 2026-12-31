// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExportModal, MAX_EXPORT_KEYS } from "../src/components/sessions/ExportModal";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { SessionsPage } from "../src/pages/SessionsPage";
import {
  defaultSessionFilters,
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
    total: matches.length, loaded: 2, listLoading: false, facets: null,
  });
  api.fetchSessions.mockImplementation(async (offset: number) => page(offset));
  api.exportSessions.mockResolvedValue(exported);
  ai.aiEstimateContext.mockImplementation(async (keys: SessionKey[]) => estimate(keys));
  ai.aiGetSummary.mockResolvedValue(null);
  ai.aiCardsExtract.mockResolvedValue([]);
  ai.aiGenerateTitle.mockResolvedValue([]);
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
