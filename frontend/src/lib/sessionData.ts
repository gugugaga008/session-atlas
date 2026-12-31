import { invoke } from "@tauri-apps/api/core";
import { fetchSessionCatalog, fetchSessions, inDesktop, sendPreviewContext, sessionListRequestPayload } from "@/api";
import { defaultSessionFilters, keyOf, keyString, notifyState, state, type OverviewSnapshot, type SortField } from "@/state";
import { readData, type ArchiveData, type SessionSummary } from "@/types";
import { addDays, addMonths, startOfDay, startOfMonth } from "@/views/sessions/timePresets";

let refreshSequence = 0;
let loadMoreSequence = 0;

export type OverviewPeriod = "7d" | "30d" | "all";

export function overviewRevision(data: ArchiveData): string {
  return JSON.stringify([data.device_id, data.archive_root, data.index_revision, data.index?.updated_at]);
}

export function activityTime(session: SessionSummary): number {
  return session.last_activity_ms || session.mtime_ns / 1e6;
}

/** Read the non-auxiliary catalog without advancing the browser's list request sequence. */
export async function refreshOverviewData(): Promise<void> {
  const archive = state.data;
  if (!archive || !inDesktop()) return;
  const revision = overviewRevision(archive);
  const previous = state.overview;
  if (previous.revision === revision && (previous.loading || (previous.snapshot && !previous.failed))) return;

  const cache: typeof state.overview = {
    archiveRoot: archive.archive_root,
    revision,
    firstPage: null,
    snapshot: previous.archiveRoot === archive.archive_root ? previous.snapshot : null,
    loading: true,
    failed: false,
  };
  state.overview = cache;
  notifyState();
  const snapshot: OverviewSnapshot = { total: 0, turns: 0, recent: [], days: new Map() };
  // Facets count empty conversations too. Match that denominator for every range.
  const filters = { ...defaultSessionFilters(), hideEmpty: false };
  let offset = 0;
  try {
    do {
      const data = readData(await invoke("list_sessions", {
        filters: sessionListRequestPayload(offset, 500, filters),
      }));
      if (state.overview !== cache) return;
      // A different view can take over while a large catalog is still paging.
      if (state.view !== "overview" || !state.data || overviewRevision(state.data) !== revision) {
        cache.revision = "";
        return;
      }
      const page = data.sessions;
      if (
        !page || page.offset !== offset || overviewRevision(data) !== revision ||
        (offset > 0 && page.total !== snapshot.total) ||
        (!page.sessions.length && offset < page.total) || offset + page.sessions.length > page.total
      ) {
        throw new Error("Inconsistent overview page");
      }
      snapshot.total = page.total;
      for (const session of page.sessions) {
        snapshot.turns += session.turns;
        const ms = activityTime(session);
        const day = startOfDay(ms);
        if (ms <= 0 || !Number.isFinite(day)) continue;
        if (snapshot.recent.length < 6) snapshot.recent.push(session);
        const stats = snapshot.days.get(day) ?? { count: 0, turns: 0 };
        stats.count++;
        stats.turns += session.turns;
        snapshot.days.set(day, stats);
      }
      offset += page.sessions.length;
      // Show the server total and newest rows immediately. Never chart a partial page.
      if (!cache.snapshot && page.offset === 0 && offset < page.total) {
        cache.firstPage = { total: page.total, recent: snapshot.recent.slice() };
        notifyState();
      }
    } while (offset < snapshot.total);
    cache.snapshot = snapshot;
    cache.firstPage = null;
  } catch {
    cache.failed = true;
  } finally {
    if (state.overview === cache) {
      cache.loading = false;
      notifyState();
    }
  }
}

export function overviewMetrics(snapshot: OverviewSnapshot, period: OverviewPeriod, today: number) {
  const length = period === "7d" ? 7 : 30;
  const from = addDays(today, 1 - length);
  const previous = addDays(from, -length);
  const end = addDays(today, 1);
  let count = 0;
  let turns = 0;
  let prior = 0;
  let first = today;
  let last = today;
  for (const [day, stats] of snapshot.days) {
    first = Math.min(first, day);
    last = Math.max(last, day);
    if (day >= from && day < end) {
      count += stats.count;
      turns += stats.turns;
    } else if (day >= previous && day < from) {
      prior += stats.count;
    }
  }

  const all = period === "all";
  const monthly = all && first < addDays(last, -59);
  const points: { date: number; count: number }[] = [];
  if (monthly) {
    const months = new Map<number, number>();
    for (const [day, stats] of snapshot.days) {
      const month = startOfMonth(day);
      months.set(month, (months.get(month) ?? 0) + stats.count);
    }
    for (let date = startOfMonth(first); date <= last; date = addMonths(date, 1)) {
      points.push({ date, count: months.get(date) ?? 0 });
    }
  } else {
    for (let date = all ? first : from; date <= (all ? last : today); date = addDays(date, 1)) {
      points.push({ date, count: snapshot.days.get(date)?.count ?? 0 });
    }
  }
  return {
    count: all ? snapshot.total : count,
    turns: all ? snapshot.turns : turns,
    recent: all ? snapshot.recent : snapshot.recent.filter((row) => activityTime(row) >= from && activityTime(row) < end),
    points,
    monthly,
    delta: count - prior,
    length,
  };
}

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
