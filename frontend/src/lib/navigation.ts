import { clearSelection, keyOf, notifyState, state } from "@/state";
import type { ViewId } from "@/types";
import { normalizeAgent } from "@/agents";

export function setView(view: ViewId): void {
  if (state.view === view) return;
  state.view = view;
  notifyState();
}

export function focusAgentSessions(agent: string): void {
  state.sessions.filters.agents = [normalizeAgent(agent)];
  clearSelection(state.sessions.selection);
  state.view = "sessions";
  notifyState();
}

export function currentSessionKeys() {
  return state.sessions.list.map(keyOf);
}
