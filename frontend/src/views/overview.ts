// Overview view: three-layer rhythm — KPI band, equal-height dual columns,
// full-width agent coverage grid.
import { badge, button, copyText, el, formatBytes, formatRelative, icon, numberFormat, attachTooltip } from "../dom";
import { agentBrandIcon } from "../agents";
import { language, t } from "../i18n";
import { openArchive } from "../api";
import { pushToast, state } from "../state";
import type { Source } from "../types";
import { registerView, switchView } from "./nav";
import { openSessionFromSummary } from "./sessions";
import { titleLabel, titleTooltip } from "./sessions/sessionAtoms";

export const agentMeta: Record<string, { name: string; color: string; initials: string }> = {
  antigravity: { name: "Antigravity", color: "#2563eb", initials: "AG" },
  claude: { name: "Claude Code", color: "#c2613a", initials: "CC" },
  codex: { name: "Codex", color: "#0f766e", initials: "CX" },
  "deepseek-harness": { name: "DSH", color: "#4f46e5", initials: "DS" },
  pi: { name: "Pi", color: "#7c3aed", initials: "PI" },
};

export function agentOf(agent: string): { name: string; color: string; initials: string } {
  return agentMeta[agent.toLowerCase()] ?? { name: agent, color: "#64748b", initials: agent.slice(0, 2).toUpperCase() || "?" };
}

export function groupSourcesByAgent(sources: Source[]): Map<string, Source[]> {
  const groups = new Map<string, Source[]>();
  for (const source of sources) {
    const key = source.agent.trim().toLowerCase();
    const list = groups.get(key);
    if (list) list.push(source);
    else groups.set(key, [source]);
  }
  return groups;
}

let signature = "";

function kpiCard(labelKey: string, iconName: Parameters<typeof icon>[0], value: string, meta: HTMLElement[]): HTMLElement {
  const card = el("div", "kpi-card");
  const top = el("div", "kpi-top");
  top.append(el("span", "", t(labelKey)), icon(iconName, 15));
  const val = el("div", "kpi-val", value);
  const metaRow = el("div", "kpi-meta");
  metaRow.append(...meta);
  card.append(top, val, metaRow);
  return card;
}

/** Per-agent share rows filling the storage card's lower half. */
function renderAgentShare(card: HTMLElement): void {
  // Bytes per agent come from the local source stats (local only, read-only).
  const groups = groupSourcesByAgent(state.data?.sources ?? []);
  const rows: { agent: string; files: number; bytes: number }[] = [];
  for (const [agent, list] of groups) {
    rows.push({
      agent,
      files: list.reduce((sum, s) => sum + s.files, 0),
      bytes: list.reduce((sum, s) => sum + s.bytes, 0),
    });
  }
  rows.sort((a, b) => b.bytes - a.bytes);
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  const block = el("div", "agent-share");
  block.append(el("div", "agent-share-title", t("storageByAgent")));
  const list = el("div", "agent-share-list");
  if (!rows.length) {
    list.append(el("div", "feed-sub", t("noData")));
  }
  for (const row of rows) {
    const info = agentOf(row.agent);
    const item = el("div", "agent-share-row");
    const left = el("div", "agent-share-name");
    left.append(agentBrandIcon(row.agent, 14), el("span", "", info.name));
    const share = total > 0 ? Math.max((row.bytes / total) * 100, row.bytes > 0 ? 2 : 0) : 0;
    const track = el("div", "progress-track agent-share-track");
    const fill = el("div", "progress-fill");
    fill.style.width = `${share}%`;
    fill.style.background = info.color;
    track.append(fill);
    const stat = el("span", "agent-share-stat", `${numberFormat.format(row.files)} · ${formatBytes(row.bytes)}`);
    attachTooltip(item, () => `${info.name}：${numberFormat.format(row.files)} ${t("kpiLocal")} · ${formatBytes(row.bytes)} · ${share.toFixed(1)}%`);
    item.append(left, track, stat);
    list.append(item);
  }
  block.append(list);
  card.append(block);
}

