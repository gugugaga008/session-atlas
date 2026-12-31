import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchPreview, openPath, type PreviewOutcome } from "../src/api";
import { PreviewShell } from "../src/components/preview/PreviewShell";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { renderMarkdown } from "../src/markdown";
import { state } from "../src/state";
import type { SessionKey, SessionPreview } from "../src/types";

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  fetchPreview: vi.fn(),
  openPath: vi.fn(),
}));

const first = { device_id: "local", source_id: "codex", relative_path: "first.jsonl" };
const second = { ...first, relative_path: "second.jsonl" };
const third = { ...first, relative_path: "third.jsonl" };
const request = { key: first, keys: [first, second], total: 3 };

function applied(key: SessionKey, extra: Partial<SessionPreview> = {}): PreviewOutcome {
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
  };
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
  vi.mocked(fetchPreview).mockReset().mockImplementation(async (key) => applied(key));
});

afterEach(() => {
  state.prefs.auto_follow_preview = autoFollow;
  setLanguage("en");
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
