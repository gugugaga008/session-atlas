import * as React from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("text-[length:var(--text-small)] font-medium leading-none text-foreground", className)}
      {...props}
    />
  );
}
