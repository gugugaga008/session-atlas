// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SessionPreview } from "../src/types";
import { setLanguage } from "../src/i18n";
import { defaultPreferences, STORAGE_KEYS, hydrateCachedPreferences } from "../src/state";
import { fetchPreview, getPendingPreview } from "../src/api";
import PreviewWindowApp from "../src/PreviewWindowApp";

const key = { device_id: "local", source_id: "codex", relative_path: "session.jsonl" };
const testMocks = vi.hoisted(() => ({
  onPreferences: null as ((prefs: import("../src/types").Preferences) => void) | null,
  setTheme: vi.fn(async () => undefined),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  inDesktop: () => true,
  fetchPreview: vi.fn(),
  getPendingPreview: vi.fn(async () => ({
    device_id: "local",
    source_id: "codex",
    relative_path: "session.jsonl",
    title: "Session",
    keys: [],
    total: 1,
    source: "sessions",
  })),
  onPreviewLoad: vi.fn(() => Promise.resolve(() => undefined)),
  onPreviewPreferences: vi.fn(async (callback: (prefs: import("../src/types").Preferences) => void) => {
    testMocks.onPreferences = callback;
    return () => undefined;
  }),
  onPreviewContextUpdated: vi.fn(() => Promise.resolve(() => undefined)),
  emitPreviewActiveChanged: vi.fn(),
  emitPreviewRequestMore: vi.fn(),
  emitPreviewClosed: vi.fn(),
  sendPreviewContext: vi.fn(),
  perform: vi.fn(async () => null),
}));

vi.mock("@tauri-apps/api/window", () => ({
  LogicalSize: class {
    constructor(public width: number, public height: number) {}
  },
  getCurrentWindow: () => ({
    setSize: vi.fn(async () => undefined),
    setTitle: vi.fn(async () => undefined),
    setTheme: testMocks.setTheme,
    innerSize: vi.fn(async () => ({ width: 1080, height: 820 })),
  }),
}));

beforeEach(() => {
  vi.mocked(fetchPreview).mockReset();
  vi.mocked(getPendingPreview).mockClear();
  testMocks.onPreferences = null;
  testMocks.setTheme.mockClear();
  localStorage.clear();
  localStorage.setItem(
    STORAGE_KEYS.prefsCache,
    JSON.stringify({ theme: "light", density: "comfortable", language: "en" }),
  );
  hydrateCachedPreferences();
  setLanguage("en");
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

it("standalone window keeps pagination, hidden-content find, turn navigation and expand-all working", async () => {
  const first: SessionPreview = {
    ...key,
    agent: "codex",
    device_label: "Local",
    local: true,
    path: "session.jsonl",
    size: 100,
    mtime_ns: 0,
    format: "jsonl",
    truncated: false,
    total_turns: 3,
    has_more: true,
    offset_turn: 0,
    turns: [
      { turn_index: 0, role: "user", text: "Fix it" },
      { turn_index: 1, role: "assistant", text: "hidden progress" },
    ],
  };
  const second: SessionPreview = {
    ...first,
    offset_turn: 2,
    has_more: false,
    turns: [{ turn_index: 2, role: "assistant", text: "**Fixed**" }],
  };
  vi.mocked(fetchPreview)
    .mockResolvedValueOnce({ status: "applied", preview: first })
    .mockResolvedValueOnce({ status: "applied", preview: second });

  render(createElement(PreviewWindowApp));
  await waitFor(() => expect(document.querySelector(".preview-load-more button")).not.toBeNull());
  expect(document.querySelector("header")?.textContent).toContain("Loaded 2 / 3 messages");
  expect(screen.getByRole("tab", { name: "Reading view" })).not.toBeNull();
  expect(screen.getByRole("tab", { name: "Structured view" })).not.toBeNull();
  expect(screen.getByRole("tab", { name: "Markdown" })).not.toBeNull();
  expect(screen.getByRole("tab", { name: "Original file" })).not.toBeNull();
  expect(screen.getByRole("tab", { name: "Metadata" })).not.toBeNull();
  expect(document.querySelector(".preview-shortcuts-hint")).not.toBeNull();
  fireEvent.click(document.querySelector<HTMLButtonElement>(".preview-load-more button")!);

  await waitFor(() => expect(document.querySelector(".chat-text strong")?.textContent).toBe("Fixed"));
  expect(fetchPreview).toHaveBeenLastCalledWith(key, { offsetTurn: 2, limit: 150 });
  expect(document.querySelector(".preview-load-more")).toBeNull();

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  expect(document.querySelector<HTMLElement>(".is-target-turn")?.dataset.turnIndex).toBe("1");
  let group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);
  group.open = false;

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLInputElement>(".preview-find-input");
    expect(found).not.toBeNull();
    return found!;
  });
  expect(document.querySelector(".preview-shortcuts-hint")).toBeNull();
  fireEvent.change(input, { target: { value: "hidden progress" } });
  await waitFor(() =>
    expect(document.querySelector("mark.preview-find-mark")?.textContent).toBe("hidden progress"),
  );
  group = document.querySelector<HTMLDetailsElement>(".exec-group")!;
  expect(group.open).toBe(true);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => expect(document.querySelector(".preview-find-input")).toBeNull());
  expect(document.querySelector(".preview-shortcuts-hint")).not.toBeNull();

  const expand = screen.getByRole("button", { name: "Expand all" });
  fireEvent.click(expand);
  await waitFor(() => expect(document.querySelector<HTMLDetailsElement>(".exec-group")?.open).toBe(true));
  const collapse = screen.getByRole("button", { name: "Collapse all" });
  fireEvent.click(collapse);
  await waitFor(() => expect(document.querySelector<HTMLDetailsElement>(".exec-group")?.open).toBe(false));

  await waitFor(() => expect(testMocks.onPreferences).toBeTypeOf("function"));
  const prefs = { ...defaultPreferences(), theme: "dark", language: "en" };
  act(() => testMocks.onPreferences?.({ ...prefs, contrast: "high" }));
  expect(document.documentElement.dataset.contrast).toBe("high");
  expect(testMocks.setTheme).toHaveBeenLastCalledWith("dark");

  testMocks.setTheme.mockClear();
  act(() => testMocks.onPreferences?.(prefs));
  expect(document.documentElement.dataset.contrast).toBe("default");
  expect(testMocks.setTheme).toHaveBeenCalledWith("dark");
});

