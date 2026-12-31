import { Toaster as Sonner, toast, type ToasterProps } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { resolvedTheme } from "@/state";
import { useAppState } from "@/lib/store";

/** Pass signal to the task. Only the first terminal state can replace the loading toast. */
export function progressToast(message: string, cancelledMessage = t("taskCancelled")) {
  const controller = new AbortController();
  let settled = false;
  const id = toast.loading(message, {
    dismissible: false,
    closeButton: false,
    cancel: <Button size="sm" variant="secondary" onClick={cancel}>{t("cancel")}</Button>,
  });

  function finish(tone: "success" | "info" | "error", text: string) {
    if (settled) return;
    settled = true;
    toast[tone](text, { id, cancel: null, closeButton: true, dismissible: true });
  }

  function cancel() {
    if (settled) return;
    finish("info", cancelledMessage);
    controller.abort();
  }

  return {
    signal: controller.signal,
    cancel,
    success: (text: string) => finish("success", text),
    error: (text: string) => finish("error", text),
  };
}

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