function renderStorage(container: HTMLElement): void {
  const index = state.data?.index;
  const card = el("div", "card storage-card");
  const header = el("div", "card-header");
  const headText = el("div");
  headText.append(el("div", "card-title", t("storageTitle")), el("div", "card-subtitle", t("storageSub")));
  header.append(headText, button(t("manageDir"), () => switchView("devices"), { small: true, tooltip: t("tipManageDir") }));
  card.append(header);

  const bar = el("div", "storage-bar");
  attachTooltip(bar, () => t("tipStorageBar"));
  const legend = el("div", "legend");
  const total = index ? index.local_bytes + index.remote_bytes + index.recovered_bytes : 0;
  const segments: [string, string, number][] = [
    ["seg-local", t("segLocal"), index?.local_bytes ?? 0],
    ["seg-remote", t("segRemote"), index?.remote_bytes ?? 0],
    ["seg-recovered", t("segRecovered"), index?.recovered_bytes ?? 0],
  ];
  for (const [cls, label, bytes] of segments) {
    const seg = el("div", cls);
    seg.style.width = total > 0 ? `${Math.max((bytes / total) * 100, bytes > 0 ? 1.5 : 0)}%` : "0%";
    attachTooltip(seg, () => `${label} ${formatBytes(bytes)}`);
    bar.append(seg);
    const item = el("span", "legend-item");
    item.append(el("span", `legend-dot ${cls}`), el("span", "", `${label} (${formatBytes(bytes)})`));
    legend.append(item);
  }
  card.append(bar, legend);

  const pathBox = el("div", "path-box");
  const code = el("code", "", state.data?.archive_root ?? t("noData"));
  code.id = "overview-archive-path";
  attachTooltip(code, () => state.data?.archive_root ?? t("noData"));
  const actions = el("div");
  actions.style.cssText = "display:flex;gap:6px;flex:none";
  actions.append(
    button(t("copyPath"), async () => {
      const root = state.data?.archive_root;
      if (!root) return;
      const ok = await copyText(root);
      pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
    }, { small: true, tooltip: t("tipCopyPathBtn") }),
    button(t("openDir"), () => void openArchive(), { small: true, tooltip: t("tipOpenArchive") }),
  );
  pathBox.append(code, actions);
  card.append(pathBox);
  renderAgentShare(card);
  container.append(card);
}

function renderRecent(container: HTMLElement): void {
  const card = el("div", "card recent-card");
  const header = el("div", "card-header");
  const headText = el("div");
  headText.append(el("div", "card-title", t("recentTitle")), el("div", "card-subtitle", t("recentSub")));
  header.append(headText, button(t("viewAll"), () => switchView("sessions"), { small: true, ghost: true, tooltip: t("tipViewAll") }));
  card.append(header);
  const list = el("div", "feed-list");
  const recent = state.sessions.list
    .filter((session) => session.mtime_ns > 0)
    .sort((a, b) => b.mtime_ns - a.mtime_ns)
    .slice(0, 5);
  if (!recent.length) {
    list.append(el("p", "feed-sub", t("noSessions")));
  }
  for (const session of recent) {
    const item = el("div", "feed-item");
    attachTooltip(item, () => t("tipFeedItem"));
    const left = el("div");
    left.style.minWidth = "0";
    const title = el("div", "feed-title", titleLabel(session));
    attachTooltip(title, () => titleTooltip(session));
    const sub = el("div", "feed-sub");
    const agentInfo = agentOf(session.agent);
    const agentSpan = el("span", "feed-agent");
    agentSpan.append(agentBrandIcon(session.agent, 12), el("span", "", agentInfo.name));
    agentSpan.style.color = agentInfo.color;
    // Device origin badge: strongly distinguishes local vs remote devices.
    const origin = el("span", `device-pill device-pill-sm ${session.local ? "is-local" : "is-remote"}`);
    origin.append(icon(session.local ? "laptop" : "cloud", 9));
    origin.append(el("span", "", session.local ? t("localOnly") : session.device_label || t("remoteDevice")));
    sub.append(agentSpan, el("span", "", " · "), origin, el("span", "", ` · ${t("turns", { n: session.turns })}`));
    left.append(title, sub);
    item.append(left, el("span", "feed-time", formatRelative(session.mtime_ns / 1e6, language())));
    item.addEventListener("click", () => openSessionFromSummary(session));
    list.append(item);
  }
  card.append(list);
  container.append(card);
}

