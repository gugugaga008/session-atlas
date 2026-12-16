// Settings panels for M3/M4/M5 AI configuration: Magpie-style multi-protocol
// providers, scenario routing, pre-send redaction rules, AI short title policy,
// and AI metadata multi-device sync toggles. Pure DOM only (zero innerHTML).
import { attachTooltip, badge, button, completeTooltips, el, icon, setButtonBusy, switchInput } from "../dom";
import { createSvgFromRaw, providerMarks } from "../agents";
import { language } from "../i18n";
import { aiConfigGet, aiConfigSave, aiProviderTest } from "../aiApi";
import type { AIConfig, AIModelProbeResult, AIProvider, RedactionRule } from "../aiTypes";
import { pushToast } from "../state";
import { applySettingsSearch } from "./settings";

let currentConfig: AIConfig | null = null;
let saving = false;

function zh(): boolean {
  return language() === "zh";
}

const PROTOCOL_DEFS: { id: string; labelZh: string; labelEn: string; placeholder: string }[] = [
  { id: "openai", labelZh: "OpenAI 兼容", labelEn: "OpenAI Compatible", placeholder: "https://.../v1" },
  { id: "openai-responses", labelZh: "OpenAI Responses", labelEn: "OpenAI Responses", placeholder: "https://.../v1" },
  { id: "anthropic", labelZh: "Anthropic 兼容", labelEn: "Anthropic Compatible", placeholder: "https://api.anthropic.com" },
  { id: "gemini", labelZh: "Gemini 兼容", labelEn: "Gemini Compatible", placeholder: "https://generativelanguage.googleapis.com/v1beta" },
];

function protocolLabel(proto: string): string {
  const found = PROTOCOL_DEFS.find((p) => p.id === proto);
  if (!found) return proto || "OpenAI";
  return zh() ? found.labelZh : found.labelEn;
}

function defaultIconForProvider(prov: AIProvider): string {
  if (prov.icon) return prov.icon;
  const id = `${prov.id} ${prov.name}`.toLowerCase();
  const match = providerMarks.find((mark) => id.includes(mark.id) || id.includes(mark.label.toLowerCase()));
  return `builtin:${match?.id ?? "cube"}`;
}

async function drawCustomIcon(wrap: HTMLElement, value: string, size: number): Promise<void> {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/i.exec(value);
  if (!match || value.length > 360000) return;
  const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: match[1] }));
  const canvas = el("canvas", "mp-icon-img");
  canvas.width = canvas.height = size * 2;
  const scale = canvas.width / Math.max(bitmap.width, bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  canvas.getContext("2d")?.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  bitmap.close();
  wrap.replaceChildren(canvas);
}

function renderProviderIcon(iconVal: string | undefined, size = 18): HTMLElement {
  const wrap = el("span", "mp-icon-glyph");
  const val = (iconVal || "builtin:cube").trim();
  const key = val.replace(/^builtin:/, "");
  const builtin = providerMarks.find((item) => item.id === key);
  const fallback = icon(key === "cloud" ? "cloud" : key === "relay" ? "link" : "cube", size);
  wrap.append(builtin ? createSvgFromRaw(builtin.raw, size) ?? fallback : fallback);
  if (val.startsWith("data:image/")) {
    void drawCustomIcon(wrap, val, size).catch(() => wrap.replaceChildren(fallback));
  } else if (URL.canParse(val) && new URL(val).origin === location.origin && /^https?:/.test(val)) {
    const img = el("img", "mp-icon-img");
    img.alt = "";
    img.width = size;
    img.height = size;
    img.addEventListener("load", () => wrap.replaceChildren(img));
    img.src = val;
  }
  return wrap;
}

function row(title: string, desc: string, control: HTMLElement): HTMLElement {
  const r = el("div", "settings-row");
  const text = el("div");
  text.append(el("div", "settings-row-title", title), el("div", "settings-row-desc", desc));
  r.append(text, control);
  return r;
}

async function saveConfig(host: HTMLElement): Promise<void> {
  if (!currentConfig || saving) return;
  saving = true;
  const saved = await aiConfigSave(currentConfig);
  saving = false;
  if (saved) {
    currentConfig = saved;
    pushToast(zh() ? "AI 配置已保存（密钥仅存本机 0600 权限）" : "AI settings saved (keys stay local 0600)", "success");
    renderAISections(host);
  }
}

export function buildAISettingsMount(column: HTMLElement): HTMLElement {
  const host = el("div", "ai-settings-mount");
  host.id = "ai-settings-mount";
  column.append(host);
  return host;
}

export function refreshAISettings(): void {
  const host = document.getElementById("ai-settings-mount");
  if (!host) return;
  if (currentConfig) {
    renderAISections(host);
    return;
  }
  void aiConfigGet().then((cfg) => {
    if (cfg && host.isConnected) {
      currentConfig = cfg;
      renderAISections(host);
    }
  });
}

