// Generic anchored popover used by every compact toolbar pill. One popover is
// open at a time; Esc / outside pointer down / scroll / resize close it, and
// the panel flips above the anchor when it would overflow the viewport.
import { el } from "../../dom";

interface OpenPopover {
  panel: HTMLElement;
  anchor: HTMLElement;
  cleanup: () => void;
}

let current: OpenPopover | null = null;

export interface PopoverOptions {
  align?: "start" | "end";
  width?: number;
  className?: string;
}

export function closePopover(): void {
  if (!current) return;
  const { panel, cleanup } = current;
  current = null;
  cleanup();
  panel.remove();
}

export function isPopoverOpen(): boolean {
  return current !== null;
}

export function popoverAnchor(): HTMLElement | null {
  return current?.anchor ?? null;
}

function position(panel: HTMLElement, anchor: HTMLElement, align: "start" | "end"): void {
  const rect = anchor.getBoundingClientRect();
  panel.style.left = "0px";
  panel.style.top = "0px";
  const panelRect = panel.getBoundingClientRect();
  let left = align === "end" ? rect.right - panelRect.width : rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - panelRect.width - 8));
  let top = rect.bottom + 6;
  if (top + panelRect.height > window.innerHeight - 8) {
    const above = rect.top - panelRect.height - 6;
    top = above >= 8 ? above : Math.max(8, window.innerHeight - panelRect.height - 8);
  }
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

/**
 * Toggles a popover for `anchor`. Returns true when a panel is now open.
 * Clicking the same anchor again closes it.
 */
export function togglePopover(
  anchor: HTMLElement,
  build: (close: () => void) => HTMLElement,
  options: PopoverOptions = {},
): boolean {
  const alreadyOpen = current?.anchor === anchor;
  closePopover();
  if (alreadyOpen) return false;

  const panel = el("div", `popover-panel${options.className ? ` ${options.className}` : ""}`);
  panel.setAttribute("role", "dialog");
  if (options.width) panel.style.minWidth = `${options.width}px`;
  const close = (): void => closePopover();
  panel.append(build(close));
  document.body.append(panel);
  position(panel, anchor, options.align ?? "start");
  anchor.setAttribute("aria-expanded", "true");

  const onPointer = (event: PointerEvent): void => {
    const target = event.target as Node | null;
    if (!target) return;
    if (panel.contains(target) || anchor.contains(target)) return;
    closePopover();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePopover();
      anchor.focus();
    }
  };
  const onResize = (): void => closePopover();
  const onScroll = (event: Event): void => {
    // Capture-phase scroll events also fire for scrolling *inside* a long
    // dropdown list. Only close when the page/viewport behind it scrolls.
    const target = event.target as Node | null;
    if (target && panel.contains(target)) return;
    closePopover();
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });

  current = {
    panel,
    anchor,
    cleanup: () => {
      anchor.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    },
  };
  return true;
}
