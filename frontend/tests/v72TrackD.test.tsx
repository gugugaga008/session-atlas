import type { ReactElement } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiCardsExportRules, aiChat, aiGetSummary, aiSummarize, lanWebCreateQRToken, lanWebStatus } from "@/aiApi";
import type { AISummaryResult, ExperienceCard, LANWebStatus } from "@/aiTypes";
import { chooseDirectoryDetailed, chooseExportDirectory, joinBackup, setDirectory } from "@/api";
import { IntegrationSettingsSection } from "@/components/settings/IntegrationSettingsSection";
import { OnboardingDialog } from "@/components/layout/OnboardingDialog";
import { ChatDialog, SummaryDialog } from "@/components/sessions/AIModals";
import { progressToast, Toaster } from "@/components/ui/sonner";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "@/components/ui/tooltip";
import { setLanguage, t } from "@/i18n";
import { applyCardList } from "@/lib/cardsData";
import { copyText } from "@/lib/format";
import { CardsPage } from "@/pages/CardsPage";
import { ArchiveRootControls, DevicesPage } from "@/pages/DevicesPage";
import { inviteShortCode } from "@/qr";
import { OverviewPage } from "@/pages/OverviewPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { closePreviewDrawerRequest, getPreviewDrawerRequest } from "@/lib/previewController";
import { refreshOverviewData } from "@/lib/sessionData";
import {
  applyPreferences, defaultPreferences, defaultSessionFilters, hydrateCachedPreferences,
  notifyState, setUiZoom, state, STORAGE_KEYS,
} from "@/state";
import type { ArchiveData, LanStatus, SessionSummary } from "@/types";
import { addDays, startOfDay } from "@/views/sessions/timePresets";

vi.mock("@/aiApi", () => ({
  aiConfigGet: vi.fn(async () => ({})),
  aiEstimateContext: vi.fn(async () => null),
  aiGetSummary: vi.fn(),
  aiSummarize: vi.fn(),
  aiChat: vi.fn(),
  aiCardsExportRules: vi.fn(),
  lanWebStatus: vi.fn(async () => null),
  lanWebCreateQRToken: vi.fn(),
  mcpInfo: vi.fn(async () => null),
  metaVersionsList: vi.fn(async () => null),
}));
vi.mock("@/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/api")>(),
  chooseExportDirectory: vi.fn(async () => "exports"),
  readLogs: vi.fn(async () => undefined),
  fetchTemplates: vi.fn(async () => undefined),
  getAutostart: vi.fn(async () => null),
  chooseDirectoryDetailed: vi.fn(),
  setDirectory: vi.fn(),
  joinBackup: vi.fn(async () => true),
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
    expect(tile.classList.contains("mira-glow")).toBe(true);
    fireEvent.pointerLeave(tile);
    expect(tile.style.getPropertyValue("--glow-x")).toBe("");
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

const root = "C:\\Users\\林\\$&\\Backups\\SessionAtlasArchive";
const localId = "ABCDEFG1234567HIJKLMN";
const peerId = "ZYXWVUT-7654321";
const link = "session-atlas://pair?code=ABCDEFG1234567";

function deviceData(): ArchiveData {
  return {
    device_id: "here", device_label: "Desk", archive_root: root, sources: [], preferences: defaultPreferences(),
    lan: {
      device_id: localId, running: true, state: "syncing", completion: 35,
      peers: [{ id: peerId, name: "Studio", address: "192.168.1.14", connected: true, completion: 35, folders: 2, in_bytes: 55 }],
    },
  };
}

function updateLan(patch: Partial<LanStatus>) {
  act(() => {
    state.data!.lan = { ...state.data!.lan!, ...patch };
    notifyState();
  });
}