function parseHeadersText(raw: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function formatHeadersText(headers?: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

function parseModelsInput(raw: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of raw.split(/[,，\n]+/)) {
    const m = part.trim();
    if (m && !seen.has(m)) {
      seen.add(m);
      list.push(m);
    }
  }
  return list;
}

/**
 * Magpie-style Custom / Edit AI Provider modal.
 * Matches the clean horizontal form layout: 名称, Base URL (protocol segmented
 * tabs + URL + protocol detection / model probe bar), API 密钥 (with show/hide),
 * 图标 (picker / fetch / built-ins), 模型 (comma-separated + fetch), collapsible
 * 高级 & 更多端点 sections, and bottom 取消 / 添加(保存) actions.
 */
function openProviderModal(
  existing: AIProvider | null,
  editIndex: number,
  host: HTMLElement,
): void {
  if (!currentConfig) return;
  const isEdit = existing !== null && editIndex >= 0;
  const draft: AIProvider = existing
    ? {
        ...existing,
        models: [...(existing.models ?? [])],
        extra_endpoints: [...(existing.extra_endpoints ?? [])],
        headers: existing.headers ? { ...existing.headers } : undefined,
      }
    : {
        id: `custom-${Date.now().toString(36)}`,
        name: "",
        protocol: "openai",
        base_url: "",
        api_key: "",
        icon: "builtin:cube",
        models: [],
        default_model: "",
        extra_endpoints: [],
        timeout_sec: 90,
        is_local: false,
        preset: false,
        enabled: true,
      };

  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const card = el("div", "modal-card mp-provider-modal");
  const close = (): void => backdrop.remove();

  // Header
  const head = el("div", "mp-modal-head");
  const titleWrap = el("div", "mp-modal-title-wrap");
  const headIcon = el("span", "mp-head-cube");
  titleWrap.append(
    headIcon,
    el(
      "div",
      "mp-modal-title",
      isEdit
        ? zh()
          ? `编辑供应商 · ${existing!.name || existing!.id}`
          : `Edit Provider · ${existing!.name || existing!.id}`
        : zh()
          ? "自定义供应商"
          : "Custom Provider",
    ),
  );
  const closeBtn = el("button", "icon-btn");
  closeBtn.type = "button";
  closeBtn.append(icon("x", 15));
  attachTooltip(closeBtn, zh() ? "关闭，不保存更改" : "Close without saving");
  closeBtn.addEventListener("click", close);
  head.append(titleWrap, closeBtn);

  // Body form
  const form = el("div", "mp-form");

  const fieldRow = (label: string, control: HTMLElement, alignTop = false): HTMLElement => {
    const r = el("div", `mp-field${alignTop ? " is-top" : ""}`);
    r.append(el("label", "mp-label", label), control);
    return r;
  };

  // 1. 名称
  const nameIn = el("input", "input mp-input");
  nameIn.placeholder = zh() ? "例如 My Relay" : "e.g. My Relay";
  nameIn.value = draft.name;
  nameIn.addEventListener("input", () => {
    draft.name = nameIn.value;
  });
  form.append(fieldRow(zh() ? "名称" : "Name", nameIn));

  // 2. Base URL (protocol tabs + URL input + probe bar)
  const baseStack = el("div", "mp-stack");
  const protoTabs = el("div", "mp-proto-tabs");
  const protoBtns = new Map<string, HTMLButtonElement>();

  const urlIn = el("input", "input mp-input");
  urlIn.value = draft.base_url;
  const syncProtoUI = (): void => {
    for (const [id, b] of protoBtns) {
      b.classList.toggle("is-active", id === draft.protocol);
    }
    const def = PROTOCOL_DEFS.find((p) => p.id === draft.protocol);
    urlIn.placeholder = def?.placeholder ?? "https://.../v1";
  };

  for (const def of PROTOCOL_DEFS) {
    const b = el("button", "mp-proto-tab", zh() ? def.labelZh : def.labelEn);
    b.type = "button";
    b.addEventListener("click", () => {
      draft.protocol = def.id;
      syncProtoUI();
    });
    protoBtns.set(def.id, b);
    protoTabs.append(b);
  }
  syncProtoUI();
  urlIn.addEventListener("input", () => {
    draft.base_url = urlIn.value.trim();
  });

  // Probe row: [检测协议] [试用的模型...] [逐个检测已选模型]
  const probeRow = el("div", "mp-probe-row");
  const probeModelIn = el("input", "input mp-input mp-probe-input");
  probeModelIn.placeholder = zh()
    ? "试用的模型 · 留空则从供应商的模型列表中挑选"
    : "Probe model · leave blank to use models from list";

  const probeResultBox = el("div", "mp-probe-results");
  probeResultBox.hidden = true;

  const renderProbeResults = (message: string, ok: boolean, items?: AIModelProbeResult[]): void => {
    probeResultBox.hidden = false;
    probeResultBox.replaceChildren();
    const summary = el("div", `mp-probe-summary ${ok ? "is-ok" : "is-err"}`, message);
    probeResultBox.append(summary);
    if (items?.length) {
      const list = el("div", "mp-probe-list");
      for (const item of items) {
        const line = el("div", "mp-probe-item");
        line.append(
          badge(item.ok ? "green" : "danger", item.ok ? "OK" : zh() ? "失败" : "Fail"),
          el("span", "mp-probe-model", item.model),
          el("span", "mp-probe-meta", item.ok ? `${item.latency_ms}ms` : item.message || ""),
        );
        list.append(line);
      }
      probeResultBox.append(list);
    }
  };

  const syncDraftBeforeTest = (): AIProvider => {
    const parsedModels = parseModelsInput(modelsIn.value);
    return {
      ...draft,
      name: nameIn.value.trim() || draft.name,
      base_url: urlIn.value.trim(),
      models: parsedModels,
      default_model: defaultModelIn.value.trim() || parsedModels[0] || draft.default_model || "",
      headers: parseHeadersText(headersTa.value),
      timeout_sec: Math.max(5, Number(timeoutIn.value) || 90),
      is_local: localChk.checked,
    };
  };

  const detectBtn = button(
    zh() ? "检测协议" : "Detect Protocol",
    async () => {
      const payload = syncDraftBeforeTest();
      if (!payload.base_url) {
        pushToast(zh() ? "请先填写 Base URL" : "Please enter Base URL first", "warning");
        return;
      }
      setButtonBusy(detectBtn, true, zh() ? "检测中…" : "Detecting…");
      const res = await aiProviderTest(payload, {
        mode: "detect_protocol",
        probeModel: probeModelIn.value.trim(),
      });
      setButtonBusy(detectBtn, false);
      if (!res) return;
      if (res.ok && res.detected_protocol) {
        draft.protocol = res.detected_protocol;
        syncProtoUI();
        if (res.models?.length && !modelsIn.value.trim()) {
          modelsIn.value = res.models.slice(0, 20).join(", ");
          draft.models = parseModelsInput(modelsIn.value);
        }
        renderProbeResults(`${res.message} (${res.latency_ms}ms)`, true);
        pushToast(res.message, "success");
      } else {
        renderProbeResults(res.message, false);
        pushToast(res.message, "error");
      }
    },
    { small: true },
  );

  const probeModelsBtn = button(
    zh() ? "逐个检测已选模型" : "Probe Models",
    async () => {
      const payload = syncDraftBeforeTest();
      if (!payload.base_url) {
        pushToast(zh() ? "请先填写 Base URL" : "Please enter Base URL first", "warning");
        return;
      }
      setButtonBusy(probeModelsBtn, true, zh() ? "检测中…" : "Probing…");
      const res = await aiProviderTest(payload, {
        mode: "probe_models",
        probeModel: probeModelIn.value.trim(),
      });
      setButtonBusy(probeModelsBtn, false);
      if (!res) return;
      renderProbeResults(`${res.message} (${res.latency_ms}ms)`, res.ok, res.model_results);
      pushToast(res.message, res.ok ? "success" : "warning");
    },
    { small: true },
  );

  probeRow.append(detectBtn, probeModelIn, probeModelsBtn);
  baseStack.append(protoTabs, urlIn, probeRow, probeResultBox);
  form.append(fieldRow("Base URL", baseStack, true));

  // 3. API 密钥
  const keyRow = el("div", "mp-inline-row");
  const keyIn = el("input", "input mp-input");
  keyIn.type = "password";
  keyIn.placeholder =
    draft.api_key === "__KEEP__"
      ? zh()
        ? "已保存 API 密钥（留空保持不变，输入新密钥则覆盖）"
        : "API key saved (leave blank to keep)"
      : zh()
        ? "粘贴 API 密钥"
        : "Paste API key";
  keyIn.addEventListener("input", () => {
    const val = keyIn.value.trim();
    draft.api_key = val === "" ? (existing?.api_key === "__KEEP__" ? "__KEEP__" : "") : val;
  });
  let keyVisible = false;
  const toggleKeyBtn = el("button", "mp-text-btn", zh() ? "显示" : "Show");
  toggleKeyBtn.type = "button";
  toggleKeyBtn.addEventListener("click", () => {
    keyVisible = !keyVisible;
    keyIn.type = keyVisible ? "text" : "password";
    toggleKeyBtn.textContent = keyVisible ? (zh() ? "隐藏" : "Hide") : zh() ? "显示" : "Show";
  });
  keyRow.append(keyIn, toggleKeyBtn);
  form.append(fieldRow(zh() ? "API 密钥" : "API Key", keyRow));

  // 4. 图标
  const iconStack = el("div", "mp-stack");
  const iconBar = el("div", "mp-icon-bar");
  const iconPreview = el("div", "mp-icon-box");
  const refreshIconPreview = (): void => {
    const value = defaultIconForProvider(draft);
    iconPreview.replaceChildren(renderProviderIcon(value, 20));
    headIcon.replaceChildren(renderProviderIcon(value, 18));
  };
  refreshIconPreview();

  const fileInput = el("input");
  fileInput.type = "file";
  fileInput.accept = "image/png,image/jpeg,image/webp,image/gif";
  fileInput.hidden = true;
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 256 * 1024) {
      pushToast(zh() ? "图标文件请小于 256 KB" : "Icon image must be under 256 KB", "warning");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        draft.icon = reader.result;
        refreshIconPreview();
      }
    };
    reader.readAsDataURL(file);
  });

  const pickImgBtn = el("button", "mp-text-btn", zh() ? "选择图片..." : "Choose image...");
  pickImgBtn.type = "button";
  pickImgBtn.addEventListener("click", () => fileInput.click());

  attachTooltip(pickImgBtn, zh() ? "选择本地图标，最大 256 KB" : "Choose a local image up to 256 KB");
  const custom = el("input", "input mp-input");
  custom.placeholder = zh() ? "同源图片 URL 或图片 Data URL" : "Same-origin image URL or image data URL";
  attachTooltip(custom, custom.placeholder);
  custom.hidden = true;
  const customBtn = button("URL", () => {
    custom.hidden = !custom.hidden;
    if (!custom.hidden) {
      custom.value = draft.icon?.startsWith("builtin:") ? "" : draft.icon ?? "";
      custom.focus();
    }
  }, { small: true, tooltip: custom.placeholder });
  custom.addEventListener("change", () => {
    const value = custom.value.trim();
    if (!value) return;
    if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(value) && !(URL.canParse(value) && new URL(value).origin === location.origin && /^https?:/.test(value)) || value.length > 360000) {
      pushToast(zh() ? "离线模式不加载外链，请选择本地图片或粘贴小于 256 KB 的图片数据。" : "External images are blocked. Choose a local image or paste image data under 256 KB.", "warning");
      return;
    }
    draft.icon = value;
    refreshIconPreview();
  });

  const builtinTray = el("div", "mp-builtin-icons");
  builtinTray.hidden = true;
  for (const item of [{ id: "cube", label: zh() ? "默认" : "Default" }, ...providerMarks, { id: "relay", label: zh() ? "中转" : "Relay" }, { id: "cloud", label: zh() ? "云端" : "Cloud" }]) {
    const pick = el("button", "mp-builtin-pick");
    pick.type = "button";
    attachTooltip(pick, item.label);
    pick.append(renderProviderIcon(`builtin:${item.id}`, 16), el("span", "", item.label));
    pick.addEventListener("click", () => {
      draft.icon = `builtin:${item.id}`;
      refreshIconPreview();
      builtinTray.hidden = true;
    });
    builtinTray.append(pick);
  }

  const builtinBtn = el("button", "mp-text-btn", zh() ? "内置图标" : "Built-in");
  builtinBtn.type = "button";
  attachTooltip(builtinBtn, zh() ? "从离线品牌图标中选择" : "Choose an offline brand icon");
  builtinBtn.addEventListener("click", () => {
    builtinTray.hidden = !builtinTray.hidden;
  });

  iconBar.append(iconPreview, fileInput, pickImgBtn, customBtn, builtinBtn);
  iconStack.append(iconBar, custom, builtinTray);
  form.append(fieldRow(zh() ? "图标" : "Icon", iconStack, true));

  // 5. 模型
  const modelRow = el("div", "mp-inline-row");
  const modelsIn = el("input", "input mp-input");
  modelsIn.placeholder = zh()
    ? "模型 ID，逗号分隔 · 例如 gpt-5.5, claude-sonnet-5"
    : "Model IDs, comma separated · e.g. gpt-5.5, claude-sonnet-5";
  const initialModels = draft.models?.length
    ? draft.models
    : draft.default_model
      ? [draft.default_model]
      : [];
  modelsIn.value = initialModels.join(", ");
  modelsIn.addEventListener("input", () => {
    draft.models = parseModelsInput(modelsIn.value);
  });

  const fetchModelsBtn = button(
    zh() ? "获取模型" : "Fetch Models",
    async () => {
      const payload = syncDraftBeforeTest();
      if (!payload.base_url) {
        pushToast(zh() ? "请先填写 Base URL" : "Please enter Base URL first", "warning");
        return;
      }
      setButtonBusy(fetchModelsBtn, true, zh() ? "获取中…" : "Fetching…");
      const res = await aiProviderTest(payload, { mode: "fetch_models" });
      setButtonBusy(fetchModelsBtn, false);
      if (!res) return;
      if (res.ok && res.models?.length) {
        const merged = Array.from(new Set([...parseModelsInput(modelsIn.value), ...res.models]));
        modelsIn.value = merged.join(", ");
        draft.models = merged;
        if (!defaultModelIn.value.trim()) defaultModelIn.value = merged[0];
        pushToast(res.message, "success");
      } else {
        pushToast(res.message || (zh() ? "未获取到模型" : "No models returned"), "warning");
      }
    },
    { small: true },
  );
  modelRow.append(modelsIn, fetchModelsBtn);
  form.append(fieldRow(zh() ? "模型" : "Models", modelRow));

  // 6. Collapsible: 高级
  const advDetails = el("details", "mp-collapse");
  const advSum = el("summary", "mp-collapse-sum");
  advSum.append(icon("chevronRight", 13), el("span", "", zh() ? "高级" : "Advanced"));
  const advBody = el("div", "mp-collapse-body");

  const defaultModelIn = el("input", "input mp-input");
  defaultModelIn.placeholder = zh() ? "默认模型 ID（留空则使用模型列表第一项）" : "Default model ID (defaults to first model)";
  defaultModelIn.value = draft.default_model ?? "";

  const timeoutIn = el("input", "input mp-input");
  timeoutIn.type = "number";
  timeoutIn.min = "5";
  timeoutIn.max = "600";
  timeoutIn.style.width = "120px";
  timeoutIn.value = String(draft.timeout_sec || 90);

  const localChkWrap = el("label", "ai-inline-check");
  const localChk = el("input");
  localChk.type = "checkbox";
  localChk.checked = draft.is_local === true;
  localChkWrap.append(localChk, el("span", "", zh() ? "本地运行（Ollama / llama.cpp，无需 API 密钥）" : "Local provider (no API key required)"));

  const headersTa = el("textarea", "input mp-textarea");
  headersTa.rows = 3;
  headersTa.placeholder = zh() ? "自定义 HTTP 请求头，每行一条，例如：\nX-Title: SessionAtlas" : "Custom HTTP headers, one per line:\nX-Title: SessionAtlas";
  headersTa.value = formatHeadersText(draft.headers);

  advBody.append(
    fieldRow(zh() ? "默认模型" : "Default", defaultModelIn),
    fieldRow(zh() ? "超时（秒）" : "Timeout (s)", timeoutIn),
    fieldRow(zh() ? "运行模式" : "Mode", localChkWrap),
    fieldRow(zh() ? "请求头" : "Headers", headersTa, true),
  );
  advDetails.append(advSum, advBody);

  // 7. Collapsible: 更多端点
  const epDetails = el("details", "mp-collapse");
  const epSum = el("summary", "mp-collapse-sum");
  epSum.append(icon("chevronRight", 13), el("span", "", zh() ? "更多端点" : "More Endpoints"));
  const epBody = el("div", "mp-collapse-body");
  const extraEpTa = el("textarea", "input mp-textarea");
  extraEpTa.rows = 2;
  extraEpTa.placeholder = zh() ? "可选：备用或扩展 Base URL，每行一条" : "Optional extra or fallback endpoints, one per line";
  extraEpTa.value = (draft.extra_endpoints ?? []).join("\n");
  epBody.append(fieldRow(zh() ? "备用端点" : "Endpoints", extraEpTa, true));
  epDetails.append(epSum, epBody);

  const collapseWrap = el("div", "mp-collapse-wrap");
  collapseWrap.append(advDetails, epDetails);
  form.append(collapseWrap);

  // Footer
  const footer = el("div", "mp-modal-foot");
  const cancelBtn = button(zh() ? "取消" : "Cancel", close, { small: true, ghost: true });
  const submitBtn = button(
    isEdit ? (zh() ? "保存" : "Save") : zh() ? "添加" : "Add",
    async () => {
      const name = nameIn.value.trim();
      const baseUrl = urlIn.value.trim();
      if (!name) {
        pushToast(zh() ? "请填写供应商名称" : "Please enter a provider name", "warning");
        nameIn.focus();
        return;
      }
      if (!baseUrl) {
        pushToast(zh() ? "请填写 Base URL" : "Please enter a Base URL", "warning");
        urlIn.focus();
        return;
      }
      const models = parseModelsInput(modelsIn.value);
      const nextProv: AIProvider = {
        ...draft,
        name,
        base_url: baseUrl,
        models,
        default_model: defaultModelIn.value.trim() || models[0] || "",
        timeout_sec: Math.max(5, Math.min(600, Number(timeoutIn.value) || 90)),
        is_local: localChk.checked,
        headers: parseHeadersText(headersTa.value),
        extra_endpoints: extraEpTa.value
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: true,
      };
      if (!currentConfig) return;
      if (isEdit) {
        currentConfig.providers[editIndex] = nextProv;
      } else {
        currentConfig.providers.push(nextProv);
      }
      close();
      await saveConfig(host);
    },
    { small: true, primary: true },
  );
  submitBtn.classList.add("mp-submit-btn");
  footer.append(cancelBtn, submitBtn);

  card.append(head, form, footer);
  completeTooltips(card);
  backdrop.append(card);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  root.append(backdrop);
  nameIn.focus();
}

