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
