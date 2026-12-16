// Settings & diagnostics view: appearance, storage, system, updates, logs.
import { button, completeTooltips, copyText, el, icon, setButtonBusy, switchInput, attachTooltip } from "../dom";
import { language, t } from "../i18n";
import { APP_VERSION } from "../version";
import { openNews } from "./intro";
import { openOnboarding } from "./onboarding";
import {
  checkUpdate,
  exportDiagnostics,
  fetchTemplates,
  getAutostart,
  openUrl,
  readLogs,
  setAutostart,
  setUpdateToken,
  updateSettings,
} from "../api";
import { pushToast, state } from "../state";
import { registerView } from "./nav";
import { buildAISettingsMount, refreshAISettings } from "./settingsAI";
import { buildIntegrationSettingsMount, refreshIntegrationSettings } from "./settingsIntegrations";

let signature = "";
let built = false;
let settingsSearchQuery = "";

const NAV_SECTIONS: { id: string; labelKey: string }[] = [
  { id: "sec-appearance", labelKey: "navSecAppearance" },
  { id: "sec-preview", labelKey: "navSecPreview" },
  { id: "sec-ai-models", labelKey: "navSecAIModels" },
  { id: "sec-ai-privacy", labelKey: "navSecAIPrivacy" },
  { id: "sec-ai-title", labelKey: "navSecAITitle" },
  { id: "sec-ai-sync", labelKey: "navSecAISync" },
  { id: "sec-lan-web", labelKey: "navSecLANWeb" },
  { id: "sec-mcp", labelKey: "navSecMCP" },
  { id: "sec-versions", labelKey: "navSecVersions" },
  { id: "sec-storage", labelKey: "navSecStorage" },
  { id: "sec-system", labelKey: "navSecSystem" },
  { id: "sec-updates", labelKey: "navSecUpdates" },
  { id: "sec-diag", labelKey: "navSecDiag" },
];

function settingsRow(title: string, desc: string, control: HTMLElement): HTMLElement {
  const row = el("div", "settings-row");
  const text = el("div");
  text.append(el("div", "settings-row-title", title), el("div", "settings-row-desc", desc));
  row.append(text, control);
  return row;
}

