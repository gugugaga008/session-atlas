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
>(({ className, sideOffset = 6, collisionPadding = 8, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "animate-pop-in z-[90] max-w-xs whitespace-pre-line rounded-[6px] border border-border bg-popover px-2 py-1.5 text-[11.5px] leading-snug text-popover-foreground shadow-[var(--shadow-popover)]",
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

export function Hint({
  label,
  children,
  side = "top",
  align = "center",
  sideOffset = 6,
  collisionPadding = 8,
  focusable = true,
}: {
  label?: React.ReactNode;
  children: React.ReactElement;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  collisionPadding?: number;
  /** Set false on auto-focused or clearly labelled inputs to avoid focus-triggered overlays. */
  focusable?: boolean;
}) {
  if (!label) return children;
  const trigger = focusable
    ? children
    : React.cloneElement(children, {
        onFocus: (event: React.FocusEvent<HTMLElement>) => {
          (children.props as { onFocus?: React.FocusEventHandler<HTMLElement> }).onFocus?.(event);
          event.preventDefault();
        },
      } as Partial<React.ComponentPropsWithoutRef<"div">>);
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
