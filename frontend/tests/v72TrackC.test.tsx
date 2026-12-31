import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiChat, aiEstimateContext, aiGenerateTitle } from "../src/aiApi";
import { fetchPreview, openPath, type PreviewOutcome } from "../src/api";
import { PreviewShell } from "../src/components/preview/PreviewShell";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { renderMarkdown } from "../src/markdown";
import { state } from "../src/state";
import type { SessionKey, SessionPreview } from "../src/types";
import { materializePreview, previewOriginalTitle, previewTitle, toggleAllBlocks, turnCard } from "../src/views/sessions/transcriptRenderer";

vi.mock("../src/aiApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/aiApi")>(),
  aiChat: vi.fn(),
  aiGenerateTitle: vi.fn(async () => null),
  aiGetSummary: vi.fn(async () => null),
  aiEstimateContext: vi.fn(async () => null),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  fetchPreview: vi.fn(),
  openPath: vi.fn(),
}));

const first = { device_id: "local", source_id: "codex", relative_path: "first.jsonl" };
const second = { ...first, relative_path: "second.jsonl" };
const third = { ...first, relative_path: "third.jsonl" };
const request = { key: first, keys: [first, second], total: 3 };

function applied(key: SessionKey, extra: Partial<SessionPreview> = {}) {
  return {
    status: "applied",
    preview: {
      ...key,
      agent: "codex",
      device_label: "Local",
      local: true,
      path: key.relative_path,
      size: 100,
      mtime_ns: 0,
      format: "jsonl",
      truncated: false,
      turns: [{ turn_index: 0, role: "user", text: "Start" }],
      ...extra,
    },
  } satisfies PreviewOutcome;
}

function shell(props: Partial<ComponentProps<typeof PreviewShell>> = {}) {
  return (
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <PreviewShell variant="drawer" request={request} {...props} />
    </TooltipProvider>
  );
}

function update(key: SessionKey) {
  fireEvent(window, new CustomEvent("sessionatlas:session-updated", { detail: { updated_sessions: [key] } }));
}

function target() {
  return document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex;
}

const autoFollow = state.prefs.auto_follow_preview;
beforeEach(() => {
  setLanguage("en");
  vi.clearAllMocks();
  vi.mocked(aiChat).mockReset();
  vi.mocked(fetchPreview).mockReset().mockImplementation(async (key) => applied(key));
});

afterEach(() => {
  state.prefs.auto_follow_preview = autoFollow;
  setLanguage("en");
});

it.each([
  ["drawer", "zh", "Antigravity 会话 · 9d0cc8cb"],
  ["window", "en", "Antigravity session · 9d0cc8cb"],
] as const)("shows a readable Antigravity title in the %s while retaining the original", async (variant, lang, expected) => {
  setLanguage(lang);
  const key = {
    ...first,
    source_id: "antigravity",
    relative_path: "9d0cc8cb-91ca-4e8e-8ae5-a1ecfcc8b155/.system_generated/logs/transcript.jsonl",
  };
  const result = applied(key, { agent: "Antigravity", title: "transcript" });
  vi.mocked(fetchPreview).mockResolvedValueOnce(result);
  render(shell({ variant, request: { key, keys: [key], total: 1 } }));
  expect(await screen.findByRole("heading", { level: 1, name: expected })).toBeTruthy();
  expect(previewTitle(result.preview)).toBe(expected);
  expect(previewOriginalTitle(result.preview)).toBe("transcript");
  expect(previewTitle({ ...result.preview, agent: "codex" })).toBe("transcript");
  expect(previewTitle({ ...result.preview, title: undefined })).toBe("transcript.jsonl");
});

