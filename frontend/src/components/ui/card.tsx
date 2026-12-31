import * as React from "react";
import { layoutPixels } from "@/dom";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius-lg)] border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(24,24,27,0.03)]",
        className,
      )}
      {...props}
    />
  );
}

type SurfaceProps = React.HTMLAttributes<HTMLDivElement>;

function trackPointer(event: React.PointerEvent<HTMLDivElement>) {
  return event.pointerType !== "touch" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SpotlightCard({
  edge = false, className, onPointerMove, onPointerLeave, ...props
}: SurfaceProps & { edge?: boolean }) {
  const prefix = edge ? "--glow" : "--spotlight";
  return (
    <Card
      {...props}
      className={cn("relative isolate", edge ? "mira-glow mira-glow-edge" : "mira-spotlight", className)}
      onPointerMove={(event) => {
        if (trackPointer(event)) {
          const { style } = event.currentTarget;
          const rect = event.currentTarget.getBoundingClientRect();
          style.setProperty(`${prefix}-x`, `${layoutPixels(event.clientX - rect.left)}px`);
          style.setProperty(`${prefix}-y`, `${layoutPixels(event.clientY - rect.top)}px`);
        }
        onPointerMove?.(event);
      }}
      onPointerLeave={(event) => {
        event.currentTarget.style.removeProperty(`${prefix}-x`);
        event.currentTarget.style.removeProperty(`${prefix}-y`);
        onPointerLeave?.(event);
      }}
    />
  );
}

export function GlowingCard({ className, onPointerMove, onPointerLeave, ...props }: SurfaceProps) {
  return (
    <Card
      {...props}
      className={cn("mira-glow relative isolate", className)}
      onPointerMove={(event) => {
        if (trackPointer(event)) {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left - rect.width / 2;
          const y = event.clientY - rect.top - rect.height / 2;
          // Conic gradients start at twelve o'clock, atan2 starts at three.
          const angle = Math.atan2(y, x) * 180 / Math.PI + 90;
          event.currentTarget.style.setProperty("--glow-angle", `${angle}deg`);
        }
        onPointerMove?.(event);
      }}
      onPointerLeave={(event) => {
        event.currentTarget.style.removeProperty("--glow-angle");
        onPointerLeave?.(event);
      }}
    />
  );
}

export function DirectionAwareSurface({ className, onPointerEnter, onPointerLeave, ...props }: SurfaceProps) {
  return (
    <div
      {...props}
      className={cn("mira-directional relative isolate", className)}
      onPointerEnter={(event) => {
        if (trackPointer(event)) {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - rect.left) / rect.width - 0.5;
          const y = (event.clientY - rect.top) / rect.height - 0.5;
          event.currentTarget.dataset.entry = Math.abs(x) > Math.abs(y)
            ? (x < 0 ? "left" : "right")
            : (y < 0 ? "top" : "bottom");
        }
        onPointerEnter?.(event);
      }}
      onPointerLeave={(event) => {
        delete event.currentTarget.dataset.entry;
        onPointerLeave?.(event);
      }}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex items-start justify-between gap-3 p-[var(--card-pad)] pb-3", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[length:var(--text-ui)] font-semibold tracking-tight", className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("mt-0.5 text-[length:var(--text-small)] leading-relaxed text-muted-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-[var(--card-pad)] pb-[var(--card-pad)]", className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 border-t border-border px-[var(--card-pad)] py-2.5", className)} {...props} />;
}
