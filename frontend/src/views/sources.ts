// Agent sources view: page action bar, filter pills, per-agent panels, per-folder switches.
import { badge, button, copyText, el, formatBytes, numberFormat, setButtonBusy, switchInput, attachTooltip } from "../dom";
import { agentBrandIcon } from "../agents";
import { t } from "../i18n";
import { openPath, perform, setSourceEnabled } from "../api";
import { pushToast, state } from "../state";
import type { Source } from "../types";
import { registerView, renderCurrent } from "./nav";
import { agentOf, groupSourcesByAgent } from "./overview";

let signature = "";
let built = false;

function statusBadge(sources: Source[]): { kind: "green" | "warn" | "neutral" | "danger"; text: string } {
  const errors = sources.filter((s) => s.error).length;
  const existing = sources.filter((s) => s.exists).length;
  if (errors) return { kind: "danger", text: t("statusError") };
  if (existing === 0) return { kind: "neutral", text: t("statusMissing") };
  if (existing < sources.length) return { kind: "warn", text: t("statusPartial") };
  return { kind: "green", text: t("statusReady") };
}

function infoName(source: Source): string {
  return `${agentOf(source.agent).name} · ${source.path.split(/[\\/]/).pop()}`;
}

function subdirRow(source: Source): HTMLElement {
  const row = el("div", "subdir-row");
  const label = el("div", "subdir-label");
  label.append(el("span", `subdir-dot${source.exists ? "" : " is-missing"}`), el("strong", "", infoName(source)));
  const path = el("span", "subdir-path", source.path);
  attachTooltip(path, () => source.path);
  const stats = el("span", "subdir-stats", source.error
    ? t("statusError")
    : source.exists ? `${numberFormat.format(source.files)} · ${formatBytes(source.bytes)}` : t("statusMissing"));
  const actions = el("div", "subdir-actions");
  actions.append(
    button(t("open"), () => void openPath(source.path, false), { small: true, disabled: !source.exists, tooltip: t("tipOpenDir") }),
    button(t("copyPath"), async () => {
      const ok = await copyText(source.path);
      pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
    }, { small: true, tooltip: t("tipCopyPathBtn") }),
  );
  const syncSwitch = switchInput(source.enabled, (checked) => {
    // Process feedback: spinning ring while the reconcile round-trip runs.
    syncSwitch.classList.add("is-busy");
    const input = syncSwitch.querySelector("input");
    if (input) input.disabled = true;
    void setSourceEnabled(source.id, null, checked).then((ok) => {
      syncSwitch.classList.remove("is-busy");
      if (input) input.disabled = !source.exists;
      if (ok) pushToast(t(checked ? "sourceSyncOn" : "sourceSyncOff", { name: infoName(source) }), checked ? "success" : "warning");
      else if (input) input.checked = source.enabled;
      render();
    });
  }, !source.exists, t("tipSourceSwitch"));
  actions.append(syncSwitch);
  row.append(label, path, stats, actions);
  return row;
}

function agentPanel(agent: string, sources: Source[]): HTMLElement {
  const info = agentOf(agent);
  const panel = el("div", "source-panel");
  const head = el("div", "source-panel-head");
  const left = el("div", "source-panel-left");
  const avatar = el("span", "agent-avatar agent-avatar-brand");
  avatar.append(agentBrandIcon(agent, 20));
  avatar.style.width = "34px";
  avatar.style.height = "34px";
  const titleBox = el("div");
  const titleRow = el("div");
  titleRow.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap";
  const name = el("strong", "", info.name);
  name.style.fontSize = "14px";
  titleRow.append(name);
  if (agent.toLowerCase() === "antigravity") titleRow.append(badge("indigo", t("agentNewBadge")));
  const status = statusBadge(sources);
  titleRow.append(badge(status.kind, status.text));
  const files = sources.reduce((sum, s) => sum + s.files, 0);
  const bytes = sources.reduce((sum, s) => sum + s.bytes, 0);
  const summary = el("div", "", t("subdirCount", { n: sources.length, files: numberFormat.format(files), bytes: formatBytes(bytes) }));
  summary.style.cssText = "font-size:11.5px;color:var(--text-muted);margin-top:2px";
  titleBox.append(titleRow, summary);
  left.append(avatar, titleBox);

  const meta = el("div", "source-panel-meta");
  const dist = el("div", "dist-bar");
  attachTooltip(dist, () => t("subdirCount", { n: sources.length, files: numberFormat.format(files), bytes: formatBytes(bytes) }));
  const maxFiles = Math.max(...sources.map((s) => s.files), 1);
  for (const source of sources) {
    const seg = el("span");
    seg.style.width = `${Math.max((source.files / maxFiles) * 100, source.exists ? 6 : 0)}%`;
    seg.style.background = info.color;
    dist.append(seg);
  }
  const syncBox = el("div");
  syncBox.style.cssText = "display:flex;align-items:center;gap:8px;font-size:12px";
  const agentEnabled = sources.every((s) => s.enabled);
  syncBox.append(el("span", "", t("syncSwitch")));
  const agentSwitch = switchInput(agentEnabled, (checked) => {
    agentSwitch.classList.add("is-busy");
    const input = agentSwitch.querySelector("input");
    if (input) input.disabled = true;
    void setSourceEnabled(null, sources[0].agent, checked).then((ok) => {
      agentSwitch.classList.remove("is-busy");
      if (input) input.disabled = false;
      if (ok) pushToast(t(checked ? "agentSyncOn" : "agentSyncOff", { name: info.name }), checked ? "success" : "warning");
      else if (input) input.checked = agentEnabled;
      render();
    });
  }, false, t("tipAgentSwitch"));
  syncBox.append(agentSwitch);
  meta.append(dist, syncBox);
  head.append(left, meta);

  const subdirs = el("div", "source-subdirs");
  for (const source of sources) subdirs.append(subdirRow(source));
  panel.append(head, subdirs);
  return panel;
}