it("renders local and remote images as inert named files and leaves literal examples alone", () => {
  const root = renderMarkdown([
    '![Design](C:\\My Folder\\layout (2).png "Title")',
    '![<b>Label</b>](https://example.invalid/a/plot.svg?key=hidden#test)',
    '![](file:///docs/map.png) ![](data:image/png;base64,abc)',
    '`![literal](demo.png)`',
  ].join("\n"));
  const images = within(root).getAllByRole("img");
  expect(images.map((image) => image.getAttribute("aria-label"))).toEqual([
    "Design · layout (2).png", "<b>Label</b> · plot.svg", "Image · map.png", "Image",
  ]);
  expect(root.querySelector("img, a, b, [src], [href]")).toBeNull();
  expect(root.textContent).not.toMatch(/hidden|base64|!\[Design/);
  expect(root.querySelector("code")?.textContent).toBe("![literal](demo.png)");
});

it("keeps long plain and labelled URLs intact and non-navigable", () => {
  const url = "https://example.invalid/__name__/(v2)?q=" + "a".repeat(800);
  const root = renderMarkdown("[Details](" + url + ")\n" + url);
  expect(root.querySelector(".md-link code")?.textContent).toBe(url);
  expect(root.querySelector(".md-url")?.textContent).toBe(url);
  expect(root.querySelector("a, [href], [src]")).toBeNull();
});

it("pages from the active session, accepting the window context event before its request resolves", async () => {
  const page = Promise.withResolvers<{ keys: SessionKey[]; total: number }>();
  const onRequestMore = vi.fn(() => page.promise);
  const props = { variant: "window" as const, onRequestMore };
  const view = render(shell(props));
  await screen.findByText(first.relative_path);
  fireEvent.keyDown(window, { key: "]" });
  await screen.findByText(second.relative_path);
  fireEvent.keyDown(window, { key: "]" });
  fireEvent.keyDown(window, { key: "]" });
  expect(onRequestMore).toHaveBeenCalledTimes(1);
  const context = { keys: [first, second, third], total: 3 };
  view.rerender(shell({ ...props, request: { ...request, ...context } }));
  await act(async () => page.resolve(context));
  await screen.findByText(third.relative_path);
  expect(document.querySelector(".preview-session-nav")?.textContent).toBe("3 / 3");
  fireEvent.keyDown(window, { key: "[" });
  await screen.findByText(second.relative_path);
  expect(vi.mocked(fetchPreview).mock.calls.map(([key]) => key)).toEqual([first, second, third, second]);
  fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "[" });
  expect(fetchPreview).toHaveBeenCalledTimes(4);
});

it("ignores a pending context page after the host opens another session", async () => {
  const page = Promise.withResolvers<{ keys: SessionKey[]; total: number }>();
  const view = render(shell({ request: { ...request, keys: [first] }, onRequestMore: () => page.promise }));
  await screen.findByText(first.relative_path);
  fireEvent.keyDown(window, { key: "]" });
  view.rerender(shell({ request: { key: third, keys: [second, third], total: 2 } }));
  await screen.findByText(third.relative_path);
  await act(async () => page.resolve({ keys: [first, second], total: 2 }));
  expect(fetchPreview).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(window, { key: "[" });
  await screen.findByText(second.relative_path);
});

it("follows only the active session, preserves scroll and ignores late reloads", async () => {
  const stale = Promise.withResolvers<PreviewOutcome>();
  render(shell());
  await screen.findByText(first.relative_path);
  state.prefs.auto_follow_preview = false;
  update(first);
  state.prefs.auto_follow_preview = true;
  update(second);
  expect(fetchPreview).toHaveBeenCalledTimes(1);
  vi.mocked(fetchPreview).mockReturnValueOnce(stale.promise);
  update(first);
  fireEvent.keyDown(window, { key: "]" });
  await screen.findByText(second.relative_path);
  const scroll = document.querySelector<HTMLElement>(".preview-drawer-scroll")!;
  scroll.scrollTop = 90;
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(second, { title: "Refreshed" }));
  update(second);
  expect(document.querySelector(".preview-drawer-scroll")).toBe(scroll);
  await screen.findByText("Refreshed");
  await act(async () => stale.resolve(applied(first, { title: "Late" })));
  expect(screen.queryByText("Late")).toBeNull();
  expect(scroll.scrollTop).toBe(90);
  expect(fetchPreview).toHaveBeenLastCalledWith(second, { offsetTurn: 0, limit: 120 });
});

