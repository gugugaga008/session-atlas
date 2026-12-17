import { openPreviewWindow } from "@/api";
import { keyOf, notifyState, readStoredJson, resolvedTheme, sameSessionKey, STORAGE_KEYS, state } from "@/state";
import type { SessionKey, SessionSummary } from "@/types";
import { loadMoreSessionsData } from "./sessionData";
import { openPreviewDrawerRequest } from "./previewController";
import { titleLabel } from "./sessionDisplay";

export function previewChrome(): { resolved_theme: "light" | "dark"; width: number; height: number } {
  const bounds = readStoredJson<{ width: number; height: number }>(STORAGE_KEYS.previewBounds, {
    width: 1080,
    height: 820,
  });
  return {
    resolved_theme: resolvedTheme(),
    width: Math.max(760, Math.round(bounds.width || 1080)),
    height: Math.max(560, Math.round(bounds.height || 820)),
  };
}

export function openStandalonePreview(
  key: SessionKey,
  title: string,
  targetTurn?: number,
  context?: { keys: SessionKey[]; total: number; source?: string },
): void {
  const keys = context?.keys ?? state.sessions.list.map(keyOf);
  const total = context?.total ?? Math.max(state.sessions.total, keys.length);
  state.sessions.previewKey = key;
  notifyState();
  void openPreviewWindow({
    device_id: key.device_id,
    source_id: key.source_id,
    relative_path: key.relative_path,
    title,
    keys,
    index: Math.max(0, keys.findIndex((item) => sameSessionKey(item, key))),
    total,
    source: context?.source ?? "sessions",
    target_turn: typeof targetTurn === "number" ? targetTurn : undefined,
    ...previewChrome(),
  });
}

export function openSessionPreview(
  session: SessionSummary,
  contextList: SessionSummary[] = state.sessions.list,
  targetTurn?: number,
  forceDrawer = false,
): void {
  const key = keyOf(session);
  const keys = (contextList.length ? contextList : [session]).map(keyOf);
  const total = Math.max(state.sessions.total, keys.length);
  const turn = targetTurn ?? session.first_match_turn;
  if (!forceDrawer && state.prefs.default_preview_mode === "window") {
    openStandalonePreview(key, titleLabel(session), turn, { keys, total });
    return;
  }
  openPreviewDrawerRequest({
    key,
    keys,
    total,
    targetTurn: typeof turn === "number" ? turn : undefined,
    onRequestMore: async () => {
      await loadMoreSessionsData();
      return { keys: state.sessions.list.map(keyOf), total: state.sessions.total };
    },
    onActiveChanged: (activeKey) => {
      state.sessions.previewKey = activeKey;
      notifyState();
    },
    onPopout: (popKey, turnIndex) => {
      const matched = state.sessions.list.find((row) => sameSessionKey(row, popKey));
      openStandalonePreview(popKey, matched ? titleLabel(matched) : popKey.relative_path, turnIndex, { keys, total });
    },
    onClosed: () => {
      state.sessions.previewKey = null;
      notifyState();
    },
  });
}
