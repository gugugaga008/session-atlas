import { useEffect, useId, useState, type CSSProperties } from "react";
import { Toaster as Sonner, toast, useSonner, type ToasterProps } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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

// Sonner owns the timeout and swipe gestures. Its expanded/swiping attributes
// pause the visual clock with the same stack-wide hover and drag semantics.
const countdownStyles = `
  @keyframes atlas-toast-countdown { to { transform: scaleX(0); } }
  @media (prefers-reduced-motion: no-preference) {
    .atlas-toasts [data-sonner-toast]:not([data-type="loading"]):not([data-removed="true"]) [data-content]::after {
      content: "";
      position: absolute;
      inset: auto 7px 0;
      height: 2px;
      border-radius: 1px;
      background: currentColor;
      opacity: .65;
      transform-origin: left;
      animation: atlas-toast-countdown var(--toast-duration) linear forwards;
      animation-play-state: var(--toast-play, running);
    }
    .atlas-toasts [data-swiping="true"],
    .atlas-toasts:not(.atlas-expanded) [data-expanded="true"],
    .atlas-toasts.atlas-expanded:hover [data-sonner-toast] { --toast-play: paused; }
  }
`;

export function Toaster({ duration = 3600, toastOptions, className, ...props }: ToasterProps) {
  useAppState();
  const scope = `atlas-stack-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { toasts } = useSonner();
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const lifetime = toastOptions?.duration ?? duration;
  const overrides = toasts.filter((item) => item.toasterId === props.id).map((item, index) => {
    if (!item.duration || item.duration === lifetime) return "";
    const value = Number.isFinite(item.duration) ? `${item.duration}ms` : "0ms";
    return `.${scope} [data-index="${index}"] { --toast-duration: ${value}; }`;
  });
  return (
    <>
      <style>{countdownStyles + overrides.join("")}</style>
      <Sonner
        theme={resolvedTheme()}
        position="bottom-right"
        closeButton
        swipeDirections={["left", "right", "bottom"]}
        duration={duration}
        className={cn("atlas-toasts", scope, props.expand && "atlas-expanded", className)}
        {...props}
        style={{
          "--toast-duration": Number.isFinite(lifetime) ? `${lifetime}ms` : "0ms",
          "--toast-play": hidden ? "paused" : "running",
          ...props.style,
        } as CSSProperties}
        toastOptions={{
          closeButtonAriaLabel: t("exportClose"),
          ...toastOptions,
          classNames: {
            toast:
              "!rounded-[var(--radius-lg)] !border !border-border !bg-popover !text-popover-foreground !shadow-[var(--shadow-popover)]",
            description: "!text-muted-foreground",
            actionButton: "!bg-primary !text-primary-foreground",
            cancelButton: "!bg-secondary !text-secondary-foreground",
            error: "!border-destructive !text-destructive",
            success: "!border-success !text-success",
            warning: "!border-warning !text-warning",
            ...toastOptions?.classNames,
          },
        }}
      />
    </>
  );
}
