import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export const TOOLTIP_PROVIDER_PROPS = {
  delayDuration: 380,
  skipDelayDuration: 120,
  disableHoverableContent: true,
} as const;

export const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 8, collisionPadding = 12, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "mira-tooltip pointer-events-none z-[90] whitespace-pre-line rounded-[var(--radius)] border border-border bg-popover px-2 py-1.5 text-[length:var(--text-small)] leading-snug text-popover-foreground shadow-[var(--shadow-popover)]",
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

function repeatsButtonText(trigger: HTMLElement, label: React.ReactNode) {
  if (typeof label !== "string" || !trigger.matches('button, [role="button"]')) return false;
  if (trigger.textContent?.trim() !== label.trim()) return false;
  // A collapsed rail, an icon with a screen-reader label, or clipped text still needs help.
  return !trigger.querySelector(".sr-only, .hidden, .opacity-0, [hidden]") && trigger.scrollWidth <= trigger.clientWidth;
}

const TEXT_FIELD = 'input:not([type="checkbox"], [type="radio"], [type="button"]), textarea, [role="textbox"], [contenteditable="true"]';
const CONTROL_ROW = '[role="tablist"], [role="toolbar"], [data-toolbar-row]';
type HintSide = "top" | "right" | "bottom" | "left";

function placementFor(trigger: HTMLElement | null, side?: HintSide, sideOffset?: number) {
  const header = trigger?.closest("header");
  const below = header || trigger?.matches(TEXT_FIELD) || trigger?.closest(CONTROL_ROW);
  const preferred = side ?? (below ? "bottom" : "top");
  if (!trigger || !header || preferred !== "bottom" || sideOffset !== undefined) {
    return { side: preferred, sideOffset };
  }
  // Wrapped actions, subtitles and a following tab strip share the header's safe area.
  const next = header.nextElementSibling;
  const edge = next && (next.matches(CONTROL_ROW) || next.querySelector(CONTROL_ROW)) ? next : header;
  const clearance = Math.max(0, edge.getBoundingClientRect().bottom - trigger.getBoundingClientRect().bottom);
  return { side: preferred, sideOffset: clearance + 8 };
}

export function Hint({
  label,
  children,
  side,
  align = "center",
  sideOffset,
  collisionPadding,
  focusable = true,
}: {
  label?: React.ReactNode;
  children: React.ReactElement;
  side?: HintSide;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  collisionPadding?: number;
  /** Opt other triggers into the same hover-only behavior as text fields. */
  focusable?: boolean;
}) {
  const anchor = React.useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = React.useState<ReturnType<typeof placementFor> | null>(null);
  if (!label) return children;
  const child = children as React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  const trigger = child.props.title ? React.cloneElement(child, { title: undefined }) : child;

  return (
    <Tooltip
      open={placement !== null}
      onOpenChange={(open) => setPlacement(open ? placementFor(anchor.current, side, sideOffset) : null)}
    >
      <TooltipTrigger
        ref={anchor}
        asChild
        onFocus={(event) => {
          // Guard Radix before it opens, so autofocus cannot warm the entire group.
          if (event.target.matches(TEXT_FIELD)) {
            event.preventDefault();
            // Reuse Radix's group dismissal signal for a hover hint left above a newly focused field.
            document.dispatchEvent(new CustomEvent("tooltip.open"));
          } else if (!focusable || repeatsButtonText(event.currentTarget, label)) {
            event.preventDefault();
          }
        }}
        onPointerMove={(event) => {
          if (repeatsButtonText(event.currentTarget, label)) event.preventDefault();
        }}
      >
        {trigger}
      </TooltipTrigger>
      <TooltipContent {...placement} align={align} collisionPadding={collisionPadding}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
