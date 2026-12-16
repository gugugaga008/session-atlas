// Read-only access and metadata versioning settings
// 1. LAN Read-Only Web Viewer (enable, port, LAN-only, PIN, QR code)
// 2. Local Read-Only MCP Server (read-only tools list, redaction, client configs)
// 3. Lightweight ai-meta/ Versioning (anti-accidental-overwrite without disk bloat)
// Strictly DOM-safe (zero innerHTML).
import { badge, button, completeTooltips, copyText, el, formatBytes, setButtonBusy, switchInput } from "../dom";
import { language } from "../i18n";
import { updateSettings } from "../api";
import {
  lanWebCreateQRToken,
  lanWebRotatePin,
  lanWebStatus,
  mcpInfo,
  metaVersionsClean,
  metaVersionsList,
  metaVersionsRestore,
} from "../aiApi";
import type { LANWebStatus, MCPInfoResult, MetaVersionsResult } from "../aiTypes";
import { buildQrSvg } from "../qr";
import { pushToast, state } from "../state";

let lanHost: HTMLElement | null = null;
let mcpHost: HTMLElement | null = null;
let verHost: HTMLElement | null = null;

let cachedLanWeb: LANWebStatus | null = null;
let cachedMcp: MCPInfoResult | null = null;
let cachedVersions: MetaVersionsResult | null = null;

function zh(): boolean {
  return language() === "zh";
}

function row(title: string, desc: string, control: HTMLElement): HTMLElement {
  const wrap = el("div", "settings-row");
  const text = el("div");
  text.append(el("div", "settings-row-title", title), el("div", "settings-row-desc", desc));
  wrap.append(text, control);
  completeTooltips(wrap);
  return wrap;
}

export function buildIntegrationSettingsMount(column: HTMLElement): void {
  const lanCard = el("div", "card");
  lanCard.id = "sec-lan-web";
  lanHost = el("div");
  lanCard.append(lanHost);

  const mcpCard = el("div", "card");
  mcpCard.id = "sec-mcp";
  mcpHost = el("div");
  mcpCard.append(mcpHost);

  const verCard = el("div", "card");
  verCard.id = "sec-versions";
  verHost = el("div");
  verCard.append(verHost);

  column.append(lanCard, mcpCard, verCard);
  refreshIntegrationSettings();
}

export function refreshIntegrationSettings(fetchStatus = true): void {
  renderLANWeb();
  renderMCP();
  renderVersions();
  if (!fetchStatus) return;
  void lanWebStatus().then((st) => {
    if (st) {
      cachedLanWeb = st;
      renderLANWeb();
    }
  });
  void mcpInfo().then((info) => {
    if (info) {
      cachedMcp = info;
      renderMCP();
    }
  });
  void metaVersionsList().then((vers) => {
    if (vers) {
      cachedVersions = vers;
      renderVersions();
    }
  });
}

