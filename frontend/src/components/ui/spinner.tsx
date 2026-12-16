import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} aria-busy="true">
      <LoaderCircle className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </span>
  );
}