function selectControl(options: [string, string][], value: string, onChange: (value: string) => void, tooltip?: string): HTMLSelectElement {
  const select = el("select", "select");
  select.style.width = "150px";
  for (const [val, label] of options) select.append(new Option(label, val));
  select.value = value;
  if (tooltip) attachTooltip(select, tooltip);
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

export function applySettingsSearch(): void {
  const container = document.getElementById("view-settings");
  if (!container) return;
  const q = settingsSearchQuery.trim().toLowerCase();
  const zh = language() === "zh";
  const clearBtn = document.getElementById("settings-search-clear");
  const countEl = document.getElementById("settings-search-count");
  const emptyEl = document.getElementById("settings-search-empty");
  if (clearBtn) clearBtn.hidden = q.length === 0;

  const cards = Array.from(container.querySelectorAll<HTMLElement>(".settings-section .card[id]"));
  const visibleIds = new Set<string>();
  let matchedRows = 0;

  const textOfNode = (node: HTMLElement): string => {
    let txt = (node.textContent ?? "").toLowerCase();
    for (const inp of Array.from(node.querySelectorAll<HTMLInputElement>("input"))) {
      if (inp.type !== "password") {
        txt += " " + (inp.value ?? "").toLowerCase() + " " + (inp.placeholder ?? "").toLowerCase();
      }
    }
    return txt;
  };

  for (const card of cards) {
    const rows = Array.from(
      card.querySelectorAll<HTMLElement>(":scope > .settings-row, :scope > .token-row, .ai-provider-card, .ai-route-row"),
    );
    if (!q) {
      card.hidden = false;
      for (const r of rows) r.hidden = false;
      visibleIds.add(card.id);
      continue;
    }
    const headText = Array.from(card.querySelectorAll<HTMLElement>(":scope > .card-title, :scope > .card-subtitle, :scope > .card-header, :scope > button"))
      .map((n) => (n.textContent ?? "").toLowerCase())
      .join(" ");
    const headerMatches = headText.includes(q);
    if (headerMatches) {
      card.hidden = false;
      for (const r of rows) r.hidden = false;
      visibleIds.add(card.id);
      matchedRows += Math.max(1, rows.length);
      continue;
    }
    if (rows.length > 0) {
      let anyRow = false;
      for (const r of rows) {
        const hit = textOfNode(r).includes(q);
        r.hidden = !hit;
        if (hit) {
          anyRow = true;
          matchedRows += 1;
        }
      }
      card.hidden = !anyRow;
      if (anyRow) visibleIds.add(card.id);
    } else {
      const hit = textOfNode(card).includes(q);
      card.hidden = !hit;
      if (hit) {
        visibleIds.add(card.id);
        matchedRows += 1;
      }
    }
  }

  for (const navItem of Array.from(container.querySelectorAll<HTMLElement>(".settings-nav .nav-item"))) {
    const target = navItem.dataset.target ?? "";
    navItem.hidden = Boolean(q) && !visibleIds.has(target);
  }
  if (countEl) {
    countEl.hidden = !q;
    countEl.textContent = zh
      ? `匹配 ${visibleIds.size} 个分组 · ${matchedRows} 项`
      : `${visibleIds.size} section(s) · ${matchedRows} match(es)`;
  }
  if (emptyEl) {
    emptyEl.hidden = !q || visibleIds.size > 0;
  }
}

function buildStatic(container: HTMLElement): void {
  const zh = language() === "zh";
  const searchBar = el("div", "settings-search-bar card");
  const searchIcon = el("span", "settings-search-icon");
  searchIcon.append(icon("search", 14));
  const searchInput = el("input", "settings-search-input");
  searchInput.type = "search";
  searchInput.id = "settings-search-input";
  searchInput.placeholder = zh
    ? "搜索设置项、AI 供应商、脱敏、短标题、同步、快捷键…"
    : "Search settings, AI providers, redaction, short titles, sync…";
  searchInput.value = settingsSearchQuery;
  const searchCount = el("span", "settings-search-count");
  searchCount.id = "settings-search-count";
  searchCount.hidden = true;
  const searchClear = el("button", "icon-btn settings-search-clear");
  searchClear.type = "button";
  searchClear.id = "settings-search-clear";
  searchClear.hidden = true;
  searchClear.append(icon("x", 13));
  attachTooltip(searchClear, zh ? "清空搜索" : "Clear search");
  searchClear.addEventListener("click", () => {
    settingsSearchQuery = "";
    searchInput.value = "";
    applySettingsSearch();
    searchInput.focus();
  });
  searchInput.addEventListener("input", () => {
    settingsSearchQuery = searchInput.value;
    applySettingsSearch();
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && searchInput.value) {
      e.preventDefault();
      settingsSearchQuery = "";
      searchInput.value = "";
      applySettingsSearch();
    }
  });
  searchBar.append(searchIcon, searchInput, searchCount, searchClear);
  container.append(searchBar);

  const grid = el("div", "settings-grid");
  const nav = el("div", "settings-nav card");
  nav.style.padding = "8px";
  const navItems: HTMLElement[] = [];
  for (const section of NAV_SECTIONS) {
    const item = el("button", "nav-item");
    item.type = "button";
    item.dataset.target = section.id;
    // Fix: anchor buttons must actually carry their localized titles.
    item.append(el("span", "nav-item-left", t(section.labelKey)));
    item.addEventListener("click", () => {
      document.getElementById(section.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      navItems.forEach((other) => other.classList.toggle("is-active", other === item));
    });
    nav.append(item);
    navItems.push(item);
  }
  grid.append(nav);

  const column = el("div", "settings-section");

  const appearance = el("div", "card");
  appearance.id = "sec-appearance";
  appearance.append(el("div", "card-title", t("appearanceTitle")));
  const themeSelect = selectControl(
    [["system", t("themeSystem")], ["light", t("themeLight")], ["dark", t("themeDark")]],
    state.prefs.theme,
    (value) => void updateSettings({ theme: value }),
    t("tipThemeSelect"),
  );
  themeSelect.id = "setting-theme";
  appearance.append(settingsRow(t("themeField"), t("themeDesc"), themeSelect));
  const densitySelect = selectControl(
    [["comfortable", t("densityComfortable")], ["compact", t("densityCompact")]],
    state.prefs.density,
    (value) => void updateSettings({ density: value }),
    t("tipDensitySelect"),
  );
  densitySelect.id = "setting-density";
  appearance.append(settingsRow(t("densityField"), t("densityDesc"), densitySelect));
  const langSelect = selectControl(
    [["zh", "简体中文"], ["en", "English"]],
    state.prefs.language,
    (value) => void updateSettings({ language: value }),
    t("tipLangSelect"),
  );
  langSelect.id = "setting-lang";
  appearance.append(settingsRow(t("languageField"), t("languageDesc"), langSelect));
  appearance.append(button(t("welcomeAgain"), openOnboarding, { icon: "globe", small: true }));
  column.append(appearance);

  const previewSec = el("div", "card");
  previewSec.id = "sec-preview";
  previewSec.append(el("div", "card-title", t("previewSettingsTitle")));
  const previewModeSelect = selectControl(
    [["drawer", t("previewModeDrawer")], ["window", t("previewModeWindow")]],
    state.prefs.default_preview_mode === "window" ? "window" : "drawer",
    (value) => void updateSettings({ default_preview_mode: value === "window" ? "window" : "drawer" }),
  );
  previewModeSelect.id = "setting-preview-mode";
  previewModeSelect.style.width = "190px";
  previewSec.append(settingsRow(t("defaultPreviewModeField"), t("defaultPreviewModeDesc"), previewModeSelect));
  const backdropCloseBox = el("span");
  backdropCloseBox.id = "drawer-backdrop-switch";
  previewSec.append(settingsRow(t("drawerBackdropCloseField"), t("drawerBackdropCloseDesc"), backdropCloseBox));
  const autoFollowBox = el("span");
  autoFollowBox.id = "autofollow-switch";
  previewSec.append(settingsRow(t("autoFollowPreviewField"), t("autoFollowPreviewDesc"), autoFollowBox));
  const searchThinkBox = el("span");
  searchThinkBox.id = "search-thinking-switch";
  previewSec.append(settingsRow(t("searchIncludeThinkingField"), t("searchIncludeThinkingDesc"), searchThinkBox));
  const expandSysBox = el("span");
  expandSysBox.id = "expand-sys-switch";
  previewSec.append(settingsRow(t("expandSystemPromptField"), t("expandSystemPromptDesc"), expandSysBox));
  const expandThinkBox = el("span");
  expandThinkBox.id = "expand-think-switch";
  previewSec.append(settingsRow(t("expandThinkingField"), t("expandThinkingDesc"), expandThinkBox));
  const expandToolsBox = el("span");
  expandToolsBox.id = "expand-tools-switch";
  previewSec.append(settingsRow(t("expandToolsField"), t("expandToolsDesc"), expandToolsBox));
  const preferOrigTitleBox = el("span");
  preferOrigTitleBox.id = "prefer-orig-title-switch";
  previewSec.append(settingsRow(t("preferOriginalTitleField"), t("preferOriginalTitleDesc"), preferOrigTitleBox));
  column.append(previewSec);

  buildAISettingsMount(column);
  buildIntegrationSettingsMount(column);

  const storage = el("div", "card");
  storage.id = "sec-storage";
  storage.append(el("div", "card-title", t("storageSettingsTitle")));
  const scanSelect = selectControl(
    [["15", t("scan15")], ["30", t("scan30")], ["60", t("scan60")]],
    String(state.prefs.scan_interval_sec),
    (value) => void updateSettings({ scan_interval_sec: Number(value) }),
    t("tipScanSelect"),
  );
  scanSelect.id = "setting-scan";
  storage.append(settingsRow(t("scanIntervalField"), t("scanIntervalDesc"), scanSelect));
  // Plain-language explanation of what the AgentsView template is for.
  const templateIntro = el("div", "identity-hint", t("templateHint"));
  storage.append(templateIntro);
  const templateHead = el("div");
  templateHead.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin: 12px 0 8px";
  templateHead.append(
    el("span", "", t("templatePreview")),
    button(t("copyTemplate"), async () => {
      const ok = await copyText(state.settings.template);
      pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
    }, { small: true, tooltip: t("tipCopyPathBtn") }),
  );
  const templatePre = el("pre", "log-box");
  templatePre.id = "template-pre";
  templatePre.style.marginTop = "0";
  templatePre.style.whiteSpace = "pre-wrap";
  storage.append(templateHead, templatePre);
  column.append(storage);

  const system = el("div", "card");
  system.id = "sec-system";
  system.append(el("div", "card-title", t("systemTitle")));
  const autostartBox = el("span");
  autostartBox.id = "autostart-switch";
  system.append(settingsRow(t("autostartField"), t("autostartDesc"), autostartBox));
  const minimizeBox = el("span");
  minimizeBox.id = "minimize-switch";
  system.append(settingsRow(t("minimizeField"), t("minimizeDesc"), minimizeBox));
  const notifyBox = el("span");
  notifyBox.id = "notify-switch";
  system.append(settingsRow(t("notifyField"), t("notifyDesc"), notifyBox));
  column.append(system);

  const updates = el("div", "card");
  updates.id = "sec-updates";
  const updatesHeader = el("div", "card-header");
  updatesHeader.style.marginBottom = "8px";
  const updatesHead = el("div");
  const versionSub = el("div", "card-subtitle", t("versionSub", { version: APP_VERSION }));
  versionSub.id = "version-sub";
  updatesHead.append(el("div", "card-title", t("updatesTitle")), versionSub);
  const checkBtn = button(t("checkNow"), () => {
    setButtonBusy(checkBtn, true, t("checking"));
    void checkUpdate().then(renderUpdateResult).finally(() => setButtonBusy(checkBtn, false));
  }, { primary: true, small: true, tooltip: t("tipCheckNow") });
  checkBtn.id = "check-update-button";
  const updateActions = el("div", "page-actions");
  updateActions.append(button(t("whatsNew"), () => openNews(), { small: true, icon: "book" }), checkBtn);
  updatesHeader.append(updatesHead, updateActions);
  updates.append(updatesHeader);
  const autoCheckBox = el("span");
  autoCheckBox.id = "autocheck-switch";
  updates.append(settingsRow(t("autoCheckField"), t("autoCheckDesc"), autoCheckBox));

  // Optional read-only GitHub token for update checks.
  const tokenRow = el("div", "token-row");
  const tokenLeft = el("div");
  tokenLeft.append(el("div", "settings-row-title", t("tokenField")));
  tokenLeft.append(el("div", "settings-row-desc", t("tokenDesc")));
  const tokenState = el("div", "token-state", "");
  tokenState.id = "token-state";
  tokenLeft.append(tokenState);
  const tokenControls = el("div");
  tokenControls.style.cssText = "display:flex;gap:6px;align-items:center;flex:none";
  const tokenInput = el("input", "input");
  tokenInput.type = "password";
  tokenInput.id = "update-token-input";
  tokenInput.placeholder = t("tokenPlaceholder");
  tokenInput.style.width = "220px";
  attachTooltip(tokenInput, () => t("tipTokenInput"));
  const tokenSaveBtn = button(t("tokenSave"), () => {
    const token = tokenInput.value;
    setButtonBusy(tokenSaveBtn, true, t("checking"));
    void setUpdateToken(token).then((ok) => {
      setButtonBusy(tokenSaveBtn, false);
      if (ok) {
        tokenInput.value = "";
        pushToast(t("tokenSaved"), "success");
        renderUpdateResult();
      }
    });
  }, { small: true, tooltip: t("tipTokenSave") });
  tokenControls.append(tokenInput, tokenSaveBtn);
  tokenRow.append(tokenLeft, tokenControls);
  updates.append(tokenRow);

  const result = el("div", "update-result");
  result.id = "update-result";
  result.hidden = true;
  updates.append(result);
  column.append(updates);

  const diag = el("div", "card");
  diag.id = "sec-diag";
  const diagHeader = el("div", "card-header");
  diagHeader.style.marginBottom = "8px";
  const diagHead = el("div");
  diagHead.append(el("div", "card-title", t("diagTitle")), el("div", "card-subtitle", t("diagSub")));
  const diagActions = el("div");
  diagActions.style.cssText = "display:flex;gap:6px";
  const logSelect = el("select", "select");
  logSelect.style.height = "28px";
  logSelect.id = "log-filter";
  logSelect.append(new Option(t("logAll"), "all"), new Option(t("logWarn"), "warn"));
  attachTooltip(logSelect, () => t("tipLogFilter"));
  logSelect.addEventListener("change", () => {
    state.settings.logLevel = logSelect.value;
    void readLogs(logSelect.value);
  });
  const exportBtn = button(t("exportDiag"), () => {
    setButtonBusy(exportBtn, true);
    void exportDiagnostics().then((report) => {
      setButtonBusy(exportBtn, false);
      if (!report) return;
      pushToast(t("diagExported"), "success");
      showDiagnosticsModal(report);
    });
  }, { small: true, tooltip: t("tipExportDiag") });
  diagActions.append(logSelect, exportBtn);
  diagHeader.append(diagHead, diagActions);
  diag.append(diagHeader);
  const logBox = el("div", "log-box");
  logBox.id = "log-box";
  diag.append(logBox);
  column.append(diag);

  const searchEmpty = el("div", "card settings-search-empty");
  searchEmpty.id = "settings-search-empty";
  searchEmpty.hidden = true;
  searchEmpty.append(
    el("div", "settings-row-title", zh ? "未找到匹配的设置项" : "No matching settings"),
    el("div", "settings-row-desc", zh ? "试试更换关键词，例如：供应商、轮次、脱敏、主题、局域网" : "Try another keyword such as provider, turns, redaction, theme, LAN"),
  );
  column.append(searchEmpty);

  grid.append(column);
  container.append(grid);
  built = true;
}

function showDiagnosticsModal(report: string): void {
  const root = document.getElementById("modal-root");
  if (!root) return;
  const backdrop = el("div", "modal-backdrop");
  const card = el("div", "modal-card wide");
  const body = el("div", "modal-body");
  body.append(el("div", "modal-title", t("diagTitleModal")));
  const pre = el("pre", "modal-code", report);
  body.append(pre);
  const actions = el("div", "modal-actions");
  actions.append(
    button(t("diagCopy"), async () => {
      const ok = await copyText(report);
      pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
    }),
    button(t("cancel"), () => backdrop.remove(), { primary: true }),
  );
  card.append(body, actions);
  backdrop.append(card);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  root.append(backdrop);
}

function renderUpdateResult(): void {
  const box = document.getElementById("update-result");
  if (!box) return;
  const info = state.data?.update;
  box.hidden = false;
  box.classList.toggle("is-error", Boolean(info?.error));
  box.replaceChildren();
  if (!info) return;
  if (info.error) {
    box.append(el("span", "", t("updateFailed", { error: info.error })));
    if (info.auth_required) {
      box.append(el("div", "update-auth-hint", t("updateAuthHint")));
    }
    if (info.release_url) {
      box.append(
        button(t("viewRelease"), () => void openUrl(info.release_url!), { small: true, ghost: true }),
      );
    }
    return;
  }
  if (info.has_update) {
    const line = el("span", "", t("updateAvailable", { version: info.latest }));
    box.append(line);
    if (info.release_url) {
      box.append(
        button(t("viewRelease"), () => void openUrl(info.release_url!), { small: true, ghost: true }),
      );
    }
  } else {
    box.textContent = t("upToDate", { version: info.current });
  }
}

function render(): void {
  const container = document.getElementById("view-settings");
  if (!container) return;
  if (!built || container.childElementCount === 0) {
    container.replaceChildren();
    buildStatic(container);
    // Read-only queries now run on the parallel read channel: none of these
    // get silently dropped when another request is in flight.
    void readLogs(state.settings.logLevel);
    void fetchTemplates();
    void getAutostart().then((enabled) => {
      if (enabled !== null) state.settings.autostart = enabled;
      renderSwitches();
    });
  }
  const next = JSON.stringify([state.prefs, state.settings.logLevel, state.data?.logs?.lines, state.data?.template?.content, state.data?.update, state.settings.autostart, languageKey()]);
  if (next === signature) return;
  signature = next;

  const themeSelect = document.getElementById("setting-theme") as HTMLSelectElement | null;
  if (themeSelect && themeSelect.value !== state.prefs.theme) themeSelect.value = state.prefs.theme;
  const densitySelect = document.getElementById("setting-density") as HTMLSelectElement | null;
  if (densitySelect && densitySelect.value !== state.prefs.density) densitySelect.value = state.prefs.density;
  const langSelect = document.getElementById("setting-lang") as HTMLSelectElement | null;
  if (langSelect && langSelect.value !== state.prefs.language) langSelect.value = state.prefs.language;
  const previewModeSelect = document.getElementById("setting-preview-mode") as HTMLSelectElement | null;
  const desiredMode = state.prefs.default_preview_mode === "window" ? "window" : "drawer";
  if (previewModeSelect && previewModeSelect.value !== desiredMode) previewModeSelect.value = desiredMode;
  const scanSelect = document.getElementById("setting-scan") as HTMLSelectElement | null;
  if (scanSelect && scanSelect.value !== String(state.prefs.scan_interval_sec)) scanSelect.value = String(state.prefs.scan_interval_sec);
  const versionSub = document.getElementById("version-sub");
  if (versionSub) versionSub.textContent = t("versionSub", { version: APP_VERSION });

  // Anchor nav labels refresh on language switch (they were the blank bug).
  for (const section of NAV_SECTIONS) {
    const item = document.querySelector(`#view-settings .nav-item[data-target="${section.id}"] .nav-item-left`);
    if (item) item.textContent = t(section.labelKey);
  }
  const searchIn = document.getElementById("settings-search-input") as HTMLInputElement | null;
  if (searchIn) {
    searchIn.placeholder = language() === "zh"
      ? "搜索设置项、AI 供应商、脱敏、短标题、同步、快捷键…"
      : "Search settings, AI providers, redaction, short titles, sync…";
  }
  if (!document.querySelector("#ai-settings-mount .card")) refreshAISettings();
  refreshIntegrationSettings(false);
  applySettingsSearch();

  const templatePre = document.getElementById("template-pre");
  if (templatePre) {
    const content = state.data?.template?.content ?? "";
    templatePre.replaceChildren();
    if (content.trim()) {
      templatePre.textContent = content;
    } else {
      // Clear empty state with an actionable hint instead of a blank box.
      const empty = el("div", "template-empty");
      empty.append(el("span", "", t("templateEmpty")));
      templatePre.append(empty);
    }
  }

  const tokenState = document.getElementById("token-state");
  if (tokenState) {
    const configured = state.data?.update?.token_configured === true;
    tokenState.textContent = configured ? t("tokenConfigured") : t("tokenNotConfigured");
    tokenState.classList.toggle("is-on", configured);
  }

  const logBox = document.getElementById("log-box");
  if (logBox) {
    const lines = state.data?.logs?.lines ?? [];
    logBox.replaceChildren();
    if (!lines.length) {
      const emptyText = state.settings.logLevel === "all" ? t("logsEmptyAll") : t("logsEmpty");
      logBox.append(el("div", "log-line log-empty-line", emptyText));
    }
    for (const line of lines) {
      const row = el("div", "log-line");
      const levelClass = line.level === "WARN" ? "log-lvl-warn" : line.level === "ERROR" ? "log-lvl-err" : line.level === "INFO" ? "log-lvl-info" : "log-lvl-unknown";
      const level = el("span", levelClass, `[${line.level}]`);
      const text = el("span", "", line.text);
      text.style.cssText = "min-width:0;word-break:break-all";
      row.append(level, text);
      logBox.append(row);
    }
  }
  renderSwitches();
  completeTooltips(container);
  if (state.data?.update) renderUpdateResult();
  const checkBtn = document.getElementById("check-update-button");
  if (checkBtn instanceof HTMLButtonElement) {
    setButtonBusy(checkBtn, state.settings.checkingUpdate, t("checking"));
  }
}

/** Forces a re-render when the active language changes. */
function languageKey(): string {
  return document.documentElement.lang;
}

function renderSwitches(): void {
  const autostartBox = document.getElementById("autostart-switch");
  if (autostartBox) {
    autostartBox.replaceChildren(
      switchInput(state.settings.autostart === true, (checked) => {
        void setAutostart(checked).then((saved) => {
          if (saved) {
            state.settings.autostart = checked;
            pushToast(t("autostartUpdated"), "success");
          }
          renderSwitches();
        });
      }, false, t("tipAutostartSwitch")),
    );
  }
  const minimizeBox = document.getElementById("minimize-switch");
  if (minimizeBox) {
    minimizeBox.replaceChildren(
      switchInput(state.prefs.minimize_to_tray, (checked) => void updateSettings({ minimize_to_tray: checked }), false, t("tipMinimizeSwitch")),
    );
  }
  const notifyBox = document.getElementById("notify-switch");
  if (notifyBox) {
    notifyBox.replaceChildren(
      switchInput(state.prefs.notify_events, (checked) => void updateSettings({ notify_events: checked }), false, t("tipNotifySwitch")),
    );
  }
  const autoCheckBox = document.getElementById("autocheck-switch");
  if (autoCheckBox) {
    autoCheckBox.replaceChildren(
      switchInput(state.prefs.auto_check_updates, (checked) => void updateSettings({ auto_check_updates: checked }), false, t("tipAutoCheckSwitch")),
    );
  }
  const bindSwitch = (id: string, checked: boolean, onChange: (value: boolean) => void): void => {
    const host = document.getElementById(id);
    if (host) host.replaceChildren(switchInput(checked, onChange, false, host.closest(".settings-row")?.querySelector(".settings-row-desc")?.textContent ?? undefined));
  };
  bindSwitch("drawer-backdrop-switch", state.prefs.drawer_backdrop_close !== false, (v) => void updateSettings({ drawer_backdrop_close: v }));
  bindSwitch("autofollow-switch", state.prefs.auto_follow_preview !== false, (v) => void updateSettings({ auto_follow_preview: v }));
  bindSwitch("search-thinking-switch", state.prefs.search_include_thinking === true, (v) => void updateSettings({ search_include_thinking: v }));
  bindSwitch("expand-sys-switch", state.prefs.preview_expand_system_prompt === true, (v) => void updateSettings({ preview_expand_system_prompt: v }));
  bindSwitch("expand-think-switch", state.prefs.preview_expand_thinking === true, (v) => void updateSettings({ preview_expand_thinking: v }));
  bindSwitch("expand-tools-switch", state.prefs.preview_expand_tools === true, (v) => void updateSettings({ preview_expand_tools: v }));
  bindSwitch("prefer-orig-title-switch", state.prefs.prefer_original_title === true, (v) => void updateSettings({ prefer_original_title: v }));
}

export function registerSettings(): void {
  registerView("settings", render);
}

export function resetSettingsCache(): void {
  built = false;
  signature = "";
}
