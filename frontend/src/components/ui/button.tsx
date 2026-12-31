import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, CircleAlert, Copy, Trash2 } from "lucide-react";
import { language } from "@/i18n";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius)] border border-transparent text-[length:var(--text-ui)] font-medium transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        brand: "bg-brand text-brand-foreground hover:bg-brand-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive-hover",
        outline: "border-border-strong bg-surface text-foreground hover:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-surface-3",
        ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
        link: "h-auto px-0 text-brand underline-offset-4 hover:underline",
      },
      size: {
        default: "h-[var(--control-h)] px-[var(--control-px)]",
        sm: "h-[var(--control-h-sm)] px-2.5 text-[length:var(--text-small)] [&_svg]:size-3",
        xs: "h-6 rounded-[5px] px-2 text-[length:var(--text-small)] [&_svg]:size-3",
        icon: "mira-icon-button relative size-[var(--control-h)] p-0",
        iconSm: "mira-icon-button relative size-[var(--control-h-sm)] p-0 [&_svg]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  liveMessage?: string;
}

// Existing copy and delete actions expose only a hover Hint (an accessible description).
function iconLabel(children: React.ReactNode) {
  if (!React.isValidElement(children)) return;
  if (children.type === Copy) return language() === "zh" ? "复制" : "Copy";
  if (children.type === Trash2) return language() === "zh" ? "删除" : "Delete";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = "button", liveMessage, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const icon = size === "icon" || size === "iconSm";
    return (
      <>
        <Comp
          ref={ref}
          type={asChild ? undefined : type}
          aria-label={icon ? iconLabel(props.children) : undefined}
          className={cn(buttonVariants({ variant, size, className }))}
          {...props}
        />
        {liveMessage !== undefined && (
          <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {liveMessage}
          </span>
        )}
      </>
    );
  },
);
Button.displayName = "Button";

export type ButtonStatus = "idle" | "busy" | "done" | "error";

export interface StatefulButtonProps extends Omit<ButtonProps, "asChild" | "onClick"> {
  /** A supplied status controls the result. Pending clicks stay locked until settlement. */
  status?: ButtonStatus;
  /** Returning false or rejecting keeps the action available for retry. */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;
}

export const StatefulButton = React.forwardRef<HTMLButtonElement, StatefulButtonProps>(
  ({ status, onClick, disabled, children, liveMessage, size, className, ...props }, ref) => {
    const [localStatus, setLocalStatus] = React.useState<ButtonStatus>("idle");
    const pending = React.useRef(false);
    const current = localStatus === "busy" ? "busy" : status ?? localStatus;
    const busy = current === "busy";
    const icon = size === "icon" || size === "iconSm";
    const message = {
      idle: "",
      busy: language() === "zh" ? "处理中…" : "Working…",
      done: language() === "zh" ? "已完成" : "Done",
      error: language() === "zh" ? "失败，重试" : "Failed, retry",
    }[current];

    React.useEffect(() => {
      if (status !== undefined || localStatus !== "done") return;
      const timer = window.setTimeout(() => setLocalStatus("idle"), 2000);
      return () => window.clearTimeout(timer);
    }, [status, localStatus]);

    async function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (!onClick || disabled || busy || pending.current) return;
      pending.current = true;
      setLocalStatus("busy");
      try {
        const result = await onClick(event);
        setLocalStatus(result === false ? "error" : "done");
      } catch {
        setLocalStatus("error");
      } finally {
        pending.current = false;
      }
    }

    return (
      <Button
        ref={ref}
        size={size}
        className={cn(busy && "disabled:opacity-100", className)}
        aria-label={icon ? iconLabel(children) : undefined}
        {...props}
        data-status={current}
        aria-busy={busy}
        disabled={disabled || busy}
        liveMessage={liveMessage ?? message}
        onClick={handleClick}
      >
        {current === "idle" ? children : (
          <>
            {busy && <Spinner />}
            {current === "done" && <Check aria-hidden="true" />}
            {current === "error" && <CircleAlert aria-hidden="true" />}
            <span className={icon ? "sr-only" : undefined}>{message}</span>
          </>
        )}
      </Button>
    );
  },
);
StatefulButton.displayName = "StatefulButton";

export { buttonVariants };
