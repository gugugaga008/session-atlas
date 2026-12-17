// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionPreview } from "../src/types";
import { setLanguage } from "../src/i18n";
import { fetchPreview } from "../src/api";
import {
  closePreviewDrawerRequest,
  getPreviewDrawerRequest,
  openPreviewDrawerRequest,
} from "../src/lib/previewController";
import { PreviewDrawerHost } from "../src/components/preview/PreviewDrawerHost";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  fetchPreview: vi.fn(),
}));

const key = { device_id: "local", source_id: "antigravity", relative_path: "fixture.jsonl" };

function page(turns: SessionPreview["turns"], extra: Partial<SessionPreview> = {}): SessionPreview {
  return {
    ...key,
    agent: "antigravity",
    device_label: "Local",
    local: true,
    path: "fixture.jsonl",
    size: 100,
    mtime_ns: 0,
    format: "jsonl",
    truncated: false,
    turns,
    ...extra,
  };
}

beforeEach(() => {
  setLanguage("en");
  vi.mocked(fetchPreview).mockReset();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  act(() => {
    if (getPreviewDrawerRequest()) closePreviewDrawerRequest();
  });
  setLanguage("en");
  cleanup();
});

it("drawer loads more messages and preserves find, j/k, TOC and Files Touched navigation", async () => {
  const first = page(
    [
      { turn_index: 0, role: "user", text: "Fix preview" },
      { turn_index: 1, role: "assistant", text: "hidden narration" },
      {
        turn_index: 2,
        role: "tool",
        text: "",
        tool_name: "read",
        category: "read",
        tool_input: '{"path":"a.ts"}',
        tool_output: "secret result",
      },
    ],
    { total_turns: 5, has_more: true, offset_turn: 0, raw_excerpt: "original excerpt" },
  );
  const second = page(
    [
      { turn_index: 3, role: "assistant", text: "**Fixed**" },
      { turn_index: 4, role: "user", text: "Thanks" },
    ],
    { total_turns: 5, has_more: false, offset_turn: 3 },
  );
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce({ status: "applied", preview: first })
    .mockResolvedValueOnce({ status: "applied", preview: second });

  openPreviewDrawerRequest({ key, keys: [key], total: 1 });
  render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(PreviewDrawerHost),
    ),
  );

  await waitFor(() => expect(document.querySelector(".preview-load-more button")).not.toBeNull());
  expect(document.querySelector("header")?.textContent).toContain("Loaded 3 / 5 messages");
  expect(document.querySelector(".preview-load-more")?.textContent).toContain(
    "Load more messages (2 remaining)",
  );
  const user = userEvent.setup();
  const loadedCount = within(document.querySelector("header")!).getByText("Loaded 3 / 5 messages");
  await user.hover(loadedCount);
  await waitFor(() =>
    expect(screen.getByRole("tooltip").textContent).toContain(
      "Messages include user, assistant, tool calls and results",
    ),
  );
  const scroll = document.querySelector<HTMLElement>(".preview-drawer-scroll")!;
  scroll.scrollTop = 120;
  fireEvent.click(document.querySelector<HTMLButtonElement>(".preview-load-more button")!);

  await waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("Fixed"));
  expect(fetchPreview).toHaveBeenLastCalledWith(key, { offsetTurn: 3, limit: 150 });
  expect(document.querySelector(".preview-load-more")).toBeNull();
  await waitFor(() => expect(scroll.scrollTop).toBe(120));

  let group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(false);
  for (let index = 0; index < 3; index += 1) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  }
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("2");
  group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("1");

  group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  group.open = false;
  expect(document.querySelector(".preview-shortcuts-hint")).not.toBeNull();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLInputElement>(".preview-find-input");
    expect(found).not.toBeNull();
    return found!;
  });
  expect(document.querySelector(".preview-shortcuts-hint")).toBeNull();
  fireEvent.change(input, { target: { value: "hidden narration" } });
  await waitFor(() => expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("hidden narration"));
  group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => expect(document.querySelector(".preview-find-input")).toBeNull());
  expect(document.querySelector(".preview-shortcuts-hint")).not.toBeNull();

  const filesButton = screen.getByRole("button", { name: "Files" });
  fireEvent.click(filesButton);
  const fileRow = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>(".preview-file-row");
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(fileRow);
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("2");

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
  const tocItem = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>(".preview-toc-item");
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(tocItem);
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("0");
});

it("find constructs collapsed execution text before searching it", async () => {
  vi.mocked(fetchPreview).mockResolvedValueOnce({
    status: "applied",
    preview: page([
      { turn_index: 0, role: "user", text: "Run" },
      { turn_index: 1, role: "assistant", text: "unique hidden narration" },
      { turn_index: 2, role: "assistant", text: "Done" },
    ]),
  });
  openPreviewDrawerRequest({ key, keys: [key], total: 1 });
  render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(PreviewDrawerHost),
    ),
  );

  await waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("Done"));
  expect(document.body.textContent).not.toContain("unique hidden narration");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLInputElement>(".preview-find-input");
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.change(input, { target: { value: "unique hidden narration" } });
  await waitFor(() =>
    expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("unique hidden narration"),
  );
  expect(document.querySelector<HTMLDetailsElement>(".exec-group")?.open).toBe(true);
});

it("uses unambiguous tab names, scopes TOC to conversation views, and keeps popout low-emphasis", async () => {
  setLanguage("zh");
  vi.mocked(fetchPreview).mockResolvedValueOnce({
    status: "applied",
    preview: page([
      { turn_index: 0, role: "user", text: "查看目录" },
      { turn_index: 1, role: "assistant", text: "目录已就绪" },
    ]),
  });
  openPreviewDrawerRequest({ key, keys: [key], total: 1 });
  render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(PreviewDrawerHost),
    ),
  );

  await waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("目录已就绪"));
  for (const name of ["阅读视图", "结构视图", "Markdown", "原文件", "元数据"]) {
    expect(screen.getByRole("tab", { name })).not.toBeNull();
  }

  const popout = screen.getByRole("button", { name: "弹出独立窗" });
  expect(popout.className).not.toContain("bg-brand");
  expect(popout.className).toContain("hover:bg-accent");

  const tocButton = screen.getByRole("button", { name: "提问目录" });
  fireEvent.click(tocButton);
  await waitFor(() => expect(document.querySelector(".preview-toc-host")).not.toBeNull());
  expect(tocButton.getAttribute("aria-pressed")).toBe("true");

  for (const name of ["Markdown", "原文件", "元数据"]) {
    fireEvent.mouseDown(screen.getByRole("tab", { name }));
    await waitFor(() => expect(document.querySelector(".preview-toc-host")).toBeNull());
    expect(tocButton.getAttribute("aria-pressed")).toBe("false");
    expect(tocButton.hasAttribute("disabled")).toBe(true);
  }

  const user = userEvent.setup();
  await user.hover(tocButton.parentElement!);
  await waitFor(() =>
    expect(screen.getByRole("tooltip").textContent).toContain("仅适用于阅读视图与结构视图"),
  );

  fireEvent.mouseDown(screen.getByRole("tab", { name: "阅读视图" }));
  await waitFor(() => expect(document.querySelector(".preview-toc-host")).not.toBeNull());
  expect(tocButton.getAttribute("aria-pressed")).toBe("true");
  expect(tocButton.hasAttribute("disabled")).toBe(false);
});
