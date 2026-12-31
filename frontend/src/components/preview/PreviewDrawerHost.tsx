import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { layoutPixels } from "@/dom";
import { language } from "@/i18n";
import {
  closePreviewDrawerRequest,
  usePreviewDrawerRequest,
} from "@/lib/previewController";
import { loadMoreSessionsData } from "@/lib/sessionData";
import { useAppState } from "@/lib/store";
import {
  keyOf,
  notifyState,
  readStoredJson,
  state,
  STORAGE_KEYS,
  writeStoredJson,
} from "@/state";
import { PreviewShell } from "./PreviewShell";

const MIN_WIDTH = 480;

function savedDrawerWidth(): number {
  const stored = readStoredJson<{ width?: number }>(STORAGE_KEYS.drawerWidth, {});
  return typeof stored?.width === "number" && stored.width >= MIN_WIDTH
    ? stored.width
    : Math.round(layoutPixels(window.innerWidth) * 0.68);
}

// Keep pointer moves local so they don't re-render the transcript shell.
function ResizableDrawer({ open, children }: { open: boolean; children: ReactNode }) {
  const { uiZoom } = useAppState();
  const [preferredWidth, setPreferredWidth] = useState(savedDrawerWidth);
  const [viewport, setViewport] = useState(window.innerWidth);
  const cancelDrag = useRef<(() => void) | null>(null);
  const max = Math.floor(layoutPixels(viewport * 0.94));
  const min = Math.min(MIN_WIDTH, max);
  const clamp = (value: number) => Math.max(min, Math.min(Math.round(value), max));
  const width = clamp(preferredWidth);

  useLayoutEffect(() => {
    if (!open) return;
    setPreferredWidth(savedDrawerWidth());
    setViewport(window.innerWidth);
    const onResize = () => {
      cancelDrag.current?.();
      setViewport(window.innerWidth);
    };
    // Run before PreviewShell's capture listener so Escape cancels just the
    // drag, even when the preview's find bar also owns Escape.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !cancelDrag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelDrag.current();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onEscape, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onEscape, true);
      cancelDrag.current?.();
    };
  }, [open, uiZoom]);

  function saveWidth(nextWidth: number) {
    if (nextWidth === width) {
      setPreferredWidth(preferredWidth);
      return;
    }
    setPreferredWidth(nextWidth);
    writeStoredJson(STORAGE_KEYS.drawerWidth, { width: nextWidth });
  }

  function resizeByKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (cancelDrag.current || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 64 : 16;
    saveWidth(clamp(width + (event.key === "ArrowLeft" ? step : -step)));
  }

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (cancelDrag.current || event.button !== 0 || min === max) return;
    event.preventDefault();
    const { currentTarget: handle, clientX, pointerId } = event;
    const { cursor, userSelect } = document.body.style;
    let lastWidth = width;
    handle.setPointerCapture(pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function onMove(move: PointerEvent) {
      if (move.pointerId !== pointerId) return;
      lastWidth = clamp(width + layoutPixels(clientX - move.clientX));
      setPreferredWidth(lastWidth);
    }
    function finish(event: PointerEvent | FocusEvent) {
      if ("pointerId" in event && event.pointerId !== pointerId) return;
      cleanup();
      saveWidth(lastWidth);
    }
    function cleanup() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
      cancelDrag.current = null;
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    }
    cancelDrag.current = () => {
      cleanup();
      setPreferredWidth(preferredWidth);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) closePreviewDrawerRequest();
      }}
    >
      <SheetContent
        style={{ width }}
        side="right"
        showClose={false}
        aria-describedby={undefined}
        className="preview-drawer-shell max-w-[94%] border-l border-border p-0"
        onPointerDownOutside={(event) => {
          if (state.prefs.drawer_backdrop_close === false) event.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">{language() === "zh" ? "会话预览" : "Session preview"}</SheetTitle>
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={language() === "zh" ? "调整预览抽屉宽度" : "Resize preview drawer"}
          aria-valuenow={width}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={language() === "zh" ? `${width} 像素` : `${width} pixels`}
          onPointerDown={startResize}
          onKeyDown={resizeByKey}
          className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize touch-none select-none outline-none hover:bg-brand/35 focus-visible:bg-ring"
        />
        {children}
      </SheetContent>
    </Sheet>
  );
}

export function PreviewDrawerHost() {
  const request = usePreviewDrawerRequest();
  return (
    <ResizableDrawer open={request !== null}>
      {request && (
        <PreviewShell
          variant="drawer"
          request={{
            key: request.key,
            keys: request.keys,
            total: request.total,
            targetTurn: request.targetTurn,
          }}
          onActiveChanged={(key) => {
            state.sessions.previewKey = key;
            notifyState();
            request.onActiveChanged?.(key);
          }}
          onRequestMore={async () => {
            if (request.onRequestMore) return request.onRequestMore();
            if (state.sessions.loaded < state.sessions.total) {
              await loadMoreSessionsData();
            }
            return {
              keys: state.sessions.list.map(keyOf),
              total: state.sessions.total,
            };
          }}
          onPopout={(key, turnIndex) => {
            const popout = request.onPopout;
            closePreviewDrawerRequest();
            popout?.(key, turnIndex);
          }}
          onClose={() => closePreviewDrawerRequest()}
        />
      )}
    </ResizableDrawer>
  );
}