it("retries the same failed window request inline including its target turn", async () => {
  setLanguage("zh");
  const retry = Promise.withResolvers<PreviewOutcome>();
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce({ status: "failed", error: "暂时无法访问文件" })
    .mockReturnValueOnce(retry.promise);
  render(shell({ variant: "window", request: { ...request, targetTurn: 140 } }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("暂时无法访问文件");
  fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetchPreview).toHaveBeenLastCalledWith(first, { offsetTurn: 0, limit: 180 });
  await act(async () => retry.resolve(applied(first, {
    turns: [{ turn_index: 140, role: "user", text: "恢复阅读" }],
  })));
  expect(target()).toBe("140");
});

it("keeps primary navigation visible and secondary actions keyboard accessible", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(shell({ onClose }));
  await screen.findByText(first.relative_path);
  const header = within(screen.getByRole("banner"));
  expect(header.getByRole("button", { name: "Summary" })).toBeTruthy();
  const more = header.getByRole("button", { name: "More actions" });
  more.focus();
  await user.keyboard("{Enter}");
  for (const name of ["Handoff", "Generate short title", "Copy Markdown", "Export this session", "Reveal"]) {
    expect(screen.getByRole("menuitem", { name })).toBeTruthy();
  }
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  await user.click(more);
  await user.click(screen.getByRole("menuitem", { name: "Reveal" }));
  expect(openPath).toHaveBeenCalledWith(first.relative_path, true);
});

it("previews prompts during drag, jumps on release and follows arrow keys and the outline", async () => {
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, {
    turns: [
      { role: "user", text: "<USER_REQUEST>Outline</USER_REQUEST>" },
      { role: "assistant", text: "Done" },
      { role: "user", text: "Details" },
      { role: "user", text: "Review ![Plan](file:///docs/plan.png)" },
    ],
  }));
  render(shell());
  const rail = await screen.findByRole("slider", { name: "Jump to prompt" });
  expect(rail.getAttribute("aria-valuetext")).toBe("1 / 3 · Outline");
  fireEvent.pointerDown(rail);
  fireEvent.input(rail, { target: { value: "3" } });
  expect(rail.getAttribute("aria-valuetext")).toBe("3 / 3 · Review Plan · plan.png");
  expect(target()).toBeUndefined();
  fireEvent.pointerUp(rail);
  expect(target()).toBe("3");
  fireEvent.keyDown(rail, { key: "ArrowLeft" });
  expect(target()).toBe("2");
  fireEvent.keyDown(rail, { key: "ArrowRight" });
  expect(target()).toBe("3");
  fireEvent.keyDown(rail, { key: "t" });
  fireEvent.click(document.querySelector(".preview-toc-item")!);
  expect(rail.getAttribute("aria-valuetext")).toBe("1 / 3 · Outline");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Metadata" }));
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Structured view" }));
  expect(screen.getByRole("slider")).toBeTruthy();
});

it("loads an off-page prompt once on release and jumps to its original turn index", async () => {
  const prompt_toc = [{ turn_index: 0, text: "First" }, { turn_index: 190, text: "Later" }];
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce(applied(first, { prompt_toc, has_more: true, total_turns: 191 }))
    .mockResolvedValueOnce(applied(first, { prompt_toc, turns: prompt_toc.map((item) => ({ ...item, role: "user" })) }));
  render(shell({ variant: "window" }));
  const rail = await screen.findByRole("slider");
  fireEvent.pointerDown(rail);
  fireEvent.input(rail, { target: { value: "2" } });
  expect(fetchPreview).toHaveBeenCalledTimes(1);
  fireEvent.pointerUp(rail);
  await waitFor(() => expect(target()).toBe("190"));
  expect(fetchPreview).toHaveBeenLastCalledWith(first, { offsetTurn: 0, limit: 230 });
  expect(fetchPreview).toHaveBeenCalledTimes(2);
});

