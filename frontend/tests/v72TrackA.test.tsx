// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Copy, Trash2 } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Badge } from "@/components/ui/badge";
import { Button, StatefulButton } from "@/components/ui/button";
import { DirectionAwareSurface, GlowingCard, SpotlightCard } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { language, setLanguage } from "@/i18n";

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
