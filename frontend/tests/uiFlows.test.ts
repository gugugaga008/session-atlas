import { JSDOM } from "jsdom";
import { beforeAll, expect, it, vi } from "vitest";
import { APP_VERSION } from "../src/version";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(), emitTo: vi.fn() }));

beforeAll(() => {
  const { window } = new JSDOM("<div class='shell'></div><div id='toast-stack'></div>", { url: "http://localhost/" });
  window.matchMedia = () => ({ matches: false });
  for (const key of ["window", "document", "navigator", "localStorage", "DOMParser", "Event", "CustomEvent", "HTMLElement", "HTMLButtonElement"]) {
    vi.stubGlobal(key, window[key]);
  }
});

it("keeps polling during a scan and replays queued changes over the last confirmed preferences", async () => {
  const { perform, updateSettings } = await import("../src/api");
  const { state } = await import("../src/state");
  const data = { archive_root: "backup", device_id: "local", preferences: { ...state.prefs, theme: "light" }, sources: [] };
  let endScan!: () => void;
  let rejectTheme!: () => void;
  const writes: string[] = [];
  invoke.mockImplementation(async (command, args) => {
    if (args.action === "collect") return new Promise((resolve) => { endScan = () => resolve({ ...data }); });
    if (command === "update_settings") {
      writes.push(Object.keys(args.settings)[0]);
      if (args.settings.theme) return new Promise((_, reject) => { rejectTheme = () => reject(new Error("save failed")); });
      return { ...data, preferences: { ...data.preferences, ...args.settings } };
    }
    return { ...data };
  });
  await perform("status");
  const scan = perform("collect", true);
  const first = updateSettings({ theme: "dark" });
  const second = updateSettings({ language: "en" });
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(document.documentElement.lang).toBe("en");
  expect(await perform("status")).not.toBeNull();
  expect(state.pending.has("collect")).toBe(true);
  expect(state.prefs.theme).toBe("dark");
  expect(writes).toEqual(["theme"]);
  rejectTheme();
  await Promise.all([first, second]);
  endScan();
  await scan;
  expect(writes).toEqual(["theme", "language"]);
  expect(state.prefs).toMatchObject({ language: "en", theme: "light" });
  expect(document.querySelector(".toast.is-error")?.textContent).toContain("save failed");
  expect(state.pending.size).toBe(0);
});

it("shows only one introduction, confirms archive changes and records dismissal", async () => {
  const { openNews, startIntro } = await import("../src/views/intro");
  const { openOnboarding } = await import("../src/views/onboarding");
  const { state } = await import("../src/state");
  const next = () => document.querySelector<HTMLButtonElement>(".intro-foot .btn-primary")!.click();
  const data = { archive_root: "original", device_id: "local", preferences: state.prefs, sources: [] };
  state.data = data;
  invoke.mockClear().mockImplementation(async (command) => command === "choose_directory" ? { path: "new/SessionAtlasArchive" } : { ...data });
  startIntro(APP_VERSION, openOnboarding);
  openNews();
  expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
  expect(localStorage.getItem("sessionatlas.lastSeenVersion")).toBe(APP_VERSION);
  next();
  await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>(".intro-foot .btn-primary")?.disabled).toBe(false));
  next();
  document.querySelector<HTMLButtonElement>(".welcome-dir button")!.click();
  await vi.waitFor(() => expect(document.querySelector(".welcome-dir code")?.textContent).toBe("new/SessionAtlasArchive"));
  expect(invoke.mock.calls.some(([cmd]) => cmd === "set_directory")).toBe(false);
  next();
  await vi.waitFor(() => expect(document.querySelector(".welcome-ready")).not.toBeNull());
  expect(invoke).toHaveBeenCalledWith("set_directory", { directory: "new/SessionAtlasArchive" });
  next();
  startIntro(APP_VERSION, openOnboarding);
  expect(document.querySelector("[role=dialog]")).toBeNull();
  localStorage.setItem("sessionatlas.lastSeenVersion", "0.1.0");
  startIntro(undefined, openOnboarding);
  expect(document.querySelectorAll(".news-card")).toHaveLength(3);
  expect(localStorage.getItem("sessionatlas.lastSeenVersion")).toBe("0.1.0");
  next();
  expect(localStorage.getItem("sessionatlas.lastSeenVersion")).toBe(APP_VERSION);
});

it("renders all offline brands with independent gradient ids", async () => {
  const { createSvgFromRaw, providerMarks, brandLogoIcon } = await import("../src/agents");
  const host = document.createElement("div");
  for (let copy = 0; copy < 2; copy++) {
    host.append(brandLogoIcon());
    for (const { raw } of providerMarks) host.append(createSvgFromRaw(raw, 20)!);
  }
  const logos = [...host.querySelectorAll<HTMLImageElement>("img.brand-logo-img")];
  expect(logos).toHaveLength(2);
  for (const logo of logos) {
    const src = logo.getAttribute("src") ?? "";
    expect(src.length).toBeGreaterThan(0);
    expect(src.startsWith("http://") || src.startsWith("https://")).toBe(false);
  }
  expect(host.querySelectorAll("svg")).toHaveLength(providerMarks.length * 2);
  const ids = [...host.querySelectorAll("[id]")].map((node) => node.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(host.querySelector("script,foreignObject,image")).toBeNull();
});
