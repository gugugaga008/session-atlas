import { agentBrandIcon, agentDisplayName, brandLogoIcon } from "../agents";
import { chooseDirectoryDetailed, inDesktop, perform, setDirectory, setSourceEnabled, updateSettings } from "../api";
import { attachTooltip, button, el, icon, setButtonBusy, switchInput } from "../dom";
import { language, t } from "../i18n";
import { state } from "../state";
import { introPanel, remember, welcomeKey } from "./intro";

function text(zh: string, en: string): string {
  return language() === "zh" ? zh : en;
}

function appearance(content: HTMLElement): void {
  const languages = el("div", "intro-options");
  for (const [value, label] of [["zh", "简体中文"], ["en", "English"]]) {
    const option = button(label, () => void updateSettings({ language: value }), { icon: "globe", tooltip: `${t("tipLangSelect")} · ${label}` });
    option.setAttribute("aria-pressed", String(language() === value));
    languages.append(option);
  }
  const themes = el("div", "intro-options");
  for (const [value, label] of [["light", t("themeLight")], ["dark", t("themeDark")], ["system", t("themeSystem")]]) {
    const option = button(label, () => void updateSettings({ theme: value }), { tooltip: `${t("tipThemeSelect")} · ${label}` });
    option.setAttribute("aria-pressed", String(state.prefs.theme === value));
    option.classList.add("theme-option");
    const sample = el("span", `theme-sample sample-${value}`);
    sample.append(el("span"), el("span"), el("span"));
    option.prepend(sample);
    themes.append(option);
  }
  content.append(el("h3", "", t("languageField")), languages, el("h3", "", t("themeField")), themes);
}

