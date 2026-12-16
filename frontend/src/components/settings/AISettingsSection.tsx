import { useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  ImagePlus,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ProviderMark } from "@/components/brand";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelectField } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import { AIProviderTestResult, type AIConfig, type AIProvider, type AIRoute, type RedactionRule } from "@/aiTypes";
import { aiConfigSave, aiProviderTest } from "@/aiApi";
import { providerMarks } from "@/agents";
import { language } from "@/i18n";
import { matchesSettingsQuery, SettingsCard, SettingsRow, useSettingsSearch } from "@/components/settings/settings-search";
import { pushToast } from "@/state";

function zh(): boolean {
  return language() === "zh";
}

const PROTOCOL_DEFS: { id: string; labelZh: string; labelEn: string; placeholder: string }[] = [
  { id: "openai", labelZh: "OpenAI 兼容", labelEn: "OpenAI Compatible", placeholder: "https://.../v1" },
  { id: "openai-responses", labelZh: "OpenAI Responses", labelEn: "OpenAI Responses", placeholder: "https://.../v1" },
  { id: "anthropic", labelZh: "Anthropic 兼容", labelEn: "Anthropic Compatible", placeholder: "https://api.anthropic.com" },
  {
    id: "gemini",
    labelZh: "Gemini 兼容",
    labelEn: "Gemini Compatible",
    placeholder: "https://generativelanguage.googleapis.com/v1beta",
  },
];

const SCENARIOS: { key: string; labelZh: string; labelEn: string }[] = [
  { key: "default", labelZh: "全局默认兜底", labelEn: "Global Default" },
  { key: "title", labelZh: "AI 精准短标题", labelEn: "AI Short Title" },
  { key: "summary", labelZh: "单条 / 批量对话总结", labelEn: "Single / Batch Summary" },
  { key: "chat", labelZh: "批量多会话临时聊天", labelEn: "Multi-Session Temp Chat" },
  { key: "handoff", labelZh: "跨设备接力上下文", labelEn: "Context Handoff" },
  { key: "cards", labelZh: "偏好与经验卡片提取", labelEn: "Experience Card Extraction" },
];

export const AI_SUBSECTION_SEARCH = {
  models:
    "AI 供应商 场景路由 模型 provider route model openai anthropic gemini ollama deepseek qwen kimi azure openrouter responses temperature prompt template 密钥 api key 探测 测速 自定义供应商",
  privacy:
    "AI 隐私 脱敏 redaction 隐私 规则 regex 正则 关键词 密钥 token 用户名 路径 本地模型 自动脱敏 发送前",
  title:
    "AI 短标题 策略 title policy 轮次 turns 字符 idle 静置 重跑 rerun 触发模式 自动生成 手动",
  sync:
    "多机同步 AI 产物 sync 同步 标题 总结 卡片 模板 日报 周报 digest daily weekly 定时 自动生成 时间",
} as const;

export function normalizeAIConfig(input: AIConfig): AIConfig {
  const cfg = input as Partial<AIConfig>;
  return {
    ...(input as AIConfig),
    providers: cfg.providers ?? [],
    routes: cfg.routes ?? {},
    redaction: {
      enabled: true,
      skip_for_local: false,
      mask_username_path: true,
      ...(cfg.redaction ?? {}),
      custom_rules: cfg.redaction?.custom_rules ?? [],
    },
    title_policy: {
      min_turns: 3,
      min_chars: 0,
      trigger_mode: "idle_auto",
      idle_minutes: 10,
      auto_rerun_enabled: false,
      rerun_turn_delta: 10,
      ...(cfg.title_policy ?? {}),
    },
    sync_policy: {
      sync_titles: true,
      sync_summaries: true,
      sync_cards: true,
      sync_templates: true,
      sync_digests: true,
      ...(cfg.sync_policy ?? {}),
    },
    cards_policy: {
      auto_extract_enabled: false,
      auto_extract_min_sessions: 3,
      ...(cfg.cards_policy ?? {}),
    },
    digest_policy: {
      auto_daily_enabled: false,
      daily_time: "21:00",
      auto_weekly_enabled: false,
      weekly_day: 0,
      weekly_time: "21:00",
      min_turns: 2,
      compact: true,
      ...(cfg.digest_policy ?? {}),
    },
  };
}

function cloneConfig(config: AIConfig): AIConfig {
  return JSON.parse(JSON.stringify(config)) as AIConfig;
}

export function aiConfigSearchText(config: AIConfig | null): string {
  if (!config) return "";
  const providers = config.providers
    .map((p) => `${p.name} ${p.id} ${p.base_url} ${p.protocol} ${(p.models ?? []).join(" ")} ${p.default_model ?? ""}`)
    .join(" ");
  const routes = Object.entries(config.routes)
    .map(([key, route]) => `${key} ${route.provider_id} ${route.model} ${route.prompt_template ?? ""}`)
    .join(" ");
  return `${providers} ${routes}`;
}

function protocolLabel(proto: string): string {
  const found = PROTOCOL_DEFS.find((item) => item.id === proto);
  if (!found) return proto || "OpenAI";
  return zh() ? found.labelZh : found.labelEn;
}

export function defaultIconForProvider(provider: AIProvider): string {
  if (provider.icon) return provider.icon;
  const text = `${provider.id} ${provider.name}`.toLowerCase();
  const match = providerMarks.find(
    (mark) => text.includes(mark.id) || text.includes(mark.label.toLowerCase()),
  );
  return `builtin:${match?.id ?? "cube"}`;
}

function parseHeadersText(raw: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (key) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function formatHeadersText(headers?: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
}

function parseModelsInput(raw: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of raw.split(/[,，\n]+/)) {
    const model = part.trim();
    if (model && !seen.has(model)) {
      seen.add(model);
      list.push(model);
    }
  }
  return list;
}

function isSameOriginHttp(value: string): boolean {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === location.origin;
  } catch {
    return false;
  }
}

function safeIconValue(value: string): boolean {
  if (value.length > 360000) return false;
  return /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value) || isSameOriginHttp(value);
}

