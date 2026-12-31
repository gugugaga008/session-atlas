// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Copy, Trash2 } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/api";
import { AppShell } from "@/components/layout/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button, StatefulButton } from "@/components/ui/button";
import { DirectionAwareSurface, GlowingCard, SpotlightCard } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "@/components/ui/tooltip";
import { language, setLanguage, t } from "@/i18n";
import { modKeyLabel } from "@/platform";
import { defaultPreferences, notifyState, SIDEBAR_COLLAPSE_KEY, state } from "@/state";
import type { Source } from "@/types";
import { APP_VERSION } from "@/version";

const styles = readFileSync(resolve(import.meta.dirname, "../src/styles/globals.css"), "utf8");
const originalLanguage = language();
const root = document.documentElement;

beforeEach(() => setLanguage("en"));
afterEach(() => {
  setLanguage(originalLanguage);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// jsdom exposes custom properties but leaves var() references for the caller to resolve.
function tokenValue(css: CSSStyleDeclaration, token: string): string {
  const value = css.getPropertyValue(token).trim();
  const alias = value.match(/^var\((--[\w-]+)\)$/);
  return alias ? tokenValue(css, alias[1]) : value;
}

function luminance(hex: string) {
  expect(hex).toMatch(/^#[\da-f]{6}$/i);
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

describe("Mira tokens", () => {
  const sheet = document.createElement("style");
  beforeEach(() => {
    sheet.textContent = styles.slice(styles.indexOf(":root {"));
    document.head.append(sheet);
  });
  afterEach(() => sheet.remove());

  it.each([
    ["light", "default"], ["light", "high"], ["dark", "default"], ["dark", "high"],
  ])("keeps normal and hovered CTAs legible in %s / %s", (theme, contrast) => {
    root.classList.toggle("dark", theme === "dark");
    root.dataset.contrast = contrast;
    const css = getComputedStyle(root);
    const color = (name: string) => tokenValue(css, name);
    function check(foreground: string, background: string) {
      const a = luminance(color(foreground));
      const b = luminance(color(background));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      expect(ratio, foreground + " on " + background).toBeGreaterThanOrEqual(4.5);
    }
    if (theme === "dark" && contrast === "default") {
      expect(["--canvas", "--surface", "--surface-2", "--surface-3", "--sidebar"].map(color))
        .toEqual(["#29292f", "#303037", "#373740", "#42424d", "#232329"]);
    }
    for (const variant of ["primary", "brand"]) {
      for (const suffix of ["", "-hover"]) {
        const fill = "--" + variant + suffix;
        check("--" + variant + "-foreground", fill);
        check(fill, "--canvas");
      }
    }
    check("--brand-soft-foreground", "--brand-soft");
    check("--muted-foreground", "--secondary");
    expect(color("--on-brand")).toBe(color("--brand-foreground"));
  });

  it.each([
    ["comfortable", "13px", "12px", "20px"], ["compact", "12px", "11.5px", "18px"],
  ])("applies the %s font floor and scales badge metrics", (density, ui, small, badge) => {
    root.dataset.density = density;
    const css = getComputedStyle(root);
    expect(tokenValue(css, "--text-ui")).toBe(ui);
    expect(tokenValue(css, "--text-small")).toBe(small);
    expect(tokenValue(css, "--badge-h")).toBe(badge);
    render(<>
      <Button size="xs">Edit</Button>
      <Badge variant="brand">New</Badge>
      <Badge className="h-[18px] text-[9.5px]">Count</Badge>
      <span className="text-[10px]">Meta</span>
      <span className="text-[10.5px]">Date</span>
    </>);
    expect(screen.getByRole("button").className).toContain("var(--text-small)");
    for (const label of ["New", "Count", "Meta", "Date"]) {
      expect(getComputedStyle(screen.getByText(label)).fontSize).toBe("var(--text-small)");
    }
    const normal = getComputedStyle(screen.getByText("New"));
    expect(normal.height).toBe("var(--badge-h)");
    expect(normal.lineHeight).toContain("var(--badge-h)");
    expect(normal.getPropertyValue("--brand-foreground")).toBe("var(--brand-soft-foreground)");
    expect(getComputedStyle(screen.getByText("Count")).minHeight).toBe("var(--badge-h)");
  });
});

it("pairs filled buttons with the matching ink, including slotted actions", () => {
  render(<>
    <Button variant="default">Save</Button>
    <Button variant="brand" asChild><a href="#details">Details</a></Button>
  </>);
  expect(screen.getByRole("button").className).toContain("bg-primary text-primary-foreground hover:bg-primary-hover");
  const link = screen.getByRole("link");
  expect(link.className).toContain("bg-brand text-brand-foreground hover:bg-brand-hover");
  expect(link.className).not.toContain("text-white");
  expect(link.hasAttribute("type")).toBe(false);
});

it("keeps icon actions named and announces updates outside the button", async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  const action = (message: string) => (
    <Button size="iconSm" aria-label="Copy link" liveMessage={message} onClick={onClick}><Copy /></Button>
  );
  const view = render(action(""));
  const button = screen.getByRole("button", { name: "Copy link" });
  expect(button.classList.contains("mira-icon-button")).toBe(true);
  expect(button.className).toContain("var(--control-h-sm)");
  expect(styles).toMatch(/\.mira-icon-button::after\s*\{[^}]*width: max\(100%, 32px\);[^}]*height: max\(100%, 32px\)/);
  expect(styles).toContain(".mira-icon-button:active:not(:disabled)::before");
  await user.tab();
  await user.keyboard("{Enter}");
  expect(onClick).toHaveBeenCalledTimes(1);
  const live = screen.getByRole("status");
  view.rerender(action("Link copied"));
  expect(live.getAttribute("aria-live")).toBe("polite");
  expect(live.textContent).toBe("Link copied");
  expect(screen.getByRole("button", { name: "Copy link" })).toBe(button);
  setLanguage("zh");
  view.rerender(<><Button size="iconSm"><Copy /></Button><Button size="icon"><Trash2 /></Button></>);
  expect(screen.getByRole("button", { name: "复制" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("locks pending actions, announces success and restores the original label", async () => {
  vi.useFakeTimers();
  const operation = Promise.withResolvers<void>();
  const save = vi.fn(() => operation.promise);
  render(<StatefulButton onClick={save}>Save</StatefulButton>);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.querySelector(".animate-spin")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Working…");
  fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => operation.resolve());
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-busy")).toBe("false");
  expect(button.dataset.status).toBe("done");
  expect(button.querySelector(".lucide-check")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Done");
  act(() => vi.advanceTimersByTime(2000));
  expect(button.textContent).toBe("Save");
  expect(button.dataset.status).toBe("idle");
});

it("allows retry after rejections, synchronous throws and failed boolean results", async () => {
  setLanguage("zh");
  const save = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(() => { throw new Error("failed"); })
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<StatefulButton onClick={save}>保存</StatefulButton>);
  const button = screen.getByRole<HTMLButtonElement>("button");
  for (let attempt = 1; attempt <= 3; attempt++) {
    await act(async () => { fireEvent.click(button); });
    expect(save).toHaveBeenCalledTimes(attempt);
    expect(button.dataset.status).toBe("error");
    expect(button.disabled).toBe(false);
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.textContent).toBe("失败，重试");
  }
  await act(async () => { fireEvent.click(button); });
  expect(button.textContent).toBe("已完成");
});

it("respects controlled status, disabled and caller-supplied announcements", () => {
  const save = vi.fn();
  const view = render(<StatefulButton onClick={save} status="busy">Save</StatefulButton>);
  const button = screen.getByRole<HTMLButtonElement>("button");
  fireEvent.click(button);
  expect(save).not.toHaveBeenCalled();
  view.rerender(<StatefulButton onClick={save} status="error" disabled>Save</StatefulButton>);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe("Failed, retry");
  view.rerender(<StatefulButton status="done" liveMessage="Saved preferences">Save</StatefulButton>);
  expect(button.textContent).toBe("Done");
  expect(screen.getByRole("status").textContent).toBe("Saved preferences");
});

function mockBounds(element: HTMLElement) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 200, 100));
}

it("tracks local spotlight coordinates without intercepting card interactions", () => {
  const move = vi.fn();
  const leave = vi.fn();
  const click = vi.fn();
  render(
    <SpotlightCard className="custom" onPointerMove={move} onPointerLeave={leave} data-testid="card">
      <button onClick={click}>Open</button>
    </SpotlightCard>,
  );
  const card = screen.getByTestId("card");
  mockBounds(card);
  expect(card.className).toContain("custom");
  const child = screen.getByRole("button");
  fireEvent.pointerMove(child, { clientX: 42, clientY: 60 });
  expect(card.style.getPropertyValue("--spotlight-x")).toBe("32px");
  expect(card.style.getPropertyValue("--spotlight-y")).toBe("40px");
  expect(move).toHaveBeenCalledOnce();
  fireEvent.click(child);
  expect(click).toHaveBeenCalledOnce();
  fireEvent.pointerLeave(card);
  expect(card.style.getPropertyValue("--spotlight-x")).toBe("");
  expect(card.style.getPropertyValue("--spotlight-y")).toBe("");
  expect(leave).toHaveBeenCalledOnce();
});

it.each([
  [10, 70, "left", "270deg"], [210, 70, "right", "90deg"],
  [110, 20, "top", "0deg"], [110, 120, "bottom", "180deg"],
] as const)("aims the glow and starts the fill at (%i,%i) on the %s", (clientX, clientY, side, angle) => {
  const enter = vi.fn();
  render(<>
    <GlowingCard data-testid="glow" />
    <DirectionAwareSurface data-testid="fill" onPointerEnter={enter} />
  </>);
  const card = screen.getByTestId("glow");
  const fill = screen.getByTestId("fill");
  mockBounds(card);
  mockBounds(fill);
  fireEvent.pointerMove(card, { clientX, clientY });
  fireEvent.pointerEnter(fill, { clientX, clientY });
  expect(card.style.getPropertyValue("--glow-angle")).toBe(angle);
  expect(fill.dataset.entry).toBe(side);
  expect(enter).toHaveBeenCalledOnce();
  fireEvent.pointerLeave(card);
  fireEvent.pointerLeave(fill);
  expect(card.style.getPropertyValue("--glow-angle")).toBe("");
  expect(fill.dataset.entry).toBeUndefined();
});

it("respects reduced motion for pointer effects, sparks and modal transitions", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
  render(<>
    <GlowingCard data-testid="surface" />
    <SpotlightCard data-testid="surface" />
    <DirectionAwareSurface data-testid="surface" />
  </>);
  for (const surface of screen.getAllByTestId("surface")) {
    const measure = vi.spyOn(surface, "getBoundingClientRect");
    fireEvent.pointerEnter(surface, { clientX: 4, clientY: 3 });
    fireEvent.pointerMove(surface, { clientX: 4, clientY: 3 });
    expect(measure).not.toHaveBeenCalled();
    expect(surface.dataset.entry).toBeUndefined();
  }
  const reduced = styles.split("@media (prefers-reduced-motion: reduce)")[1];
  expect(reduced).toContain(".mira-icon-button::before");
  expect(reduced).toContain("animation: none");
});

it.each(["dialog", "left", "right"] as const)("supports keyboard dismissal and a distinct Radix exit animation for %s", async (kind) => {
  const user = userEvent.setup();
  setLanguage("zh");
  render(
    <TooltipProvider>
      {kind === "dialog" ? (
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogContent aria-describedby={undefined}><DialogTitle>Details</DialogTitle></DialogContent>
        </Dialog>
      ) : (
        <Sheet>
          <SheetTrigger>Open</SheetTrigger>
          <SheetContent side={kind} aria-describedby={undefined}><SheetTitle>Details</SheetTitle></SheetContent>
        </Sheet>
      )}
    </TooltipProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Open" });
  await user.click(trigger);
  const panel = screen.getByRole("dialog", { name: "Details" });
  const type = kind === "dialog" ? "dialog" : "sheet";
  expect(panel.classList.contains("mira-" + type)).toBe(true);
  expect(panel.dataset.state).toBe("open");
  if (type === "sheet") expect(panel.dataset.side).toBe(kind);
  expect(document.querySelector(".mira-overlay")).toBeTruthy();
  expect(screen.getByRole("button", { name: "关闭" }).className).toContain("mira-icon-button");
  const sheet = document.createElement("style");
  sheet.textContent = styles.slice(styles.indexOf(":root {"));
  document.head.append(sheet);
  try {
    for (const element of [panel, document.querySelector(".mira-overlay")!]) {
      const probe = element.cloneNode(false) as HTMLElement;
      document.body.append(probe);
      expect(getComputedStyle(probe).animation).toContain("-in");
      probe.dataset.state = "closed";
      const exit = getComputedStyle(probe).animation;
      expect(exit).toContain("-out");
      const duration = Number(exit.match(/(\d+)ms/)?.[1]);
      expect(duration).toBeGreaterThanOrEqual(180);
      expect(duration).toBeLessThanOrEqual(240);
      probe.remove();
    }
  } finally {
    sheet.remove();
  }
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole("dialog")).toBeNull();
});

describe("shell commands, activity and shortcut guide", () => {
  beforeEach(() => {
    state.data = null;
    state.view = "overview";
    state.sourceQuery = "";
    state.sourceFilter = "all";
    state.sessions.catalogLoaded = false;
    state.sessions.catalogTotal = 0;
    state.sessions.listLoading = false;
    state.stale = false;
    state.pending.clear();
    state.settings.checkingUpdate = false;
    state.prefs = { ...defaultPreferences(), language: "en" };
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, "1");
  });

  afterEach(() => {
    delete document.body.dataset.sidebar;
    localStorage.removeItem(SIDEBAR_COLLAPSE_KEY);
    state.pending.clear();
    state.settings.checkingUpdate = false;
    state.data = null;
    state.stale = false;
    vi.unstubAllGlobals();
  });

  function renderShell() {
    render(<TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <button>Return here</button>
      <AppShell />
    </TooltipProvider>);
    const opener = screen.getByRole("button", { name: "Return here" });
    opener.focus();
    return opener;
  }

  it("focuses search, shares one selected option across mouse and arrows and runs Enter", async () => {
    const user = userEvent.setup();
    const opener = renderShell();
    await user.keyboard("{Control>}k{/Control}");
    const panel = screen.getByRole("dialog", { name: t("quickCmd") });
    const input = within(panel).getByRole("combobox", { name: t("quickCmd") });
    expect(document.activeElement).toBe(input);
    expect(panel.className).toContain("mira-command");
    expect(styles).toContain("animation: mira-command-in 240ms");
    const options = within(panel).getAllByRole("option");
    const selected = () => within(panel).getByRole("option", { selected: true });
    fireEvent.pointerMove(options[2]);
    expect(selected()).toBe(options[2]);
    await user.keyboard("{ArrowDown}");
    expect(selected()).toBe(options[3]);
    fireEvent.pointerMove(options[2]);
    await user.keyboard("{ArrowUp}");
    expect(selected()).toBe(options[1]);
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(state.view).toBe("sources"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("restores the exact keyboard or sidebar launcher after Escape and backdrop dismissal", async () => {
    const user = userEvent.setup();
    const opener = renderShell();
    fireEvent.keyDown(window, { key: "K", metaKey: true });
    await user.keyboard("sources");
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("sources");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(opener));
    const launcher = screen.getByRole("button", { name: t("quickCmd") });
    await user.click(launcher);
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("");
    await user.click(document.querySelector<HTMLElement>(".mira-overlay")!);
    await waitFor(() => expect(document.activeElement).toBe(launcher));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(state.view).toBe("overview");
  });

  it("keeps candidate confirmation, navigation and cancellation inside the command input", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.keyboard("{Control>}k{/Control}");
    const input = screen.getByRole("combobox");
    await user.keyboard("sources");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    fireEvent.compositionStart(input);
    const selected = screen.getByRole("option", { selected: true });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByRole("option", { selected: true })).toBe(selected);
    expect(document.activeElement).toBe(input);
    fireEvent.compositionEnd(input);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(state.view).toBe("sources"));
  });

  it.each(["input", "textarea", "select", "contenteditable"])("leaves %s and its descendants in control of shortcuts", (kind) => {
    const opener = renderShell();
    const editor = document.createElement(kind === "contenteditable" ? "div" : kind);
    if (kind === "contenteditable") {
      editor.setAttribute("contenteditable", "true");
      editor.append(document.createElement("span"));
    }
    document.body.append(editor);
    editor.focus();
    expect(document.activeElement).toBe(editor);
    for (const target of [editor.firstElementChild ?? editor, window]) {
      expect(fireEvent.keyDown(target, { key: "k", ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(target, { key: "b", metaKey: true })).toBe(true);
      expect(fireEvent.keyDown(target, { key: "?", shiftKey: true })).toBe(true);
    }
    expect(document.body.dataset.sidebar).toBe("collapsed");
    expect(screen.queryByRole("dialog")).toBeNull();
    opener.focus();
    fireEvent.keyDown(opener, { key: "b", metaKey: true });
    expect(document.body.dataset.sidebar).toBe("expanded");
  });

  it("guards both native IME signals and the full composition interval even across focus changes", () => {
    const opener = renderShell();
    function checkGuard(flags: KeyboardEventInit) {
      expect(fireEvent.keyDown(window, { key: "b", ctrlKey: true, ...flags })).toBe(true);
      expect(fireEvent.keyDown(window, { key: "k", metaKey: true, ...flags })).toBe(true);
      expect(fireEvent.keyDown(window, { key: "?", ...flags })).toBe(true);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.body.dataset.sidebar).toBe("collapsed");
    }
    checkGuard({ isComposing: true });
    checkGuard({ keyCode: 229 });
    fireEvent.compositionStart(opener);
    opener.blur();
    checkGuard({});
    fireEvent.compositionEnd(opener);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("combobox")).toBe(document.activeElement);
  });

  it("shows only active work, keeps details in flow and resets the notch when tasks finish", async () => {
    const user = userEvent.setup();
    state.view = "sources";
    state.data = { archive_root: "archive", device_id: "local", preferences: state.prefs, sources: [] };
    renderShell();
    const main = screen.getByRole("main");
    const search = within(main).getByRole<HTMLInputElement>("textbox", { name: t("searchSources") });
    await user.type(search, "codex");
    expect(main.querySelector(".mira-notch")).toBeNull();
    act(() => {
      state.pending.add("collect");
      state.pending.add("discover");
      state.settings.checkingUpdate = true;
      state.data!.lan = {
        device_id: "local", running: true, completion: 42.5, state: "syncing",
        peers: [{ id: "peer", name: "Remote", connected: true, completion: 42.5, folders: 1, in_bytes: 0 }],
      };
      notifyState();
    });
    const toggle = within(main).getByRole("button", { name: /Scanning… \+3/, expanded: false });
    expect(toggle.closest(".mira-notch")).toBe(main.firstElementChild);
    expect(main.lastElementChild?.contains(search)).toBe(true);
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe("codex");
    const details = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(details.getAttribute("aria-hidden")).toBe("true");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(details.getAttribute("aria-hidden")).toBe("false");
    expect(within(details).getAllByRole("listitem")).toHaveLength(4);
    expect(details.textContent).toContain("Updating the session index");
    expect(details.textContent).toContain("Finding local agent sources");
    expect(details.textContent).toContain("Syncing 42%");
    expect(details.textContent).toContain("Online devices: 1");
    expect(details.textContent).toContain("Current version v" + APP_VERSION);
    act(() => {
      state.pending.clear();
      state.settings.checkingUpdate = false;
      state.data!.lan!.completion = 73;
      notifyState();
    });
    expect(toggle.textContent).toBe("Syncing 73%");
    expect(within(details).getAllByRole("listitem")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    act(() => {
      state.stale = true;
      notifyState();
    });
    expect(main.querySelector(".mira-notch")).toBeNull();
    act(() => {
      state.stale = false;
      state.data!.lan!.state = "idle";
      state.pending.add("status");
      notifyState();
    });
    expect(main.querySelector(".mira-notch")).toBeNull();
    act(() => {
      state.settings.checkingUpdate = true;
      notifyState();
    });
    expect(within(main).getByRole("button", { name: "Checking for updates…", expanded: false })).toBeTruthy();
    expect(styles).toContain("grid-template-rows: 0fr");
    expect(styles).toContain("grid-template-rows: 1fr");
  });

  it("previews all physical and clickable keycaps without running the shortcuts", async () => {
    const user = userEvent.setup();
    const opener = renderShell();
    fireEvent.keyDown(opener, { key: "?", shiftKey: true });
    const matrix = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    const cap = (key: string) => within(matrix).getByText(key, { selector: "kbd" }).closest("button")!;
    const keys = ["j", "k", "[", "]", "T", "?", modKeyLabel() + "K", modKeyLabel() + "B", "Esc"];
    for (const key of keys) {
      await user.click(cap(key));
      expect(cap(key).getAttribute("aria-pressed")).toBe("true");
    }
    await waitFor(() => expect(cap("Esc").getAttribute("aria-pressed")).toBe("false"));
    for (const key of keys.slice(0, -1)) {
      const event = key.length === 1 ? { key } : { key: key.at(-1)!, ctrlKey: true };
      fireEvent.keyDown(window, event);
      expect(cap(key).getAttribute("aria-pressed")).toBe("true");
      fireEvent.keyUp(window, event);
      expect(cap(key).getAttribute("aria-pressed")).toBe("false");
    }
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(cap(modKeyLabel() + "K").getAttribute("aria-pressed")).toBe("true");
    fireEvent.blur(window);
    expect(cap(modKeyLabel() + "K").getAttribute("aria-pressed")).toBe("false");
    fireEvent.compositionStart(matrix);
    fireEvent.keyDown(matrix, { key: "j" });
    fireEvent.keyDown(matrix, { key: "Escape" });
    expect(cap("j").getAttribute("aria-pressed")).toBe("false");
    fireEvent.compositionEnd(matrix);
    expect(document.body.dataset.sidebar).toBe("collapsed");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(state.view).toBe("overview");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  function source(id: string, overrides: Partial<Source> = {}): Source {
    return {
      id, path: "E:/agents/codex/" + id, agent: "codex", required: false,
      exists: true, enabled: true, files: 0, bytes: 0, ...overrides,
    };
  }

  function loadSources(...sources: Source[]) {
    state.view = "sources";
    state.data = {
      archive_root: "archive", device_id: "device-0a3fae5", device_label: "  Office laptop  ",
      preferences: state.prefs, sources,
      index: {
        local_files: 20, remote_files: 5, updated_at: "", bytes: 0, local_bytes: 0,
        remote_bytes: 0, recovered_bytes: 0, errors: [], sources: [],
      },
    };
  }

  it("keeps the last confirmed session count through invalidation, scan, refresh and a real zero", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("innerWidth", 1440);
    loadSources();
    state.sessions.catalogLoaded = true;
    state.sessions.catalogTotal = 17;
    renderShell();
    const button = screen.getByRole("button", { name: /Session Browser/ });
    const badge = button.querySelector('[aria-live="polite"]')!;
    expect(badge.textContent).toBe("17");
    const mutations: string[] = [];
    const observer = new MutationObserver(() => mutations.push(badge.textContent!));
    observer.observe(badge, { childList: true, subtree: true, characterData: true });
    act(() => {
      state.pending.add("collect");
      state.sessions.catalogLoaded = false;
      state.sessions.catalogTotal = 0;
      state.data!.index!.local_files = 0;
      notifyState();
    });
    expect(badge.textContent).toBe("17");
    act(() => {
      state.pending.clear();
      state.data!.index!.local_files = 26;
      notifyState();
    });
    await user.hover(button);
    const hint = await screen.findByRole("tooltip");
    expect(hint.textContent).toContain("17 browsable sessions");
    expect(hint.textContent).toContain("31 indexed files");
    act(() => {
      state.sessions.listLoading = true;
      state.sessions.catalogLoaded = true;
      state.sessions.catalogTotal = 21;
      notifyState();
    });
    expect(badge.textContent).toBe("17");
    expect(mutations).toEqual([]);
    await act(async () => {
      state.sessions.listLoading = false;
      notifyState();
    });
    expect(mutations).toEqual(["21"]);
    observer.disconnect();
    act(() => {
      state.sessions.catalogTotal = 0;
      notifyState();
    });
    expect(badge.textContent).toBe("0");
    act(() => {
      state.sessions.catalogLoaded = false;
      notifyState();
    });
    expect(badge.textContent).toBe("0");
  });

  it("retains the initial file fallback during discovery and labels the device without a raw ID", () => {
    loadSources();
    renderShell();
    const sidebar = screen.getByRole("complementary");
    const sessions = within(sidebar).getByRole("button", { name: /Session Browser/ });
    expect(sessions.textContent).toContain("25");
    expect(within(sidebar).getByText("Office laptop").textContent).toBe("Office laptop");
    act(() => {
      state.pending.add("discover");
      state.data!.index = undefined;
      state.data!.device_label = "  ";
      notifyState();
    });
    expect(sessions.textContent).toContain("25");
    expect(within(sidebar).getByText("This device")).toBeTruthy();
    expect(sidebar.textContent).not.toContain(state.data!.device_id);
  });

  it("tracks proximity on adjacent rows without shifting the rail and resets on leave or cancel", () => {
    vi.stubGlobal("innerWidth", 1440);
    renderShell();
    const nav = screen.getByRole("navigation");
    const rows = within(nav).getAllByRole("button");
    rows.forEach((row, i) => {
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 100 + i * 40, 216, 36));
    });
    const proximity = (i: number) => rows[i].style.getPropertyValue("--nav-proximity");
    fireEvent.pointerMove(rows[1], { clientY: 158 });
    expect(Number(proximity(1))).toBe(1);
    expect(Number(proximity(0))).toBeGreaterThan(0);
    expect(Number(proximity(0))).toBeLessThan(1);
    expect(Number(proximity(3))).toBe(0);
    expect(rows[0].getAttribute("aria-current")).toBe("page");
    expect(rows[1].querySelector(".sidebar-accent-line")).toBeTruthy();
    expect(styles).toContain("translateX(calc(var(--nav-proximity, 0) * 3px))");
    fireEvent.pointerMove(rows[2], { clientY: 198 });
    expect(Number(proximity(2))).toBe(1);
    fireEvent.pointerLeave(nav);
    expect(proximity(2)).toBe("");
    fireEvent.pointerMove(nav, { clientY: 158 });
    fireEvent.pointerCancel(nav);
    expect(proximity(1)).toBe("");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    vi.spyOn(window, "matchMedia").mockReturnValue({ ...media, matches: true });
    fireEvent.pointerMove(rows[1], { clientY: 158 });
    expect(proximity(1)).toBe("");
    expect(screen.getByRole("complementary").parentElement?.className).toContain("w-[60px]");
  });

  it.each(["0", "1"])("closes narrow navigation on Escape, backdrop and selection, retaining desktop preference %s", async (saved) => {
    const user = userEvent.setup();
    vi.stubGlobal("innerWidth", 880);
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, saved);
    renderShell();
    const sidebar = screen.getByRole("complementary");
    const trigger = within(sidebar).getByRole("button", { name: "Open navigation menu" });
    const drawer = () => screen.getByRole("dialog", { name: "Workspace" });
    async function checkClosed() {
      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe(saved);
    }
    await user.click(trigger);
    expect(drawer().dataset.side).toBe("left");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(sidebar.parentElement?.className).toContain("w-[60px]");
    await user.hover(within(drawer()).getByRole("button", { name: /Session Browser/ }));
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    await user.keyboard("{Escape}");
    await checkClosed();
    await user.keyboard("{Control>}b{/Control}");
    expect(within(drawer()).getByRole("navigation")).toBeTruthy();
    await user.click(document.querySelector<HTMLElement>(".mira-overlay")!);
    await checkClosed();
    await user.click(trigger);
    await user.click(within(drawer()).getByRole("button", { name: /Agent Sources/ }));
    expect(state.view).toBe("sources");
    await checkClosed();
    await user.keyboard("{Meta>}b{/Meta}");
    expect(drawer()).toBeTruthy();
    vi.stubGlobal("innerWidth", 1440);
    fireEvent.resize(window);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sidebar.dataset.collapsed).toBe(String(saved === "1"));
    expect(sidebar.dataset.expanded).toBe(String(saved === "0"));
    expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe(saved);
  });

  it("offers one open and copy action per source, keeps the switch visible and announces clipboard results", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(api, "openPath").mockResolvedValue(undefined);
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("clipboard unavailable"));
    const local = source("sessions", { files: 2, bytes: 1024 });
    const missing = source("missing", { exists: false });
    loadSources(local, missing);
    renderShell();
    const page = within(screen.getByRole("main"));
    expect(page.getAllByRole("button", { name: /^Open ·/ })).toHaveLength(2);
    expect(page.getAllByRole("button", { name: /^Copy ·/ })).toHaveLength(2);
    const openLocal = page.getByRole("button", { name: /Open · Codex · sessions/ });
    const row = openLocal.closest<HTMLElement>(".source-row")!;
    const copy = within(row).getByRole("button", { name: /Copy/ });
    const feedback = within(row).getByRole("status");
    expect(feedback.getAttribute("aria-live")).toBe("polite");
    expect(within(row).getByRole("switch").closest(".source-actions")).toBeNull();
    expect(styles).toContain(".source-row:not(:hover, :focus-within)");
    expect(styles).toContain("@media (any-pointer: coarse)");
    await user.hover(row);
    await user.click(openLocal);
    expect(open).toHaveBeenCalledWith(local.path, false);
    await user.unhover(row);
    openLocal.focus();
    await user.tab();
    expect(document.activeElement).toBe(copy);
    await user.keyboard("{Enter}");
    expect(write).toHaveBeenCalledWith(local.path);
    expect(feedback.textContent).toContain(t("copied"));
    expect(page.getByRole<HTMLButtonElement>("button", { name: /Open · Codex · missing/ }).disabled).toBe(true);
    const copyMissing = page.getByRole("button", { name: /Copy · Codex · missing/ });
    await user.click(copyMissing);
    expect(write).toHaveBeenLastCalledWith(missing.path);
    const error = within(copyMissing.closest<HTMLElement>(".source-row")!).getByRole("status");
    expect(error.textContent).toContain(t("copyFailed"));
    expect(error.textContent).not.toContain(t("copied"));
  });

  it.each(["en", "zh"] as const)("distinguishes empty folders and future backup policy from missing or errored folders (%s)", (lang) => {
    setLanguage(lang);
    loadSources(source("new"), source("paused", { enabled: false }), source("missing", { exists: false }),
      source("error", { error: "Access denied" }), source("populated", { files: 3, bytes: 300 }));
    renderShell();
    const page = within(screen.getByRole("main"));
    const toggle = (id: string) => page.getByRole("switch", { name: new RegExp("Codex · " + id) });
    const policy = (id: string) => document.getElementById(toggle(id).getAttribute("aria-describedby")!)!;
    expect(policy("new").textContent).toContain(lang === "zh" ? "当前 0 条会话" : "0 sessions now");
    expect(policy("new").textContent).toContain(lang === "zh" ? "新会话自动互备已开启" : "Auto-backup on for new sessions");
    expect(policy("paused").textContent).toContain(lang === "zh" ? "自动互备已关闭" : "Auto-backup off for new sessions");
    expect(toggle("new").getAttribute("aria-checked")).toBe("true");
    expect(toggle("paused").getAttribute("aria-checked")).toBe("false");
    for (const id of ["missing", "error", "populated"]) {
      expect(toggle(id).hasAttribute("aria-describedby")).toBe(false);
    }
    expect(page.queryByText(t("statusReady"))).toBeNull();
  });
});
