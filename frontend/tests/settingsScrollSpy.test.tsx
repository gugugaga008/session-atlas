// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiConfigGet } from "../src/aiApi";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { SettingsPage } from "../src/pages/SettingsPage";

vi.mock("../src/aiApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/aiApi")>(),
  aiConfigGet: vi.fn(async () => ({})),
}));

beforeEach(() => setLanguage("en"));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderPage() {
  render(
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <SettingsPage />
    </TooltipProvider>,
  );
  return screen.getByRole("navigation", { name: "Settings sections" });
}

async function renderSettings() {
  const nav = renderPage();
  await within(nav).findByRole("button", { name: "AI Privacy & Redaction" });
  const search = screen.getByRole("searchbox");
  const container = search.closest<HTMLElement>(".overflow-y-auto")!;
  const sections = () => Array.from(container.querySelectorAll<HTMLElement>("[data-settings-section]"));

  // jsdom has no layout. Model a scrollport below the page header, 400px cards
  // and a final card too short to reach the 72px scroll margin.
  const top = 96;
  Object.defineProperties(container, {
    clientHeight: { value: 600 },
    scrollHeight: { get: () => Math.max(600, (sections().length - 1) * 400 + 240) },
  });
  vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 960, 600));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = sections().indexOf(this);
    return new DOMRect(0, top + 72 + index * 400 - container.scrollTop, 700, 388);
  });

  function scrollTo(position: number) {
    container.scrollTop = position;
    fireEvent.scroll(container);
  }

  return { container, nav, search, scrollTo };
}

function expectCurrent(name: string) {
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  expect(nav.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
  expect(within(nav).getByRole("button", { name }).getAttribute("aria-current")).toBe("true");
}

it("tracks section starts under the sticky search bar and selects a short last section at the bottom", async () => {
  const { container, scrollTo } = await renderSettings();
  expectCurrent("Appearance & Language");
  scrollTo(390);
  expectCurrent("Appearance & Language");
  scrollTo(400);
  expectCurrent("Preview & Reading");
  scrollTo(1250);
  expectCurrent("AI Privacy & Redaction");
  const bottom = container.scrollHeight - container.clientHeight;
  scrollTo(bottom - 12);
  expectCurrent("Version & Updates");
  scrollTo(bottom - 0.5);
  expectCurrent("Logs & Diagnostics");
  scrollTo(0);
  expectCurrent("Appearance & Language");
});

it("holds the clicked destination through intermediate scroll events and resumes on arrival", async () => {
  const { nav, scrollTo } = await renderSettings();
  const target = document.getElementById("sec-ai-privacy")!;
  const scrollIntoView = vi.spyOn(target, "scrollIntoView");
  fireEvent.click(within(nav).getByRole("button", { name: "AI Privacy & Redaction" }));
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  expectCurrent("AI Privacy & Redaction");
  scrollTo(410);
  expectCurrent("AI Privacy & Redaction");
  scrollTo(810);
  expectCurrent("AI Privacy & Redaction");
  scrollTo(1200);
  scrollTo(820);
  expectCurrent("AI Models & Routing");
});

it("releases an interrupted navigation on scrollend or idle timeout", async () => {
  const { container, nav, scrollTo } = await renderSettings();
  const last = within(nav).getByRole("button", { name: "Logs & Diagnostics" });
  fireEvent.click(last);
  scrollTo(425);
  expectCurrent("Logs & Diagnostics");
  fireEvent(container, new Event("scrollend"));
  expectCurrent("Preview & Reading");
  vi.useFakeTimers();
  fireEvent.click(last);
  scrollTo(850);
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expectCurrent("AI Models & Routing");
});

it("only offers mounted AI cards when configuration is unavailable and honors reduced motion", async () => {
  vi.mocked(aiConfigGet).mockResolvedValueOnce(null);
  const nav = renderPage();
  await screen.findByText("AI configuration is unavailable.");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "redaction" } });
  expectCurrent("AI Models & Routing");
  expect(within(nav).queryByRole("button", { name: "AI Privacy & Redaction" })).toBeNull();
  const section = document.getElementById("sec-ai-models")!;
  const scrollIntoView = vi.spyOn(section, "scrollIntoView");
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
  fireEvent.click(within(nav).getByRole("button", { name: "AI Models & Routing" }));
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "instant", block: "start" });
});

it("cancels a pending jump on search and tracks only the remaining sections", async () => {
  const { container, nav, search, scrollTo } = await renderSettings();
  fireEvent.click(within(nav).getByRole("button", { name: "Logs & Diagnostics" }));
  fireEvent.change(search, { target: { value: "version" } });
  expectCurrent("Version Snapshots");
  scrollTo(container.scrollHeight - container.clientHeight);
  expectCurrent("Version & Updates");
  fireEvent.change(search, { target: { value: "nothing-matches-this" } });
  expect(screen.queryByRole("navigation")).toBeNull();
  scrollTo(0);
  fireEvent.change(search, { target: { value: "contrast" } });
  expectCurrent("Appearance & Language");
  fireEvent.keyDown(search, { key: "Escape" });
  scrollTo(810);
  expectCurrent("AI Models & Routing");
});
