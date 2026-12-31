import type { ReactElement } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiCardsExportRules, aiChat, aiGetSummary, aiSummarize } from "@/aiApi";
import type { AISummaryResult, ExperienceCard } from "@/aiTypes";
import { chooseExportDirectory } from "@/api";
import { ChatDialog, SummaryDialog } from "@/components/sessions/AIModals";
import { progressToast, Toaster } from "@/components/ui/sonner";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "@/components/ui/tooltip";
import { setLanguage } from "@/i18n";
import { applyCardList } from "@/lib/cardsData";
import { copyText } from "@/lib/format";
import { CardsPage } from "@/pages/CardsPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { closePreviewDrawerRequest, getPreviewDrawerRequest } from "@/lib/previewController";
import { refreshOverviewData } from "@/lib/sessionData";
import { defaultPreferences, defaultSessionFilters, notifyState, state } from "@/state";
import type { ArchiveData, SessionSummary } from "@/types";
import { addDays, startOfDay } from "@/views/sessions/timePresets";

vi.mock("@/aiApi", () => ({
  aiEstimateContext: vi.fn(async () => null),
  aiGetSummary: vi.fn(),
  aiSummarize: vi.fn(),
  aiChat: vi.fn(),
  aiCardsExportRules: vi.fn(),
}));
vi.mock("@/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/api")>(),
  chooseExportDirectory: vi.fn(async () => "exports"),
}));
vi.mock("@/lib/format", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/format")>(),
  copyText: vi.fn(async () => true),
}));

const keys = ["one", "two"].map((name) => ({ device_id: "here", source_id: "codex", relative_path: name }));
const summary: AISummaryResult = { keys, template: "daily", content: "Original", saved: false, updated_at: "" };
const createURL = vi.fn((_blob: Blob) => "blob:download");

function mount(element: ReactElement) {
  render(<TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>{element}</TooltipProvider>);
}

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