it("keeps a newer local jump when a previous off-page prompt arrives late", async () => {
  const prompt_toc = [
    { turn_index: 0, text: "Start" },
    { turn_index: 1, text: "Here" },
    { turn_index: 190, text: "Later" },
  ];
  const turns = prompt_toc.map((item) => ({ ...item, role: "user" }));
  const late = Promise.withResolvers<PreviewOutcome>();
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce(applied(first, { prompt_toc, turns: turns.slice(0, 2), has_more: true, total_turns: 191 }))
    .mockReturnValueOnce(late.promise);
  render(shell());
  const rail = await screen.findByRole("slider");
  fireEvent.change(rail, { target: { value: "3" } });
  expect(fetchPreview).toHaveBeenCalledTimes(2);
  fireEvent.change(rail, { target: { value: "2" } });
  expect(target()).toBe("1");
  await act(async () => late.resolve(applied(first, { prompt_toc, turns })));
  expect(target()).toBe("1");
  expect(document.querySelector<HTMLButtonElement>(".preview-load-more button")?.disabled).toBe(false);
});

it("updates the tracing beam without replacing turns and samples large prompt lists", async () => {
  const prompt_toc = Array.from({ length: 845 }, (_, turn_index) => ({ turn_index, text: "Prompt " + turn_index }));
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, {
    prompt_toc,
    turns: [{ role: "user", text: "Start" }, { role: "user", turn_index: 844, text: "End" }],
  }));
  render(shell({ variant: "window" }));
  const nav = await screen.findByRole("navigation", { name: "Prompt navigation" });
  const anchors = within(nav).getAllByRole("button");
  expect(anchors.length).toBeLessThanOrEqual(28);
  const fill = nav.querySelector<HTMLElement>(".tracing-beam-fill")!;
  const scroll = document.querySelector<HTMLElement>(".preview-win-scroll")!;
  const turn = scroll.querySelector(".chat-msg-user");
  Object.defineProperties(scroll, { scrollHeight: { value: 1200 }, clientHeight: { value: 400 } });
  scroll.scrollTop = 400;
  fireEvent.scroll(scroll);
  expect(fill.style.transform).toBe("scaleY(0.5)");
  scroll.scrollTop = 900;
  fireEvent.scroll(scroll);
  expect(fill.style.transform).toBe("scaleY(1)");
  expect(scroll.querySelector(".chat-msg-user")).toBe(turn);
  fireEvent.click(anchors.at(-1)!);
  expect(target()).toBe("844");
  expect(scroll.querySelector(".chat-msg-user")).toBe(turn);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Markdown" }));
  expect(nav.isConnected).toBe(false);
  scroll.scrollTop = 0;
  fireEvent.scroll(scroll);
  expect(fill.style.transform).toBe("scaleY(1)");
});

const code = Array.from({ length: 30 }, (_, i) => "const value" + i + " = " + i + ";").join("\n");
const fenced = ["```ts", code, "```"].join("\n");

it("folds long code and tool output while copying the entire source with feedback", async () => {
  const user = userEvent.setup();
  const card = turnCard({
    role: "assistant", text: fenced, tools: [{ name: "read", input: '{"path":"test.ts"}', output: code }],
  }, "Codex");
  document.body.append(card);
  materializePreview(card);
  card.querySelector("details")!.open = true;
  expect(card.querySelector(".md-code-lang")?.textContent).toBe("ts");
  for (const host of [card.querySelector<HTMLElement>(".md-code")!, card.querySelector<HTMLElement>(".tool-section:last-child")!]) {
    const pre = host.querySelector("pre")!;
    expect(pre.textContent).not.toContain("value29");
    const copy = within(host).getByRole("button", { name: /^Copy/ });
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe(code);
    expect(copy.textContent).toBe("Copied to clipboard");
    const toggle = within(host).getByRole("button", { name: "Show all" });
    fireEvent.click(toggle);
    expect(pre.textContent).toBe(code);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(pre.textContent).not.toContain("value29");
  }
});

