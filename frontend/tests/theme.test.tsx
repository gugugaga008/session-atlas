// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { broadcastPreferences, onPreviewPreferences, perform, updateSettings } from "../src/api";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { SettingsPage } from "../src/pages/SettingsPage";
import {
  applyPreferences,
  defaultPreferences,
  hydrateCachedPreferences,
  onPreferencesApplied,
  state,
  STORAGE_KEYS,
} from "../src/state";
import type { Preferences } from "../src/types";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  emitTo: vi.fn(),
  listen: vi.fn(),
  setTheme: vi.fn(async () => undefined),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: native.emitTo, listen: native.listen }));
vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  readLogs: async () => undefined,
  fetchTemplates: async () => undefined,
  getAutostart: async () => null,
}));
vi.mock("../src/aiApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/aiApi")>(),
  aiConfigGet: async () => null,
  lanWebStatus: async () => null,
  mcpInfo: async () => null,
  metaVersionsList: async () => null,
}));

function status(language = "en") {
  const preferences = { ...defaultPreferences(), language, theme: "light" };
  delete preferences.contrast;
  return { archive_root: "backup", device_id: "local", sources: [], preferences };
}

beforeEach(() => {
  localStorage.clear();
  state.data = null;
  state.prefs = defaultPreferences();
  vi.clearAllMocks();
  native.invoke.mockImplementation(async () => status());
  onPreferencesApplied(broadcastPreferences);
});

afterEach(() => vi.restoreAllMocks());

it("hydrates contrast before paint and clears stale values for legacy or invalid caches", () => {
  applyPreferences({ ...defaultPreferences(), theme: "dark", contrast: "high", density: "compact" });
  state.prefs = defaultPreferences();
  delete document.documentElement.dataset.contrast;
  native.setTheme.mockClear();
  hydrateCachedPreferences();
  expect(state.prefs.contrast).toBe("high");
  expect(document.documentElement.dataset).toMatchObject({ theme: "dark", density: "compact", contrast: "high" });
  expect(native.setTheme).toHaveBeenCalledWith("dark");

  for (const contrast of [undefined, "invalid"]) {
    localStorage.setItem(STORAGE_KEYS.prefsCache, JSON.stringify({ theme: "light", contrast }));
    hydrateCachedPreferences();
    expect(document.documentElement.dataset.contrast).toBe("default");
    expect(state.prefs.contrast).toBe("default");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  }
});

it("resyncs the native theme on system changes, explicit selection and retry", () => {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const match = vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
  applyPreferences(defaultPreferences());
  expect(document.documentElement.dataset.theme).toBe("dark");
  native.setTheme.mockRejectedValueOnce(new Error("window not ready"));
  applyPreferences({ ...state.prefs, theme: "dark" });
  applyPreferences(state.prefs);
  applyPreferences({ ...state.prefs, theme: "system" });
  match.mockReturnValue({ ...media, matches: false });
  applyPreferences(state.prefs);
  expect(native.setTheme.mock.calls).toEqual([["dark"], ["dark"], ["dark"], ["dark"], ["light"]]);
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(document.documentElement.classList.contains("dark")).toBe(false);
});

it.each([
  ["en", "Contrast", "Default", "High"],
  ["zh", "对比度", "默认", "增强"],
])("switches, broadcasts and persists contrast in Settings (%s)", async (locale, label, normal, high) => {
  const data = status(locale);
  data.preferences.contrast = "default";
  native.invoke.mockImplementation(async (command, args) => {
    if (command === "update_settings") Object.assign(data.preferences, args.settings);
    return structuredClone(data);
  });
  await perform("status");
  native.emitTo.mockClear();
  const user = userEvent.setup();
  render(
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <SettingsPage />
    </TooltipProvider>,
  );
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: label } });
  const group = within(screen.getByRole("group", { name: label }));
  const defaultButton = group.getByRole("button", { name: normal, pressed: true });
  const highButton = group.getByRole("button", { name: high, pressed: false });
  await user.click(highButton);
  expect(native.invoke).toHaveBeenCalledWith("update_settings", { settings: { contrast: "high" } });
  expect(document.documentElement.dataset.contrast).toBe("high");
  expect(highButton.getAttribute("aria-pressed")).toBe("true");
  expect(native.emitTo).toHaveBeenCalledWith(
    "session-preview", "preview:prefs", expect.objectContaining({ contrast: "high" }),
  );
  const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.prefsCache)!);
  expect(cached).toMatchObject({ contrast: "high", language: locale });
  defaultButton.focus();
  await user.keyboard("{Enter}");
  expect(native.invoke).toHaveBeenCalledWith("update_settings", { settings: { contrast: "default" } });
  expect(document.documentElement.dataset.contrast).toBe("default");
  expect(defaultButton.getAttribute("aria-pressed")).toBe("true");
});

it("keeps contrast across in-flight writes, rollback and legacy status polls without contrast", async () => {
  await perform("status");
  native.invoke.mockRejectedValueOnce(new Error("save failed"));
  const failed = updateSettings({ theme: "dark" });
  await updateSettings({ contrast: "high" });
  expect(await failed).toBe(false);
  expect(state.prefs).toMatchObject({ theme: "light", contrast: "high" });
  await updateSettings({ language: "en" });
  await perform("status");
  expect(state.data?.preferences.contrast).toBe("high");
  hydrateCachedPreferences();
  expect(document.documentElement.dataset.contrast).toBe("high");
});

it("honors desktop contrast confirmations and rolls back a rejected change in both windows", async () => {
  const data = status();
  data.preferences.contrast = "default";
  native.invoke.mockResolvedValueOnce(data);
  await perform("status");
  const saved = status();
  saved.preferences.contrast = "high";
  native.invoke.mockResolvedValueOnce(saved);
  expect(await updateSettings({ language: "en" })).toBe(true);
  expect(state.prefs.contrast).toBe("high");
  native.invoke.mockRejectedValueOnce(new Error("save failed"));
  const failed = updateSettings({ contrast: "default" });
  expect(document.documentElement.dataset.contrast).toBe("default");
  expect(await failed).toBe(false);
  expect(state.data?.preferences.contrast).toBe("high");
  expect(native.emitTo).toHaveBeenLastCalledWith(
    "session-preview", "preview:prefs", expect.objectContaining({ contrast: "high" }),
  );
  hydrateCachedPreferences();
  expect(document.documentElement.dataset.contrast).toBe("high");
});

it("restores the confirmed contrast when local storage rejects a write", async () => {
  await perform("status");
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("storage full");
  });
  expect(await updateSettings({ contrast: "high" })).toBe(false);
  expect(state.prefs.contrast).toBe("default");
  expect(document.documentElement.dataset.contrast).toBe("default");
});

it("keeps a preview broadcast newer than the startup status response", async () => {
  await onPreviewPreferences(applyPreferences);
  const [name, receive] = native.listen.mock.calls[0];
  expect(name).toBe("preview:prefs");
  const startup = perform("status");
  const payload: Preferences = { ...defaultPreferences(), theme: "dark", contrast: "high" };
  receive({ payload });
  await startup;
  expect(state.data?.preferences).toMatchObject(payload);
  expect(document.documentElement.dataset).toMatchObject({ theme: "dark", contrast: "high" });
  expect(native.setTheme).toHaveBeenLastCalledWith("dark");
});
