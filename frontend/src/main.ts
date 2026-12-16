// Application entry: builds the shell, wires global events, starts polling.
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/sessions.css";
import "./styles/intro.css";
import { openNews, startIntro } from "./views/intro";
import { openOnboarding } from "./views/onboarding";
import { attachTooltip, el, icon } from "./dom";
import { brandLogoIcon } from "./agents";
import { language, t } from "./i18n";
import { checkUpdate, inDesktop, notify, perform, updateSettings } from "./api";
import { applyPreferences, hydrateCachedPreferences, onLanguageChanged, pushToast, setSidebarCollapsed, sidebarCollapsed, state } from "./state";
import { buildCommands, initPalette } from "./commandPalette";
import { onViewChanged, renderAll, renderCurrent, switchView, viewIds } from "./views/nav";
import { registerOverview } from "./views/overview";
import { registerSources, resetSourcesCache } from "./views/sources";
import { refreshSessions, registerSessions, resetSessionsCache } from "./views/sessions";
import { registerCards, resetCardsCache } from "./views/cards";
import { registerDevices, resetDevicesCache, tickInviteCountdown } from "./views/devices";
import { registerSettings, resetSettingsCache } from "./views/settings";
import { APP_VERSION } from "./version";
import { isMacOS, modKeyLabel } from "./platform";
import { bootPreviewWindow } from "./previewWindow";
import { broadcastPreferences } from "./api";
import { onPreferencesApplied } from "./state";

// First executable statement: restore theme/density/language from the local
// cache before the shell is built, eliminating the white first-frame flash.
hydrateCachedPreferences();

const navMeta: { view: (typeof viewIds)[number]; icon: Parameters<typeof icon>[0]; label: () => string }[] = [
  { view: "overview", icon: "grid", label: () => t("navOverview") },
  { view: "sources", icon: "folder", label: () => t("navSources") },
  { view: "sessions", icon: "chat", label: () => t("navSessions") },
  { view: "cards", icon: "book", label: () => t("navCards") },
  { view: "devices", icon: "devices", label: () => t("navDevices") },
  { view: "settings", icon: "gear", label: () => t("navSettings") },
];

function navBadgeText(view: string): string {
  const data = state.data;
  if (view === "sources") {
    const agents = new Set((data?.sources ?? []).map((s) => s.agent.toLowerCase())).size;
    return String(agents || 0);
  }
  if (view === "sessions") {
    const totalFiles = (data?.index?.local_files ?? 0) + (data?.index?.remote_files ?? 0);
    return totalFiles > 0 ? totalFiles.toLocaleString("en-US") : "0";
  }
  if (view === "devices") {
    const peers = data?.lan?.peers ?? [];
    const online = peers.filter((p) => p.connected).length;
    return `${online}/${peers.length}`;
  }
  return "";
}