function newProvider(): AIProvider {
  return {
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
}

function ProviderEditorDialog({
  existing,
  onClose,
  onSubmit,
}: {
  existing: AIProvider | null;
  onClose: () => void;
  onSubmit: (provider: AIProvider) => Promise<boolean>;
}) {
  const editing = existing !== null;
  const base = existing ? cloneConfig({ providers: [existing] } as unknown as AIConfig).providers[0] : newProvider();
  const initialModels = base.models?.length ? base.models : base.default_model ? [base.default_model] : [];

  const [name, setName] = useState(base.name);
  const [protocol, setProtocol] = useState(base.protocol || "openai");
  const [baseUrl, setBaseUrl] = useState(base.base_url);
  const [apiKey, setApiKey] = useState("");
  const [keyVisible, setKeyVisible] = useState(false);
  const [icon, setIcon] = useState(base.icon || "builtin:cube");
  const [customIconUrl, setCustomIconUrl] = useState("");
  const [showCustomIcon, setShowCustomIcon] = useState(false);
  const [modelsText, setModelsText] = useState(initialModels.join(", "));
  const [defaultModel, setDefaultModel] = useState(base.default_model ?? "");
  const [timeoutSec, setTimeoutSec] = useState(String(base.timeout_sec || 90));
  const [isLocal, setIsLocal] = useState(base.is_local === true);
  const [headersText, setHeadersText] = useState(formatHeadersText(base.headers));
  const [extraEndpoints, setExtraEndpoints] = useState((base.extra_endpoints ?? []).join("\n"));
  const [probeModel, setProbeModel] = useState("");
  const [probeBusy, setProbeBusy] = useState<"detect" | "models" | "fetch" | null>(null);
  const [probeResult, setProbeResult] = useState<{
    message: string;
    ok: boolean;
    items?: AIProviderTestResult["model_results"];
  } | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function buildDraft(): AIProvider {
    const models = parseModelsInput(modelsText);
    const keyValue = apiKey.trim()
      ? apiKey.trim()
      : base.api_key === "__KEEP__"
        ? "__KEEP__"
        : (base.api_key ?? "");
    return {
      ...base,
      name: name.trim(),
      protocol,
      base_url: baseUrl.trim(),
      api_key: keyValue,
      icon,
      models,
      default_model: defaultModel.trim() || models[0] || "",
      extra_endpoints: extraEndpoints
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
      timeout_sec: Math.max(5, Math.min(600, Number(timeoutSec) || 90)),
      is_local: isLocal,
      headers: parseHeadersText(headersText),
      enabled: true,
    };
  }

  async function runProbe(mode: "detect" | "models" | "fetch") {
    const payload = buildDraft();
    if (!payload.base_url) {
      pushToast(zh() ? "请先填写 Base URL" : "Please enter Base URL first", "warning");
      return;
    }
    setProbeBusy(mode);
    const res = await aiProviderTest(payload, {
      mode: mode === "detect" ? "detect_protocol" : mode === "models" ? "probe_models" : "fetch_models",
      probeModel: probeModel.trim(),
    });
    setProbeBusy(null);
    if (!res) return;
    if (mode === "detect") {
      if (res.ok && res.detected_protocol) setProtocol(res.detected_protocol);
      if (res.ok && res.models?.length && !modelsText.trim()) {
        setModelsText(res.models.slice(0, 20).join(", "));
      }
      setProbeResult({ message: `${res.message} (${res.latency_ms}ms)`, ok: res.ok });
      pushToast(res.message, res.ok ? "success" : "error");
      return;
    }
    if (mode === "fetch") {
      if (res.ok && res.models?.length) {
        const merged = Array.from(new Set([...parseModelsInput(modelsText), ...res.models]));
        setModelsText(merged.join(", "));
        if (!defaultModel.trim()) setDefaultModel(merged[0] ?? "");
        setProbeResult({ message: res.message, ok: true });
        pushToast(res.message, "success");
      } else {
        setProbeResult({ message: res.message || (zh() ? "未获取到模型" : "No models returned"), ok: false });
        pushToast(res.message || (zh() ? "未获取到模型" : "No models returned"), "warning");
      }
      return;
    }
    setProbeResult({ message: `${res.message} (${res.latency_ms}ms)`, ok: res.ok, items: res.model_results });
    pushToast(res.message, res.ok ? "success" : "warning");
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 256 * 1024) {
      pushToast(zh() ? "图标文件请小于 256 KB" : "Icon image must be under 256 KB", "warning");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && safeIconValue(reader.result)) setIcon(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function applyCustomIcon() {
    const value = customIconUrl.trim();
    if (!value) return;
    if (!safeIconValue(value)) {
      pushToast(
        zh()
          ? "离线模式不加载外链，请选择本地图片或粘贴小于 256 KB 的图片数据。"
          : "External images are blocked. Choose a local image or paste image data under 256 KB.",
        "warning",
      );
      return;
    }
    setIcon(value);
  }

  async function submit() {
    if (!name.trim()) {
      pushToast(zh() ? "请填写供应商名称" : "Please enter a provider name", "warning");
      return;
    }
    if (!baseUrl.trim()) {
      pushToast(zh() ? "请填写 Base URL" : "Please enter a Base URL", "warning");
      return;
    }
    setSubmitBusy(true);
    const ok = await onSubmit(buildDraft());
    setSubmitBusy(false);
    if (ok) onClose();
  }

  const previewIcon = icon || "builtin:cube";
  const builtinChoices = [
    { id: "cube", label: zh() ? "默认" : "Default" },
    ...providerMarks.map((mark) => ({ id: mark.id, label: mark.label })),
  ];

  return (
    <Dialog open onOpenChange={(open) => (!open && !submitBusy ? onClose() : undefined)}>
      <DialogContent size="lg" className="max-h-[min(92vh,960px)]">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-[7px] border border-border bg-surface-2">
              <ProviderMark value={previewIcon} size={20} />
            </span>
            <div>
              <DialogTitle>
                {editing
                  ? zh()
                    ? `编辑供应商 · ${existing?.name || existing?.id}`
                    : `Edit Provider · ${existing?.name || existing?.id}`
                  : zh()
                    ? "自定义供应商"
                    : "Custom Provider"}
              </DialogTitle>
              <DialogDescription>
                {zh()
                  ? "密钥仅保存在本机 .sync/ai-config.json（0600），绝不参与多设备同步"
                  : "API keys stay local in .sync/ai-config.json (0600) and are never synced"}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="provider-name">{zh() ? "名称" : "Name"}</Label>
              <Input
                id="provider-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={zh() ? "例如 My Relay" : "e.g. My Relay"}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="provider-key">{zh() ? "API 密钥" : "API Key"}</Label>
              <div className="flex items-center gap-1.5">
                <Hint
                  label={zh() ? "API 密钥仅保存在本机，绝不参与多设备同步" : "API keys stay local and are never synced"}
                  focusable={false}
                  side="bottom"
                >
                  <Input
                    id="provider-key"
                    type={keyVisible ? "text" : "password"}
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={
                      base.api_key === "__KEEP__"
                        ? zh()
                          ? "已保存密钥（留空保持，输入则覆盖）"
                          : "Key saved (leave blank to keep)"
                        : zh()
                          ? "粘贴 API 密钥"
                          : "Paste API key"
                    }
                    autoComplete="off"
                  />
                </Hint>
                <Hint label={keyVisible ? (zh() ? "隐藏密钥" : "Hide key") : zh() ? "显示密钥" : "Show key"}>
                  <Button
                    variant="outline"
                    size="iconSm"
                    onClick={() => setKeyVisible((value) => !value)}
                    aria-label={keyVisible ? (zh() ? "隐藏密钥" : "Hide key") : zh() ? "显示密钥" : "Show key"}
                  >
                    {keyVisible ? <EyeOff strokeWidth={1.75} /> : <Eye strokeWidth={1.75} />}
                  </Button>
                </Hint>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{zh() ? "接口协议与 Base URL" : "Protocol & Base URL"}</Label>
            <Tabs value={protocol} onValueChange={setProtocol}>
              <TabsList className="h-auto flex-wrap">
                {PROTOCOL_DEFS.map((def) => (
                  <Hint key={def.id} label={zh() ? def.labelZh : def.labelEn}>
                    <TabsTrigger value={def.id}>{zh() ? def.labelZh : def.labelEn}</TabsTrigger>
                  </Hint>
                ))}
              </TabsList>
            </Tabs>
            <Hint
              label={zh() ? "OpenAI 兼容服务通常以 /v1 结尾" : "OpenAI-compatible endpoints usually end with /v1"}
              focusable={false}
              side="bottom"
            >
              <Input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={PROTOCOL_DEFS.find((def) => def.id === protocol)?.placeholder ?? "https://.../v1"}
                className="font-mono text-[11.5px]"
              />
            </Hint>
            <div className="flex flex-wrap items-center gap-2">
              <Hint label={zh() ? "按候选路径探测实际可用的接口协议" : "Probe candidate paths to detect the working protocol"}>
                <Button variant="outline" size="sm" onClick={() => void runProbe("detect")} disabled={probeBusy !== null}>
                  {probeBusy === "detect" ? <Spinner /> : <Sparkles strokeWidth={1.75} />}
                  {probeBusy === "detect" ? (zh() ? "检测中…" : "Detecting…") : zh() ? "检测协议" : "Detect Protocol"}
                </Button>
              </Hint>
              <Hint
                label={zh() ? "检测协议或逐个探测时优先使用的模型 ID" : "Model ID to use for probing"}
                focusable={false}
                side="bottom"
              >
                <Input
                  value={probeModel}
                  onChange={(event) => setProbeModel(event.target.value)}
                  placeholder={zh() ? "试用模型（可选）" : "Probe model (optional)"}
                  className="min-w-[160px] flex-1"
                />
              </Hint>
              <Hint label={zh() ? "逐个请求已填模型，测量延迟并检查可用性" : "Probe each configured model for latency and availability"}>
                <Button variant="outline" size="sm" onClick={() => void runProbe("models")} disabled={probeBusy !== null}>
                  {probeBusy === "models" ? <Spinner /> : <ShieldCheck strokeWidth={1.75} />}
                  {probeBusy === "models" ? (zh() ? "检测中…" : "Probing…") : zh() ? "逐个检测模型" : "Probe Models"}
                </Button>
              </Hint>
            </div>
            {probeResult ? (
              <Alert variant={probeResult.ok ? "success" : "warning"}>
                <AlertTitle>{probeResult.message}</AlertTitle>
                {probeResult.items?.length ? (
                  <AlertDescription>
                    <div className="mt-1.5 space-y-1">
                      {probeResult.items.map((item) => (
                        <div key={item.model} className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Badge variant={item.ok ? "success" : "destructive"}>{item.ok ? "OK" : zh() ? "失败" : "Fail"}</Badge>
                            <code className="truncate font-mono">{item.model}</code>
                          </span>
                          <span className="shrink-0 opacity-80">{item.ok ? `${item.latency_ms}ms` : item.message || ""}</span>
                        </div>
                      ))}
                    </div>
                  </AlertDescription>
                ) : null}
              </Alert>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label>{zh() ? "图标（完全离线）" : "Icon (fully offline)"}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex size-9 items-center justify-center rounded-[7px] border border-border bg-surface-2">
                <ProviderMark value={previewIcon} size={22} />
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                  handleFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <Hint label={zh() ? "选择本地图标，最大 256 KB；自动离线嵌入" : "Choose a local image up to 256 KB; embedded offline"}>
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <ImagePlus strokeWidth={1.75} />
                  {zh() ? "本地图片" : "Local image"}
                </Button>
              </Hint>
              <Hint label={zh() ? "选择内置离线品牌图标" : "Choose a built-in offline brand icon"}>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Sparkles strokeWidth={1.75} />
                      {zh() ? "内置图标" : "Built-in"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[300px]">
                    <div className="grid grid-cols-3 gap-1">
                      {builtinChoices.map((choice) => (
                        <Hint key={choice.id} label={zh() ? `使用离线内置图标：${choice.label}` : `Use offline icon: ${choice.label}`}>
                          <button
                            type="button"
                            onClick={() => setIcon(`builtin:${choice.id}`)}
                            className="flex flex-col items-center gap-1.5 rounded-[6px] border border-transparent px-2 py-2 text-[11px] text-foreground outline-none transition-colors hover:border-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ProviderMark value={`builtin:${choice.id}`} size={20} />
                            <span className="max-w-full truncate">{choice.label}</span>
                          </button>
                        </Hint>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              </Hint>
              <Hint label={zh() ? "仅允许同源图片 URL 或小于 256 KB 的 data URL；禁止外链" : "Only same-origin URLs or data URLs under 256 KB; external links blocked"}>
                <Button variant="outline" size="sm" onClick={() => setShowCustomIcon((value) => !value)}>
                  URL
                </Button>
              </Hint>
            </div>
            {showCustomIcon ? (
              <div className="flex items-center gap-2">
                <Hint
                  label={zh() ? "同源图片 URL 或 data:image/...;base64 数据" : "Same-origin image URL or data:image/...;base64"}
                  focusable={false}
                  side="bottom"
                >
                  <Input
                    value={customIconUrl}
                    onChange={(event) => setCustomIconUrl(event.target.value)}
                    placeholder={zh() ? "同源图片 URL 或图片 Data URL" : "Same-origin URL or image data URL"}
                    className="font-mono text-[11px]"
                  />
                </Hint>
                <Hint label={zh() ? "应用同源图片 URL 或图片 Data URL" : "Apply the same-origin image URL or image data URL"}>
                  <Button variant="outline" size="sm" onClick={applyCustomIcon}>
                    {zh() ? "应用" : "Apply"}
                  </Button>
                </Hint>
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="provider-models">{zh() ? "模型" : "Models"}</Label>
            <div className="flex items-center gap-2">
              <Hint
                label={zh() ? "模型 ID 列表，使用逗号或换行分隔" : "Model IDs separated by commas or newlines"}
                focusable={false}
                side="bottom"
              >
                <Input
                  id="provider-models"
                  value={modelsText}
                  onChange={(event) => setModelsText(event.target.value)}
                  placeholder={zh() ? "模型 ID，逗号分隔，例如 gpt-5.5, claude-sonnet-5" : "Model IDs, comma separated"}
                  className="font-mono text-[11.5px]"
                />
              </Hint>
              <Hint label={zh() ? "从供应商接口获取可用模型列表并与当前列表合并" : "Fetch available models and merge with the list"}>
                <Button variant="outline" size="sm" onClick={() => void runProbe("fetch")} disabled={probeBusy !== null}>
                  {probeBusy === "fetch" ? <Spinner /> : <RefreshCw strokeWidth={1.75} />}
                  {probeBusy === "fetch" ? (zh() ? "获取中…" : "Fetching…") : zh() ? "获取模型" : "Fetch Models"}
                </Button>
              </Hint>
            </div>
          </div>

          <details className="group rounded-[var(--radius)] border border-border bg-surface-2/60">
            <Hint label={zh() ? "展开或收起默认模型、超时、本地模式与请求头" : "Toggle default model, timeout, local mode and headers"} side="bottom">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium">
                <ChevronDown className="size-3.5 transition-transform group-open:rotate-90" strokeWidth={1.75} />
                {zh() ? "高级设置" : "Advanced"}
              </summary>
            </Hint>
            <div className="grid gap-3 border-t border-border px-3 py-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="provider-default-model">{zh() ? "默认模型" : "Default model"}</Label>
                <Hint label={zh() ? "默认模型；留空时使用模型列表第一项" : "Default model; blank uses the first model in the list"} focusable={false}>
                  <Input
                    id="provider-default-model"
                    value={defaultModel}
                    onChange={(event) => setDefaultModel(event.target.value)}
                    placeholder={zh() ? "留空则使用模型列表第一项" : "Defaults to first model"}
                  />
                </Hint>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="provider-timeout">{zh() ? "超时（秒）" : "Timeout (s)"}</Label>
                <Hint label={zh() ? "请求超时时间（5–600 秒）" : "Request timeout (5–600 seconds)"} focusable={false}>
                  <Input
                    id="provider-timeout"
                    type="number"
                    min={5}
                    max={600}
                    value={timeoutSec}
                    onChange={(event) => setTimeoutSec(event.target.value)}
                  />
                </Hint>
              </div>
              <div className="flex items-center gap-2 md:col-span-2">
                <Hint label={zh() ? "本地模型无需密钥，且可跳过发送前脱敏" : "Local models need no key and can skip redaction"}>
                  <Checkbox
                    id="provider-local"
                    checked={isLocal}
                    onCheckedChange={(checked) => setIsLocal(checked === true)}
                  />
                </Hint>
                <Label htmlFor="provider-local" className="cursor-pointer">
                  {zh() ? "本地运行（Ollama / llama.cpp，无需 API 密钥）" : "Local provider (Ollama / llama.cpp, no API key required)"}
                </Label>
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="provider-headers">{zh() ? "自定义请求头" : "Custom headers"}</Label>
                <Hint
                  label={zh() ? "每行一条 HTTP 请求头：Header: value" : "One HTTP header per line: Header: value"}
                  focusable={false}
                  side="bottom"
                >
                  <Textarea
                    id="provider-headers"
                    rows={3}
                    value={headersText}
                    onChange={(event) => setHeadersText(event.target.value)}
                    placeholder={"X-Title: SessionAtlas"}
                    className="font-mono text-[11.5px]"
                  />
                </Hint>
              </div>
            </div>
          </details>

          <details className="group rounded-[var(--radius)] border border-border bg-surface-2/60">
            <Hint label={zh() ? "展开或收起备用 Base URL 列表" : "Toggle extra fallback Base URLs"} side="bottom">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium">
                <ChevronDown className="size-3.5 transition-transform group-open:rotate-90" strokeWidth={1.75} />
                {zh() ? "更多端点" : "More endpoints"}
              </summary>
            </Hint>
            <div className="border-t border-border px-3 py-3">
              <Label htmlFor="provider-endpoints" className="mb-1.5 block">
                {zh() ? "备用或扩展 Base URL（每行一条）" : "Optional extra Base URLs (one per line)"}
              </Label>
              <Hint
                label={zh() ? "每行一条备用或扩展 Base URL" : "One extra or fallback Base URL per line"}
                focusable={false}
                side="bottom"
              >
                <Textarea
                  id="provider-endpoints"
                  rows={2}
                  value={extraEndpoints}
                  onChange={(event) => setExtraEndpoints(event.target.value)}
                  className="font-mono text-[11.5px]"
                />
              </Hint>
            </div>
          </details>
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "取消并关闭供应商编辑" : "Cancel and close the provider editor"}>
            <Button variant="outline" onClick={onClose} disabled={submitBusy}>
              {zh() ? "取消" : "Cancel"}
            </Button>
          </Hint>
          <Hint label={editing ? (zh() ? "保存修改并写入本机配置" : "Save changes locally") : zh() ? "添加并保存供应商" : "Add and save provider"}>
            <Button variant="brand" onClick={() => void submit()} disabled={submitBusy}>
              {submitBusy ? <Spinner /> : <Check strokeWidth={1.75} />}
              {editing ? (zh() ? "保存" : "Save") : zh() ? "添加" : "Add"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProviderCard({
  provider,
  index,
  testing,
  removing,
  onEdit,
  onTest,
  onRemove,
}: {
  provider: AIProvider;
  index: number;
  testing: boolean;
  removing: boolean;
  onEdit: () => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const modelCount = provider.models?.length ?? (provider.default_model ? 1 : 0);
  const subParts = [
    provider.base_url || (zh() ? "未填写 Base URL" : "No Base URL"),
    provider.default_model ? `${zh() ? "默认" : "Default"}: ${provider.default_model}` : "",
    modelCount > 0 ? `${modelCount} ${zh() ? "个模型" : "models"}` : "",
  ].filter(Boolean);
  const hasKey = provider.api_key === "__KEEP__" || Boolean(provider.api_key?.trim());
  return (
    <div
      data-provider-index={index}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-3 py-2.5 first:border-t-0"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[7px] border border-border bg-surface-2">
          <ProviderMark value={defaultIconForProvider(provider)} size={18} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[length:var(--text-ui)] font-semibold">{provider.name || provider.id}</span>
            <Badge variant="secondary">{protocolLabel(provider.protocol)}</Badge>
            {provider.is_local ? (
              <Badge variant="success">{zh() ? "本地" : "Local"}</Badge>
            ) : hasKey ? (
              <Badge variant="brand">{zh() ? "已填密钥" : "Key set"}</Badge>
            ) : (
              <Badge variant="secondary">{zh() ? "未填密钥" : "No key"}</Badge>
            )}
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{subParts.join(" · ")}</div>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Hint label={zh() ? "编辑供应商地址、密钥、模型与请求头" : "Edit endpoint, key, models and headers"}>
          <Button variant="outline" size="xs" onClick={onEdit}>
            {zh() ? "配置" : "Configure"}
          </Button>
        </Hint>
        <Hint label={zh() ? "发送最小请求测试连通性并测量延迟" : "Send a minimal request to test connectivity and latency"}>
          <Button variant="ghost" size="xs" onClick={onTest} disabled={testing}>
            {testing ? <Spinner /> : <Sparkles strokeWidth={1.75} />}
            {testing ? (zh() ? "测试中…" : "Testing…") : zh() ? "测试" : "Test"}
          </Button>
        </Hint>
        {!provider.preset ? (
          <Hint label={zh() ? "移除该自定义供应商并保存" : "Remove this custom provider and save"}>
            <Button
              variant="ghost"
              size="xs"
              className="text-destructive hover:bg-destructive-soft hover:text-destructive"
              onClick={onRemove}
              disabled={removing}
            >
              {removing ? <Spinner /> : <Trash2 strokeWidth={1.75} />}
              {zh() ? "移除" : "Remove"}
            </Button>
          </Hint>
        ) : null}
      </div>
    </div>
  );
}

export function AISettingsSection({
  config,
  onConfigChange,
  loading = false,
}: {
  config: AIConfig | null;
  onConfigChange: (config: AIConfig) => void;
  loading?: boolean;
}) {
  const { query, showAll: wholeShowAll } = useSettingsSearch();
  const [editor, setEditor] = useState<{ mode: "new" } | { mode: "edit"; index: number } | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function persist(next: AIConfig): Promise<boolean> {
    if (saveBusy) return false;
    setSaveBusy(true);
    const saved = await aiConfigSave(next);
    setSaveBusy(false);
    if (!saved) return false;
    onConfigChange(normalizeAIConfig(saved));
    pushToast(
      zh() ? "AI 配置已保存（密钥仅存本机 0600 权限）" : "AI settings saved (keys stay local 0600)",
      "success",
    );
    return true;
  }

  function mutate(mutator: (draft: AIConfig) => void) {
    if (!config) return;
    const draft = cloneConfig(config);
    mutator(draft);
    onConfigChange(draft);
  }

  if (!config) {
    return (
      <SettingsCard
        id="sec-ai-models"
        title={zh() ? "AI 供应商与场景路由" : "AI Providers & Scenario Routing"}
        desc={
          loading
            ? zh()
              ? "正在读取本机 AI 配置…"
              : "Loading local AI configuration…"
            : zh()
              ? "无法读取本机 AI 配置，请在桌面应用中打开设置"
              : "Unable to read local AI configuration; open Settings in the desktop app"
        }
      >
        <div className="space-y-2 p-3">
          {loading ? (
            <>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-24 w-full" />
            </>
          ) : (
            <div className="py-3 text-center text-[length:var(--text-small)] text-muted-foreground">
              {zh() ? "未获取到 AI 配置。" : "AI configuration is unavailable."}
            </div>
          )}
        </div>
      </SettingsCard>
    );
  }

  const cfg = config;
  const dynamicText = aiConfigSearchText(cfg);
  const modelsShowAll =
    wholeShowAll ||
    matchesSettingsQuery(
      query,
      zh() ? "AI 供应商与场景路由" : "AI Providers & Scenario Routing",
      AI_SUBSECTION_SEARCH.models,
      dynamicText,
    );
  const privacyShowAll =
    wholeShowAll ||
    matchesSettingsQuery(query, zh() ? "AI 隐私与发送前脱敏" : "AI Privacy & Pre-Send Redaction", AI_SUBSECTION_SEARCH.privacy);
  const titleShowAll =
    wholeShowAll ||
    matchesSettingsQuery(query, zh() ? "AI 精准短标题策略" : "AI Short Title Policy", AI_SUBSECTION_SEARCH.title);
  const syncShowAll =
    wholeShowAll ||
    matchesSettingsQuery(
      query,
      zh() ? "多机同步 · AI 产物分项开关" : "Multi-Device Sync · AI Artifacts",
      AI_SUBSECTION_SEARCH.sync,
    );

  const modelsCardVisible =
    !query.trim() || modelsShowAll || cfg.providers.some((p) => matchesSettingsQuery(query, p.name, p.id, p.base_url));
  const privacyCardVisible =
    !query.trim() || privacyShowAll || cfg.redaction.custom_rules.some((r) => matchesSettingsQuery(query, r.name, r.pattern));
  const titleCardVisible = !query.trim() || titleShowAll;
  const syncCardVisible = !query.trim() || syncShowAll;

  function openNew() {
    setEditor({ mode: "new" });
  }

  function openEdit(index: number) {
    setEditor({ mode: "edit", index });
  }

  async function submitProvider(provider: AIProvider): Promise<boolean> {
    const draft = cloneConfig(cfg);
    if (editor?.mode === "edit") {
      draft.providers[editor.index] = provider;
    } else {
      draft.providers.push(provider);
    }
    return persist(draft);
  }

  async function testProvider(index: number) {
    const provider = cfg.providers[index];
    if (!provider || testingId) return;
    setTestingId(provider.id);
    const res = await aiProviderTest(provider, { mode: "test" });
    setTestingId(null);
    if (!res) return;
    if (res.ok) {
      if (res.models?.length) {
        const draft = cloneConfig(cfg);
        const target = draft.providers[index];
        if (target) {
          target.models = Array.from(new Set([...(target.models ?? []), ...res.models]));
          if (!target.default_model) target.default_model = res.models[0];
          onConfigChange(draft);
        }
      }
      pushToast(`${provider.name}: ${res.message} (${res.latency_ms}ms)`, "success");
    } else {
      pushToast(`${provider.name}: ${res.message}`, "error");
    }
  }

  async function removeProvider(index: number) {
    const provider = cfg.providers[index];
    if (!provider || provider.preset || removingId) return;
    setRemovingId(provider.id);
    const draft = cloneConfig(cfg);
    draft.providers.splice(index, 1);
    const ok = await aiConfigSave(draft);
    setRemovingId(null);
    if (ok) {
      onConfigChange(normalizeAIConfig(ok));
      pushToast(
        zh() ? "AI 配置已保存（密钥仅存本机 0600 权限）" : "AI settings saved (keys stay local 0600)",
        "success",
      );
    }
  }

  function updateRule(ruleIndex: number, patch: Partial<RedactionRule>) {
    mutate((draft) => {
      const rule = draft.redaction.custom_rules[ruleIndex];
      if (rule) Object.assign(rule, patch);
    });
  }

  function updateRoute(scenario: string, patch: Partial<AIRoute>) {
    mutate((draft) => {
      const existing =
        draft.routes[scenario] ?? {
          provider_id: draft.providers[0]?.id ?? "",
          model: "",
          temperature: 0.3,
        };
      draft.routes[scenario] = { ...existing, ...patch };
    });
  }

  const saveButton = (label: string) => (
    <Hint label={zh() ? "写入本机 .sync/ai-config.json（0600）" : "Write local .sync/ai-config.json (0600)"}>
      <Button variant="brand" size="sm" onClick={() => void persist(cfg)} disabled={saveBusy}>
        {saveBusy ? <Spinner /> : <Save strokeWidth={1.75} />}
        {label}
      </Button>
    </Hint>
  );

  const dayNames = zh()
    ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
    : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  return (
    <>
      {modelsCardVisible ? (
        <SettingsCard
          id="sec-ai-models"
          title={zh() ? "AI 供应商与场景路由" : "AI Providers & Scenario Routing"}
          desc={
            zh()
              ? "支持 OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini 及本地 Ollama；API 密钥仅存本机，绝不同步"
              : "OpenAI Compatible, OpenAI Responses, Anthropic, Gemini & local Ollama; API keys stay local and never sync"
          }
          showAll={modelsShowAll}
          action={
            <>
              <Hint label={zh() ? "添加自定义供应商（OpenAI 兼容、Anthropic、Gemini 或本地服务）" : "Add a custom provider"}>
                <Button variant="outline" size="sm" onClick={openNew}>
                  <Plus strokeWidth={1.75} />
                  {zh() ? "自定义供应商" : "Custom Provider"}
                </Button>
              </Hint>
              {saveButton(zh() ? "保存 AI 配置" : "Save AI Settings")}
            </>
          }
        >
          <div>
            {cfg.providers.length === 0 ? (
              <div className="px-3 py-5 text-center text-[length:var(--text-small)] text-muted-foreground">
                {zh() ? "尚未配置供应商，点击右上角添加。" : "No providers configured yet."}
              </div>
            ) : (
              cfg.providers.map((provider, index) => (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  index={index}
                  testing={testingId === provider.id}
                  removing={removingId === provider.id}
                  onEdit={() => openEdit(index)}
                  onTest={() => void testProvider(index)}
                  onRemove={() => void removeProvider(index)}
                />
              ))
            )}
          </div>
          <div className="border-t border-border bg-surface-2/50 px-3 pb-1 pt-3">
            <div className="text-[length:var(--text-ui)] font-medium">
              {zh() ? "按功能场景分派模型与自定义 Prompt" : "Per-Scenario Model Routing & Prompt Templates"}
            </div>
            <div className="mb-2 mt-0.5 text-[length:var(--text-small)] text-muted-foreground">
              {zh()
                ? "短标题推荐绑定便宜低延迟快模型，总结/聊天/接力/经验提取绑定主力模型"
                : "Bind fast low-cost models to titles and flagship models to summaries, chat & extraction"}
            </div>
            <div className="grid gap-2 xl:grid-cols-2">
              {SCENARIOS.map((scenario) => {
                const route = cfg.routes[scenario.key] ?? {
                  provider_id: cfg.providers[0]?.id ?? "",
                  model: "",
                  temperature: 0.3,
                };
                const routeMatch =
                  !query.trim() ||
                  modelsShowAll ||
                  matchesSettingsQuery(
                    query,
                    scenario.labelZh,
                    scenario.labelEn,
                    scenario.key,
                    route.provider_id,
                    route.model,
                  );
                if (!routeMatch) return null;
                return (
                  <div key={scenario.key} className="space-y-1.5 rounded-[var(--radius)] border border-border bg-card p-2.5">
                    <div className="text-[12px] font-medium">{zh() ? scenario.labelZh : scenario.labelEn}</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Hint label={zh() ? "该场景使用的供应商" : "Provider for this scenario"}>
                        <SelectField
                          value={route.provider_id}
                          ariaLabel={zh() ? "场景供应商" : "Scenario provider"}
                          className="w-[150px]"
                          options={cfg.providers.map((provider) => ({
                            value: provider.id,
                            label: provider.name || provider.id,
                          }))}
                          onValueChange={(value) => {
                            const found = cfg.providers.find((provider) => provider.id === value);
                            updateRoute(scenario.key, {
                              provider_id: value,
                              ...(found?.default_model ? { model: found.default_model } : {}),
                            });
                          }}
                        />
                      </Hint>
                      <Hint label={zh() ? "该场景调用的模型 ID" : "Model ID for this scenario"} focusable={false}>
                        <Input
                          value={route.model}
                          onChange={(event) => updateRoute(scenario.key, { model: event.target.value.trim() })}
                          placeholder={zh() ? "模型 ID" : "Model ID"}
                          className="w-[150px] font-mono text-[11px]"
                        />
                      </Hint>
                      <Hint label={zh() ? "采样温度（0–2，越低越稳定）" : "Sampling temperature (0–2)"} focusable={false}>
                        <Input
                          type="number"
                          min={0}
                          max={2}
                          step={0.1}
                          value={String(route.temperature ?? 0.3)}
                          onChange={(event) =>
                            updateRoute(scenario.key, { temperature: Number(event.target.value) || 0 })
                          }
                          className="w-[64px]"
                        />
                      </Hint>
                    </div>
                    <Hint
                      label={zh() ? "可选：自定义该场景系统 Prompt 模板，留空用内置专业模板" : "Optional custom system prompt template"}
                      focusable={false}
                    >
                      <Input
                        value={route.prompt_template ?? ""}
                        onChange={(event) => updateRoute(scenario.key, { prompt_template: event.target.value })}
                        placeholder={zh() ? "可选：自定义系统 Prompt 模板" : "Optional custom prompt template"}
                      />
                    </Hint>
                  </div>
                );
              })}
            </div>
          </div>
        </SettingsCard>
      ) : null}

      {privacyCardVisible ? (
        <SettingsCard
          id="sec-ai-privacy"
          title={zh() ? "AI 隐私与发送前脱敏" : "AI Privacy & Pre-Send Redaction"}
          desc={
            zh()
              ? "仅在发送给 AI 模型前自动脱敏；本地归档与 Syncthing 多机互备绝不脱敏"
              : "Redaction runs only before sending to AI models; local archive and Syncthing backups are never altered"
          }
          keywords={AI_SUBSECTION_SEARCH.privacy}
          showAll={privacyShowAll}
          action={saveButton(zh() ? "保存脱敏规则" : "Save Privacy Rules")}
        >
          <SettingsRow
            title={zh() ? "启用发送前自动脱敏（推荐）" : "Enable pre-send auto redaction"}
            desc={
              zh()
                ? "自动遮蔽 API Key、GitHub Token、私钥 PEM、数据库连接串与敏感配置赋值"
                : "Masks API keys, GitHub tokens, private keys, DB URLs and secret assignments"
            }
          >
            <Hint label={zh() ? "仅在发送给 AI 前脱敏，原始归档保持不变" : "Redacts only before sending to AI"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.redaction.enabled}
                  onCheckedChange={(checked) => mutate((draft) => (draft.redaction.enabled = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "本地模型免脱敏" : "Skip redaction for local models"}
            desc={
              zh()
                ? "发送到标记为「本地」的 Ollama / llama.cpp 时跳过脱敏"
                : "Bypass redaction when calling local Ollama / llama.cpp providers"
            }
          >
            <Hint label={zh() ? "本地模型无需离开本机，可跳过脱敏" : "Local models keep data on-device"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.redaction.skip_for_local}
                  onCheckedChange={(checked) => mutate((draft) => (draft.redaction.skip_for_local = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "遮蔽本机路径中的用户名" : "Mask OS username in file paths"}
            desc={
              zh()
                ? "将 /Users/<name>/ 或 C:\\Users\\<name>\\ 替换为 <user>"
                : "Replaces /Users/<name>/ and C:\\Users\\<name>\\ with <user>"
            }
          >
            <Hint label={zh() ? "避免把本机用户名发送给远端模型" : "Avoid sending the local username to remote models"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.redaction.mask_username_path}
                  onCheckedChange={(checked) => mutate((draft) => (draft.redaction.mask_username_path = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>

          <div className="border-t border-border px-3 py-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <div className="text-[length:var(--text-ui)] font-medium">
                  {zh() ? "自定义脱敏规则（关键词 / 正则）" : "Custom Redaction Rules (Keyword / Regex)"}
                </div>
                <div className="mt-0.5 text-[length:var(--text-small)] text-muted-foreground">
                  {zh() ? "按顺序匹配并替换为指定的占位文本" : "Matched in order and replaced with the placeholder"}
                </div>
              </div>
              <Hint label={zh() ? "新增一条自定义脱敏规则" : "Add a custom redaction rule"}>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    mutate((draft) =>
                      draft.redaction.custom_rules.push({
                        id: `rule-${Date.now().toString(36)}`,
                        name: zh() ? "自定义规则" : "Custom rule",
                        pattern: "",
                        is_regex: false,
                        replacement: "[REDACTED]",
                        enabled: true,
                      }),
                    )
                  }
                >
                  <Plus strokeWidth={1.75} />
                  {zh() ? "添加规则" : "Add Rule"}
                </Button>
              </Hint>
            </div>
            {cfg.redaction.custom_rules.length === 0 ? (
              <div className="rounded-[var(--radius)] border border-dashed border-border px-3 py-3 text-center text-[length:var(--text-small)] text-muted-foreground">
                {zh() ? "暂无自定义规则，内置规则仍会生效。" : "No custom rules; built-in rules still apply."}
              </div>
            ) : (
              <div className="space-y-2">
                {cfg.redaction.custom_rules.map((rule, ruleIndex) => (
                  <div
                    key={rule.id}
                    className="grid gap-2 rounded-[var(--radius)] border border-border bg-surface-2/60 p-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_140px_auto]"
                  >
                    <Hint
                      label={zh() ? "规则名称，便于识别用途" : "Rule name for identification"}
                      focusable={false}
                      side="bottom"
                    >
                      <Input
                        value={rule.name}
                        onChange={(event) => updateRule(ruleIndex, { name: event.target.value })}
                        placeholder={zh() ? "规则名称" : "Rule name"}
                      />
                    </Hint>
                    <Hint
                      label={zh() ? "要匹配的关键词或正则表达式" : "Keyword or regular expression to match"}
                      focusable={false}
                      side="bottom"
                    >
                      <Input
                        value={rule.pattern}
                        onChange={(event) => updateRule(ruleIndex, { pattern: event.target.value })}
                        placeholder={zh() ? "匹配关键词或正则" : "Keyword or regex"}
                        className="font-mono text-[11.5px]"
                      />
                    </Hint>
                    <Hint
                      label={zh() ? "替换后的占位文本" : "Replacement placeholder"}
                      focusable={false}
                      side="bottom"
                    >
                      <Input
                        value={rule.replacement}
                        onChange={(event) => updateRule(ruleIndex, { replacement: event.target.value })}
                        placeholder="[REDACTED]"
                      />
                    </Hint>
                    <div className="flex items-center justify-end gap-2">
                      <Hint label={zh() ? "按正则表达式匹配" : "Match as regular expression"}>
                        <label className="flex cursor-pointer items-center gap-1.5 text-[12px]">
                          <Checkbox
                            checked={rule.is_regex}
                            onCheckedChange={(checked) => updateRule(ruleIndex, { is_regex: checked === true })}
                          />
                          Regex
                        </label>
                      </Hint>
                      <Hint label={rule.enabled ? (zh() ? "已启用，点击暂停" : "Enabled; click to pause") : zh() ? "已暂停，点击启用" : "Paused; click to enable"}>
                        <span className="inline-flex">
                          <Switch
                            checked={rule.enabled}
                            onCheckedChange={(checked) => updateRule(ruleIndex, { enabled: checked })}
                          />
                        </span>
                      </Hint>
                      <Hint label={zh() ? "删除该脱敏规则" : "Delete this rule"}>
                        <Button
                          variant="ghost"
                          size="iconSm"
                          className="text-destructive hover:bg-destructive-soft hover:text-destructive"
                          onClick={() =>
                            mutate((draft) => {
                              draft.redaction.custom_rules.splice(ruleIndex, 1);
                            })
                          }
                          aria-label={zh() ? "删除规则" : "Delete rule"}
                        >
                          <Trash2 strokeWidth={1.75} />
                        </Button>
                      </Hint>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SettingsCard>
      ) : null}

      {titleCardVisible ? (
        <SettingsCard
          id="sec-ai-title"
          title={zh() ? "AI 精准短标题策略" : "AI Short Title Policy"}
          desc={
            zh()
              ? "生成后列表与预览默认优先显示 AI 短标题（悬停标题可看原标题，也可在预览设置切回原标题）"
              : "Generated short titles are shown by default; hover any title to see the original"
          }
          keywords={AI_SUBSECTION_SEARCH.title}
          showAll={titleShowAll}
          action={saveButton(zh() ? "保存短标题策略" : "Save Title Policy")}
        >
          <SettingsRow
            title={zh() ? "最少轮次门槛 N" : "Min turns threshold (N)"}
            desc={zh() ? "低于 N 轮的极短对话自动跳过不消耗 Token（默认 3 轮）" : "Skip short chats with fewer than N turns"}
          >
            <Hint
              label={zh() ? "轮次少于该值时不自动生成短标题" : "Sessions below this turn count are skipped"}
              focusable={false}
            >
              <Input
                type="number"
                min={1}
                value={String(cfg.title_policy.min_turns ?? 3)}
                onChange={(event) =>
                  mutate((draft) => (draft.title_policy.min_turns = Math.max(1, Number(event.target.value) || 3)))
                }
                className="w-[90px]"
              />
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "最小正文字符数" : "Min content chars"}
            desc={zh() ? "总正文不足该字数的对话自动跳过" : "Skip sessions with fewer characters"}
          >
            <Hint
              label={zh() ? "正文过短的会话不消耗模型 Token" : "Skip sessions with too little text"}
              focusable={false}
            >
              <Input
                type="number"
                min={0}
                value={String(cfg.title_policy.min_chars ?? 0)}
                onChange={(event) =>
                  mutate((draft) => (draft.title_policy.min_chars = Math.max(0, Number(event.target.value) || 0)))
                }
                className="w-[100px]"
              />
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "触发模式" : "Trigger mode"}
            desc={zh() ? "决定何时生成短标题：静置自动 / 仅补救无意义原标题 / 纯手动" : "Choose when short titles are generated"}
          >
            <Hint label={zh() ? "选择自动、补救或手动触发策略" : "Choose auto, fix-poor or manual trigger"}>
              <SelectField
                value={cfg.title_policy.trigger_mode}
                ariaLabel={zh() ? "短标题触发模式" : "Title trigger mode"}
                className="w-[190px]"
                options={[
                  { value: "idle_auto", label: zh() ? "静置自动生成" : "Auto after idle" },
                  { value: "fix_poor", label: zh() ? "仅补救劣质标题" : "Fix poor titles only" },
                  { value: "manual", label: zh() ? "纯手动触发" : "Manual only" },
                ]}
                onValueChange={(value) => mutate((draft) => (draft.title_policy.trigger_mode = value))}
              />
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "静置时长（分钟）" : "Idle threshold (minutes)"}
            desc={zh() ? "静置模式下会话无新写入达到该时长后触发" : "Wait M minutes of inactivity before auto-generating"}
          >
            <Hint
              label={zh() ? "无新轮次达到该分钟数后触发" : "Minutes of inactivity before triggering"}
              focusable={false}
            >
              <Input
                type="number"
                min={1}
                value={String(cfg.title_policy.idle_minutes ?? 10)}
                onChange={(event) =>
                  mutate((draft) => (draft.title_policy.idle_minutes = Math.max(1, Number(event.target.value) || 10)))
                }
                className="w-[90px]"
              />
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "会话大幅增长后允许自动重跑" : "Auto-rerun when session grows"}
            desc={zh() ? "默认关闭以防重复消耗 Token；开启后新增轮次达到阈值才会重跑" : "Off by default to prevent duplicate token usage"}
          >
            <Hint label={zh() ? "达到新增轮次阈值后允许自动刷新短标题" : "Allow re-running after enough new turns"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.title_policy.auto_rerun_enabled}
                  onCheckedChange={(checked) => mutate((draft) => (draft.title_policy.auto_rerun_enabled = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "重跑新增轮次阈值 K" : "Rerun turn delta (K)"}
            desc={zh() ? "相比生成时新增至少 K 轮才触发重跑" : "Minimum additional turns required for rerun"}
          >
            <Hint
              label={zh() ? "新增轮次达到该值才会自动重跑" : "Additional turns needed before rerun"}
              focusable={false}
            >
              <Input
                type="number"
                min={2}
                value={String(cfg.title_policy.rerun_turn_delta ?? 10)}
                onChange={(event) =>
                  mutate(
                    (draft) => (draft.title_policy.rerun_turn_delta = Math.max(2, Number(event.target.value) || 10)),
                  )
                }
                className="w-[90px]"
              />
            </Hint>
          </SettingsRow>
        </SettingsCard>
      ) : null}

      {syncCardVisible ? (
        <SettingsCard
          id="sec-ai-sync"
          title={zh() ? "多机同步 · AI 产物分项开关" : "Multi-Device Sync · AI Artifacts"}
          desc={
            zh()
              ? "通过 Syncthing (session-atlas-ai-meta-v1) 增量同步 <ArchiveRoot>/ai-meta/；关闭开关仅停止同步、不删除本机数据。API 密钥永远不同步。"
              : "Incrementally syncs <ArchiveRoot>/ai-meta/ via Syncthing; turning a switch off never deletes local data. API keys never sync."
          }
          keywords={AI_SUBSECTION_SEARCH.sync}
          showAll={syncShowAll}
          action={saveButton(zh() ? "保存同步与定时设置" : "Save Sync & Schedule")}
        >
          <SettingsRow
            title={zh() ? "同步 AI 精准短标题 (ai-meta/titles/)" : "Sync AI short titles (ai-meta/titles/)"}
            desc={zh() ? "A 机生成的短标题自动增量同步到其他已配对设备" : "Share generated short titles across paired devices"}
          >
            <Hint label={zh() ? "关闭仅停止同步，不删除本机已有标题" : "Turning off keeps local titles"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.sync_policy.sync_titles}
                  onCheckedChange={(checked) => mutate((draft) => (draft.sync_policy.sync_titles = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "同步单条对话总结 (ai-meta/summaries/)" : "Sync session summaries (ai-meta/summaries/)"}
            desc={zh() ? "已落盘的结构化总结在配对设备间自动同步" : "Share saved session summaries across devices"}
          >
            <Hint label={zh() ? "同步已保存的摘要文件" : "Sync saved summary files"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.sync_policy.sync_summaries}
                  onCheckedChange={(checked) => mutate((draft) => (draft.sync_policy.sync_summaries = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "同步偏好与经验卡片 (ai-meta/cards/)" : "Sync experience cards (ai-meta/cards/)"}
            desc={zh() ? "独立 UUID 文件按最新更新时间合并，软删除防复活" : "UUID-per-card files with soft-delete tombstones"}
          >
            <Hint label={zh() ? "按最新更新时间合并卡片" : "Merge cards by latest update time"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.sync_policy.sync_cards}
                  onCheckedChange={(checked) => mutate((draft) => (draft.sync_policy.sync_cards = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "同步自定义 Prompt 模板 (ai-meta/templates/)" : "Sync custom prompt templates (ai-meta/templates/)"}
            desc={zh() ? "不含任何鉴权凭据，仅同步模板文本" : "Templates only, zero credentials"}
          >
            <Hint label={zh() ? "仅同步模板文本" : "Sync template text only"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.sync_policy.sync_templates}
                  onCheckedChange={(checked) => mutate((draft) => (draft.sync_policy.sync_templates = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "同步日报与周报 (ai-meta/digests/)" : "Sync daily & weekly digests (ai-meta/digests/)"}
            desc={zh() ? "生成的复盘自动同步到其他配对设备，并在局域网只读 Web 中可见" : "Share generated digests across paired devices and LAN read-only web"}
          >
            <Hint label={zh() ? "同步生成的日报与周报" : "Sync generated digests"}>
              <span className="inline-flex">
                <Switch
                  checked={cfg.sync_policy.sync_digests !== false}
                  onCheckedChange={(checked) => mutate((draft) => (draft.sync_policy.sync_digests = checked))}
                />
              </span>
            </Hint>
          </SettingsRow>

          <div className="border-t border-border bg-surface-2/50 px-3 py-2.5">
            <div className="text-[length:var(--text-ui)] font-medium">
              {zh() ? "定时「日报与周报」自动生成（默认关闭）" : "Scheduled Daily & Weekly Digests (Off by default)"}
            </div>
            <div className="mt-0.5 text-[length:var(--text-small)] text-muted-foreground">
              {zh()
                ? "开启后到达设定时间将自动聚合当天/本周有效会话生成复盘并写入 ai-meta/digests/"
                : "Automatically aggregates qualifying sessions at the scheduled local time"}
            </div>
          </div>
          <SettingsRow
            title={zh() ? "每日自动生成日报" : "Auto-generate Daily Digest"}
            desc={zh() ? "本地时间到达后若今日尚未生成则自动执行" : "Runs once per day after the configured time"}
            keywords="daily digest 日报"
          >
            <div className="flex items-center gap-2">
              <Hint
                label={zh() ? "每日自动生成的本地时间点" : "Local time for daily digest"}
                focusable={false}
              >
                <Input
                  type="time"
                  value={cfg.digest_policy.daily_time || "21:00"}
                  onChange={(event) =>
                    mutate((draft) => (draft.digest_policy.daily_time = event.target.value || "21:00"))
                  }
                  className="w-[110px]"
                />
              </Hint>
              <Hint label={cfg.digest_policy.auto_daily_enabled ? zh() ? "已开启每日日报，点击关闭" : "Enabled; click to turn off" : zh() ? "点击开启每日自动日报" : "Click to enable daily digests"}>
                <span className="inline-flex">
                  <Switch
                    checked={cfg.digest_policy.auto_daily_enabled}
                    onCheckedChange={(checked) => mutate((draft) => (draft.digest_policy.auto_daily_enabled = checked))}
                  />
                </span>
              </Hint>
            </div>
          </SettingsRow>
          <SettingsRow
            title={zh() ? "每周自动生成周报" : "Auto-generate Weekly Digest"}
            desc={zh() ? "在指定星期与时间自动汇总本周跨项目进展" : "Runs once per week on the selected day/time"}
            keywords="weekly digest 周报"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Hint label={zh() ? "每周生成周报的星期" : "Day of week for weekly digest"}>
                <SelectField
                  value={String(cfg.digest_policy.weekly_day ?? 0)}
                  ariaLabel={zh() ? "周报星期" : "Weekly digest day"}
                  className="w-[96px]"
                  options={dayNames.map((label, index) => ({ value: String(index), label }))}
                  onValueChange={(value) =>
                    mutate((draft) => (draft.digest_policy.weekly_day = Number(value) || 0))
                  }
                />
              </Hint>
              <Hint
                label={zh() ? "每周自动生成的本地时间点" : "Local time for weekly digest"}
                focusable={false}
              >
                <Input
                  type="time"
                  value={cfg.digest_policy.weekly_time || "21:00"}
                  onChange={(event) =>
                    mutate((draft) => (draft.digest_policy.weekly_time = event.target.value || "21:00"))
                  }
                  className="w-[110px]"
                />
              </Hint>
              <Hint label={cfg.digest_policy.auto_weekly_enabled ? zh() ? "已开启每周周报，点击关闭" : "Enabled; click to turn off" : zh() ? "点击开启每周自动周报" : "Click to enable weekly digests"}>
                <span className="inline-flex">
                  <Switch
                    checked={cfg.digest_policy.auto_weekly_enabled}
                    onCheckedChange={(checked) =>
                      mutate((draft) => (draft.digest_policy.auto_weekly_enabled = checked))
                    }
                  />
                </span>
              </Hint>
            </div>
          </SettingsRow>
        </SettingsCard>
      ) : null}

      {editor ? (
        <ProviderEditorDialog
          key={editor.mode === "edit" ? `edit-${editor.index}` : "new"}
          existing={editor.mode === "edit" ? cfg.providers[editor.index] ?? null : null}
          onClose={() => setEditor(null)}
          onSubmit={submitProvider}
        />
      ) : null}
    </>
  );
}