it("copies complete file content separately from the original write parameters", async () => {
  const user = userEvent.setup();
  const input = JSON.stringify({ file_path: "src/example.ts", content: code });
  const card = turnCard({ role: "tool", text: "", tool_name: "write", tool_input: input }, "Codex");
  document.body.append(card);
  materializePreview(card);
  card.querySelector("details")!.open = true;
  expect(card.querySelector(".md-code-lang")?.textContent).toBe("ts · Diff");
  expect(card.querySelectorAll(".diff-line")).toHaveLength(12);
  await user.click(within(card).getByRole("button", { name: "Copy code" }));
  expect(await navigator.clipboard.readText()).toBe(code);
  await user.click(within(card).getByRole("button", { name: "Copy" }));
  expect(await navigator.clipboard.readText()).toBe(input);
  fireEvent.click(within(card).getByRole("button", { name: "Show all" }));
  expect(card.querySelectorAll(".diff-line")).toHaveLength(30);
});

it("find reaches code beyond the collapsed excerpt", async () => {
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, { turns: [{ role: "assistant", text: fenced }] }));
  render(shell());
  await screen.findByText("Show all");
  fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "value29" } });
  await waitFor(() => expect(document.querySelector(".md-code mark")?.textContent).toBe("value29"));
});

it("pairs word edits and keeps unified content and raw tool data available while resizing split view", () => {
  const input = JSON.stringify({ path: "test.ts", old_string: "const foo = 1;", new_string: "const bar = 2;" });
  const output = "--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-hello old name\n+hello new name\n+extra";
  const card = turnCard({ role: "tool", text: "", tool_name: "apply_patch", tool_input: input, tool_output: output }, "Codex");
  document.body.append(card);
  materializePreview(card);
  card.querySelector("details")!.open = true;
  const [before, after] = card.querySelectorAll<HTMLElement>(".tool-section");
  expect(Array.from(before.querySelectorAll("del"), (token) => token.textContent)).toEqual(["foo", "1"]);
  expect(Array.from(before.querySelectorAll("ins"), (token) => token.textContent)).toEqual(["bar", "2"]);
  expect(after.querySelector("del")?.textContent).toBe("old");
  expect(after.querySelector("ins")?.textContent).toBe("new");
  expect(after.querySelectorAll(".is-hunk")).toHaveLength(3);
  const lines = after.querySelector<HTMLElement>(".diff-lines")!;
  const original = lines.textContent;
  fireEvent.click(within(after).getByRole("button", { name: "Split" }));
  expect(after.querySelector(".diff-view.is-split")).toBeTruthy();
  const slider = within(after).getByRole("slider", { name: "Original width" });
  fireEvent.input(slider, { target: { value: "68" } });
  expect(lines.style.getPropertyValue("--diff-left")).toBe("68%");
  expect(after.querySelectorAll<HTMLElement>(".is-add")[1].style.gridRow).toBe("2");
  fireEvent.click(within(after).getByRole("button", { name: "Unified" }));
  expect(within(after).queryByRole("slider")).toBeNull();
  expect(lines.textContent).toBe(original);
  fireEvent.click(within(after).getByRole("button", { name: "Raw" }));
  expect(after.querySelector(".tool-output")?.textContent).toBe(output);
  fireEvent.click(within(after).getByRole("button", { name: "Diff" }));
  expect(after.querySelector("ins")?.textContent).toBe("new");
});

it("bounds very large patch previews and retains the original patch for copy and raw view", async () => {
  const user = userEvent.setup();
  const output = "@@ -1 +1 @@\n" + "+added\n".repeat(500) + "+last";
  const card = turnCard({ role: "tool", text: "", tool_name: "patch", tool_output: output }, "Codex");
  document.body.append(card);
  materializePreview(card);
  card.querySelector("details")!.open = true;
  const section = within(card.querySelector<HTMLElement>(".tool-section")!);
  await user.click(section.getByRole("button", { name: "Copy" }));
  expect(await navigator.clipboard.readText()).toBe(output);
  fireEvent.click(section.getByRole("button", { name: "Show all" }));
  expect(card.querySelectorAll(".diff-line")).toHaveLength(400);
  expect(section.getByText(/Partial diff/)).toBeTruthy();
  fireEvent.click(section.getByRole("button", { name: "Raw" }));
  fireEvent.click(section.getByRole("button", { name: "Show all" }));
  expect(card.querySelector("pre")?.textContent).toBe(output);
});