function buildSidebar(): void {
  const sidebar = document.getElementById("sidebar");
  if (!sidebar) return;
  sidebar.replaceChildren();

  const brandRow = el("div", "brand-row");
  const brand = el("div", "brand");
  const brandIcon = el("div", "brand-icon");
  const logo = brandLogoIcon(30);
  if (logo) brandIcon.append(logo);
  else brandIcon.append(icon("archive", 18));
  const brandText = el("div", "brand-text");
  const title = el("div", "brand-title", "SessionAtlas");
  const sub = el("div", "brand-sub");
  const version = el("button", "ver-pill", `v${APP_VERSION}`);
  version.type = "button";
  version.onclick = () => openNews();
  attachTooltip(version, t("whatsNew"));
  sub.append(el("span", "", t("brandSub")), version);
  brandText.append(title, sub);
  brand.append(brandIcon, brandText);

  const collapseBtn = el("button", "sidebar-collapse-btn");
  collapseBtn.type = "button";
  collapseBtn.id = "sidebar-collapse";
  collapseBtn.append(icon("panel", 14));
  attachTooltip(collapseBtn, () => (sidebarCollapsed() ? t("sidebarExpand") : t("sidebarCollapse")) + ` · ${modKeyLabel()}B`);
  collapseBtn.addEventListener("click", toggleSidebar);
  brandRow.append(brand, collapseBtn);
  sidebar.append(brandRow);

  const cmdTrigger = el("button", "cmd-trigger");
  cmdTrigger.type = "button";
  cmdTrigger.id = "open-cmd";
  const cmdLeft = el("span", "cmd-trigger-left");
  cmdLeft.append(icon("search", 14), el("span", "", t("quickCmd")));
  cmdTrigger.append(cmdLeft, el("span", "kbd", isMacOS() ? "⌘K" : "Ctrl K"));
  attachTooltip(cmdTrigger, () => t("tipCmdTrigger"));
  cmdTrigger.addEventListener("click", () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
  });
  sidebar.append(cmdTrigger);

  sidebar.append(el("div", "nav-group-label", t("navGroup")));
  const navList = el("nav", "nav-list");
  navList.id = "nav-list";
  for (const meta of navMeta) {
    const item = el("button", `nav-item${state.view === meta.view ? " is-active" : ""}`);
    item.type = "button";
    item.dataset.view = meta.view;
    const left = el("span", "nav-item-left");
    left.append(icon(meta.icon, 16), el("span", "nav-item-label", meta.label()));
    item.append(left);
    if (meta.view !== "settings") {
      const badge = el("span", "nav-badge", "");
      badge.id = `badge-${meta.view}`;
      item.append(badge);
    }
    // Collapsed mode relies on tooltips to reveal the label + live badge.
    attachTooltip(item, () => {
      const badgeText = navBadgeText(meta.view);
      const label = meta.label();
      return badgeText ? `${label} · ${badgeText}` : label;
    });
    item.addEventListener("click", () => switchView(meta.view));
    navList.append(item);
  }
  sidebar.append(navList);
  sidebar.append(el("div", "sidebar-spacer"));

  const chip = el("div", "device-chip");
  const chipRow = el("div", "device-chip-row");
  // Friendly device label first; the raw ID only appears in the hover tooltip.
  const chipName = el("span", "device-chip-name", state.data?.device_label || state.data?.device_id || "…");
  chipName.id = "sidebar-device-name";
  attachTooltip(chipName, () => `${t("tipDeviceChip")}\n${state.data?.device_id ?? ""}`);
  const dot = el("span", "status-dot");
  dot.id = "sidebar-status-dot";
  attachTooltip(dot, () => t("tipStatusDot"));
  chipRow.append(chipName, dot);
  const chipSub = el("div", "device-chip-sub");
  chipSub.append(el("span", "", "Syncthing v2.1.7"), el("span", "", ""));
  chipSub.lastChild!.textContent = t("lanReady");
  chipSub.lastElementChild!.id = "sidebar-lan-label";
  const scanLine = el("div", "device-chip-scan");
  scanLine.id = "sidebar-scan-line";
  chip.append(chipRow, chipSub, scanLine);
  sidebar.append(chip);

  const tools = el("div", "sidebar-tools");
  const themeBtn = el("button", "tool-btn");
  themeBtn.type = "button";
  themeBtn.id = "toggle-theme";
  const themeLabel = el("span", "", t("themeDark"));
  themeLabel.id = "theme-label";
  themeBtn.append(icon("sun", 13), themeLabel);
  attachTooltip(themeBtn, () => t("tipThemeToggle"));
  themeBtn.addEventListener("click", toggleTheme);
  const langBtn = el("button", "tool-btn");
  langBtn.type = "button";
  langBtn.id = "toggle-lang";
  const langLabel = el("span", "", t("langToggle"));
  langLabel.id = "lang-label";
  langBtn.append(icon("globe", 13), langLabel);
  attachTooltip(langBtn, () => t("tipLangToggle"));
  langBtn.addEventListener("click", toggleLanguage);
  tools.append(themeBtn, langBtn);
  sidebar.append(tools);
}

function toggleSidebar(): void {
  setSidebarCollapsed(!sidebarCollapsed());
  const btn = document.getElementById("sidebar-collapse");
  if (btn) {
    btn.replaceChildren(icon("panel", 14));
    // Keep the tooltip text in sync with the new state.
    btn.dispatchEvent(new Event("mouseleave"));
  }
}

function toggleTheme(): void {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  void updateSettings({ theme: next });
}

function toggleLanguage(): void {
  const next = language() === "zh" ? "en" : "zh";
  void updateSettings({ language: next });
}

function renderShell(): void {
  buildSidebar();
  renderAll();
  renderSidebarStatus();
}

