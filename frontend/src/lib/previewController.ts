import { useSyncExternalStore } from "react";
import type { SessionKey } from "@/types";

export interface PreviewDrawerRequest {
  key: SessionKey;
  keys: SessionKey[];
  total: number;
  targetTurn?: number;
  onActiveChanged?: (key: SessionKey) => void;
  onRequestMore?: () => Promise<{ keys: SessionKey[]; total: number }>;
  onPopout?: (key: SessionKey, targetTurn?: number) => void;
  onClosed?: () => void;
}

let current: PreviewDrawerRequest | null = null;
let revision = 0;
const listeners = new Set<() => void>();

function emit(): void {
  revision += 1;
  for (const listener of Array.from(listeners)) listener();
}

export function openPreviewDrawerRequest(request: PreviewDrawerRequest): void {
  current = { ...request, key: { ...request.key }, keys: request.keys.map((key) => ({ ...key })) };
  emit();
}

export function closePreviewDrawerRequest(): void {
  if (!current) return;
  const closed = current.onClosed;
  current = null;
  emit();
  closed?.();
}

export function updatePreviewDrawerRequest(updater: (current: PreviewDrawerRequest) => PreviewDrawerRequest): void {
  if (!current) return;
  current = updater(current);
  emit();
}

export function getPreviewDrawerRequest(): PreviewDrawerRequest | null {
  return current;
}

export function usePreviewDrawerRequest(): PreviewDrawerRequest | null {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => {
      void revision;
      return current;
    },
    () => current,
  );
  return current;
}