export function openOnboarding(): void {
  const dialog = introPanel(t("welcomeAgain"), () => {
    window.removeEventListener("sessionatlas:preferences", syncAppearance);
    remember(welcomeKey, "1");
  });
  if (!dialog) return;
  const { panel, close } = dialog;
  panel.classList.add("welcome-panel");
  let step = 0;
  let busy = false;
  let picked = "";
  let discoveryFailed = false;

  function syncAppearance() {
    if (step === 0) render();
  }
  window.addEventListener("sessionatlas:preferences", syncAppearance);

  async function discover() {
    busy = true;
    render();
    discoveryFailed = !await perform("discover", true);
    busy = false;
    render();
  }

  function sources(content: HTMLElement) {
    const found = (state.data?.sources ?? []).filter((source) => source.exists);
    const tools = el("div", "welcome-row");
    const refresh = button(t("btnDiscover"), () => void discover(), { icon: "refresh", small: true, tooltip: t("tipBtnDiscover"), disabled: !inDesktop() });
    if (busy) setButtonBusy(refresh, true, t("discovering"));
    tools.append(el("strong", "", text(`已发现 ${found.length} 个目录`, `${found.length} folders found`)), refresh);
    content.append(tools);
    if (discoveryFailed) content.append(el("p", "", text("发现失败，请重试或稍后在来源页刷新。", "Discovery failed. Retry now or refresh in Sources later.")));
    if (!found.length && !busy && !discoveryFailed) content.append(el("p", "", text("暂未发现来源。使用 Agent 后，可在来源页重新发现。", "No sources yet. Refresh Sources after using an agent.")));
    for (const source of found) {
      const row = el("div", "welcome-row");
      const label = el("div", "welcome-source");
      const path = el("span", "", source.path);
      attachTooltip(path, source.path);
      label.append(el("strong", "", agentDisplayName(source.agent)), path);
      const toggle = switchInput(source.enabled, async (enabled) => {
        const control = toggle.querySelector("input")!;
        toggle.classList.add("is-busy");
        control.disabled = true;
        const ok = await setSourceEnabled(source.id, null, enabled);
        control.checked = ok ? enabled : !enabled;
        control.disabled = false;
        toggle.classList.remove("is-busy");
      }, busy, `${agentDisplayName(source.agent)} · ${t("tipSourceSwitch")}`);
      row.append(agentBrandIcon(source.agent, 28), label, toggle);
      content.append(row);
    }
  }

  function directory(content: HTMLElement) {
    const path = picked || state.data?.archive_root || t("noData");
    const box = el("div", "welcome-dir");
    const picker = button(t("changeDir"), async () => {
      setButtonBusy(picker, true);
      const choice = await chooseDirectoryDetailed();
      if (choice) picked = choice.path;
      render();
    }, { icon: "folder", disabled: busy || !state.data, tooltip: t("tipChangeDir") });
    box.append(icon("archive", 24), el("code", "", path), picker);
    content.append(el("h3", "", t("dirConfirmText")), box);
    if (picked) {
      content.append(el("p", "", t("changeDirNotice")), button(t("cancel"), () => {
        picked = "";
        render();
      }, { small: true, disabled: busy, tooltip: text("保留当前目录", "Keep the current directory") }));
    }
  }

  async function advance() {
    if (busy) return;
    if (step === 3) return close();
    if (step === 2 && picked && picked !== state.data?.archive_root) {
      busy = true;
      render();
      const saved = await setDirectory(picked);
      busy = false;
      if (!saved) return render();
      picked = "";
    }
    step++;
    if (step === 1 && inDesktop()) await discover();
    else render();
  }

  function render() {
    if (!panel.isConnected) return;
    const titles = [text("欢迎使用 SessionAtlas", "Welcome to SessionAtlas"), text("选择互备来源", "Choose backup sources"), text("确认归档目录", "Confirm your archive"), text("一切就绪", "You're ready")];
    const descriptions = [
      text("集中搜索本机 AI 会话，在自己的设备之间互备。", "Search local AI sessions and back them up across your devices."),
      text("仅只读索引，绝不改动源目录。开关只决定是否参与局域网互备。", "Indexing is read-only. These switches only control LAN backup. Your originals stay untouched."),
      text("其他设备发来的副本将保存在这里，本机原始记录不会移动。", "Copies from other devices go here. Your local originals stay where they are."),
      text("从侧边栏进入「设备与互备」配对设备，或在「设置」中添加 AI 供应商。", "Pair devices under Devices in the sidebar, or add AI providers in Settings."),
    ];
    const head = el("header", "intro-head");
    panel.setAttribute("aria-label", titles[step]);
    const title = el("div", "intro-title");
    title.append(el("h2", "", titles[step]), el("p", "", descriptions[step]));
    head.append(brandLogoIcon(48) ?? icon("archive"), title);
    const progress = el("div", "welcome-progress");
    for (const [index, name] of titles.entries()) {
      const bar = el("span", index <= step ? "filled" : "");
      attachTooltip(bar, name);
      progress.append(bar);
    }
    progress.append(el("strong", "", `${step + 1} / 4`));
    const content = el("div", "intro-scroll");
    if (step === 0) appearance(content);
    if (step === 1) sources(content);
    if (step === 2) directory(content);
    if (step === 3) {
      const ready = el("div", "welcome-ready");
      ready.append(icon("shield", 40), el("strong", "", text("本机来源始终只读", "Local sources always stay read-only")));
      content.append(ready);
    }
    const footer = el("footer", "intro-foot");
    const actions = el("div", "page-actions");
    const skip = button(text("跳过引导", "Skip setup"), close, { ghost: true, tooltip: text("保留已保存的设置，稍后可重新打开", "Keep saved changes and reopen setup later") });
    skip.hidden = step === 3;
    if (step > 0) actions.append(button(text("上一步", "Back"), () => { step--; render(); }, { disabled: busy, tooltip: titles[step - 1] }));
    const next = button(step === 3 ? text("进入 SessionAtlas", "Open SessionAtlas") : step === 2 && picked ? text("确认更换", "Confirm change") : text("下一步", "Next"), () => void advance(), {
      icon: step === 3 ? "check" : "chevronRight", primary: true, tooltip: step === 2 && picked ? t("tipChangeDir") : titles[step + 1] ?? t("navOverview"),
    });
    if (busy) setButtonBusy(next, true, step === 1 ? t("discovering") : text("正在迁移…", "Moving archive…"));
    actions.append(next);
    footer.append(skip, actions);
    const focused = [...panel.querySelectorAll(".intro-options button")].indexOf(document.activeElement!);
    panel.replaceChildren(head, progress, content, footer);
    if (focused >= 0) panel.querySelectorAll<HTMLButtonElement>(".intro-options button")[focused]?.focus();
    else panel.focus({ preventScroll: true });
  }
  render();
}
