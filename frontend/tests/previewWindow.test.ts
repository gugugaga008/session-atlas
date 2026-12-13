// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { SessionPreview } from "../src/types";
import { setLanguage } from "../src/i18n";
import { STORAGE_KEYS } from "../src/state";
import { fetchPreview } from "../src/api";
import { bootPreviewWindow } from "../src/previewWindow";

const key = { device_id: "local", source_id: "codex", relative_path: "session.jsonl" };
vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  inDesktop: () => true,
  fetchPreview: vi.fn(),
  getPendingPreview: async () => ({ device_id: "local", source_id: "codex", relative_path: "session.jsonl", keys: [], total: 1 }),
  onPreviewLoad: vi.fn(), onPreviewPreferences: vi.fn(), onPreviewContextUpdated: vi.fn(),
  emitPreviewActiveChanged: vi.fn(), sendPreviewContext: vi.fn(), perform: async () => null,
}));
vi.mock("@tauri-apps/api/window", () => ({
  LogicalSize: class {},
  getCurrentWindow: () => ({ setSize: vi.fn(), setTitle: vi.fn() }),
}));

it("standalone window keeps pagination, hidden-content find, turn navigation and expand-all working", async () => {
  localStorage.setItem(STORAGE_KEYS.prefsCache, JSON.stringify({ theme: "light", language: "en" }));
  setLanguage("en");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const first: SessionPreview = {
    ...key, agent: "codex", device_label: "Local", local: true, path: "session.jsonl", size: 100, mtime_ns: 0,
    format: "jsonl", truncated: false, total_turns: 3, has_more: true, offset_turn: 0,
    turns: [{ turn_index: 0, role: "user", text: "Fix it" }, { turn_index: 1, role: "assistant", text: "hidden progress" }],
  };
  vi.mocked(fetchPreview).mockResolvedValueOnce({ status: "applied", preview: first }).mockResolvedValueOnce({
    status: "applied", preview: { ...first, offset_turn: 2, has_more: false, turns: [{ turn_index: 2, role: "assistant", text: "**Fixed**" }] },
  });
  await bootPreviewWindow();
  expect(document.querySelector("#preview-html .preview-load-more button")).not.toBeNull();
  document.querySelector<HTMLButtonElement>(".preview-load-more button")!.click();
  await vi.waitFor(() => expect(document.querySelector(".chat-text strong")?.textContent).toBe("Fixed"));
  expect(fetchPreview).toHaveBeenLastCalledWith(key, { offsetTurn: 2, limit: 150 });
  expect(document.querySelector(".preview-load-more")).toBeNull();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j" }));
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("1");
  const group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);
  group.open = false;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }));
  const input = document.querySelector<HTMLInputElement>(".preview-find-input")!;
  input.value = "hidden progress";
  input.dispatchEvent(new Event("input"));
  await vi.waitFor(() => expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("hidden progress"));
  expect(group.open).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  const expand = Array.from(document.querySelectorAll<HTMLButtonElement>(".preview-win-actions button")).find((btn) => btn.textContent === "Expand all")!;
  expand.click();
  expect(group.open).toBe(true);
  expand.click();
  expect(group.open).toBe(false);
});
