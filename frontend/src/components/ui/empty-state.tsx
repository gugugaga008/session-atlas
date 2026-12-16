import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  hint,
  icon,
  action,
  className,
}: {
  title: string;
  hint?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-40 flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border-strong bg-surface px-6 py-8 text-center",
        className,
      )}
    >
      <span className="flex size-9 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
        {icon ?? <Inbox className="size-4" strokeWidth={1.75} />}
      </span>
      <div className="font-medium text-foreground">{title}</div>
      {hint ? <p className="max-w-md text-[length:var(--text-small)] leading-relaxed text-muted-foreground">{hint}</p> : null}
      {action}
    </div>
  );
}