function renderLANWeb(): void {
  if (!lanHost) return;
  lanHost.replaceChildren();
  const st = cachedLanWeb ?? state.data?.lan_web;
  const enabled = state.prefs.lan_web_enabled === true;
  const port = state.prefs.lan_web_port ?? st?.port ?? 18920;
  const lanOnly = state.prefs.lan_web_lan_only !== false;

  const head = el("div", "card-header");
  const headText = el("div");
  headText.append(
    el("div", "card-title", zh() ? "局域网只读 Web 视图" : "LAN Read-Only Web Viewer"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "默认关闭。开启后可在手机、iPad 或同局域网/Tailscale 设备浏览器中只读浏览会话、按文件反查、经验卡片与日报周报（绝不开放写操作或 AI 调用）"
        : "Disabled by default. Browse sessions, file history, experience cards, and digests read-only from any LAN/Tailscale browser",
    ),
  );
  head.append(
    headText,
    badge(
      st?.running ? "green" : "neutral",
      st?.running ? (zh() ? "运行中" : "Running") : zh() ? "未开启" : "Stopped",
    ),
  );
  lanHost.append(head);

  lanHost.append(
    row(
      zh() ? "启用局域网只读 Web" : "Enable LAN Read-Only Web",
      zh() ? "仅暴露 GET 只读查询接口与访问码登录" : "Exposes strictly read-only GET routes behind PIN/QR auth",
      switchInput(enabled, async (checked) => {
        await updateSettings({ lan_web_enabled: checked });
        const fresh = await lanWebStatus();
        if (fresh) cachedLanWeb = fresh;
        renderLANWeb();
      }),
    ),
  );

  const portWrap = el("div");
  portWrap.style.cssText = "display:flex;gap:6px;align-items:center";
  const portIn = el("input", "input");
  portIn.type = "number";
  portIn.min = "1024";
  portIn.max = "65535";
  portIn.value = String(port);
  portIn.style.width = "100px";
  const portSave = button(
    zh() ? "应用端口" : "Apply",
    async () => {
      const p = Number(portIn.value);
      if (!Number.isInteger(p) || p < 1024 || p > 65535) {
        pushToast(zh() ? "端口需在 1024–65535 之间" : "Port must be 1024–65535", "warning");
        return;
      }
      if (!await updateSettings({ lan_web_port: p })) return;
      const fresh = await lanWebStatus();
      if (fresh) cachedLanWeb = fresh;
      pushToast(zh() ? `端口已更新为 ${p}` : `Port updated to ${p}`, "success");
      renderLANWeb();
    },
    { small: true },
  );
  portWrap.append(portIn, portSave);
  lanHost.append(
    row(
      zh() ? "监听端口" : "Listen Port",
      zh() ? "默认 18920；修改后自动平滑重启只读服务" : "Default 18920",
      portWrap,
    ),
    row(
      zh() ? "仅允许局域网与组网地址（推荐）" : "Restrict to LAN & Overlay Networks",
      zh() ? "自动拦截公网 IP，仅放行 RFC 1918 私网、Tailscale (100.64.0.0/10) 与本机" : "Blocks public IPs; allows RFC 1918, Tailscale CGNAT, and loopback",
      switchInput(lanOnly, async (checked) => {
        await updateSettings({ lan_web_lan_only: checked });
        const fresh = await lanWebStatus();
        if (fresh) cachedLanWeb = fresh;
        renderLANWeb();
      }),
    ),
  );

  if (st?.error) {
    const errEl = el("div", "update-result is-error", st.error);
    lanHost.append(errEl);
  }

  if (st?.running) {
    const infoBox = el("div", "card");
    infoBox.style.cssText = "margin-top:10px;padding:12px;background:var(--surface-2, rgba(127,127,127,0.06))";

    const pinRow = el("div");
    pinRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px";
    const pinText = el("div");
    pinText.append(
      el("span", "card-subtitle", zh() ? "6 位访问码：" : "6-digit PIN: "),
      el("strong", "", st.pin ?? "------"),
    );
    const pinBtns = el("div");
    pinBtns.style.cssText = "display:flex;gap:6px";
    pinBtns.append(
      button(
        zh() ? "复制访问码" : "Copy PIN",
        async () => {
          if (!st.pin) return;
          const ok = await copyText(st.pin);
          pushToast(ok ? (zh() ? "已复制访问码" : "PIN copied") : "Copy failed", ok ? "success" : "warning");
        },
        { small: true, ghost: true },
      ),
      button(
        zh() ? "刷新访问码" : "Rotate PIN",
        async () => {
          const fresh = await lanWebRotatePin();
          if (fresh) {
            cachedLanWeb = fresh;
            pushToast(zh() ? "已刷新访问码并注销旧会话" : "PIN rotated and old sessions signed out", "success");
            renderLANWeb();
          }
        },
        { small: true },
      ),
      button(
        zh() ? "生成扫码直登二维码" : "Generate QR Login",
        async () => {
          const fresh = await lanWebCreateQRToken();
          if (fresh) {
            cachedLanWeb = fresh;
            renderLANWeb();
          }
        },
        { small: true, primary: true },
      ),
    );
    pinRow.append(pinText, pinBtns);
    infoBox.append(pinRow);

    if (st.urls?.length) {
      const urlsWrap = el("div");
      urlsWrap.style.cssText = "display:flex;flex-direction:column;gap:6px";
      for (const u of st.urls.slice(0, 6)) {
        const line = el("div");
        line.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px";
        const code = el("code", "", u);
        code.style.fontSize = "12px";
        line.append(
          code,
          button(
            zh() ? "复制地址" : "Copy URL",
            async () => {
              const ok = await copyText(u);
              pushToast(ok ? (zh() ? "已复制访问地址" : "URL copied") : "Copy failed", ok ? "success" : "warning");
            },
            { small: true, ghost: true },
          ),
        );
        urlsWrap.append(line);
      }
      infoBox.append(urlsWrap);
    }

    if (st.qr_login_url) {
      const qrWrap = el("div");
      qrWrap.style.cssText = "display:flex;gap:14px;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)";
      const qrBox = el("div");
      qrBox.style.cssText = "width:140px;height:140px;background:#fff;padding:8px;border-radius:8px;flex:none";
      qrBox.append(buildQrSvg(st.qr_login_url, 3));
      const qrInfo = el("div");
      qrInfo.append(
        el("div", "settings-row-title", zh() ? "手机扫码免输 PIN 直登（10 分钟内单次有效）" : "Scan to sign in (single-use, 10 min)"),
        el("div", "settings-row-desc", st.qr_login_url),
      );
      qrWrap.append(qrBox, qrInfo);
      infoBox.append(qrWrap);
    }
    lanHost.append(infoBox);
  }
}