function downloadText() {
  const reader = new FileReader();
  const result = new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
  });
  reader.readAsText(createURL.mock.calls[0][0]);
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  setLanguage("en");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createURL;
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("summary editing", () => {
  async function edit(batch = true) {
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    vi.mocked(aiSummarize).mockResolvedValueOnce(summary);
    vi.mocked(aiGetSummary).mockResolvedValue(null);
    mount(<SummaryDialog open keys={batch ? keys : keys.slice(0, 1)} titleHint="Report" onSaved={onSaved} onOpenChange={onOpenChange} />);
    fireEvent.click(button("Generate"));
    await screen.findByText("Original");
    fireEvent.click(button("Edit"));
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Edit summary" });
    fireEvent.change(input, { target: { value: "Edited report" } });
    return { input, onSaved, onOpenChange };
  }

  it("exports the edited batch as one Markdown file and keeps it available for copying", async () => {
    const feedback = vi.spyOn(toast, "message");
    const { onSaved } = await edit();
    expect(button("Generate").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Export .md" })).toBeNull();
    fireEvent.click(button("Export draft .md"));
    expect(await downloadText()).toBe("Edited report");
    const anchor = vi.mocked(HTMLAnchorElement.prototype.click).mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download.endsWith(".md")).toBe(true);
    expect(feedback).toHaveBeenCalledWith("Batch summary draft download started");
    fireEvent.click(button("Copy"));
    expect(copyText).toHaveBeenCalledWith("Edited report");
    expect(aiSummarize).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("keeps edits after export failure or Escape, and explicitly discards back to the original", async () => {
    const { input, onOpenChange } = await edit();
    createURL.mockImplementationOnce(() => { throw new Error("unavailable"); });
    fireEvent.click(button("Export draft .md"));
    expect(screen.getByRole("alert").textContent).toMatch(/Could not export/);
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(input.value).toBe("Edited report");
    fireEvent.click(button("Discard edits"));
    expect(screen.getByText("Original")).toBeTruthy();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it("ignores a late initial summary after generation", async () => {
    let finishRead!: (value: AISummaryResult) => void;
    vi.mocked(aiGetSummary).mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }));
    await edit(false);
    await act(async () => finishRead({ ...summary, content: "Previous version" }));
    fireEvent.click(button("Discard edits"));
    expect(screen.getByText("Original")).toBeTruthy();
  });

  it("rejects blank input and waits for confirmed persistence for a single session", async () => {
    const { input, onSaved } = await edit(false);
    const save = button("Save to this session");
    fireEvent.change(input, { target: { value: "  " } });
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "Manual" } });
    vi.mocked(aiSummarize).mockResolvedValueOnce(summary).mockResolvedValueOnce({ ...summary, content: "Manual", saved: true });
    fireEvent.click(save);
    await screen.findByText(/Could not save/);
    expect(onSaved).not.toHaveBeenCalled();
    expect(input.value).toBe("Manual");
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(screen.getByText("Manual")).toBeTruthy();
    expect(aiSummarize).toHaveBeenLastCalledWith([keys[0]], expect.objectContaining({ manualOverride: "Manual" }));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

describe("AI chat", () => {
  function openChat() {
    const session = {
      ...keys[0], device_label: "Local", agent: "codex", title: "Planning", project: "", turns: 1,
      size: 1, mtime_ns: 1, local: true, path: "one",
    };
    mount(<ChatDialog open initialSessions={[session]} allCandidates={[session]} onOpenChange={vi.fn()} onJumpToSessionTurn={vi.fn()} />);
    return screen.getByRole<HTMLTextAreaElement>("textbox");
  }

  it("leaves Enter to the IME and Shift+Enter to the editor, then sends the committed text", async () => {
    setLanguage("zh");
    const input = openChat();
    vi.mocked(aiChat).mockResolvedValueOnce({ reply: "已收到" });
    fireEvent.change(input, { target: { value: "你好" } });
    for (const event of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
      expect(fireEvent.keyDown(input, { key: "Enter", ...event })).toBe(true);
    }
    expect(aiChat).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    await screen.findByText("已收到");
    expect(aiChat).toHaveBeenCalledTimes(1);
    expect(aiChat).toHaveBeenCalledWith([keys[0]], [{ role: "user", content: "你好" }], true);
  });

  it("retries only the failed turn, preserving history and a newer draft through repeated failures", async () => {
    const input = openChat();
    vi.mocked(aiChat).mockResolvedValueOnce({ reply: "First reply" }).mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ reply: "Second reply" });
    fireEvent.change(input, { target: { value: "First" } });
    fireEvent.click(button("Send"));
    await screen.findByText("First reply");
    fireEvent.change(input, { target: { value: "Follow up" } });
    fireEvent.click(button("Send"));
    await screen.findByRole("alert");
    expect(input.value).toBe("Follow up");
    fireEvent.change(input, { target: { value: "New draft" } });
    fireEvent.click(button("Retry"));
    await screen.findByRole("alert");
    fireEvent.click(button("Retry"));
    await screen.findByText("Second reply");
    const history = [
      { role: "user", content: "First" }, { role: "assistant", content: "First reply" },
      { role: "user", content: "Follow up" },
    ];
    expect(vi.mocked(aiChat).mock.calls.slice(1)).toEqual(Array(3).fill([[keys[0]], history, true]));
    expect(screen.getAllByText("Follow up")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.value).toBe("New draft");
  });

  it("keeps the composer intact when a quick prompt is retried", async () => {
    const input = openChat();
    vi.mocked(aiChat).mockResolvedValueOnce(null).mockResolvedValueOnce({ reply: "Done" });
    fireEvent.change(input, { target: { value: "Unsent" } });
    fireEvent.click(button("List all pending TODOs"));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Done");
    expect(input.value).toBe("Unsent");
    expect(vi.mocked(aiChat).mock.calls[1]).toEqual(vi.mocked(aiChat).mock.calls[0]);
  });
});

