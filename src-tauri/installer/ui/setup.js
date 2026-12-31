"use strict";
const copy = {
  setup: ["安装向导", "Setup"], upgrade: ["覆盖升级", "Update"], uninstall: ["卸载向导", "Uninstall"],
  tagline: ["集中搜索 AI 会话，在自己的设备间互备。", "Search AI sessions and back them up across your devices."],
  removeTitle: ["确认从这台电脑移除 SessionAtlas？", "Remove SessionAtlas from this computer?"],
  keep: ["检测到已安装版本。将原位覆盖升级，完整保留你的配置、索引与归档目录。", "SessionAtlas is installed. Updating in place keeps your settings, index and session archive intact."],
  preserve: ["仅移除应用程序文件、快捷方式和应用注册信息。绝不删除 %APPDATA%\\SessionAtlas 中的配置、索引或你的会话归档目录。", "Only app files, shortcuts and app registration will be removed. Settings and indexes in %APPDATA%\\SessionAtlas and your session archive will not be deleted."],
  readonly: ["来源始终只读", "Read-only sources"], network: ["局域网互备", "LAN backup"], local: ["本地索引", "Local indexing"],
  location: ["安装位置", "App location"], pick: ["更改目录…", "Change folder…"],
  pickTip: ["选择父目录，程序将放入专用的 SessionAtlas 子目录", "Choose a parent folder for the dedicated SessionAtlas folder"],
  desktop: ["创建桌面快捷方式", "Desktop shortcut"], menu: ["创建开始菜单快捷方式", "Start menu shortcut"],
  scope: ["仅为当前用户安装", "For the current user only"],
  install: ["立即安装", "Install now"], update: ["立即升级", "Update now"], remove: ["确认卸载", "Uninstall"],
  installTip: ["将应用安装到上方所示目录", "Install the app in the folder shown above"],
  updateTip: ["关闭本目录的应用和同步组件后原位升级", "Close this installation and its sync components, then update in place"],
  removeTip: ["关闭应用并移除程序文件，保留配置与会话归档", "Close and remove the app, keeping settings and archives"],
  installing: ["正在安装 SessionAtlas", "Installing SessionAtlas"], updating: ["正在升级 SessionAtlas", "Updating SessionAtlas"], removing: ["正在卸载 SessionAtlas", "Removing SessionAtlas"],
  verify: ["校验安装包完整性", "Check package integrity"], verifyRemoval: ["确认安装位置与数据保护范围", "Check the installation and protected folders"],
  stop: ["安全关闭应用与同步组件", "Safely close the app and sync components"],
  extract: ["解压并更新应用与同步组件", "Extract the app and sync components"], clean: ["仅清理应用程序文件", "Remove app files only"],
  register: ["配置快捷方式并注册应用", "Set up shortcuts and register the app"], unregister: ["移除快捷方式和应用注册信息", "Remove shortcuts and app registration"],
  wait: ["请稍候…", "Please wait…"], waitTip: ["正在处理文件，请稍候", "Please wait while files are being updated"],
  ready: ["SessionAtlas v{version} 已就绪", "SessionAtlas v{version} is ready"], removed: ["已卸载 SessionAtlas", "SessionAtlas removed"],
  kept: ["配置、索引和会话归档已保留。", "Your settings, index and session archive have been kept."],
  launch: ["立即启动 SessionAtlas", "Launch SessionAtlas now"], finishLaunch: ["完成并启动", "Finish and launch"], finish: ["完成", "Finish"],
  retry: ["重试", "Retry"], quit: ["退出", "Exit"], failed: ["暂时无法完成操作", "Setup couldn’t finish"],
  invalid: ["安装包不完整或已损坏。请从项目发布页重新下载后再试。", "The package is incomplete or damaged. Download it again from the project releases page."],
  invalidPath: ["请输入完整的安装路径，例如 D:\\Apps\\SessionAtlas。", "Enter a full installation path, such as D:\\Apps\\SessionAtlas."],
  conflict: ["此目录已安装 SessionAtlas，请选择其他空目录。", "SessionAtlas is already installed here. Choose another empty folder."],
  protected: ["此位置不可用。请选择空文件夹，避开配置、来源、归档和同步目录。", "Choose an empty app folder outside settings, sources, archives and sync folders."],
  changed: ["安装位置已改变或与现有安装冲突，请重新打开安装程序。", "The location has changed or another installation exists. Reopen setup."],
  busy: ["另一个安装或卸载操作仍在进行，请等它完成后重试。", "Another setup is running. Wait for it to finish, then retry."],
  locked: ["文件仍被占用或无法替换。请退出 SessionAtlas，关闭占用程序的窗口后重试。", "Files are in use or cannot be replaced. Close SessionAtlas and any apps using its files, then retry."],
  write: ["无法写入应用文件，请检查磁盘空间和目录写入权限。", "Couldn’t write app files. Check available disk space and folder permissions."],
  integrate: ["无法更新快捷方式或系统应用信息。请检查当前用户的权限后重试。", "Couldn’t update shortcuts or app registration. Check your user permissions and retry."],
  launchError: ["应用已安装，但启动失败。可重试，或稍后从安装目录启动。", "The app is installed but didn’t start. Retry or open it from the installation folder later."],
  minimize: ["最小化到任务栏", "Minimize to taskbar"], close: ["关闭窗口", "Close window"], drag: ["拖动窗口", "Drag window"],
  light: ["切换到浅色主题", "Switch to light theme"], dark: ["切换到深色主题", "Switch to dark theme"], language: ["切换到 English", "切换到简体中文"],
};
const find = selector => document.querySelector(selector);
const pathInput = find("#path");
const state = { page: "intro", progress: 0, zh: true, dark: false, picking: false, starting: false, error: null, pickError: null };
let pathTimer;
const translate = key => copy[key][state.zh ? 0 : 1].replace("{version}", state.version);
const send = command => window.ipc.postMessage(command);
const text = (selector, value) => { find(selector).textContent = value; };
function tip(selector, key) {
  const target = find(selector);
  target.title = translate(key);
  if (target.tagName === "BUTTON") target.setAttribute("aria-label", target.textContent.trim() || target.title);
}