function renderAgentGrid(container: HTMLElement): void {
  const card = el("div", "card");
  const header = el("div", "card-header");
  const headText = el("div");
  headText.append(el("div", "card-title", t("agentTitle")), el("div", "card-subtitle", t("agentSub")));
  header.append(headText, button(t("manageSources"), () => switchView("sources"), { small: true, tooltip: t("tipManageSources") }));
  card.append(header);
  const grid = el("div", "agent-mini-grid");
  const groups = groupSourcesByAgent(state.data?.sources ?? []);
  for (const sources of groups.values()) {
    const first = sources[0];
    const info = agentOf(first.agent);
    const files = sources.reduce((sum, s) => sum + s.files, 0);
    const bytes = sources.reduce((sum, s) => sum + s.bytes, 0);
    const exists = sources.some((s) => s.exists);
    const enabled = sources.some((s) => s.enabled);
    const mini = el("div", "agent-mini");
    attachTooltip(mini, () => t("tipAgentMini"));
    mini.addEventListener("click", () => switchView("sources"));
    const head = el("div", "agent-mini-head");
    const avatar = el("span", "agent-avatar agent-avatar-brand");
    avatar.append(agentBrandIcon(first.agent, 18));
    avatar.style.background = "transparent";
    head.append(avatar, badge(exists ? (enabled ? "green" : "neutral") : "neutral", exists ? (enabled ? t("statusReady") : t("statusPaused")) : t("statusMissing")));
    mini.append(head, el("div", "agent-mini-name", info.name), el("div", "agent-mini-stat", `${numberFormat.format(files)} · ${formatBytes(bytes)}`));
    grid.append(mini);
  }
  if (!groups.size) {
    grid.append(el("p", "feed-sub", t("noData")));
  }
  card.append(grid);
  container.append(card);
}

/** Branded cold-start panel shown until the first status payload arrives. */
function startupPanel(): HTMLElement {
  const panel = el("div", "startup-index");
  const stage = el("div", "startup-stage");
  const rings = el("div", "startup-rings");
  rings.append(el("span", "startup-ring"), el("span", "startup-ring is-inner"), el("span", "startup-pulse"));
  stage.append(rings);
  const title = el("div", "startup-title", t("startupIndexing"));
  const progress = el("div", "startup-progress");
  progress.append(el("span", "startup-progress-bar"));
  const grid = el("div", "kpi-grid startup-kpi-grid");
  for (let index = 0; index < 4; index++) {
    const card = el("div", "kpi-card startup-kpi");
    card.append(
      el("div", "skeleton-line is-short"),
      el("div", "skeleton-line is-value"),
      el("div", "skeleton-line"),
    );
    grid.append(card);
  }
  panel.append(stage, title, progress, grid);
  return panel;
}

function render(): void {
  const container = document.getElementById("view-overview");
  if (!container) return;
  const data = state.data;
  const index = data?.index;
  const next = JSON.stringify([data?.sources, index, data?.lan, state.sessions.list.map((s) => [s.title, s.mtime_ns, s.agent, s.local, s.device_label, s.turns]), language()]);
  if (next === signature && container.childElementCount > 0) return;
  signature = next;

  container.replaceChildren();
  if (!data) {
    container.append(startupPanel());
    return;
  }

  // Layer 1: equal-height KPI band.
  const grid = el("div", "kpi-grid");
  const agentCount = new Set(data.sources.map((s) => s.agent.toLowerCase())).size;
  const remoteDevices = new Set((index?.sources ?? []).filter((s) => !s.local).map((s) => s.device_id)).size;
  const peers = data.lan?.peers ?? [];
  const online = peers.filter((p) => p.connected).length;

  grid.append(
    kpiCard("kpiLocal", "file", numberFormat.format(index?.local_files ?? 0), [
      badge("green", t("kpiAgents", { n: agentCount })),
      el("span", "", t("kpiNoCopy")),
    ]),
    kpiCard("kpiRemote", "cloud", numberFormat.format(index?.remote_files ?? 0), [
      badge("indigo", "latest/"),
      el("span", "", t("kpiFromDevices", { n: remoteDevices })),
    ]),
    kpiCard("kpiSize", "database", formatBytes(index?.bytes ?? 0), [
      (index?.errors.length ?? 0) > 0 ? badge("warn", t("kpiErrors", { n: index?.errors.length ?? 0 })) : badge("green", t("kpiErrors", { n: 0 })),
      el("span", "", t("kpiNoCopy")),
    ]),
    kpiCard("kpiPeers", "wifi", `${online} / ${peers.length}`, [
      peers.length === 0
        ? badge("neutral", t("kpiNoPeers"))
        : data.lan && data.lan.completion < 99.999
          ? badge("warn", t("kpiSyncing", { n: Math.round(data.lan.completion) }))
          : badge("green", t("peerOnline")),
      el("span", "", t("kpiOnline")),
    ]),
  );
  container.append(grid);

  // Layer 2: strictly equal-height dual columns (stretch alignment).
  const twoCol = el("div", "two-col");
  const left = el("div", "two-col-cell");
  renderStorage(left);
  twoCol.append(left);
  const right = el("div", "two-col-cell");
  renderRecent(right);
  twoCol.append(right);
  container.append(twoCol);

  // Layer 3: full-width agent coverage base.
  renderAgentGrid(container);
}

export function registerOverview(): void {
  registerView("overview", render);
}