describe("card export scope", () => {
  const cards: ExperienceCard[] = ["Alpha", "Beta card", "Gamma", "Draft", "Archived"].map((title, index) => ({
    id: String(index), title, content: title + " body", category: index === 0 ? "style" : "coding",
    tags: index < 2 ? ["shared"] : [], status: index < 3 ? "active" : title.toLowerCase(), created_at: "", updated_at: "",
  }));
  const rules = { filename: "CLAUDE.md", format: "claude_md", content: "Preview", card_count: 1 };

  function openLibrary() {
    applyCardList(cards);
    mount(<CardsPage />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Active Library/ }), { button: 0 });
    return screen.getByRole("textbox", { name: "Search experience cards" });
  }

  it("confirms only active cards, honors cancel, and downloads exactly the filtered snapshot", async () => {
    const search = openLibrary();
    expect(screen.getByText("All active · 3 cards")).toBeTruthy();
    fireEvent.click(button("JSON"));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Alpha", "Beta card", "Gamma"]);
    fireEvent.click(button("Cancel"));
    expect(createURL).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: " SHARED " } });
    fireEvent.click(button("JSON"));
    expect(within(screen.getByRole("dialog")).getByText("Filtered · 2 cards")).toBeTruthy();
    act(() => applyCardList([...cards, { ...cards[0], id: "new" }]));
    fireEvent.click(button("Download JSON"));
    expect(JSON.parse(await downloadText())).toEqual(cards.slice(0, 2));
  });

  it("uses the category filter for copy and rule preview", async () => {
    const user = userEvent.setup();
    openLibrary();
    vi.mocked(aiCardsExportRules).mockResolvedValueOnce(rules);
    await user.click(screen.getByRole("combobox", { name: "Filter by category" }));
    await user.click(screen.getByRole("option", { name: "Style" }));
    expect(screen.getByText("Filtered · 1 card")).toBeTruthy();
    await user.click(button("Copy Prompt"));
    expect(copyText).toHaveBeenCalledWith("1. [Style] Alpha: Alpha body");
    await user.click(button("Export Rule Template"));
    expect(aiCardsExportRules).toHaveBeenCalledWith({ format: "claude_md", card_ids: ["0"] });
  });

  it("previews, copies and saves the selected subset of matching cards using the same IDs", async () => {
    const search = openLibrary();
    vi.mocked(aiCardsExportRules).mockResolvedValueOnce(rules).mockResolvedValueOnce({ ...rules, written_path: "exports/CLAUDE.md" });
    fireEvent.change(search, { target: { value: "shared" } });
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    fireEvent.click(button("Copy Markdown"));
    expect(copyText).toHaveBeenCalledWith("- **Beta card** (Coding): Beta card body");
    fireEvent.click(button("Export Rule Template"));
    await screen.findByText("Preview");
    expect(within(screen.getByRole("dialog")).getByText("Selected · 1 card")).toBeTruthy();
    fireEvent.click(button("Save to Folder…"));
    await waitFor(() => expect(aiCardsExportRules).toHaveBeenCalledTimes(2));
    expect(vi.mocked(aiCardsExportRules).mock.calls).toEqual([
      [{ format: "claude_md", card_ids: ["1"] }],
      [{ format: "claude_md", card_ids: ["1"], out_dir: "exports" }],
    ]);
  });

  it("blocks a partial preview when the backend no longer has every requested card", async () => {
    openLibrary();
    vi.mocked(aiCardsExportRules).mockResolvedValueOnce(rules);
    fireEvent.click(button("Export Rule Template"));
    await screen.findByRole("alert");
    expect(screen.queryByText("Preview")).toBeNull();
    expect(button("Save to Folder…").disabled).toBe(true);
    expect(button("Copy").disabled).toBe(true);
    expect(chooseExportDirectory).not.toHaveBeenCalled();
  });

  it.each(["empty filter", "hidden", "deleted", "partly archived", "other tab"])("never expands to all on %s", (scenario) => {
    const search = openLibrary();
    const selection = screen.getAllByRole("checkbox");
    if (scenario !== "empty filter") fireEvent.click(selection[0]);
    if (scenario === "empty filter") fireEvent.change(search, { target: { value: "absent" } });
    if (scenario === "hidden") fireEvent.change(search, { target: { value: "Gamma" } });
    if (scenario === "deleted") act(() => applyCardList(cards.slice(1)));
    if (scenario === "partly archived") {
      fireEvent.click(selection[1]);
      act(() => applyCardList([{ ...cards[0], status: "archived" }, ...cards.slice(1)]));
    }
    if (scenario === "other tab") fireEvent.mouseDown(screen.getByRole("tab", { name: /Draft Inbox/ }), { button: 0 });
    for (const label of ["JSON", "Export Rule Template", "Copy Prompt", "Copy Markdown"]) fireEvent.click(button(label));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(aiCardsExportRules).not.toHaveBeenCalled();
    expect(copyText).not.toHaveBeenCalled();
    expect(createURL).not.toHaveBeenCalled();
    if (scenario === "hidden") {
      fireEvent.click(button("Clear selection"));
      expect(screen.getByText("Filtered · 1 card")).toBeTruthy();
    }
  });
});