function renderPath() {
  const { path, pickError, picking, starting, upgrade, remove, page } = state;
  if (pathInput.value !== path) pathInput.value = path;
  pathInput.title = path;
  pathInput.readOnly = upgrade || remove || picking || starting || page !== "intro";
  pathInput.setAttribute("aria-invalid", String(!!pickError));
  find("#pick-error").hidden = !pickError;
  text("#pick-error", pickError ? translate(pickError) : "");
  find("#start").disabled = starting || picking || page === "progress" || !!pickError;
}

function render() {
  const { zh, dark, page, progress, version, path, remove, upgrade, picking, error } = state;
  const running = state.starting || page === "progress";
  const fresh = !remove && !upgrade;
  const action = remove ? "remove" : upgrade ? "update" : "install";
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document.documentElement.classList.toggle("dark", dark);
  find("main").dataset.page = page;
  for (const section of document.querySelectorAll("section")) section.hidden = section.id !== page;
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = translate(node.dataset.text);
  text("#language", zh ? "EN" : "中");
  text("#caption", translate(remove ? "uninstall" : upgrade ? "upgrade" : "setup"));
  find("#theme use").setAttribute("href", dark ? "#ico-sun" : "#ico-moon");
  tip("#drag", "drag"); tip("#language", "language"); tip("#theme", dark ? "light" : "dark"); tip("#mini", "minimize");
  tip("#close", running ? "waitTip" : "close");
  find("#close").disabled = running || picking;
  text("#tagline", translate(remove ? "removeTitle" : "tagline"));
  text("#version", `v${version}`);
  find("#chips").hidden = !fresh;
  find("#notice").hidden = fresh;
  text("#notice-copy", translate(remove ? "preserve" : "keep"));
  renderPath();
  find("#choices").hidden = !fresh;
  find("#desktop").disabled = find("#menu").disabled = running || picking;
  find("#pick").hidden = !fresh;
  find("#pick").disabled = !fresh || picking || running;
  tip("#pick", "pickTip"); tip("#choices label:first-child", "desktop"); tip("#choices label:last-child", "menu");
  const stages = [remove ? "verifyRemoval" : "verify", "stop", remove ? "clean" : "extract", remove ? "unregister" : "register"];
  const current = [22, 40, 88, 101].findIndex(limit => progress < limit);
  text("#working", translate(remove ? "removing" : upgrade ? "updating" : "installing"));
  text("#percent", `${progress}%`);
  find("#bar").style.width = `${progress}%`;
  find(".meter").setAttribute("aria-valuenow", String(progress));
  find("#stages").replaceChildren(...stages.map((stage, index) => {
    const item = document.createElement("li");
    item.textContent = translate(stage);
    item.className = index < current ? "complete" : index === current ? "active" : "";
    if (index === current) item.setAttribute("aria-current", "step");
    return item;
  }));
  find("#result").classList.toggle("failed", !!error);
  find(".medal use").setAttribute("href", error ? "#ico-error" : "#ico-check");
  text("#result-title", translate(error ? "failed" : remove ? "removed" : "ready"));
  text("#detail", error ? translate(error === "launch" ? "launchError" : error) : fresh ? path : translate("kept"));
  find("#launch-choice").hidden = remove || !!error;
  tip("#launch-choice", "launch");
  find("#scope").hidden = !fresh || page !== "intro";
  find("#quit").hidden = !(page === "result" && error || page === "intro" && remove);
  tip("#quit", "quit");
  const label = running || picking ? "wait" : page === "intro" ? action : error ? "retry" : !remove && find("#launch").checked ? "finishLaunch" : "finish";
  text("#start span", translate(label));
  tip("#start", page === "intro" ? `${action}Tip` : running ? "waitTip" : label);
  find("#start").classList.toggle("destructive", remove && page === "intro");
  find("#start").setAttribute("aria-busy", String(running || picking));
}