it("asks about the current session, retries on failure and returns focus on Escape", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  vi.mocked(aiChat).mockResolvedValueOnce(null).mockResolvedValueOnce({ reply: "**Resolved** ![chart](chart.png)" });
  render(shell({ onClose }));
  await user.click(await screen.findByRole("button", { name: "Ask AI" }));
  const input = screen.getByRole("textbox", { name: "Ask about this session" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "  Check [status]  " } });
  await user.keyboard("{Enter}");
  expect(aiChat).toHaveBeenCalledWith([first], [{ role: "user", content: "Check [status]" }], true);
  expect(screen.getByRole("alert").textContent).toContain("Try again");
  await user.keyboard("{Enter}");
  expect(screen.getByRole("status").querySelector("strong")?.textContent).toBe("Resolved");
  expect(screen.getByRole("status").querySelector("img")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask AI" })));
  expect(onClose).not.toHaveBeenCalled();
});

it("routes the dock actions to summary, handoff, title and full session chat", async () => {
  const user = userEvent.setup();
  render(shell({ variant: "window" }));
  await user.click(await screen.findByRole("button", { name: "Ask AI" }));
  const form = within(screen.getByRole("form", { name: "Ask AI" }));
  await user.click(form.getByRole("button", { name: "Short title" }));
  expect(aiGenerateTitle).toHaveBeenCalledWith([first], { force: true });
  for (const [label, scenario] of [["Summary", "summary"], ["Handoff", "handoff"], ["Ask about this session", "chat"]]) {
    const action = form.getByRole("button", { name: label });
    await user.click(action);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(aiEstimateContext).toHaveBeenCalledWith([first], true, scenario));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(action));
  }
});

it("isolates pending AI replies across sessions and blocks duplicate sends", async () => {
  const late = Promise.withResolvers<{ reply: string }>();
  vi.mocked(aiChat).mockReturnValueOnce(late.promise);
  render(shell());
  fireEvent.click(await screen.findByRole("button", { name: "Ask AI" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Question" } });
  const form = screen.getByRole("form");
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(aiChat).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: "]" });
  await screen.findByText(second.relative_path);
  fireEvent.click(screen.getByRole("button", { name: "Ask AI" }));
  await act(async () => late.resolve({ reply: "Old answer" }));
  expect(screen.queryByText("Old answer")).toBeNull();
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
});

it("keeps thought lines lazy, counts Unicode characters and follows native and bulk toggles", async () => {
  const card = turnCard({ role: "assistant", text: "", thinking: "A💡中" }, "Codex");
  document.body.append(card);
  const thought = card.querySelector<HTMLDetailsElement>(".thought-line")!;
  const head = thought.querySelector("summary")!;
  expect(thought.open).toBe(false);
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(head.textContent).toContain("3 chars");
  expect(thought.querySelector(".thinking-body")?.childElementCount).toBe(0);
  fireEvent.click(head);
  await waitFor(() => expect(head.getAttribute("aria-expanded")).toBe("true"));
  const body = thought.querySelector(".thinking-grid .thinking-body")!;
  expect(body.textContent).toBe("A💡中");
  toggleAllBlocks(card, false);
  await waitFor(() => expect(head.getAttribute("aria-expanded")).toBe("false"));
  toggleAllBlocks(card, true);
  await waitFor(() => expect(head.getAttribute("aria-expanded")).toBe("true"));
  expect(thought.querySelector(".thinking-body")).toBe(body);
});

it("shows the last three terminal lines, including a failed exit, and copies the full inert log", async () => {
  const user = userEvent.setup();
  const tail = "compile\r\nfailed\r\nCommand exited with code 2";
  const output = "<img src=x>\r\nsetup\r\n" + tail + "\r\n\r\n";
  const card = turnCard({
    role: "tool", text: "", tool_name: "run_command", tool_input: '{"CommandLine":"npm run build"}', tool_output: output,
  }, "Codex");
  document.body.append(card);
  expect(card.querySelector(".tool-summary")?.textContent).toBe("npm run build");
  expect(card.querySelector(".tool-status.is-error")?.textContent).toBe("Exit 2");
  const pre = card.querySelector(".terminal-output")!;
  expect(pre.textContent).toBe(tail);
  await user.click(within(card).getByRole("button", { name: "Copy" }));
  expect(await navigator.clipboard.readText()).toBe(output);
  const fold = within(card).getByRole("button", { name: "Show all" });
  await user.click(fold);
  expect(pre.textContent).toBe(output);
  expect(card.querySelector("img")).toBeNull();
  await user.click(fold);
  expect(pre.textContent).toBe(tail);
  fireEvent.click(card.querySelector(".terminal-input summary")!);
  await waitFor(() => expect(card.querySelector(".tool-input")?.textContent).toContain("CommandLine"));
});

it("keeps short shell output intact and finds a match before the terminal tail in Reading View", async () => {
  const card = turnCard({ role: "tool", text: "", tools: [{ name: "Bash", output: "one\ntwo\nthree\n" }] }, "Codex");
  expect(card.querySelector(".code-fold")).toBeNull();
  expect(card.querySelector(".terminal-output")?.textContent).toBe("one\ntwo\nthree\n");
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, { turns: [
    { role: "tool", text: "", tool_name: "exec_command", tool_output: "early result\n1\n2\n3" },
  ] }));
  render(shell());
  await screen.findByText(first.relative_path);
  fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "early result" } });
  await waitFor(() => expect(document.querySelector(".terminal-output mark")?.textContent).toBe("early result"));
  expect(document.querySelector(".exec-group[open] .tool-block[open]")).toBeTruthy();
});