describe("progress toast", () => {
  it.each(["success", "error", "cancel"] as const)("morphs loading into %s once, in place", async (outcome) => {
    render(<Toaster />);
    const task = progressToast("Processing");
    const abort = vi.fn();
    task.signal.addEventListener("abort", abort);
    const original = (await screen.findByText("Processing")).closest<HTMLElement>("[data-sonner-toast]")!;
    expect(original.getAttribute("data-type")).toBe("loading");
    const cancel = button("Cancel");
    if (outcome === "cancel") fireEvent.click(cancel);
    else task[outcome]("Finished");
    task.error("Late failure");
    task.success("Late completion");
    task.cancel();
    const final = await within(original).findByText(outcome === "cancel" ? "Cancelled" : "Finished");
    expect(final.closest("[data-sonner-toast]")).toBe(original);
    expect(original.getAttribute("data-type")).toBe(outcome === "cancel" ? "info" : outcome);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(abort).toHaveBeenCalledTimes(outcome === "cancel" ? 1 : 0);
  });
});

describe("Overview", () => {
  const invoke = vi.fn();
  const today = startOfDay();
  const archive: ArchiveData = {
    device_id: "here", archive_root: "archive", preferences: defaultPreferences(), index_revision: 1,
    sources: ["codex", "claude"].map((agent, i) => ({
      agent, id: agent, path: agent, enabled: true, exists: true, required: true, files: 4, bytes: i ? 1 : 999,
    })),
    index: {
      updated_at: "today", local_files: 9, remote_files: 3, sources: [], errors: [],
      bytes: 10000, local_bytes: 9999, remote_bytes: 1, recovered_bytes: 0,
    },
  };
  const rows: SessionSummary[] = [0, 0, 3, 6, 7, 29, 30, 59, 90].map((age, i) => ({
    ...keys[0], device_label: "Local", agent: "codex", title: `Activity ${i}`, project: "", turns: 2,
    size: 1, mtime_ns: addDays(today, -age) * 1e6, last_activity_ms: i === 3 ? undefined : addDays(today, -age),
    local: true, path: String(i), relative_path: String(i),
  }));

  function response(sessions = rows, offset = 0, total = sessions.length) {
    return { ...state.data, sessions: { sessions, offset, total, limit: 500 } };
  }

  function count() {
    return document.querySelector("[data-count-scope] .tabular-nums")?.textContent;
  }

  async function renderOverview() {
    mount(<OverviewPage />);
    await screen.findByRole("slider", { name: "Session trend" });
  }

  beforeEach(() => {
    state.data = archive;
    state.view = "overview";
    state.sessions.filters = { ...defaultSessionFilters(), query: "narrow", includeAux: true, agents: ["pi"] };
    state.sessions.list = [{ ...rows[0], title: "Filtered result" }];
    state.sessions.total = 44;
    state.sessions.catalogLoaded = false;
    state.overview = { archiveRoot: "", revision: "", firstPage: null, snapshot: null, loading: false, failed: false };
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    invoke.mockReset().mockImplementation(async () => response());
  });

  afterEach(() => {
    closePreviewDrawerRequest();
    state.data = null;
    state.sessions.filters = defaultSessionFilters();
    state.sessions.list = [];
    state.sessions.total = 0;
    state.sourceQuery = "";
    state.view = "overview";
  });

  it("uses the unfiltered catalog, a separate six-row preview and an explanatory coverage popover", async () => {
    const browser = structuredClone(state.sessions);
    await renderOverview();
    expect(count()).toBe("9");
    expect(invoke.mock.calls[0][0]).toBe("list_sessions");
    expect(invoke.mock.calls[0][1].filters).toMatchObject({
      q: "", agents: [], include_aux: false, hide_empty: false, sort: "last_activity", sort_dir: "desc", offset: 0,
    });
    expect(state.sessions).toEqual(browser);
    expect(screen.queryByText("Filtered result")).toBeNull();
    expect(screen.getAllByText(/^Activity [0-9]/)).toHaveLength(6);
    fireEvent.click(screen.getByText("Activity 0"));
    const preview = getPreviewDrawerRequest();
    expect(preview?.total).toBe(6);
    expect(preview?.keys.map((key) => key.relative_path)).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect((await preview?.onRequestMore?.())?.total).toBe(6);
    fireEvent.click(button("12 indexed files (including auxiliary files)"));
    expect(screen.getByRole("dialog").textContent).toContain("exclude auxiliary files");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      state.sessions.filters.query = "other search";
      state.sessions.list = [];
      notifyState();
    });
    expect(screen.getByText("Activity 0")).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("aggregates every page once per revision, retaining only six recent summaries", async () => {
    const first = Array.from({ length: 500 }, (_, i) => ({ ...rows[0], title: `Activity ${i}`, relative_path: String(i) }));
    let finish!: (value: unknown) => void;
    invoke.mockResolvedValueOnce(response(first, 0, 501))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mount(<OverviewPage />);
    await screen.findByText("Activity 0");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(count()).toBe("501");
    await refreshOverviewData();
    await act(async () => finish(response([rows[8]], 500, 501)));
    await refreshOverviewData();
    expect(state.overview.snapshot?.recent).toHaveLength(6);
    expect(state.overview.snapshot?.turns).toBe(1002);
    expect(invoke.mock.calls.map(([, args]) => args.filters.offset)).toEqual([0, 500]);
    expect(screen.getByText("By last active month")).toBeTruthy();
  });

  it("stops paging after leaving Overview and starts a fresh read when returning", async () => {
    invoke.mockResolvedValueOnce(response(rows, 0, 100));
    const request = refreshOverviewData();
    state.view = "sessions";
    await request;
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(state.overview.snapshot).toBeNull();
    state.view = "overview";
    await renderOverview();
    expect(count()).toBe("9");
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("ignores superseded reads and preserves the last complete snapshot on failed refresh until retry", async () => {
    let finish!: (value: unknown) => void;
    const stale = response(rows.slice(3));
    invoke.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const first = refreshOverviewData();
    state.data = { ...archive, index_revision: 2 };
    await refreshOverviewData();
    finish(stale);
    await first;
    await renderOverview();
    expect(count()).toBe("9");
    invoke.mockRejectedValueOnce(new Error("offline"));
    act(() => {
      state.data = { ...archive, index_revision: 3 };
      notifyState();
    });
    await screen.findByRole("alert");
    expect(count()).toBe("9");
    invoke.mockResolvedValueOnce(response(rows.slice(2)));
    fireEvent.click(button("Retry"));
    await waitFor(() => expect(count()).toBe("7"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rolls both counters for explicit timeframe switches and applies background updates silently", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    const raf = vi.fn((frame: FrameRequestCallback) => {
      frames.set(++id, frame);
      return id;
    });
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
    await renderOverview();
    expect(raf).not.toHaveBeenCalled();
    const start = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(start);
    const tick = (elapsed: number) => act(() => {
      const active = Array.from(frames.values());
      frames.clear();
      for (const frame of active) frame(start + elapsed);
    });
    fireEvent.click(button("7 days"));
    expect(frames.size).toBe(2);
    tick(60);
    expect(Number(count())).toBeGreaterThan(4);
    expect(Number(count())).toBeLessThan(9);
    tick(280);
    expect(count()).toBe("4");
    expect(screen.getByText("8")).toBeTruthy();
    expect(screen.getByText("+3 vs previous 7 days")).toBeTruthy();
    expect(screen.queryByText("Activity 4")).toBeNull();
    fireEvent.click(button("30 days"));
    tick(280);
    expect(count()).toBe("6");
    expect(screen.getByText("+4 vs previous 30 days")).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(1);
    raf.mockClear();
    fireEvent.click(button("30 days"));
    act(() => notifyState());
    invoke.mockImplementationOnce(async () => response(rows.slice(1)));
    act(() => {
      state.data = { ...archive, index_revision: 2 };
      notifyState();
    });
    await waitFor(() => expect(count()).toBe("5"));
    expect(raf).not.toHaveBeenCalled();
  });

  it("snaps the SVG crosshair to local days and supports keyboard navigation across zero days", async () => {
    await renderOverview();
    fireEvent.click(button("7 days"));
    const slider = screen.getByRole("slider");
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 0, 300, 100));
    fireEvent.pointerMove(slider, { clientX: 199 });
    const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(addDays(today, -3));
    expect(slider.getAttribute("aria-valuenow")).toBe("3");
    expect(slider.getAttribute("aria-valuetext")).toBe(`${date} · 1 session`);
    expect(slider.querySelector('line[x1="300"][x2="300"]')).toBeTruthy();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuetext")).toContain("0 sessions");
    fireEvent.pointerMove(slider, { clientX: 0 });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    fireEvent.pointerLeave(slider);
    expect(slider.getAttribute("aria-valuetext")).toContain("2 sessions");
  });

  it("preserves tiny and zero shares and pairs segment and legend highlights", async () => {
    await renderOverview();
    const segment = (label: string) => document.querySelector<HTMLElement>(`[data-segment="${label}"]`)!;
    const legend = (label: string) => document.querySelector<HTMLElement>(`[data-legend="${label}"]`)!;
    expect(segment("Peer backups").style.width).toBe("0.01%");
    expect(segment("Recovered").style.width).toBe("0%");
    expect(segment("Claude Code").style.width).toBe("0.1%");
    expect(segment("Claude Code").style.backgroundColor).not.toBe(segment("Codex").style.backgroundColor);
    expect(segment("This device").style.backgroundColor).not.toBe(segment("Recovered").style.backgroundColor);
    fireEvent.pointerOver(legend("This device"));
    expect(segment("Peer backups").className).toContain("opacity-70");
    expect(segment("This device").className).not.toContain("opacity-70");
    fireEvent.pointerOut(legend("This device"));
    expect(segment("Peer backups").className).not.toContain("opacity-70");
    fireEvent.pointerOver(segment("Codex"));
    expect(legend("Claude Code").className).toContain("opacity-70");
    expect(legend("Codex").className).toContain("bg-surface-2");
  });

  it("positions edge glow relative to the hovered tile and opens the matching agent above storage", async () => {
    await renderOverview();
    const agent = screen.getByRole("button", { name: /Codex.*All ready/ });
    const tile = agent.closest<HTMLElement>("[data-overview-tile]")!;
    vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 300, 200));
    fireEvent.pointerMove(agent, { clientX: 120, clientY: 70, pointerType: "mouse" });
    expect(tile.style.getPropertyValue("--glow-x")).toBe("90px");
    expect(tile.style.getPropertyValue("--glow-y")).toBe("50px");
    const storage = screen.getByText("Storage & Archive Root");
    expect(tile.compareDocumentPosition(storage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(agent);
    expect(state.view).toBe("sources");
    expect(state.sourceQuery).toBe("Codex");
    expect(state.sessions.filters.agents).toEqual(["pi"]);
  });

  it("respects reduced motion for glow and counters, including an empty period", async () => {
    const original = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      ...original(query), matches: query.includes("prefers-reduced-motion"),
    }));
    invoke.mockResolvedValueOnce(response(rows.slice(-1)));
    await renderOverview();
    const raf = vi.spyOn(window, "requestAnimationFrame");
    fireEvent.click(button("7 days"));
    expect(count()).toBe("0");
    expect(screen.getByText("No active sessions in this period")).toBeTruthy();
    expect(screen.getByRole("slider").querySelector("polyline")?.getAttribute("points")).not.toMatch(/Infinity|NaN/);
    const tile = document.querySelector<HTMLElement>("[data-overview-tile]")!;
    fireEvent.pointerMove(tile, { clientX: 120, clientY: 70 });
    expect(tile.style.getPropertyValue("--glow-x")).toBe("");
    expect(raf).not.toHaveBeenCalled();
  });
});