describe("Devices and storage", () => {
  beforeEach(() => {
    state.data = deviceData();
    state.invite = null;
    state.joinLink = "";
    state.pending.clear();
    state.archiveChange = null;
  });

  afterEach(() => {
    state.archiveChange = null;
    state.pending.clear();
    state.invite = null;
    state.joinDirectoryChosen = false;
    state.joinDirectory = "";
    state.joinLink = "";
    vi.useRealTimers();
  });

  it("interpolates literal account names and paths while keeping standalone chip labels", () => {
    expect(t("filterAccountChip")).toBe("Account");
    expect(t("filterAccountChip", { name: "A$&B" })).toBe("Account: A$&B");
    setLanguage("zh");
    expect(t("filterAccountChip")).toBe("账号");
    expect(t("filterAccountChip", { name: "本地" })).toBe("账号：本地");
    expect(t("dirMigrationHint", { path: root })).toContain(root);
    mount(<DevicesPage />);
    expect(screen.getByText("其他设备备份目录")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/device_label|archive_root|device_id|filterAccountChip/);
  });

  it.each([
    ["zh", "粘贴配对链接"],
    ["en", "Paste a pairing link"],
  ] as const)("uses standard UI typography for the %s pairing placeholder and masked link", async (lang, placeholder) => {
    setLanguage(lang);
    const user = userEvent.setup();
    mount(<DevicesPage />);
    const input = screen.getByPlaceholderText<HTMLInputElement>(placeholder);
    expect(input.classList.contains("font-mono")).toBe(false);
    expect(input.classList.contains("text-[length:var(--text-ui)]")).toBe(true);
    expect(screen.queryByText(placeholder)).toBeNull();
    await user.click(input);
    await user.paste(link);
    expect(input.value).toBe(link);
    expect(input.type).toBe("password");
    expect(document.body.textContent).not.toContain(link);
  });

  it("joins using only the displayed Windows root, ignoring obsolete join preferences", async () => {
    state.joinDirectoryChosen = true;
    state.joinDirectory = "D:\\stale";
    mount(<DevicesPage />);
    expect(screen.getAllByText(root)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Choose" })).toBeNull();
    expect(button("Change")).toBeTruthy();
    const input = screen.getByLabelText("Invite link");
    fireEvent.change(input, { target: { value: link } });
    expect(input.getAttribute("type")).toBe("password");
    expect(screen.queryByText(inviteShortCode(link))).toBeNull();
    fireEvent.click(button("Show Peer code"));
    expect(screen.getByText(inviteShortCode(link))).toBeTruthy();
    await act(async () => fireEvent.click(button("Verify fingerprint & join")));
    expect(joinBackup).toHaveBeenCalledWith(link, root);
    expect(chooseDirectoryDetailed).not.toHaveBeenCalled();
  });

  it("shows a normalized UNC target before applying it and unlocks after cancellation", async () => {
    const path = "\\\\NAS\\share\\SessionAtlasArchive";
    vi.mocked(chooseDirectoryDetailed).mockResolvedValueOnce({ path, normalized: true }).mockResolvedValueOnce(null);
    mount(<ArchiveRootControls />);
    fireEvent.click(button("Change"));
    expect(button("Choosing folder…").disabled).toBe(true);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(path)).toBeTruthy();
    expect(setDirectory).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(state.archiveChange).toBeNull();
    await act(async () => fireEvent.click(button("Change")));
    expect(state.archiveChange).toBeNull();
    expect(setDirectory).not.toHaveBeenCalled();
  });

  it("locks migration across navigation, ignores re-entry, and allows retry after failure", async () => {
    const path = root + "\\new";
    Object.assign(state.data!, { archive_needs_subdir: true, archive_suggested_root: path });
    let finish!: (result: boolean) => void;
    vi.mocked(setDirectory).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(true);
    const page = render(<TooltipProvider><DevicesPage /></TooltipProvider>);
    const change = button("Change");
    const remove = button("Remove device");
    const join = button("Verify fingerprint & join");
    const invite = button("Generate pairing link");
    fireEvent.click(button("Migrate backups"));
    expect(state.archiveChange?.stage).toBe("confirming");
    expect(setDirectory).not.toHaveBeenCalled();
    expect(within(screen.getByRole("dialog")).getByText(path)).toBeTruthy();
    fireEvent.click(button("Migrate backups"));
    expect(state.archiveChange?.stage).toBe("migrating");
    expect([change, remove, join, invite].every((control) => control.disabled)).toBe(true);
    fireEvent.click(button("Migrating backups…"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(setDirectory).toHaveBeenCalledExactlyOnceWith(path);
    page.unmount();
    mount(<ArchiveRootControls />);
    expect(button("Migrating backups…").disabled).toBe(true);
    await act(async () => finish(false));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe(t("dirFailed"));
    expect(button("Migrate backups").disabled).toBe(false);
    await act(async () => fireEvent.click(button("Migrate backups")));
    expect(setDirectory).toHaveBeenCalledTimes(2);
    expect(state.archiveChange).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prevents changes while a queued directory operation or scan is running", () => {
    state.pending.add("set_directory");
    mount(<DevicesPage />);
    expect(button("Migrating backups…").disabled).toBe(true);
    expect(button("Verify fingerprint & join").disabled).toBe(true);
    act(() => {
      state.pending.delete("set_directory");
      state.pending.add("collect");
      notifyState();
    });
    expect(button("Change").disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Scanning");
  });

  it("masks identifiers and invites, shows groups, copies originals and resets on replacement", async () => {
    state.invite = { link, expires_at: new Date(Date.now() + 30000).toISOString() };
    const success = vi.spyOn(toast, "success");
    const warning = vi.spyOn(toast, "warning");
    mount(<DevicesPage />);
    for (const value of [localId, peerId, link, inviteShortCode(link)]) expect(document.body.textContent).not.toContain(value);
    fireEvent.click(button("Show Device ID"));
    expect(screen.getByText("ABCDEFG-1234567-HIJKLMN")).toBeTruthy();
    fireEvent.click(button("Hide Device ID"));
    await act(async () => fireEvent.click(button("Copy device ID")));
    expect(copyText).toHaveBeenCalledWith(localId);
    expect(success).toHaveBeenCalledWith("Copied to clipboard");
    fireEvent.click(button("Show Pairing helper code"));
    expect(screen.getByText(inviteShortCode(link))).toBeTruthy();
    await act(async () => fireEvent.click(button("Copy code")));
    expect(copyText).toHaveBeenCalledWith(inviteShortCode(link));
    vi.mocked(copyText).mockResolvedValueOnce(false);
    await act(async () => fireEvent.click(button("Copy link")));
    expect(copyText).toHaveBeenCalledWith(link);
    expect(warning).toHaveBeenCalledWith(t("copyFailed"));
    act(() => {
      state.invite = { link: link + "new", expires_at: new Date(Date.now() + 30000).toISOString() };
      notifyState();
    });
    expect(button("Show Pairing helper code")).toBeTruthy();
  });

  it("keeps peer IDs out of names, addresses and removal prompts and refreshes diagnostics", () => {
    const peer = { ...state.data!.lan!.peers[0], name: peerId };
    state.data!.lan!.peers = [peer];
    mount(<DevicesPage />);
    expect(document.body.textContent).not.toContain(peerId);
    fireEvent.click(button("Connection & sync diagnostics"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).not.toContain(peerId);
    expect(within(dialog).getByText("192.168.1.14")).toBeTruthy();
    fireEvent.click(button("Show Device ID"));
    expect(within(dialog).getByText(peerId)).toBeTruthy();
    updateLan({ peers: [{ ...peer, completion: 100 }] });
    expect(within(dialog).getByText("Up to date")).toBeTruthy();
    fireEvent.click(button("Confirm"));
    fireEvent.click(button("Remove device"));
    expect(screen.getByRole("dialog").textContent).not.toContain(peerId);
  });

  it("expires an open pairing QR and blocks old copies", () => {
    vi.useFakeTimers();
    state.invite = { link, expires_at: new Date(Date.now() + 340).toISOString() };
    mount(<DevicesPage />);
    fireEvent.click(button("Enlarge"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => vi.advanceTimersByTime(340));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button("Copy link").disabled).toBe(true);
    expect(button("Copy code").disabled).toBe(true);
    expect(button("Regenerate invite link").disabled).toBe(false);
  });

  it("maps live snapshots to the same badge, peer connections and three latest observations", () => {
    const peer = state.data!.lan!.peers[0];
    const other = { ...peer, id: "offline", name: "Laptop", connected: false };
    const scan = new Date(Date.now() - 60_000).toISOString();
    state.data!.lan!.last_scan_at = scan;
    state.data!.lan!.peers.push(other);
    mount(<DevicesPage />);
    const badge = screen.getByRole("status").firstElementChild!;
    const topology = screen.getByRole("img", { name: "Device sync topology" });
    expect(topology.querySelectorAll("path")).toHaveLength(2);
    expect(topology.querySelectorAll("animate")).toHaveLength(1);
    expect(topology.querySelector('[data-connection="offline"]')).toBeTruthy();
    const history = button("Recent sync activity for Studio");
    expect(history.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(history);
    const list = screen.getByRole("list", { name: "Recent sync activity for Studio" });
    expect(list.querySelectorAll("time")).toHaveLength(2);
    expect(list.querySelectorAll("time")[1].dateTime).toBe(scan);
    updateLan({ completion: 52, peers: [{ ...peer, completion: 52 }, other] });
    expect(list.querySelectorAll("time")).toHaveLength(2);
    expect(badge.textContent).toBe("Syncing 52%");
    updateLan({ state: "idle", completion: 100, peers: [{ ...peer, completion: 100 }, other] });
    expect(badge.textContent).toBe("Up to date");
    expect(topology.querySelector("animate")).toBeNull();
    updateLan({ state: "waiting", peers: [{ ...peer, connected: false }, other] });
    expect(badge.textContent).toBe("Waiting for peers");
    updateLan({ state: "error", error: "service unavailable" });
    expect(badge.textContent).toBe("Sync error");
    expect(topology.querySelectorAll('[data-connection="error"]')).toHaveLength(2);
    expect(list.querySelectorAll("time")).toHaveLength(3);
    expect(list.textContent).toMatch(/Sync error.*Offline.*Up to date/);
    fireEvent.click(history);
    expect(screen.queryByRole("list", { name: "Recent sync activity for Studio" })).toBeNull();
  });

  it("removes SVG motion when reduced motion is requested", () => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
    mount(<DevicesPage />);
    const topology = screen.getByRole("img", { name: "Device sync topology" });
    expect(topology.querySelector("animate")).toBeNull();
    expect(topology.querySelector('[data-connection="syncing"]')).toBeTruthy();
  });
});

describe("LAN read-only QR", () => {
  function status(ttl: number, code = "first"): LANWebStatus {
    return {
      running: true, enabled: true, lan_only: true, port: 18920, pin: "123456",
      qr_login_url: "http://192.168.1.14:18920/?code=" + code,
      qr_expires_at: new Date(Date.now() + ttl).toISOString(),
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    state.data = deviceData();
    state.prefs = defaultPreferences();
  });
  afterEach(() => vi.useRealTimers());

  async function showLan(lan: LANWebStatus) {
    vi.mocked(lanWebStatus).mockResolvedValueOnce(lan);
    await act(async () => mount(<IntegrationSettingsSection />));
  }

  it("enlarges the local QR, closes it at the deadline and replaces it on regeneration", async () => {
    const initial = status(1350);
    await showLan(initial);
    expect(document.body.textContent).not.toContain(initial.qr_login_url);
    expect(document.body.textContent).not.toContain("123456");
    fireEvent.click(button("Show PIN"));
    expect(screen.getByText("123 456")).toBeTruthy();
    await act(async () => fireEvent.click(button("Copy PIN")));
    expect(copyText).toHaveBeenCalledWith("123456");
    fireEvent.click(button("Enlarge login QR code"));
    expect(screen.getByRole("dialog").querySelector('[role="img"] svg')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("dialog").textContent).toContain("00:01");
    act(() => vi.advanceTimersByTime(350));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("QR code expired")).toBeTruthy();
    expect(button("Enlarge login QR code").disabled).toBe(true);
    expect(button("Copy link").disabled).toBe(true);
    expect(screen.queryByRole("img", { name: "QR login code" })).toBeNull();
    const next = status(600000, "new");
    vi.mocked(lanWebCreateQRToken).mockResolvedValueOnce(next);
    await act(async () => fireEvent.click(button("Regenerate QR code")));
    expect(lanWebCreateQRToken).toHaveBeenCalledTimes(1);
    expect(button("Enlarge login QR code").disabled).toBe(false);
    await act(async () => fireEvent.click(button("Copy link")));
    expect(copyText).toHaveBeenLastCalledWith(next.qr_login_url);
  });

  it.each([undefined, "invalid", "2001-01-01T00:00:00Z"])("blocks unusable expiry %s and keeps retry available", async (expiry) => {
    const success = vi.spyOn(toast, "success");
    await showLan({ ...status(1000), qr_expires_at: expiry });
    expect(button("Enlarge login QR code").disabled).toBe(true);
    fireEvent.click(button("Copy link"));
    expect(copyText).not.toHaveBeenCalled();
    vi.mocked(lanWebCreateQRToken).mockResolvedValueOnce(status(-1));
    await act(async () => fireEvent.click(button("Regenerate QR code")));
    expect(screen.getByText(t("qrLoginFailed"))).toBeTruthy();
    expect(success).not.toHaveBeenCalled();
    expect(button("Regenerate QR code").disabled).toBe(false);
  });

  it("rejects clicks after a clock jump before timers run", async () => {
    await showLan(status(30000));
    vi.setSystemTime(Date.now() + 31000);
    fireEvent.click(button("Copy link"));
    fireEvent.click(button("Enlarge login QR code"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(copyText).not.toHaveBeenCalled();
  });

  it("closes zoom with one Escape and returns keyboard focus to the QR", async () => {
    await showLan(status(30000));
    const trigger = button("Enlarge login QR code");
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(within(screen.getByRole("dialog")).getByRole("heading"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps a fresh token when a stale initial request resolves last", async () => {
    let resolve!: (value: LANWebStatus) => void;
    state.data!.lan_web = status(-1);
    vi.mocked(lanWebStatus).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const fresh = status(60000, "latest");
    vi.mocked(lanWebCreateQRToken).mockResolvedValueOnce(fresh);
    await act(async () => mount(<IntegrationSettingsSection />));
    await act(async () => fireEvent.click(button("Regenerate QR code")));
    await act(async () => resolve(status(-1)));
    await act(async () => fireEvent.click(button("Copy link")));
    expect(copyText).toHaveBeenCalledWith(fresh.qr_login_url);
  });
});

describe("Settings navigation and appearance", () => {
  beforeEach(() => {
    state.data = deviceData();
    state.prefs = { ...defaultPreferences(), language: "en", theme: "dark", contrast: "high" };
    state.uiZoom = 100;
    state.pending.clear();
    localStorage.removeItem(STORAGE_KEYS.prefsCache);
  });
  afterEach(() => {
    localStorage.removeItem(STORAGE_KEYS.prefsCache);
    state.uiZoom = 100;
    document.documentElement.style.zoom = "";
    document.documentElement.style.removeProperty("--ui-scale");
  });

  it("groups all 13 mounted sections once, preserving jump targets and filtered navigation", async () => {
    await act(async () => mount(<SettingsPage />));
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    const groups = within(nav).getAllByRole("group");
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual([
      "General Preferences", "AI Features", "Data & Storage", "Access & Integrations", "About & Support",
    ]);
    expect(groups.map((group) => within(group).getAllByRole("button").length)).toEqual([3, 4, 2, 2, 2]);
    const buttons = within(nav).getAllByRole("button");
    const targets = buttons.map((item) => item.getAttribute("aria-controls"));
    expect(new Set(targets)).toEqual(new Set(Array.from(document.querySelectorAll("[data-settings-section]"), (item) => item.id)));
    const target = document.getElementById("sec-system")!;
    const jump = vi.spyOn(target, "scrollIntoView");
    fireEvent.click(within(nav).getByRole("button", { name: "System Behavior" }));
    expect(jump).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe("System Behavior");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zoom" } });
    expect(within(nav).getAllByRole("group")).toHaveLength(1);
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe("Appearance & Language");
    expect(screen.getByRole("slider", { name: "Interface zoom" })).toBeTruthy();
  });

  it("previews zoom, displays a thumb bubble only during drag and keeps zoom through polls and hydration", async () => {
    await act(async () => mount(<SettingsPage />));
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Interface zoom" });
    expect([slider.min, slider.max, slider.value]).toEqual(["90", "115", "100"]);
    fireEvent.pointerDown(slider, { pointerId: 1 });
    fireEvent.change(slider, { target: { value: "113" } });
    expect(document.querySelector("[data-zoom-bubble]")?.textContent).toBe("113%");
    expect(slider.getAttribute("aria-valuetext")).toBe("113%");
    expect(document.documentElement.style.zoom).toBe("1.13");
    fireEvent.pointerUp(slider, { pointerId: 1 });
    expect(document.querySelector("[data-zoom-bubble]")).toBeNull();
    act(() => { applyPreferences({ ...state.prefs, density: "compact" }); });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.prefsCache)!)).toMatchObject({
      uiZoom: 113, theme: "dark", contrast: "high", density: "compact", language: "en",
    });
    document.documentElement.style.zoom = "";
    act(() => hydrateCachedPreferences());
    expect(document.documentElement.style.zoom).toBe("1.13");
    expect(document.documentElement.style.getPropertyValue("--ui-scale")).toBe("1.13");
    fireEvent.click(button("Reset to 100%"));
    expect(slider.value).toBe("100");
    expect(state.uiZoom).toBe(100);
    fireEvent.pointerDown(slider);
    fireEvent.pointerCancel(slider);
    expect(document.querySelector("[data-zoom-bubble]")).toBeNull();
  });

  it("bounds cached zoom and synchronizes window updates independently of theme", () => {
    for (const [value, expected] of [[undefined, 100], ["bad", 100], [0, 90], [140, 115], [97, 97]]) {
      localStorage.setItem(STORAGE_KEYS.prefsCache, JSON.stringify({ uiZoom: value, theme: "dark", contrast: "high" }));
      hydrateCachedPreferences();
      expect(state.uiZoom).toBe(expected);
    }
    localStorage.setItem(STORAGE_KEYS.prefsCache, JSON.stringify({ uiZoom: 109 }));
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.prefsCache }));
    expect(document.documentElement.style.zoom).toBe("1.09");
    expect(document.documentElement.dataset).toMatchObject({ theme: "dark", contrast: "high" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
    expect(setUiZoom(115)).toBe(false);
    expect(state.uiZoom).toBe(109);
  });

  it("uses the nearest entry edge and suppresses directional motion on request", async () => {
    await act(async () => mount(<SettingsPage />));
    const preset = document.getElementById("setting-theme-light")!;
    vi.spyOn(preset, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 50, 200, 70));
    fireEvent.pointerOver(preset, { pointerType: "mouse", clientX: 248, clientY: 80 });
    expect(preset.style.getPropertyValue("--preset-origin")).toBe("right");
    fireEvent.pointerOut(preset);
    fireEvent.pointerOver(preset, { pointerType: "mouse", clientX: 140, clientY: 52 });
    expect(preset.style.getPropertyValue("--preset-origin")).toBe("top");
    expect(preset.className).toContain("aria-pressed:after:scale-x-100");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
    const density = document.getElementById("setting-density-compact")!;
    fireEvent.pointerOver(density, { pointerType: "mouse" });
    expect(density.style.getPropertyValue("--preset-origin")).toBe("");
  });
});

describe("Card library states", () => {
  const invoke = vi.fn();
  beforeEach(() => {
    state.view = "cards";
    state.cards = { loaded: false, loading: false, items: [] };
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    invoke.mockReset();
  });

  it("retries a failed read and recognizes an omitted empty Go slice as a valid library", async () => {
    invoke.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ archive_root: root });
    mount(<CardsPage />);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining(t("cardsLoadError")));
    expect(screen.queryByText("Draft inbox is empty")).toBeNull();
    fireEvent.click(button("Retry"));
    expect(await screen.findByText("Draft inbox is empty")).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledWith("ai_command", { action: "ai-cards-list", payload: { status: "all" } }, undefined);
    expect(screen.getByText("Beta").previousElementSibling?.tagName).toBe("H1");
    expect(screen.queryByRole("button", { name: "Export Rule Template" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy Prompt" })).toBeNull();
    const empty = document.querySelector<HTMLElement>('[data-empty-state="empty"]')!;
    expect(empty.querySelectorAll("button.bg-primary")).toHaveLength(1);
    expect(empty.querySelectorAll('[class*="motion-safe:group-hover/empty"]')).toHaveLength(2);
    fireEvent.click(button("Extract cards"));
    expect(state.view).toBe("sessions");
  });

  it("distinguishes in-flight, empty, and filtered states without refetching to clear filters", async () => {
    let resolve!: (value: { ai_cards: ExperienceCard[] }) => void;
    invoke.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    mount(<CardsPage />);
    expect(state.cards.loading).toBe(true);
    expect(document.querySelector("[data-empty-state]")).toBeNull();
    await act(async () => resolve({ ai_cards: [] }));
    const search = screen.getByRole<HTMLInputElement>("textbox", { name: "Search experience cards" });
    fireEvent.change(search, { target: { value: "no match" } });
    expect(document.querySelector('[data-empty-state="filtered"]')).toBeTruthy();
    fireEvent.click(button("Clear filters"));
    expect(search.value).toBe("");
    expect(document.querySelector('[data-empty-state="empty"]')).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("displays an error for malformed results and recovers with real drafts", async () => {
    invoke.mockResolvedValueOnce({ ai_cards: "invalid" }).mockResolvedValueOnce({ ai_cards: [{
      id: "d", title: "Reusable idea", content: "Use local assets", category: "style", status: "draft", tags: [],
    }] });
    mount(<CardsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Reusable idea")).toBeTruthy();
    expect(document.querySelector("[data-empty-state]")).toBeNull();
    expect(button("New Card")).toBeTruthy();
  });
});

describe("Onboarding progress", () => {
  const invoke = vi.fn();
  const scanned = {
    finished_at: new Date().toISOString(), indexed: 8, copied: 0, skipped: 0, bytes: 234, errors: [],
  };
  beforeEach(() => {
    state.data = deviceData();
    state.prefs = { ...defaultPreferences(), language: "en" };
    state.pending.clear();
    state.stale = false;
    state.sessions.catalogLoaded = false;
    state.archiveChange = null;
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    invoke.mockReset().mockImplementation(async () => state.data);
  });

  async function reachArchive() {
    const onClose = vi.fn();
    mount(<OnboardingDialog open onClose={onClose} />);
    await act(async () => fireEvent.click(button("Next")));
    expect(invoke).toHaveBeenCalledWith("backend", { action: "discover" }, undefined);
    fireEvent.click(button("Next"));
    return onClose;
  }

  function stages() {
    const list = screen.getByRole("list", { name: "Setup and indexing progress" });
    return Array.from(list.children, (stage) => stage.getAttribute("data-stage-status"));
  }

  it("waits for scan and index signals independently and accepts background completion", async () => {
    const close = await reachArchive();
    let finish!: (data: ArchiveData) => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button("Next"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("backend", { action: "collect" }, undefined));
    expect(stages()).toEqual(["done", "done", "working", "waiting"]);
    expect(button("Open SessionAtlas").disabled).toBe(false);
    await act(async () => finish({ ...state.data!, last_run: scanned }));
    expect(stages()).toEqual(["done", "done", "done", "working"]);
    expect(screen.getByText(/8 files/)).toBeTruthy();
    act(() => {
      state.data!.index_revision = 1;
      state.sessions.catalogLoaded = true;
      state.sessions.catalogTotal = 5;
      notifyState();
    });
    expect(stages()).toEqual(["done", "done", "done", "done"]);
    expect(screen.getByText("5 browsable sessions")).toBeTruthy();
    fireEvent.click(button("Open SessionAtlas"));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps archive migration pending until confirmation resolves and avoids redundant scans", async () => {
    state.data!.last_run = { ...scanned, indexed: 0 };
    const close = await reachArchive();
    vi.mocked(chooseDirectoryDetailed).mockResolvedValueOnce({ path: "D:/Archive", normalized: false });
    await act(async () => fireEvent.click(button("Change folder…")));
    let finish!: (ok: boolean) => void;
    vi.mocked(setDirectory).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button("Confirm change"));
    expect(stages()).toEqual(["done", "working", "waiting", "waiting"]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    await act(async () => finish(true));
    expect(stages()).toEqual(["done", "done", "done", "done"]);
    expect(screen.getByText(/No files/)).toBeTruthy();
    expect(invoke).not.toHaveBeenCalledWith("backend", { action: "collect" }, undefined);
  });

  it("reports scan errors and retries against the backend", async () => {
    state.data!.last_run = { ...scanned, errors: ["unavailable"] };
    await reachArchive();
    fireEvent.click(button("Next"));
    expect(stages()).toEqual(["done", "done", "error", "waiting"]);
    invoke.mockResolvedValueOnce({ ...state.data!, last_run: scanned, index_revision: 9 });
    await act(async () => fireEvent.click(button("Retry")));
    expect(invoke).toHaveBeenCalledWith("backend", { action: "collect" }, undefined);
    expect(stages()).toEqual(["done", "done", "done", "done"]);
  });

  it("clears a failed request when a background scan publishes a new result", async () => {
    await reachArchive();
    invoke.mockRejectedValueOnce(new Error("Service unavailable"));
    await act(async () => fireEvent.click(button("Next")));
    expect(stages()).toEqual(["done", "done", "error", "waiting"]);
    act(() => {
      state.data!.last_run = scanned;
      state.data!.index_revision = 2;
      notifyState();
    });
    expect(stages()).toEqual(["done", "done", "done", "done"]);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

describe("Countdown toasts", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function show() {
    render(<Toaster duration={2400} />);
    act(() => { toast.success("Complete"); });
    act(() => vi.advanceTimersByTime(1));
    return screen.getByText("Complete").closest<HTMLElement>("[data-sonner-toast]")!;
  }

  it("pauses the lifetime on hover and resumes only the remaining time", () => {
    const item = show();
    const stack = item.closest<HTMLElement>("[data-sonner-toaster]")!;
    expect(stack.style.getPropertyValue("--toast-duration")).toBe("2400ms");
    const styles = Array.from(document.querySelectorAll("style")).find((style) =>
      style.textContent?.includes("@keyframes atlas-toast-countdown"),
    )?.textContent;
    expect(styles).toContain("height: 2px");
    expect(styles).toContain("prefers-reduced-motion: no-preference");
    act(() => vi.advanceTimersByTime(800));
    fireEvent.mouseEnter(stack);
    expect(item.dataset.expanded).toBe("true");
    act(() => vi.advanceTimersByTime(4000));
    expect(item.dataset.removed).toBe("false");
    fireEvent.mouseLeave(stack);
    expect(item.dataset.expanded).toBe("false");
    act(() => vi.advanceTimersByTime(1500));
    expect(item.dataset.removed).toBe("false");
    act(() => vi.advanceTimersByTime(150));
    expect(item.dataset.removed).toBe("true");
  });

  it.each([-110, 110])("swipes horizontally by %i pixels to dismiss", (delta) => {
    const item = show();
    fireEvent.pointerDown(item, { pointerId: 2, clientX: 160, clientY: 40 });
    fireEvent.pointerMove(item, { pointerId: 2, clientX: 160 + delta / 2, clientY: 40 });
    fireEvent.pointerMove(item, { pointerId: 2, clientX: 160 + delta, clientY: 40 });
    fireEvent.pointerUp(item, { pointerId: 2, clientX: 160 + delta, clientY: 40 });
    expect(item.dataset.swipeOut).toBe("true");
    expect(item.dataset.swipeDirection).toBe(delta < 0 ? "left" : "right");
  });
});
