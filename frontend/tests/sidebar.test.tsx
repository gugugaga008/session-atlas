// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { broadcastPreferences } from "../src/api";
import { AppShell } from "../src/components/layout/AppShell";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { applyPreferences, defaultPreferences, SIDEBAR_COLLAPSE_KEY, state } from "../src/state";

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  inDesktop: () => false,
  broadcastPreferences: vi.fn(),
}));

beforeEach(() => {
  vi.stubGlobal("innerWidth", 1440);
  localStorage.clear();
  state.data = null;
  state.view = "overview";
  state.prefs = { ...defaultPreferences(), language: "en" };
  setLanguage("en");
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.body.dataset.sidebar;
});

function renderShell(collapsed = true) {
  localStorage.setItem(SIDEBAR_COLLAPSE_KEY, collapsed ? "1" : "0");
  render(
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <AppShell />
    </TooltipProvider>,
  );
  return screen.getByRole("complementary");
}

it("floats over the main view without widening the rail on hover or after a pointer click", async () => {
  const user = userEvent.setup();
  const sidebar = renderShell();
  const spacer = sidebar.parentElement!;
  const main = screen.getByRole("main");
  expect(spacer.nextElementSibling).toBe(main);
  expect(spacer.classList.contains("w-[60px]")).toBe(true);
  expect(sidebar.classList.contains("w-[60px]")).toBe(true);
  expect(sidebar.querySelector(".brand-logo-img")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Pin sidebar" })).toBeNull();

  await user.hover(sidebar);
  expect(sidebar.classList.contains("absolute")).toBe(true);
  expect(sidebar.classList.contains("w-[236px]")).toBe(true);
  expect(sidebar.className).toContain("shadow-[var(--shadow-panel)]");
  expect(spacer.classList.contains("w-[60px]")).toBe(true);
  expect(document.body.dataset.sidebar).toBe("collapsed");
  const nav = within(sidebar).getByRole("navigation");
  await user.click(within(nav).getByRole("button", { name: "Overview" }));
  await user.unhover(sidebar);
  expect(sidebar.dataset.expanded).toBe("false");
  expect(sidebar.classList.contains("w-[60px]")).toBe(true);
  expect(spacer.nextElementSibling).toBe(main);
  expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("1");
});

it("pins the overlay in the layout, then unpins it and collapses on mouse leave", async () => {
  const user = userEvent.setup();
  const sidebar = renderShell();
  await user.hover(sidebar);
  const pin = screen.getByRole("button", { name: "Pin sidebar", pressed: false });
  expect(pin.getAttribute("aria-expanded")).toBe("true");
  await user.click(pin);
  await user.unhover(sidebar);
  expect(sidebar.dataset.expanded).toBe("true");
  expect(sidebar.classList.contains("absolute")).toBe(false);
  expect(sidebar.parentElement?.classList.contains("w-[236px]")).toBe(true);
  expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("0");
  await user.click(screen.getByRole("button", { name: "Unpin sidebar", pressed: true }));
  expect(sidebar.parentElement?.classList.contains("w-[60px]")).toBe(true);
  await user.unhover(sidebar);
  expect(sidebar.dataset.expanded).toBe("false");
  expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("1");
});

it("expands on keyboard entry and lets Tab reach the pin and return to the rail", async () => {
  const user = userEvent.setup();
  const sidebar = renderShell();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "What's new" }));
  expect(sidebar.dataset.expanded).toBe("true");
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pin sidebar" }));
  await user.keyboard("{Enter}");
  expect(sidebar.dataset.collapsed).toBe("false");
  await user.keyboard("{Enter}");
  await user.tab({ shift: true });
  await user.tab({ shift: true });
  expect(sidebar.dataset.expanded).toBe("false");
});

it("toggles with Ctrl/Cmd+B and keeps the desktop pin across narrow-window overrides", () => {
  const sidebar = renderShell(false);
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(sidebar.dataset.expanded).toBe("false");
  fireEvent.keyDown(window, { key: "b", ctrlKey: true, repeat: true });
  expect(sidebar.dataset.expanded).toBe("false");
  fireEvent.keyDown(window, { key: "B", metaKey: true });
  expect(sidebar.dataset.collapsed).toBe("false");
  vi.stubGlobal("innerWidth", 920);
  fireEvent.resize(window);
  expect(sidebar.dataset.collapsed).toBe("true");
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(sidebar.dataset.collapsed).toBe("false");
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("0");
  vi.stubGlobal("innerWidth", 1440);
  fireEvent.resize(window);
  expect(sidebar.dataset.collapsed).toBe("false");
});

it("forwards contrast changes from AppShell to the preview window", () => {
  renderShell();
  act(() => {
    applyPreferences({ ...state.prefs, contrast: "high" });
  });
  expect(broadcastPreferences).toHaveBeenCalledWith(expect.objectContaining({ contrast: "high" }));
});
