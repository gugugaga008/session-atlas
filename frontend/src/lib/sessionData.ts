import { fetchSessionCatalog, fetchSessions, sendPreviewContext } from "@/api";
import { keyOf, keyString, notifyState, state, type SortField } from "@/state";

let refreshSequence = 0;
let loadMoreSequence = 0;

export function defaultSortDir(field: SortField): "asc" | "desc" {
  switch (field) {
    case "title":
    case "project":
    case "agent":
    case "account":
    case "device":
    case "model":
    case "format":
      return "asc";
    default:
      return "desc";
  }
}

async function refreshCatalogData(): Promise<void> {
  const facets = await fetchSessionCatalog();
  if (!facets) return;
  state.sessions.catalogTotal = facets.total;
  state.sessions.catalogLoaded = true;
  notifyState();
}

export async function refreshSessionsData(): Promise<void> {
  const sequence = ++refreshSequence;
  const catalogRequest =
    !state.sessions.filters.query.trim() && !state.sessions.filters.includeAux;
  state.sessions.listLoading = true;
  notifyState();
  if (!catalogRequest && !state.sessions.catalogLoaded) void refreshCatalogData();
  const result = await fetchSessions(0);
  if (sequence !== refreshSequence) return;
  state.sessions.listLoading = false;
  if (result) {
    state.sessions.list = result.sessions;
    state.sessions.loaded = result.sessions.length;
    state.sessions.total = result.total;
    if (result.facets) state.sessions.facets = result.facets;
    if (catalogRequest) {
      state.sessions.catalogLoaded = true;
      state.sessions.catalogTotal = result.facets?.total ?? result.total;
    }
  }
  notifyState();
}

export async function loadMoreSessionsData(): Promise<void> {
  if (state.sessions.listLoading || state.sessions.loaded >= state.sessions.total) return;
  const sequence = ++loadMoreSequence;
  const catalogRequest =
    !state.sessions.filters.query.trim() && !state.sessions.filters.includeAux;
  state.sessions.listLoading = true;
  notifyState();
  const result = await fetchSessions(state.sessions.loaded);
  if (sequence !== loadMoreSequence) return;
  state.sessions.listLoading = false;
  if (result) {
    const seen = new Set(state.sessions.list.map((session) => keyString(session)));
    for (const session of result.sessions) {
      if (!seen.has(keyString(session))) state.sessions.list.push(session);
    }
    state.sessions.loaded = state.sessions.list.length;
    state.sessions.total = result.total;
    if (result.facets) state.sessions.facets = result.facets;
    if (catalogRequest) {
      state.sessions.catalogLoaded = true;
      state.sessions.catalogTotal = result.facets?.total ?? result.total;
    }
  }
  notifyState();
}

export async function answerPreviewRequestMore(): Promise<void> {
  if (state.sessions.loaded < state.sessions.total) await loadMoreSessionsData();
  sendPreviewContext(state.sessions.list.map(keyOf), state.sessions.total);
}
