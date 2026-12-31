// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_IDS, providerMarks } from "../src/agents";
import { applyPreferences, defaultPreferences, state } from "../src/state";
import { setLanguage } from "../src/i18n";
import { perform, updateSettings } from "../src/api";
import { startupFlow } from "../src/changelog";
import { AgentBrandMark, BrandLogo, ProviderMark } from "../src/components/brand";
import { OnboardingDialog, ONBOARDING_KEY } from "../src/components/layout/OnboardingDialog";
import {
  LAST_SEEN_VERSION_KEY,
  WhatsNewDialog,
} from "../src/components/layout/WhatsNewDialog";
import type { ArchiveData } from "../src/types";
import { APP_VERSION } from "../src/version";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { CardsPage } from "../src/pages/CardsPage";

const invoke = vi.hoisted(() => vi.fn());
const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  message: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: toastMocks, Toaster: () => null }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
  emitTo: vi.fn(async () => undefined),
}));

function archive(overrides: Partial<ArchiveData> = {}): ArchiveData {
  return {
    archive_root: "backup",
    created_version: APP_VERSION,
    device_id: "local",
    device_label: "Local",
    preferences: { ...defaultPreferences(), theme: "light", language: "zh" },
    sources: [],
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  for (const mock of Object.values(toastMocks)) mock.mockReset();
  state.data = null;
  state.pending.clear();
  state.connectionError = null;
  state.stale = false;
  setLanguage("en");
  applyPreferences({ ...defaultPreferences(), theme: "light", language: "en" });
});

describe("concurrent preference and scan flows", () => {
  it("keeps polling during a scan and replays queued changes over the last confirmed preferences", async () => {
    const base = archive({
      archive_root: "backup",
      preferences: { ...defaultPreferences(), theme: "light", language: "zh" },
    });
    let endScan: (() => void) | undefined;
    let rejectTheme: (() => void) | undefined;
    let collectCalls = 0;
    const writes: string[] = [];

    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "backend" && args?.action === "collect") {
        collectCalls += 1;
        if (collectCalls === 1) {
          return new Promise<ArchiveData>((resolve) => {
            endScan = () => resolve({ ...base, preferences: { ...base.preferences } });
          });
        }
        return { ...base, preferences: { ...base.preferences } };
      }
      if (command === "backend") {
        return { ...base, preferences: { ...base.preferences } };
      }
      if (command === "update_settings") {
        const settings = args?.settings as Record<string, unknown>;
        writes.push(Object.keys(settings)[0]);
        if (settings.theme) {
          return new Promise<ArchiveData>((_resolve, reject) => {
            rejectTheme = () => reject(new Error("save failed"));
          });
        }
        return { ...base, preferences: { ...base.preferences, ...settings } };
      }
      return { ...base, preferences: { ...base.preferences } };
    });

    await perform("status");
    const scan = perform("collect", true);
    const first = updateSettings({ theme: "dark" });
    const second = updateSettings({ language: "en" });

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.lang).toBe("en");

    const polled = await perform("status");
    expect(polled).not.toBeNull();
    expect(state.pending.has("collect")).toBe(true);
    expect(state.prefs.theme).toBe("dark");
    await waitFor(() => expect(writes).toEqual(["theme"]));

    await waitFor(() => expect(rejectTheme).toBeTypeOf("function"));
    rejectTheme?.();
    await Promise.all([first, second]);

    expect(writes).toEqual(["theme", "language"]);
    expect(state.prefs).toMatchObject({ language: "en", theme: "light" });
    expect(toastMocks.error).toHaveBeenCalledWith(expect.stringContaining("save failed"));
    expect(toastMocks.success).not.toHaveBeenCalled();

    await waitFor(() => expect(endScan).toBeTypeOf("function"));
    endScan?.();
    await scan;
    expect(state.pending.size).toBe(0);

    await perform("collect");
    expect(toastMocks.success).toHaveBeenCalledTimes(1);
  });
});

