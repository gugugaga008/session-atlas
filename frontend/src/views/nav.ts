// View navigation hub: keeps the active view id and dispatches renders.
import type { ViewId } from "../types";
import { state } from "../state";

export const viewIds: ViewId[] = ["overview", "sources", "sessions", "cards", "devices", "settings"];

const renderers = new Map<ViewId, () => void>();

export function registerView(view: ViewId, render: () => void): void {
  renderers.set(view, render);
}

export function currentView(): ViewId {
  return state.view;
}

let viewChangedCallback: ((view: ViewId) => void) | null = null;

/** Registers a hook fired after every view switch (e.g. topbar refresh). */
export function onViewChanged(callback: (view: ViewId) => void): void {
  viewChangedCallback = callback;
}

export function switchView(view: ViewId): void {
  state.view = view;
  for (const id of viewIds) {
    const section = document.getElementById(`view-${id}`);
    if (section) section.hidden = id !== view;
  }
  renderers.get(view)?.();
  viewChangedCallback?.(view);
}

export function renderCurrent(): void {
  renderers.get(state.view)?.();
}

export function renderAll(): void {
  for (const id of viewIds) {
    renderers.get(id)?.();
  }
}
