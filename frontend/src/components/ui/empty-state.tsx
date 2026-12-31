import type { ReactNode } from "react";
import { AlertTriangle, Inbox, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  variant = "empty",
  illustration,
  title,
  hint,
  icon,
  action,
  className,
}: {
  variant?: "empty" | "filtered" | "error";
  illustration?: ReactNode;
  title: string;
  hint?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const Icon = variant === "error" ? AlertTriangle : variant === "filtered" ? SearchX : Inbox;
  return (
    <div
      data-empty-state={variant}
      role={variant === "error" ? "alert" : undefined}
      className={cn(
        "group/empty flex min-h-40 flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border-strong bg-surface px-6 py-8 text-center",
        className,
      )}
    >
      {illustration ?? (
        <span className={cn("flex size-9 items-center justify-center rounded-full",
          variant === "error" ? "bg-destructive-soft text-destructive" : "bg-surface-2 text-muted-foreground",
        )}>
          {icon ?? <Icon className="size-4" strokeWidth={1.75} />}
        </span>
      )}
      <div className="font-medium text-foreground">{title}</div>
      {hint ? <p className="max-w-md text-[length:var(--text-small)] leading-relaxed text-muted-foreground">{hint}</p> : null}
      {action}
    </div>
  );
}