describe("startup dialogs", () => {
  it("selects one mutually exclusive startup flow", () => {
    expect(startupFlow(null, APP_VERSION, APP_VERSION, false)).toEqual({
      kind: "welcome",
      previous: null,
    });
    expect(startupFlow("0.5.5", APP_VERSION, APP_VERSION, true)).toEqual({
      kind: "news",
      previous: "0.5.5",
    });
    expect(startupFlow(APP_VERSION, APP_VERSION, APP_VERSION, true)).toEqual({
      kind: "none",
      previous: null,
    });
  });

  it("walks through onboarding and applies a picked archive only after confirmation", async () => {
    const original = archive({
      archive_root: "original",
      preferences: { ...defaultPreferences(), theme: "light", language: "en" },
    });
    let current = original;
    const source = {
      id: "claude",
      agent: "claude",
      path: "C:/Users/demo/.claude/projects",
      required: false,
      enabled: true,
      exists: true,
      files: 2,
      bytes: 128,
    };
    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "backend" && args?.action === "discover") {
        current = { ...current, sources: [source] };
        return current;
      }
      if (command === "backend") return current;
      if (command === "choose_directory") {
        return { path: "new/SessionAtlasArchive", normalized: true };
      }
      if (command === "set_directory") {
        current = { ...current, archive_root: String(args?.directory ?? "") };
        return current;
      }
      return current;
    });
    state.data = original;
    const onClose = vi.fn();
    render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(OnboardingDialog, { open: true, onClose }),
      ),
    );

    expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
    expect(screen.getByText("Welcome to SessionAtlas")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));

    expect(await screen.findByText("Claude Code")).not.toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Next$/i }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));

    expect(screen.getByText("Final archive path")).not.toBeNull();
    expect(screen.getByText("What the archive stores")).not.toBeNull();
    expect(screen.getByText("Original folders stay untouched")).not.toBeNull();
    expect(screen.getByText("latest/")).not.toBeNull();
    expect(screen.getByText("recovered/")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Change folder/i }));
    expect(await screen.findByText("new/SessionAtlasArchive")).not.toBeNull();
    expect(invoke.mock.calls.some(([command]) => command === "set_directory")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Confirm change/i }));
    await waitFor(() => expect(screen.getByText("You're ready")).not.toBeNull());
    expect(invoke).toHaveBeenCalledWith("set_directory", {
      directory: "new/SessionAtlasArchive",
    });
    expect(state.data?.archive_root).toBe("new/SessionAtlasArchive");

    fireEvent.click(screen.getByRole("button", { name: /Open SessionAtlas/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ONBOARDING_KEY)).toBe("1");
  });

  it("lets users skip onboarding and records the dismissal", () => {
    state.data = archive({
      archive_root: "original",
      preferences: { ...defaultPreferences(), theme: "light", language: "en" },
    });
    const onClose = vi.fn();
    render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(OnboardingDialog, { open: true, onClose }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Skip setup/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ONBOARDING_KEY)).toBe("1");
    expect(invoke.mock.calls.some(([command]) => command === "set_directory")).toBe(false);
  });

  it("renders the What's New bento and records the seen version on close", () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, "0.1.0");
    const onClose = vi.fn();
    render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(WhatsNewDialog, {
          open: true,
          previous: "0.5.6",
          onClose,
        }),
      ),
    );

    expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
    expect(document.querySelectorAll(".news-card")).toHaveLength(3);
    expect(screen.queryByText(/bundled offline/i)).toBeNull();
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe("0.1.0");

    const buttons = screen.getAllByRole("button", { name: /Got it/i });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(APP_VERSION);
  });
});

it.each([
  ["zh", "偏好与经验卡片"],
  ["en", "Preference & Experience Cards"],
] as const)("shows Beta only beside the Cards page title (%s)", (locale, name) => {
  setLanguage(locale);
  state.cards = { items: [], loaded: true, loading: false };
  render(createElement(TooltipProvider, TOOLTIP_PROVIDER_PROPS, createElement(CardsPage)));
  const title = screen.getByRole("heading", { level: 1, name });
  expect(title.nextElementSibling).toBe(screen.getByText("Beta"));
  expect(title.closest("header")?.querySelector("p")).toBeNull();
});

describe("offline brand assets", () => {
  it("renders all offline brands with scoped gradient ids and no remote assets", async () => {
    cleanup();
    render(
      createElement(
        "div",
        null,
        createElement(BrandLogo, { size: 34 }),
        createElement(BrandLogo, { size: 28 }),
        ...providerMarks.flatMap((mark) => [
          createElement(ProviderMark, {
            key: `first-${mark.id}`,
            value: `builtin:${mark.id}`,
            size: 20,
          }),
          createElement(ProviderMark, {
            key: `second-${mark.id}`,
            value: `builtin:${mark.id}`,
            size: 20,
          }),
        ]),
        ...AGENT_IDS.flatMap((agent) => [
          createElement(AgentBrandMark, { key: `a-${agent}`, agent, size: 20 }),
          createElement(AgentBrandMark, { key: `b-${agent}`, agent, size: 28 }),
        ]),
      ),
    );

    const expectedSvgCount = providerMarks.length * 2 + AGENT_IDS.length * 2;
    await waitFor(() =>
      expect(document.querySelectorAll("svg")).toHaveLength(expectedSvgCount),
    );

    const logos = Array.from(document.querySelectorAll<HTMLImageElement>("img.brand-logo-img"));
    expect(logos).toHaveLength(2);
    for (const logo of logos) {
      const src = logo.getAttribute("src") ?? "";
      expect(src.length).toBeGreaterThan(0);
      expect(/^(?:https?:)?\/\//.test(src)).toBe(false);
    }

    for (const image of Array.from(document.querySelectorAll<HTMLImageElement>("img"))) {
      const src = image.getAttribute("src") ?? "";
      expect(/^(?:https?:)?\/\//.test(src)).toBe(false);
    }

    const ids = Array.from(document.querySelectorAll("[id]"), (node) => node.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(document.querySelector("script,foreignObject,image")).toBeNull();
  });
});
