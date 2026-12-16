import { Toaster as Sonner, type ToasterProps } from "sonner";
import { resolvedTheme } from "@/state";
import { useAppState } from "@/lib/store";

export function Toaster(props: ToasterProps) {
  useAppState();
  return (
    <Sonner
      theme={resolvedTheme()}
      position="bottom-right"
      closeButton
      duration={3600}
      toastOptions={{
        classNames: {
          toast:
            "!rounded-[var(--radius-lg)] !border !border-border !bg-popover !text-popover-foreground !shadow-[var(--shadow-popover)]",
          description: "!text-muted-foreground",
          actionButton: "!bg-primary !text-primary-foreground",
          cancelButton: "!bg-secondary !text-secondary-foreground",
          error: "!border-destructive !text-destructive",
          success: "!border-success !text-success",
          warning: "!border-warning !text-warning",
        },
      }}
      {...props}
    />
  );
}
