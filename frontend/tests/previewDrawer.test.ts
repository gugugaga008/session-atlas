// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionPreview } from "../src/types";
import { setLanguage } from "../src/i18n";
import { fetchPreview } from "../src/api";
import { closePreviewDrawer, openPreviewDrawer } from "../src/views/sessions/previewDrawer";

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  fetchPreview: vi.fn(),
}));

const key = { device_id: "local", source_id: "antigravity", relative_path: "fixture.jsonl" };
function page(turns: SessionPreview["turns"], extra: Partial<SessionPreview> = {}): SessionPreview {
  return { ...key, agent: "antigravity", device_label: "Local", local: true, path: "fixture.jsonl", size: 100, mtime_ns: 0, format: "jsonl", truncated: false, turns, ...extra };
}

beforeEach(() => {
  setLanguage("en");
  vi.mocked(fetchPreview).mockReset();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  closePreviewDrawer();
  document.body.replaceChildren();
});

it("drawer loads more turns and preserves find, j/k, TOC and Files Touched navigation", async () => {
  const first = page([
    { turn_index: 0, role: "user", text: "Fix preview" },
    { turn_index: 1, role: "assistant", text: "hidden narration" },
    { turn_index: 2, role: "tool", text: "", tool_name: "read", category: "read", tool_input: '{"path":"a.ts"}', tool_output: "secret result" },
  ], { total_turns: 5, has_more: true, offset_turn: 0, raw_excerpt: "original excerpt" });
  const second = page([
    { turn_index: 3, role: "assistant", text: "**Fixed**" },
    { turn_index: 4, role: "user", text: "Thanks" },
  ], { total_turns: 5, has_more: false, offset_turn: 3 });
  vi.mocked(fetchPreview).mockResolvedValueOnce({ status: "applied", preview: first }).mockResolvedValueOnce({ status: "applied", preview: second });
  openPreviewDrawer({ key, keys: [key], total: 1 });
  await vi.waitFor(() => expect(document.querySelector(".preview-load-more")).not.toBeNull());
  const scroll = document.querySelector<HTMLElement>(".preview-drawer-scroll")!;
  scroll.scrollTop = 120;
  document.querySelector<HTMLButtonElement>(".preview-load-more button")!.click();
  await vi.waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("Fixed"));
  expect(fetchPreview).toHaveBeenLastCalledWith(key, { offsetTurn: 3, limit: 150 });
  expect(document.querySelector(".preview-load-more")).toBeNull();
  expect(scroll.scrollTop).toBe(120);
  const group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(false);
  for (let i = 0; i < 3; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("2");
  expect(group.open).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("1");
  group.open = false;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = document.querySelector<HTMLInputElement>(".preview-find-input")!;
  input.value = "hidden narration";
  input.dispatchEvent(new Event("input"));
  await vi.waitFor(() => expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("hidden narration"));
  expect(group.open).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const filesButton = Array.from(document.querySelectorAll<HTMLButtonElement>(".preview-win-actions button")).find((btn) => btn.textContent === "Files")!;
  filesButton.click();
  document.querySelector<HTMLButtonElement>(".preview-file-row")!.click();
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("2");
  // TOC is also reachable by the documented keyboard shortcut.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
  document.querySelector<HTMLButtonElement>(".preview-toc-item")!.click();
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("0");
});

it("find constructs collapsed execution text before searching it", async () => {
  vi.mocked(fetchPreview).mockResolvedValueOnce({ status: "applied", preview: page([
    { turn_index: 0, role: "user", text: "Run" },
    { turn_index: 1, role: "assistant", text: "unique hidden narration" },
    { turn_index: 2, role: "assistant", text: "Done" },
  ]) });
  openPreviewDrawer({ key, keys: [key], total: 1 });
  await vi.waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("Done"));
  expect(document.body.textContent).not.toContain("unique hidden narration");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = document.querySelector<HTMLInputElement>(".preview-find-input")!;
  input.value = "unique hidden narration";
  input.dispatchEvent(new Event("input"));
  await vi.waitFor(() => expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("unique hidden narration"));
  expect(document.querySelector<HTMLDetailsElement>(".exec-group")?.open).toBe(true);
});
