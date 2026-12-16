// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  cleanup();
});

it("drawer loads more turns and preserves find, j/k, TOC and Files Touched navigation", async () => {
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
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLInputElement>(".preview-find-input");
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.change(input, { target: { value: "hidden narration" } });
  await waitFor(() => expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("hidden narration"));
  group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => expect(document.querySelector(".preview-find-input")).toBeNull());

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