function buildStatic(container: HTMLElement): void {
  // Page action bar: discover & scan live here now (they act on sources),
  // not in a global topbar anymore.
  const actionBar = el("div", "page-action-bar");
  const titleBox = el("div");
  titleBox.append(el("div", "page-title", t("sourcesPageTitle")), el("div", "page-sub", t("sourcesPageSub")));
  const actions = el("div", "page-actions");
  const discoverBtn = button(t("btnDiscover"), () => {
    void perform("discover").then(() => renderCurrent());
  }, { tooltip: t("tipBtnDiscover") });
  discoverBtn.id = "btn-discover";
  const collectBtn = button(t("btnCollect"), () => {
    void perform("collect").then(() => renderCurrent());
  }, { primary: true, tooltip: t("tipBtnCollect") });
  collectBtn.id = "btn-collect";
  actions.append(discoverBtn, collectBtn);
  actionBar.append(titleBox, actions);
  container.append(actionBar);

  const filterBar = el("div", "filter-bar");
  const pills = el("div", "pill-group");
  pills.id = "source-filter-pills";
  const filters: [string, string][] = [
    ["all", t("filterAll")],
    ["active", t("filterActive")],
    ["partial", t("filterPartial")],
    ["missing", t("filterMissing")],
  ];
  for (const [key, label] of filters) {
    const pill = el("button", `pill${state.sourceFilter === key ? " is-active" : ""}`, label);
    pill.type = "button";
    pill.dataset.filter = key;
    attachTooltip(pill, () => t("tipFilterPill"));
    pill.addEventListener("click", () => {
      state.sourceFilter = key;
      for (const other of pills.children) other.classList.toggle("is-active", other === pill);
      render();
    });
    pills.append(pill);
  }
  const search = el("input", "input");
  search.type = "search";
  search.id = "source-search";
  search.placeholder = t("searchSources");
  search.style.width = "230px";
  attachTooltip(search, () => t("tipSourceSearch"));
  search.addEventListener("input", () => {
    state.sourceQuery = search.value;
    render();
  });
  filterBar.append(pills, search);
  container.append(filterBar, el("div", "source-list"));
  built = true;
}

/** Keeps the discover/scan buttons in sync with the write operation state. */
function updateActionButtons(): void {
  const discover = document.getElementById("btn-discover");
  const collect = document.getElementById("btn-collect");
  if (discover instanceof HTMLButtonElement) {
    setButtonBusy(discover, state.pending.has("discover"), t("discovering"));
  }
  if (collect instanceof HTMLButtonElement) {
    setButtonBusy(collect, state.pending.has("collect"), t("collecting"));
  }
}

function render(): void {
  const container = document.getElementById("view-sources");
  if (!container) return;
  if (!built || container.childElementCount === 0) {
    container.replaceChildren();
    buildStatic(container);
  }
  const list = container.querySelector<HTMLElement>(".source-list");
  const search = document.getElementById("source-search") as HTMLInputElement | null;
  if (search && search.placeholder !== t("searchSources")) search.placeholder = t("searchSources");
  updateActionButtons();
  if (!list) return;

  const sources = state.data?.sources ?? [];
  const next = JSON.stringify([sources, state.sourceFilter, state.sourceQuery]);
  if (next === signature) return;
  signature = next;

  const query = state.sourceQuery.trim().toLowerCase();
  const groups = groupSourcesByAgent(sources);
  list.replaceChildren();
  for (const [agent, agentSources] of groups) {
    const info = agentOf(agent);
    const existing = agentSources.filter((s) => s.exists).length;
    const enabledAny = agentSources.some((s) => s.enabled);
    if (state.sourceFilter === "active" && !enabledAny) continue;
    if (state.sourceFilter === "partial" && !(existing > 0 && existing < agentSources.length)) continue;
    if (state.sourceFilter === "missing" && !(existing === 0 || !enabledAny)) continue;
    if (query) {
      const hit =
        info.name.toLowerCase().includes(query) ||
        agentSources.some((s) => s.path.toLowerCase().includes(query) || s.id.toLowerCase().includes(query));
      if (!hit) continue;
    }
    list.append(agentPanel(agent, agentSources));
  }
  if (!list.childElementCount) {
    list.append(el("div", "card", t("noData")));
  }
}

export function registerSources(): void {
  window.addEventListener("sessionatlas:pending", updateActionButtons);
  registerView("sources", render);
}

export function resetSourcesCache(): void {
  built = false;
  signature = "";
}