function renderSidebarStatus(): void {
  const data = state.data;
  for (const meta of navMeta) {
    if (meta.view === "settings") continue;
    const badge = document.getElementById(`badge-${meta.view}`);
    if (badge) badge.textContent = navBadgeText(meta.view);
  }
  const name = document.getElementById("sidebar-device-name");
  if (name) {
    // Friendly label first; raw ID stays in the tooltip only.
    name.textContent = data?.device_label || data?.device_id || "…";
  }
  const dot = document.getElementById("sidebar-status-dot");
  if (dot) dot.classList.toggle("is-offline", data?.lan?.running !== true);
  const lanLabel = document.getElementById("sidebar-lan-label");
  if (lanLabel) lanLabel.textContent = data?.lan?.running ? t("lanReady") : t("lanStopped");
  const themeLabel = document.getElementById("theme-label");
  if (themeLabel) themeLabel.textContent = document.documentElement.dataset.theme === "dark" ? t("themeLight") : t("themeDark");
  for (const meta of navMeta) {
    const item = document.querySelector(`#nav-list .nav-item[data-view="${meta.view}"]`);
    if (item) {
      item.classList.toggle("is-active", state.view === meta.view);
      const label = item.querySelector(".nav-item-left .nav-item-label");
      if (label) label.textContent = meta.label();
    }
  }
  const cmdText = document.querySelector("#open-cmd .cmd-trigger-left span");
  if (cmdText) cmdText.textContent = t("quickCmd");
  const brandSub = document.querySelector(".brand-sub span:first-child");
  if (brandSub) brandSub.textContent = t("brandSub");
  // Lightweight status line replacing the removed global topbar.
  const scanLine = document.getElementById("sidebar-scan-line");
  if (scanLine) {
    const interval = state.prefs.scan_interval_sec;
    if (data?.last_run?.finished_at) {
      const ago = Math.max(0, Math.round((Date.now() - Date.parse(data.last_run.finished_at)) / 1000));
      scanLine.textContent = t("lastScan", { sec: interval, ago: ago === 0 ? t("syncJustNow") : t("syncAgo", { n: ago }) });
    } else {
      scanLine.textContent = t("lastScanNever", { sec: interval });
    }
    scanLine.classList.toggle("is-stale", state.stale || !data?.lan?.running);
  }
}

let pollTimer: number | undefined;
let introChecked = false;

function checkIntro(): void {
  if (!state.data || introChecked) return;
  introChecked = true;
  startIntro(state.data.created_version, openOnboarding);
}

function startPolling(): void {
  if (pollTimer !== undefined) return;
  pollTimer = window.setInterval(() => {
    if (!document.hidden) void poll();
  }, 5000);
}

async function poll(): Promise<void> {
  const before = state.data?.index?.updated_at;
  const hadErrors = state.data?.index?.errors.length ?? 0;
  await perform("status", true);
  checkIntro();
  const after = state.data?.index?.updated_at;
  renderSidebarStatus();
  renderCurrent();
  if (after && after !== before && state.view === "sessions") {
    void refreshSessions();
  }
  const errors = state.data?.index?.errors.length ?? 0;
  if (errors > hadErrors) {
    void notify("SessionAtlas", t("kpiErrors", { n: errors }));
  }
}

async function main(): Promise<void> {
  registerOverview();
  registerSources();
  registerSessions();
  registerCards();
  registerDevices();
  registerSettings();
  // Broadcast theme/density/language changes to the standalone preview window.
  onPreferencesApplied((prefs) => broadcastPreferences(prefs));
  window.addEventListener("sessionatlas:preferences", () => {
    renderSidebarStatus();
    if (state.view === "settings") renderCurrent();
  });
  // Restore the persisted sidebar collapse state before first paint.
  setSidebarCollapsed(sidebarCollapsed());
  buildSidebar();
  switchView("overview");

  initPalette(buildCommands(toggleTheme, toggleLanguage, () => void perform("invite")));
  window.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
      event.preventDefault();
      toggleSidebar();
    }
  });
  onViewChanged(() => {
    renderSidebarStatus();
  });
  onLanguageChanged(() => {
    resetSourcesCache();
    resetSessionsCache();
    resetCardsCache();
    resetDevicesCache();
    resetSettingsCache();
    renderShell();
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (state.prefs.theme === "system") applyPreferences(state.prefs);
  });

  window.setInterval(tickInviteCountdown, 1000);

  if (!inDesktop()) {
    pushToast("此界面需要在 Tauri 桌面应用中运行；浏览器预览无法连接本机服务。", "warning");
    return;
  }

  const data = await perform("status", true);
  if (data) {
    renderShell();
    checkIntro();
    // Populate the overview "recent sessions" feed before the user opens the
    // session browser for the first time.
    void refreshSessions();
    if (data.preferences.auto_check_updates) void checkUpdate();
  }
  startPolling();
  void perform("discover", true).then(() => {
    renderSidebarStatus();
    renderCurrent();
  });
}

const previewParams = new URLSearchParams(window.location.search);
if (previewParams.get("window") === "preview") {
  void bootPreviewWindow();
} else {
  void main();
}
