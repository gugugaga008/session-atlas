import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  closePreviewDrawerRequest,
  usePreviewDrawerRequest,
} from "@/lib/previewController";
import { loadMoreSessionsData } from "@/lib/sessionData";
import {
  keyOf,
  notifyState,
  readStoredJson,
  state,
  STORAGE_KEYS,
  writeStoredJson,
} from "@/state";
import { PreviewShell } from "./PreviewShell";

function savedDrawerWidth(): number {
  const stored = readStoredJson<{ width?: number }>(STORAGE_KEYS.drawerWidth, {});
  const viewport = window.innerWidth || 1280;
  const fallback = Math.round(viewport * 0.68);
  const width = typeof stored.width === "number" && stored.width >= 480 ? stored.width : fallback;
  return Math.max(480, Math.min(width, Math.round(viewport * 0.94)));
}

function clampDrawerWidth(width: number): number {
  const viewport = window.innerWidth || 1280;
  return Math.max(480, Math.min(Math.round(width), Math.round(viewport * 0.94)));
}

export function PreviewDrawerHost() {
  const request = usePreviewDrawerRequest();
  const panelRef = useRef<HTMLDivElement>(null);
  const open = request !== null;

  useEffect(() => {
    if (!open || !panelRef.current) return;
    panelRef.current.style.width = `${savedDrawerWidth()}px`;
  }, [open]);

  function startResize(event: ReactPointerEvent<HTMLDivElement>): void {
    const panel = panelRef.current;
    if (!panel) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    let lastWidth = startWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEvent: PointerEvent) => {
      lastWidth = clampDrawerWidth(startWidth + (startX - moveEvent.clientX));
      panel.style.width = `${lastWidth}px`;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      writeStoredJson(STORAGE_KEYS.drawerWidth, { width: lastWidth });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) closePreviewDrawerRequest();
      }}
    >
      <SheetContent
        ref={panelRef}
        side="right"
        showClose={false}
        aria-describedby={undefined}
        className="preview-drawer-shell w-[min(94vw,900px)] max-w-[94vw] border-l border-border p-0"
        onPointerDownOutside={(event) => {
          if (state.prefs.drawer_backdrop_close === false) event.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">Session preview</SheetTitle>
        {request ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize preview drawer"
              onPointerDown={startResize}
              className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize touch-none select-none hover:bg-brand/35"
            />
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
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
