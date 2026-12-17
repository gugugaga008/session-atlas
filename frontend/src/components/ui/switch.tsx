import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SwitchProps extends React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root> {
  busy?: boolean;
  mixed?: boolean;
}

export const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, SwitchProps>(
  ({ className, busy = false, mixed = false, disabled, ...props }, ref) => (
    <SwitchPrimitive.Root
      ref={ref}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...props}
      checked={mixed ? false : props.checked}
      data-mixed={mixed ? "true" : undefined}
      className={cn(
        "peer inline-flex h-[18px] w-8 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-border-strong p-0.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-55 aria-checked:bg-brand data-[state=checked]:bg-brand data-[mixed=true]:bg-brand/50",
        className,
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none relative flex size-3.5 items-center justify-center rounded-full bg-white shadow-sm transition-transform",
          mixed
            ? "translate-x-[7px]"
            : "data-[state=checked]:translate-x-3.5 data-[state=unchecked]:translate-x-0 aria-checked:translate-x-3.5",
        )}
      >
        {mixed ? <span aria-hidden="true" className="size-1.5 rounded-full bg-brand" /> : null}
        {busy ? <LoaderCircle className="absolute size-3 animate-spin text-brand" strokeWidth={1.75} /> : null}
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  ),
);
Switch.displayName = SwitchPrimitive.Root.displayName;