function renderAISections(host: HTMLElement): void {
  if (!currentConfig) return;
  const cfg = currentConfig;
  host.replaceChildren();

  // 1. AI Models & Scenario Routing
  const modelsCard = el("div", "card");
  modelsCard.id = "sec-ai-models";
  const mHead = el("div", "card-header");
  const mTitle = el("div");
  mTitle.append(
    el("div", "card-title", zh() ? "AI 供应商与场景路由" : "AI Providers & Scenario Routing"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "支持 OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini 及本地 Ollama；API 密钥仅存本机 .sync/ai-config.json (0600)，绝不同步"
        : "Supports OpenAI Compatible, OpenAI Responses, Anthropic, Gemini & local Ollama; API keys stay local (0600) and never sync",
    ),
  );
  const mBtns = el("div", "ai-head-btns");
  mBtns.append(
    button(
      zh() ? "+ 自定义供应商" : "+ Custom Provider",
      () => openProviderModal(null, -1, host),
      { small: true },
    ),
    button(zh() ? "保存 AI 配置" : "Save AI Settings", () => void saveConfig(host), {
      primary: true,
      small: true,
    }),
  );
  mHead.append(mTitle, mBtns);
  modelsCard.append(mHead);

  const provList = el("div", "ai-provider-list");
  cfg.providers.forEach((prov, idx) => {
    provList.append(renderProviderCard(prov, idx, host));
  });
  modelsCard.append(provList);

  // Scenario routing table
  const routeTitle = el("div", "settings-row-title", zh() ? "按功能场景分派模型与自定义 Prompt" : "Per-Scenario Model Routing & Prompt Templates");
  routeTitle.style.marginTop = "16px";
  const routeSub = el(
    "div",
    "settings-row-desc",
    zh() ? "短标题推荐绑定便宜低延迟快模型，总结/聊天/接力/经验提取绑定主力模型" : "Bind fast low-cost models to short titles and flagship models to summaries, chat & extraction",
  );
  modelsCard.append(routeTitle, routeSub);

  const scenarios: { key: string; labelZh: string; labelEn: string }[] = [
    { key: "default", labelZh: "全局默认兜底", labelEn: "Global Default" },
    { key: "title", labelZh: "AI 精准短标题", labelEn: "AI Short Title" },
    { key: "summary", labelZh: "单条 / 批量对话总结", labelEn: "Single / Batch Summary" },
    { key: "chat", labelZh: "批量多会话临时聊天", labelEn: "Multi-Session Temp Chat" },
    { key: "handoff", labelZh: "跨设备接力上下文", labelEn: "Context Handoff" },
    { key: "cards", labelZh: "偏好与经验卡片提取", labelEn: "Experience Card Extraction" },
  ];

  const routeGrid = el("div", "ai-route-grid");
  for (const sc of scenarios) {
    const route = cfg.routes[sc.key] ?? { provider_id: cfg.providers[0]?.id ?? "", model: "", temperature: 0.3 };
    cfg.routes[sc.key] = route;
    const item = el("div", "ai-route-row");
    const top = el("div", "ai-route-top");
    top.append(el("span", "ai-route-label", zh() ? sc.labelZh : sc.labelEn));

    const provSel = el("select", "select");
    provSel.style.width = "165px";
    for (const p of cfg.providers) provSel.append(new Option(p.name || p.id, p.id));
    provSel.value = route.provider_id;
    provSel.addEventListener("change", () => {
      route.provider_id = provSel.value;
      const found = cfg.providers.find((p) => p.id === provSel.value);
      if (found?.default_model) {
        route.model = found.default_model;
        modelInput.value = route.model;
      }
    });

    const modelInput = el("input", "input");
    modelInput.style.width = "180px";
    modelInput.placeholder = zh() ? "模型 ID" : "Model ID";
    modelInput.value = route.model;
    modelInput.addEventListener("input", () => {
      route.model = modelInput.value.trim();
    });

    const tempInput = el("input", "input");
    tempInput.type = "number";
    tempInput.step = "0.1";
    tempInput.min = "0";
    tempInput.max = "2";
    tempInput.style.width = "68px";
    tempInput.value = String(route.temperature ?? 0.3);
    tempInput.addEventListener("input", () => {
      route.temperature = Number(tempInput.value) || 0;
    });

    top.append(provSel, modelInput, tempInput);

    const tpl = el("input", "input ai-route-tpl");
    tpl.placeholder = zh() ? "可选：自定义该场景系统 Prompt 模板（留空使用内置专业模板）" : "Optional custom prompt template (leave blank for built-in)";
    tpl.value = route.prompt_template ?? "";
    tpl.addEventListener("input", () => {
      route.prompt_template = tpl.value;
    });

    item.append(top, tpl);
    routeGrid.append(item);
  }
  modelsCard.append(routeGrid);
  host.append(modelsCard);

  // 2. Pre-send Redaction & Privacy
  const privCard = el("div", "card");
  privCard.id = "sec-ai-privacy";
  privCard.append(
    el("div", "card-title", zh() ? "AI 隐私与发送前脱敏" : "AI Privacy & Pre-Send Redaction"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "仅在发送给 AI 模型前自动脱敏；本地归档与 Syncthing 多机互备绝不脱敏"
        : "Redaction runs ONLY before sending to AI models; local archive & Syncthing backup are never altered",
    ),
  );
  privCard.append(
    row(
      zh() ? "启用发送前自动脱敏（推荐）" : "Enable pre-send auto redaction",
      zh() ? "自动遮蔽 API Key、GitHub Token、私钥 PEM、数据库连接串与敏感配置赋值" : "Masks API keys, GitHub tokens, private keys, DB URLs & secret assignments",
      switchInput(cfg.redaction.enabled, (v) => {
        cfg.redaction.enabled = v;
      }),
    ),
    row(
      zh() ? "本地模型免脱敏" : "Skip redaction for local models",
      zh() ? "发送到标记为「本地」的 Ollama / llama.cpp 时跳过脱敏" : "Bypass redaction when calling local Ollama / llama.cpp providers",
      switchInput(cfg.redaction.skip_for_local, (v) => {
        cfg.redaction.skip_for_local = v;
      }),
    ),
    row(
      zh() ? "遮蔽本机路径中的用户名" : "Mask OS username in file paths",
      zh() ? "将 /Users/<name>/ 或 C:\\Users\\<name>\\ 替换为 <user>" : "Replaces /Users/<name>/ and C:\\Users\\<name>\\ with <user>",
      switchInput(cfg.redaction.mask_username_path, (v) => {
        cfg.redaction.mask_username_path = v;
      }),
    ),
  );

  const customHead = el("div", "ai-sub-head");
  customHead.append(
    el("span", "settings-row-title", zh() ? "自定义脱敏规则（关键词 / 正则）" : "Custom Redaction Rules (Keyword / Regex)"),
    button(
      zh() ? "+ 添加规则" : "+ Add Rule",
      () => {
        cfg.redaction.custom_rules.push({
          id: `rule-${Date.now().toString(36)}`,
          name: zh() ? "自定义规则" : "Custom rule",
          pattern: "",
          is_regex: false,
          replacement: "[REDACTED]",
          enabled: true,
        });
        renderAISections(host);
      },
      { small: true },
    ),
  );
  privCard.append(customHead);

  const rulesWrap = el("div", "ai-rules-list");
  cfg.redaction.custom_rules.forEach((rule: RedactionRule, rIdx: number) => {
    const r = el("div", "ai-rule-row");
    const patIn = el("input", "input");
    patIn.placeholder = zh() ? "匹配关键词或正则" : "Keyword or regex";
    patIn.value = rule.pattern;
    patIn.addEventListener("input", () => {
      rule.pattern = patIn.value;
    });
    const repIn = el("input", "input");
    repIn.style.width = "140px";
    repIn.placeholder = "[REDACTED]";
    repIn.value = rule.replacement;
    repIn.addEventListener("input", () => {
      rule.replacement = repIn.value;
    });
    const regexLbl = el("label", "ai-inline-check");
    const regexChk = el("input");
    regexChk.type = "checkbox";
    regexChk.checked = rule.is_regex;
    regexChk.addEventListener("change", () => {
      rule.is_regex = regexChk.checked;
    });
    regexLbl.append(regexChk, el("span", "", "Regex"));
    const delBtn = button(
      zh() ? "删除" : "Delete",
      () => {
        cfg.redaction.custom_rules.splice(rIdx, 1);
        renderAISections(host);
      },
      { small: true, ghost: true, danger: true },
    );
    r.append(patIn, repIn, regexLbl, delBtn);
    rulesWrap.append(r);
  });
  privCard.append(rulesWrap);
  privCard.append(
    (() => {
      const bar = el("div", "ai-save-bar");
      bar.append(button(zh() ? "保存脱敏规则" : "Save Privacy Rules", () => void saveConfig(host), { primary: true, small: true }));
      return bar;
    })(),
  );
  host.append(privCard);

  // 3. AI Short Title Policy
  const titleCard = el("div", "card");
  titleCard.id = "sec-ai-title";
  titleCard.append(
    el("div", "card-title", zh() ? "AI 精准短标题策略" : "AI Short Title Policy"),
    el(
      "div",
      "card-subtitle",
      zh() ? "生成后列表与预览默认优先显示 AI 短标题（悬停标题即可查看原标题，亦可在「预览与阅读」切回原标题）" : "Generated short titles are shown by default; hover any title to see the original title",
    ),
  );

  const minTurnsInput = el("input", "input");
  minTurnsInput.type = "number";
  minTurnsInput.min = "1";
  minTurnsInput.style.width = "90px";
  minTurnsInput.value = String(cfg.title_policy.min_turns ?? 3);
  minTurnsInput.addEventListener("input", () => {
    cfg.title_policy.min_turns = Math.max(1, Number(minTurnsInput.value) || 3);
  });

  const minCharsInput = el("input", "input");
  minCharsInput.type = "number";
  minCharsInput.min = "0";
  minCharsInput.style.width = "100px";
  minCharsInput.value = String(cfg.title_policy.min_chars);
  minCharsInput.addEventListener("input", () => {
    cfg.title_policy.min_chars = Math.max(0, Number(minCharsInput.value) || 0);
  });

  const modeSel = el("select", "select");
  modeSel.style.width = "200px";
  modeSel.append(
    new Option(zh() ? "静置自动生成" : "Auto after idle", "idle_auto"),
    new Option(zh() ? "仅补救劣质标题" : "Fix poor titles only", "fix_poor"),
    new Option(zh() ? "纯手动触发" : "Manual only", "manual"),
  );
  modeSel.value = cfg.title_policy.trigger_mode;
  modeSel.addEventListener("change", () => {
    cfg.title_policy.trigger_mode = modeSel.value;
  });

  const idleInput = el("input", "input");
  idleInput.type = "number";
  idleInput.min = "1";
  idleInput.style.width = "90px";
  idleInput.value = String(cfg.title_policy.idle_minutes);
  idleInput.addEventListener("input", () => {
    cfg.title_policy.idle_minutes = Math.max(1, Number(idleInput.value) || 10);
  });

  const rerunDeltaInput = el("input", "input");
  rerunDeltaInput.type = "number";
  rerunDeltaInput.min = "2";
  rerunDeltaInput.style.width = "90px";
  rerunDeltaInput.value = String(cfg.title_policy.rerun_turn_delta);
  rerunDeltaInput.addEventListener("input", () => {
    cfg.title_policy.rerun_turn_delta = Math.max(2, Number(rerunDeltaInput.value) || 10);
  });

  titleCard.append(
    row(zh() ? "最少轮次门槛 N" : "Min turns threshold (N)", zh() ? "低于 N 轮的极短对话自动跳过不消耗 Token（默认 3 轮）" : "Skip short chats with fewer than N turns (default 3)", minTurnsInput),
    row(zh() ? "最小正文字符数" : "Min content chars", zh() ? "总正文不足该字数的对话自动跳过" : "Skip sessions with fewer characters", minCharsInput),
    row(zh() ? "触发模式" : "Trigger mode", zh() ? "决定何时生成短标题：静置自动 / 仅补救无意义原标题 / 纯手动" : "Choose when short titles are generated", modeSel),
    row(zh() ? "静置时长（分钟）" : "Idle threshold (minutes)", zh() ? "静置模式下会话无新写入达到该时长后触发" : "Wait M minutes of inactivity before auto-generating", idleInput),
    row(
      zh() ? "会话大幅增长后允许自动重跑" : "Auto-rerun when session grows",
      zh() ? "默认关闭以防重复消耗 Token；开启后新增轮次达到阈值才会重跑" : "Off by default to prevent duplicate token usage",
      switchInput(cfg.title_policy.auto_rerun_enabled, (v) => {
        cfg.title_policy.auto_rerun_enabled = v;
      }),
    ),
    row(zh() ? "重跑新增轮次阈值 K" : "Rerun turn delta (K)", zh() ? "相比生成时新增至少 K 轮才触发重跑" : "Minimum additional turns required for rerun", rerunDeltaInput),
  );
  titleCard.append(
    (() => {
      const bar = el("div", "ai-save-bar");
      bar.append(button(zh() ? "保存短标题策略" : "Save Title Policy", () => void saveConfig(host), { primary: true, small: true }));
      return bar;
    })(),
  );
  host.append(titleCard);

  // 4. AI Metadata Multi-Device Sync
  const syncCard = el("div", "card");
  syncCard.id = "sec-ai-sync";
  syncCard.append(
    el("div", "card-title", zh() ? "多机同步 · AI 产物分项开关" : "Multi-Device Sync · AI Artifacts"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "通过 Syncthing (session-atlas-ai-meta-v1) 增量同步 <ArchiveRoot>/ai-meta/；关闭开关仅停止同步、不删除本机数据。API 密钥永远不同步。"
        : "Incrementally syncs <ArchiveRoot>/ai-meta/ via Syncthing (session-atlas-ai-meta-v1). API keys NEVER sync.",
    ),
  );
  syncCard.append(
    row(
      zh() ? "同步 AI 精准短标题 (ai-meta/titles/)" : "Sync AI short titles (ai-meta/titles/)",
      zh() ? "A 机生成的短标题自动增量同步到其他已配对设备" : "Share generated short titles across paired devices",
      switchInput(cfg.sync_policy.sync_titles, (v) => {
        cfg.sync_policy.sync_titles = v;
      }),
    ),
    row(
      zh() ? "同步单条对话总结 (ai-meta/summaries/)" : "Sync session summaries (ai-meta/summaries/)",
      zh() ? "已落盘的结构化总结在配对设备间自动同步" : "Share saved session summaries across devices",
      switchInput(cfg.sync_policy.sync_summaries, (v) => {
        cfg.sync_policy.sync_summaries = v;
      }),
    ),
    row(
      zh() ? "同步偏好与经验卡片 (ai-meta/cards/)" : "Sync experience cards (ai-meta/cards/)",
      zh() ? "独立 UUID 文件按最新更新时间合并，软删除防复活" : "UUID-per-card files with soft-delete tombstones",
      switchInput(cfg.sync_policy.sync_cards, (v) => {
        cfg.sync_policy.sync_cards = v;
      }),
    ),
    row(
      zh() ? "同步自定义 Prompt 模板 (ai-meta/templates/)" : "Sync custom prompt templates (ai-meta/templates/)",
      zh() ? "不含任何鉴权凭据，仅同步模板文本" : "Templates only, zero credentials",
      switchInput(cfg.sync_policy.sync_templates, (v) => {
        cfg.sync_policy.sync_templates = v;
      }),
    ),
    row(
      zh() ? "同步日报与周报 (ai-meta/digests/)" : "Sync daily & weekly digests (ai-meta/digests/)",
      zh() ? "生成的复盘自动同步到其他配对设备，并在局域网只读 Web 中可见" : "Share generated digests across paired devices and LAN read-only web",
      switchInput(cfg.sync_policy.sync_digests !== false, (v) => {
        cfg.sync_policy.sync_digests = v;
      }),
    ),
  );

  // Scheduled Daily / Weekly Digest Policy
  if (!cfg.digest_policy) {
    cfg.digest_policy = {
      auto_daily_enabled: false,
      daily_time: "21:00",
      auto_weekly_enabled: false,
      weekly_day: 0,
      weekly_time: "21:00",
      min_turns: 2,
      compact: true,
    };
  }
  const digestTitle = el("div", "settings-row-title", zh() ? "定时「日报与周报」自动生成（默认关闭）" : "Scheduled Daily & Weekly Digests (Off by default)");
  digestTitle.style.marginTop = "16px";
  const digestDesc = el(
    "div",
    "settings-row-desc",
    zh() ? "开启后到达设定时间将自动聚合当天/本周有效会话生成复盘并写入 ai-meta/digests/" : "Automatically aggregates qualifying sessions at the scheduled local time",
  );
  syncCard.append(digestTitle, digestDesc);

  const dailyTimeIn = el("input", "input");
  dailyTimeIn.type = "time";
  dailyTimeIn.style.width = "110px";
  dailyTimeIn.value = cfg.digest_policy.daily_time || "21:00";
  dailyTimeIn.addEventListener("change", () => {
    cfg.digest_policy.daily_time = dailyTimeIn.value || "21:00";
  });
  const dailyCtrl = el("div");
  dailyCtrl.style.cssText = "display:flex;gap:8px;align-items:center";
  dailyCtrl.append(
    dailyTimeIn,
    switchInput(cfg.digest_policy.auto_daily_enabled, (v) => {
      cfg.digest_policy.auto_daily_enabled = v;
    }),
  );

  const weekDaySel = el("select", "select");
  weekDaySel.style.width = "90px";
  const dayNames = zh() ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  dayNames.forEach((lbl, idx) => weekDaySel.append(new Option(lbl, String(idx))));
  weekDaySel.value = String(cfg.digest_policy.weekly_day ?? 0);
  weekDaySel.addEventListener("change", () => {
    cfg.digest_policy.weekly_day = Number(weekDaySel.value) || 0;
  });
  const weekTimeIn = el("input", "input");
  weekTimeIn.type = "time";
  weekTimeIn.style.width = "110px";
  weekTimeIn.value = cfg.digest_policy.weekly_time || "21:00";
  weekTimeIn.addEventListener("change", () => {
    cfg.digest_policy.weekly_time = weekTimeIn.value || "21:00";
  });
  const weeklyCtrl = el("div");
  weeklyCtrl.style.cssText = "display:flex;gap:8px;align-items:center";
  weeklyCtrl.append(
    weekDaySel,
    weekTimeIn,
    switchInput(cfg.digest_policy.auto_weekly_enabled, (v) => {
      cfg.digest_policy.auto_weekly_enabled = v;
    }),
  );

  syncCard.append(
    row(zh() ? "每日自动生成日报" : "Auto-generate Daily Digest", zh() ? "本地时间到达后若今日尚未生成则自动执行" : "Runs once per day after the configured time", dailyCtrl),
    row(zh() ? "每周自动生成周报" : "Auto-generate Weekly Digest", zh() ? "在指定星期与时间自动汇总本周跨项目进展" : "Runs once per week on the selected day/time", weeklyCtrl),
  );

  syncCard.append(
    (() => {
      const bar = el("div", "ai-save-bar");
      bar.append(button(zh() ? "保存同步与定时设置" : "Save Sync & Schedule", () => void saveConfig(host), { primary: true, small: true }));
      return bar;
    })(),
  );
  host.append(syncCard);

  completeTooltips(host);
  applySettingsSearch();
}