window.atlas = message => {
  if ("checkedPath" in message) {
    if (state.page !== "intro" || state.starting || message.checkedPath !== pathInput.value) return;
    state.pickError = message.pickError;
    renderPath();
    return;
  }
  Object.assign(state, message);
  if ("path" in message) state.picking = false;
  if ("progress" in message) state.page = "progress";
  if (message.done || message.error) state.page = "result";
  if (state.page !== "intro" || message.pickError) state.starting = false;
  render();
  if (message.version && find("#start").textContent && pathInput.value) send("rendered");
};
find("#language").onclick = () => { state.zh = !state.zh; render(); };
find("#theme").onclick = () => { state.dark = !state.dark; render(); };
find("#mini").onclick = () => send("minimize");
find("#drag").onmousedown = event => { if (event.button === 0) send("drag"); };
find("#close").onclick = find("#quit").onclick = () => send("close");
function checkPath() {
  clearTimeout(pathTimer);
  pathTimer = undefined;
  if (!pathInput.readOnly) send("set-path:" + pathInput.value);
}
pathInput.oninput = () => {
  if (pathInput.readOnly) return;
  state.path = pathInput.value;
  state.pickError = null;
  renderPath();
  clearTimeout(pathTimer);
  pathTimer = setTimeout(checkPath, 200);
};
pathInput.onblur = () => { if (pathTimer !== undefined) checkPath(); };
find("#pick").onclick = () => {
  if (pathTimer !== undefined) checkPath();
  state.picking = true;
  render();
  send("pick");
};
find("#launch").onchange = render;
find("#start").onclick = () => {
  if (state.page === "result" && (!state.error || state.error === "launch")) {
    send(!state.remove && find("#launch").checked ? "launch" : "close");
    return;
  }
  clearTimeout(pathTimer);
  pathTimer = undefined;
  const options = [find("#desktop").checked, find("#menu").checked];
  if (!state.remove && !state.upgrade) {
    state.path = pathInput.value;
    options.push(state.path);
  }
  if (state.page === "result") state.page = "progress";
  state.error = null;
  state.progress = 0;
  state.starting = true;
  render();
  send(JSON.stringify(options));
};
window.addEventListener("keydown", event => { if (event.key === "Escape" && !find("#close").disabled) send("close"); });
send("ready");