it("summarizes real tool arguments in Structure and omits empty placeholders", async () => {
  const tools = [
    { name: "view_file", input: JSON.stringify({ AbsolutePath: "docs/info.md", StartLine: 3, EndLine: 20 }) },
    { name: "grep_search", input: JSON.stringify({ Query: "needle", SearchPath: "src" }) },
    { name: "tool", input: JSON.stringify({ name: "Bash", arguments: '{"cmd":["git","status"]}' }) },
    { name: "browser", input: JSON.stringify({ url: "https://example.invalid/info" }) },
    { name: "glob", input: JSON.stringify({ pattern: "**/*.ts" }) },
    { name: "custom", input: "first\n   second" },
    { name: "get_status", input: "{}" },
    { name: "list_resources" },
    { name: "tool", output: "Showing lines 1-10\nresult" },
  ];
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, { turns: [{ role: "tool", text: "", tools }] }));
  render(shell());
  await screen.findByText(first.relative_path);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Structured view" }));
  const heads = Array.from(document.querySelectorAll(".tool-head"));
  expect(heads.map((head) => head.querySelector(".tool-summary")?.textContent)).toEqual([
    "docs/info.md:L3–20", "needle · src", "git status", "https://example.invalid/info", "**/*.ts", "first second",
    undefined, undefined, "Showing lines 1-10",
  ]);
  expect(heads.map((head) => head.querySelector(".tool-name")?.textContent)).toContain("Bash");
  expect(heads[6].textContent).toContain("get_status");
  expect(heads[7].textContent).toContain("list_resources");
  expect(document.querySelector(".tool-chain-card")?.textContent).not.toMatch(/No input|无参数/);
  expect(document.querySelector(".tool-chain-card a")).toBeNull();
});