function renderMCP(): void {
  if (!mcpHost) return;
  mcpHost.replaceChildren();

  const head = el("div", "card-header");
  const headText = el("div");
  headText.append(
    el("div", "card-title", zh() ? "内置本地只读 MCP Server" : "Local Read-Only MCP Server"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "让 Claude Code / Cursor / Codex 等 Agent 通过标准 stdio MCP 只读检索你的历史会话、文件改动、经验卡片与日报周报（驱动级 SQLite 只读，绝不写入任何文件）"
        : "Expose archived sessions, file lookups, experience cards, and digests to coding agents via strictly read-only stdio MCP",
    ),
  );
  head.append(headText, badge("green", zh() ? "严格只读" : "Read-Only"));
  mcpHost.append(head);

  mcpHost.append(
    row(
      zh() ? "MCP 返回正文自动脱敏（推荐）" : "Redact Secrets in MCP Output",
      zh() ? "复用敏感凭据脱敏规则，防止历史对话中粘贴过的密钥泄露给其他模型" : "Applies redaction rules before returning transcript turns via MCP",
      switchInput(state.prefs.mcp_redact_output !== false, (checked) => {
        void updateSettings({ mcp_redact_output: checked });
      }),
    ),
  );

  const exe = cachedMcp?.executable_path || "/path/to/session-atlas-backend";
  const cfgPath = cachedMcp?.config_path || "";
  const args = ["-action", "mcp-stdio", ...(cfgPath ? ["-config", cfgPath] : [])];

  const jsonSnippet = JSON.stringify(
    {
      mcpServers: {
        "session-atlas": {
          command: exe,
          args,
        },
      },
    },
    null,
    2,
  );
  const tomlSnippet = `[mcp_servers.session-atlas]\ncommand = ${JSON.stringify(exe)}\nargs = ${JSON.stringify(args)}\n`;

  const toolsLine = el("div", "card-subtitle");
  toolsLine.style.margin = "8px 0";
  toolsLine.textContent = `${zh() ? "已开放只读工具" : "Read-only tools"}: ${(cachedMcp?.tools ?? ["search_sessions", "get_session_overview", "read_session_turns", "find_sessions_by_file", "list_experience_cards", "list_digests"]).join(" · ")}`;
  mcpHost.append(toolsLine);

  const btnRow = el("div");
  btnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px";
  btnRow.append(
    button(
      zh() ? "复制 Claude Code / Cursor 配置 (JSON)" : "Copy Claude / Cursor Config (JSON)",
      async () => {
        const ok = await copyText(jsonSnippet);
        pushToast(ok ? (zh() ? "已复制 MCP JSON 配置" : "Copied MCP JSON") : "Copy failed", ok ? "success" : "warning");
      },
      { small: true, primary: true, icon: "copy" },
    ),
    button(
      zh() ? "复制 Codex 配置 (TOML)" : "Copy Codex Config (TOML)",
      async () => {
        const ok = await copyText(tomlSnippet);
        pushToast(ok ? (zh() ? "已复制 Codex TOML 配置" : "Copied Codex TOML") : "Copy failed", ok ? "success" : "warning");
      },
      { small: true, icon: "copy" },
    ),
  );
  const pre = el("pre", "log-box", jsonSnippet);
  pre.style.cssText = "margin:0;white-space:pre-wrap;font-size:12px";
  mcpHost.append(btnRow, pre);
}

