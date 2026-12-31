import { useEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { BrandLogo } from "@/components/brand";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "@/components/ui/tooltip";
import { PreviewShell, type PreviewShellRequest } from "@/components/preview/PreviewShell";
import {
  emitPreviewActiveChanged,
  emitPreviewClosed,
  emitPreviewRequestMore,
  getPendingPreview,
  inDesktop,
  onPreviewContextUpdated,
  onPreviewLoad,
  onPreviewPreferences,
  perform,
  type OpenPreviewWindowPayload,
} from "@/api";
import { language, t } from "@/i18n";
import { useAppState } from "@/lib/store";
import {
  applyPreferences,
  readStoredJson,
  STORAGE_KEYS,
  state,
  writeStoredJson,
} from "@/state";
import type { SessionKey, SessionPreview } from "@/types";
import { previewTitle } from "@/views/sessions/transcriptRenderer";

const DEFAULT_BOUNDS = { width: 1080, height: 820 };

function keyFromPayload(payload: OpenPreviewWindowPayload): SessionKey {
  return {
    device_id: payload.device_id,
    source_id: payload.source_id,
    relative_path: payload.relative_path,
  };
}

function requestFromPayload(
  payload: OpenPreviewWindowPayload,
  loadNonce: number,
): PreviewShellRequest {
  const key = keyFromPayload(payload);
  const keys = Array.isArray(payload.keys) ? payload.keys : [];
  return {
    key,
    keys: keys.length ? keys : [key],
    total: Math.max(payload.total || 0, keys.length || 1),
    targetTurn: payload.target_turn,
    loadNonce,
  };
}

async function updateWindowTitle(title: string): Promise<void> {
  if (!inDesktop()) return;
  try {
    document.title = `${title} · SessionAtlas`;
    await getCurrentWindow().setTitle(`${title} · SessionAtlas`);
  } catch {
    // Window title updates are cosmetic.
  }
}

async function restoreBounds(): Promise<void> {
  if (!inDesktop()) return;
  const bounds = readStoredJson<{ width: number; height: number }>(
    STORAGE_KEYS.previewBounds,
    DEFAULT_BOUNDS,
  );
  const width = Math.max(760, Math.round(bounds.width || DEFAULT_BOUNDS.width));
  const height = Math.max(560, Math.round(bounds.height || DEFAULT_BOUNDS.height));
  try {
    await getCurrentWindow().setSize(new LogicalSize(width, height));
  } catch {
    // The default native size still applies.
  }
}

function PreviewWindowContent() {
  useAppState();
  const [request, setRequest] = useState<PreviewShellRequest | null>(null);
  const [booted, setBooted] = useState(false);
  const [noSession, setNoSession] = useState(false);
  const contextKeysRef = useRef<SessionKey[]>([]);
  const contextTotalRef = useRef(0);
  const pendingMoreRef = useRef<Array<(value: { keys: SessionKey[]; total: number }) => void>>([]);
  const loadNonceRef = useRef(0);
  const resizeTimerRef = useRef<number | undefined>(undefined);

  function resolvePendingMore(keys: SessionKey[], total: number): void {
    const waiters = pendingMoreRef.current.splice(0);
    for (const resolve of waiters) resolve({ keys, total });
  }

  function buildRequest(payload: OpenPreviewWindowPayload): PreviewShellRequest {
    const next = requestFromPayload(payload, ++loadNonceRef.current);
    contextKeysRef.current = next.keys.map((key) => ({ ...key }));
    contextTotalRef.current = next.total;
    setRequest(next);
    setNoSession(false);
    return next;
  }

  useEffect(() => {
    document.body.dataset.window = "preview";
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const keep = (unlisten: () => void) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    };

    if (!inDesktop()) {
      setBooted(true);
      setNoSession(true);
      return;
    }

    void onPreviewLoad((payload) => {
      buildRequest(payload);
    }).then(keep);

    void onPreviewPreferences((prefs) => {
      if (!disposed) applyPreferences(prefs);
    }).then(keep);

    void onPreviewContextUpdated(({ keys, total }) => {
      contextKeysRef.current = keys.map((key) => ({ ...key }));
      contextTotalRef.current = Math.max(total || 0, contextKeysRef.current.length);
      setRequest((current) =>
        current
          ? {
              ...current,
              keys: contextKeysRef.current,
              total: contextTotalRef.current,
            }
          : current,
      );
      resolvePendingMore(contextKeysRef.current, contextTotalRef.current);
    }).then(keep);

    const onBeforeUnload = () => emitPreviewClosed();
    const onResize = () => {
      if (resizeTimerRef.current !== undefined) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(async () => {
        try {
          const size = await getCurrentWindow().innerSize();
          const ratio = window.devicePixelRatio || 1;
          writeStoredJson(STORAGE_KEYS.previewBounds, {
            width: Math.max(760, Math.round(size.width / ratio)),
            height: Math.max(560, Math.round(size.height / ratio)),
          });
        } catch {
          // Size persistence is best-effort.
        }
      }, 400);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("resize", onResize, { passive: true });
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMediaChange = () => {
      if (state.prefs.theme === "system") applyPreferences(state.prefs);
    };
    media?.addEventListener("change", onMediaChange);

    void restoreBounds();
    // perform applies the initial preferences with the same revision guard as the main window.
    void perform("status", true);

    void getPendingPreview().then((payload) => {
      if (disposed) return;
      setBooted(true);
      if (payload) {
        buildRequest(payload);
      } else {
        setNoSession(true);
      }
    });

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("resize", onResize);
      media?.removeEventListener("change", onMediaChange);
      if (resizeTimerRef.current !== undefined) window.clearTimeout(resizeTimerRef.current);
      resolvePendingMore(contextKeysRef.current, contextTotalRef.current);
    };
  }, []);

  async function requestMoreContext(): Promise<{ keys: SessionKey[]; total: number }> {
    if (contextKeysRef.current.length >= contextTotalRef.current) {
      return {
        keys: contextKeysRef.current,
        total: contextTotalRef.current,
      };
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: { keys: SessionKey[]; total: number }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        resolve(value);
      };
      pendingMoreRef.current.push(finish);
      const timeout = window.setTimeout(() => {
        pendingMoreRef.current = pendingMoreRef.current.filter((item) => item !== finish);
        finish({
          keys: contextKeysRef.current,
          total: contextTotalRef.current,
        });
      }, 4000);
      emitPreviewRequestMore();
    });
  }

  if (!booted) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-6">
        <div className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3 shadow-sm">
          <BrandLogo size={30} />
          <Spinner label={t("previewWinLoading")} />
        </div>
      </div>
    );
  }

  if (!inDesktop()) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-6">
        <EmptyState
          className="max-w-md"
          title={t("previewWinEmpty")}
          hint={
            language() === "zh"
              ? "此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。"
              : "This view must run inside the Tauri desktop app; the browser preview cannot connect to local services."
          }
        />
      </div>
    );
  }

  if (noSession || !request) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-6">
        <EmptyState
          className="max-w-md"
          title={t("previewWinEmpty")}
          hint={t("previewWinEmptyHint")}
        />
      </div>
    );
  }

  return (
    <PreviewShell
      variant="window"
      request={request}
      onActiveChanged={(key) => emitPreviewActiveChanged(key)}
      onRequestMore={requestMoreContext}
      onPreviewChange={(preview: SessionPreview | null) => {
        const title = preview ? previewTitle(preview) : t("previewWindowTitle");
        void updateWindowTitle(title);
      }}
    />
  );
}

export default function PreviewWindowApp() {
  return (
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <PreviewWindowContent />
    </TooltipProvider>
  );
}