it("merges directory chains, preserves session counts on collapse and jumps to the indexed last turn", async () => {
  const path = "a/b/c/one.ts";
  const files_touched = [
    { path, reads: 4, edits: 2, first_turn: 1, last_turn: 8 },
    { path: "a/b/c/lib/util/two.ts", writes: 1, first_turn: 3, last_turn: 3 },
  ];
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, { files_touched, turns: [
    { role: "user", text: "Review" },
    { role: "tool", text: "", tool_name: "edit", tool_input: JSON.stringify({ path, oldText: "same\na", newText: "same\nb\nc" }) },
    { role: "tool", text: "", turn_index: 8, tool_name: "read", tool_input: JSON.stringify({ path }) },
  ] }));
  render(shell({ variant: "window" }));
  await screen.findByText(first.relative_path);
  const files = screen.getByRole("button", { name: "Files" });
  fireEvent.click(files);
  const panel = screen.getByRole("region", { name: "Files" });
  expect(files.getAttribute("aria-controls")).toBe(panel.id);
  expect(files.getAttribute("aria-expanded")).toBe("true");
  const branch = panel.querySelector("details")!;
  const head = branch.querySelector("summary")!;
  expect(within(head).getByText("a/b/c")).toBeTruthy();
  expect(within(panel).getByText("lib/util")).toBeTruthy();
  fireEvent.click(head);
  expect(branch.open).toBe(false);
  for (const count of ["Read 4", "Edit 2", "Write 1", "+2", "-1"]) expect(within(head).getByText(count)).toBeTruthy();
  fireEvent.keyDown(window, { key: "t" });
  expect(panel.querySelector("details")).toBe(branch);
  expect(branch.open).toBe(false);
  fireEvent.click(head);
  fireEvent.click(within(panel).getByRole("button", { name: /one.ts/ }));
  expect(target()).toBe("8");
  fireEvent.click(files);
  expect(files.getAttribute("aria-expanded")).toBe("false");
  expect(panel.isConnected).toBe(false);
});

it("loads the indexed last edit from Metadata when the file is beyond the current page", async () => {
  const files_touched = [{ path: "later.ts", edits: 1, first_turn: 190, last_turn: 190 }];
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce(applied(first, { files_touched, has_more: true, total_turns: 191 }))
    .mockResolvedValueOnce(applied(first, { files_touched, turns: [
      { role: "tool", text: "", turn_index: 190, tool_name: "edit", tool_input: '{"path":"later.ts"}' },
    ] }));
  render(shell());
  await screen.findByText(first.relative_path);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Metadata" }));
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  fireEvent.click(screen.getByRole("button", { name: /later.ts/ }));
  await waitFor(() => expect(target()).toBe("190"));
  expect(fetchPreview).toHaveBeenLastCalledWith(first, { offsetTurn: 0, limit: 230 });
  expect(fetchPreview).toHaveBeenCalledTimes(2);
});

it("counts a repeated patch once, separates multi-file changes and skips failed or unknown line deltas", async () => {
  const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** Add File: src/b.ts\n+x\n+y\n*** End Patch";
  const tools = [
    { name: "apply_patch", input: patch, output: patch },
    { name: "edit", is_error: true, input: JSON.stringify({ filePath: "src/a.ts", oldText: "a", newText: "b" }) },
    { name: "write", input: JSON.stringify({ TargetFile: "C:\\work\\lib\\file.txt", content: "unknown prior content" }) },
    { name: "grep", input: '{"path":"ignore","pattern":"hello"}' },
  ];
  vi.mocked(fetchPreview).mockResolvedValueOnce(applied(first, { turns: [{ role: "assistant", text: "", tools }] }));
  render(shell());
  await screen.findByText(first.relative_path);
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  const panel = screen.getByRole("region", { name: "Files" });
  expect(panel.querySelectorAll(".preview-file-row")).toHaveLength(3);
  expect(panel.querySelector(".preview-files-title .preview-file-delta")?.textContent).toBe("+3-1");
  expect(within(panel).getByText("C:/work/lib")).toBeTruthy();
  expect(within(panel).getByRole("button", { name: /file.txt/ }).querySelector(".preview-file-delta")).toBeNull();
  expect(within(panel).getByRole("button", { name: /a.ts/ }).querySelector(".preview-file-delta")?.textContent).toBe("+1-1");
});