it("standalone window hides the prompt TOC outside conversation views and restores it on return", async () => {
  const preview: SessionPreview = {
    ...key,
    agent: "codex",
    device_label: "Local",
    local: true,
    path: "session.jsonl",
    size: 100,
    mtime_ns: 0,
    format: "jsonl",
    truncated: false,
    total_turns: 2,
    system_prompt: "Follow **the project rules**.",
    turns: [
      { turn_index: 0, role: "user", text: "Open the outline" },
      { turn_index: 1, role: "assistant", text: "Outline ready" },
    ],
  };
  vi.mocked(fetchPreview).mockResolvedValueOnce({ status: "applied", preview });

  render(createElement(PreviewWindowApp));
  await waitFor(() => expect(document.querySelector(".chat-text")?.textContent).toBe("Outline ready"));
  expect(document.querySelector(".system-prompt-block")).toBeNull();
  expect(document.querySelector(".preview-meta-badges")?.textContent).toContain("This device");
  expect(screen.queryByText(/Read-only preview window/i)).toBeNull();

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
  await waitFor(() => expect(document.querySelector(".preview-toc-host")).not.toBeNull());
  const tocButton = screen.getByRole("button", { name: "Prompts" });
  expect(tocButton.getAttribute("aria-pressed")).toBe("true");

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Metadata" }));
  await waitFor(() => expect(document.querySelector(".preview-toc-host")).toBeNull());
  const systemPrompt = await screen.findByText("System prompt");
  const details = systemPrompt.closest("details")!;
  expect(details.open).toBe(false);
  fireEvent.click(systemPrompt);
  await waitFor(() => expect(details.querySelector("strong")?.textContent).toBe("the project rules"));
  expect(details.open).toBe(true);
  expect(tocButton.getAttribute("aria-pressed")).toBe("false");
  expect(tocButton.hasAttribute("disabled")).toBe(true);

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Structured view" }));
  await waitFor(() => expect(document.querySelector(".preview-toc-host")).not.toBeNull());
  expect(screen.getByText("System prompt").closest("details")?.open).toBe(false);
  expect(tocButton.getAttribute("aria-pressed")).toBe("true");
  expect(tocButton.hasAttribute("disabled")).toBe(false);
});