function renderVersions(): void {
  if (!verHost) return;
  verHost.replaceChildren();
  const enabled = state.prefs.ai_meta_versioning_enabled !== false;
  const keep = state.prefs.ai_meta_versioning_keep ?? 5;
  const days = state.prefs.ai_meta_versioning_max_age_days ?? 14;

  const head = el("div", "card-header");
  const headText = el("div");
  headText.append(
    el("div", "card-title", zh() ? "防误删与轻量版本快照（仅 ai-meta/）" : "Lightweight Versioning (ai-meta/ Only)"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "只对体积很小的 AI 产物目录（总结、经验卡片、日报、标题）保留历史旧版以防双向同步覆盖；原始会话备份 latest/ 不开版本快照，绝不撑爆磁盘"
        : "Keeps lightweight old versions for small ai-meta/ files (summaries, cards, digests) only. Raw session backups (latest/) are never versioned to avoid disk bloat.",
    ),
  );
  head.append(headText);
  verHost.append(head);

  verHost.append(
    row(
      zh() ? "启用 ai-meta 历史版本保留" : "Enable ai-meta Version History",
      zh() ? "覆盖或同步冲突时自动留存旧版至 ai-meta/.stversions（不进入全文索引）" : "Keeps overwritten ai-meta files in ai-meta/.stversions (excluded from index)",
      switchInput(enabled, async (checked) => {
        await updateSettings({ ai_meta_versioning_enabled: checked });
        const fresh = await metaVersionsList();
        if (fresh) cachedVersions = fresh;
        renderVersions();
      }),
    ),
  );

  const policyCtrl = el("div");
  policyCtrl.style.cssText = "display:flex;gap:6px;align-items:center";
  const keepIn = el("input", "input");
  keepIn.type = "number";
  keepIn.min = "1";
  keepIn.max = "20";
  keepIn.value = String(keep);
  keepIn.style.width = "64px";
  const daysIn = el("input", "input");
  daysIn.type = "number";
  daysIn.min = "1";
  daysIn.max = "90";
  daysIn.value = String(days);
  daysIn.style.width = "64px";
  const savePolicyBtn = button(
    zh() ? "保存" : "Save",
    async () => {
      const saved = await updateSettings({
        ai_meta_versioning_keep: Math.max(1, Math.min(20, Number(keepIn.value) || 5)),
        ai_meta_versioning_max_age_days: Math.max(1, Math.min(90, Number(daysIn.value) || 14)),
      });
      if (saved) pushToast(zh() ? "版本保留策略已更新" : "Versioning policy updated", "success");
    },
    { small: true },
  );
  policyCtrl.append(
    el("span", "card-subtitle", zh() ? "最多" : "Keep"),
    keepIn,
    el("span", "card-subtitle", zh() ? "份 /" : "copies /"),
    daysIn,
    el("span", "card-subtitle", zh() ? "天" : "days"),
    savePolicyBtn,
  );
  verHost.append(
    row(
      zh() ? "保留上限" : "Retention Limit",
      zh() ? "默认最多保留 5 份且 14 天后自动清理" : "Default: 5 versions, 14 days",
      policyCtrl,
    ),
  );

  const statsRow = el("div");
  statsRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap";
  const totalFiles = cachedVersions?.total_files ?? 0;
  const totalBytes = cachedVersions?.total_bytes ?? 0;
  statsRow.append(
    el(
      "div",
      "card-subtitle",
      zh()
        ? `当前历史版本占用：${totalFiles} 个文件 · ${formatBytes(totalBytes)}`
        : `Current version storage: ${totalFiles} file(s) · ${formatBytes(totalBytes)}`,
    ),
  );
  const cleanBtn = button(
    zh() ? "一键清理历史版本" : "Clean Old Versions",
    async () => {
      setButtonBusy(cleanBtn, true, zh() ? "清理中…" : "Cleaning…");
      const res = await metaVersionsClean();
      setButtonBusy(cleanBtn, false);
      if (res) {
        cachedVersions = res;
        pushToast(
          zh()
            ? `已清理 ${res.cleaned_files ?? 0} 个历史文件，释放 ${formatBytes(res.freed_bytes ?? 0)}`
            : `Cleaned ${res.cleaned_files ?? 0} file(s), freed ${formatBytes(res.freed_bytes ?? 0)}`,
          "success",
        );
        renderVersions();
      }
    },
    { small: true, ghost: true, danger: true },
  );
  cleanBtn.disabled = totalFiles === 0;
  statsRow.append(cleanBtn);
  verHost.append(statsRow);

  if (cachedVersions?.items?.length) {
    const list = el("div");
    list.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-top:10px;max-height:200px;overflow-y:auto";
    for (const item of cachedVersions.items.slice(0, 30)) {
      const line = el("div");
      line.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;padding:6px 8px;border:1px solid var(--border);border-radius:6px";
      const left = el("div");
      left.style.minWidth = "0";
      left.append(
        el("div", "", item.original_rel_path),
        el("div", "card-subtitle", `${item.category} · ${formatBytes(item.size)} · ${item.mtime.slice(0, 19).replace("T", " ")}`),
      );
      line.append(
        left,
        button(
          zh() ? "还原" : "Restore",
          async () => {
            const res = await metaVersionsRestore(item.version_rel_path);
            if (res) {
              cachedVersions = res;
              pushToast(zh() ? `已还原 ${item.original_rel_path}` : `Restored ${item.original_rel_path}`, "success");
              renderVersions();
            }
          },
          { small: true },
        ),
      );
      list.append(line);
    }
    verHost.append(list);
  }
}