function renderProviderCard(prov: AIProvider, idx: number, host: HTMLElement): HTMLElement {
  const card = el("div", "ai-provider-card mp-prov-row");

  const left = el("div", "mp-prov-row-left");
  const iconBox = el("div", "mp-icon-box is-sm");
  iconBox.append(renderProviderIcon(defaultIconForProvider(prov), 17));

  const info = el("div", "mp-prov-info");
  const titleLine = el("div", "mp-prov-title-line");
  titleLine.append(
    el("span", "mp-prov-name", prov.name || prov.id),
    badge("neutral", protocolLabel(prov.protocol)),
  );
  if (prov.is_local) {
    titleLine.append(badge("green", zh() ? "本地" : "Local"));
  } else if (prov.api_key === "__KEEP__" || (prov.api_key && prov.api_key.trim().length > 0)) {
    titleLine.append(badge("indigo", zh() ? "已填密钥" : "Key set"));
  } else {
    titleLine.append(badge("neutral", zh() ? "未填密钥" : "No key"));
  }

  const modelCount = prov.models?.length ?? (prov.default_model ? 1 : 0);
  const subParts = [
    prov.base_url || (zh() ? "未填写 Base URL" : "No Base URL"),
    prov.default_model ? `${zh() ? "默认" : "Default"}: ${prov.default_model}` : "",
    modelCount > 0 ? `${modelCount} ${zh() ? "个模型" : "models"}` : "",
  ].filter(Boolean);
  const subLine = el("div", "mp-prov-sub", subParts.join(" · "));

  info.append(titleLine, subLine);
  left.append(iconBox, info);

  const actions = el("div", "mp-prov-actions");
  const editBtn = button(
    zh() ? "配置" : "Configure",
    () => openProviderModal(prov, idx, host),
    { small: true },
  );
  const testBtn = button(
    zh() ? "测试" : "Test",
    async () => {
      setButtonBusy(testBtn, true, zh() ? "测试中…" : "Testing…");
      const res = await aiProviderTest(prov, { mode: "test" });
      setButtonBusy(testBtn, false);
      if (!res) return;
      if (res.ok) {
        if (res.models?.length) {
          prov.models = Array.from(new Set([...(prov.models ?? []), ...res.models]));
          if (!prov.default_model) prov.default_model = res.models[0];
          renderAISections(host);
        }
        pushToast(`${prov.name}: ${res.message} (${res.latency_ms}ms)`, "success");
      } else {
        pushToast(`${prov.name}: ${res.message}`, "error");
      }
    },
    { small: true, ghost: true },
  );

  actions.append(editBtn, testBtn);
  if (!prov.preset) {
    actions.append(
      button(
        zh() ? "移除" : "Remove",
        () => {
          currentConfig?.providers.splice(idx, 1);
          void saveConfig(host);
        },
        { small: true, ghost: true, danger: true },
      ),
    );
  }

  card.append(left, actions);
  return card;
}
