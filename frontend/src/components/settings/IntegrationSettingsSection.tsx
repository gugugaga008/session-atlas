import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Clock3,
  Copy,
  DatabaseBackup,
  QrCode,
  RotateCw,
  Server,
  ShieldCheck,
  Trash2,
  Undo2,
  Wifi,
  ZoomIn,
} from "lucide-react";
import {
  lanWebCreateQRToken,
  lanWebRotatePin,
  lanWebStatus,
  mcpInfo,
  metaVersionsClean,
  metaVersionsList,
  metaVersionsRestore,
} from "@/aiApi";
import type { LANWebStatus, MCPInfoResult, MetaVersionsResult } from "@/aiTypes";
import { updateSettings } from "@/api";
import { QrCodeView } from "@/components/brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import {
  matchesSettingsQuery,
  SettingsCard,
  SettingsRow,
  useSettingsSearch,
} from "@/components/settings/settings-search";
import { language, t } from "@/i18n";
import { useCodeExpiry } from "@/lib/qr";
import { MaskedValue } from "@/pages/DevicesPage";
import { copyText, formatBytes } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { pushToast } from "@/state";

function zh(): boolean {
  return language() === "zh";
}

export const INTEGRATION_SEARCH = {
  lan: "局域网 只读 Web LAN web viewer port 端口 18920 PIN 访问码 轮换 QR 二维码 登录 仅局域网 Tailscale 局域网只读",
  mcp: "MCP server 只读 read-only stdio 配置 JSON TOML Claude Cursor Codex 工具 脱敏 redact",
  versions: "版本 快照 历史版本 ai-meta 防误删 versioning restore 还原 clean 清理 保留 keep 天数 days",
} as const;

function LoginQr({ url, expiresAt, busy, onCopy }: {
  url: string;
  expiresAt?: string;
  busy: boolean;
  onCopy: () => void;
}) {
  const { time, expired, validNow } = useCodeExpiry(expiresAt);
  const [zoom, setZoom] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const label = zh() ? "扫码登录二维码" : "QR login code";
  const description = zh() ? "手机扫码登录，只能使用一次。" : "Scan with your phone to sign in once.";
  const zoomLabel = t("qrLoginZoom");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-surface p-3">
      <Dialog open={zoom && !expired} onOpenChange={(open) => setZoom(open && validNow())}>
        <Hint label={expired ? undefined : zoomLabel}>
          <DialogTrigger asChild>
            <button type="button" aria-label={zoomLabel} disabled={expired}
              className="group relative flex size-[140px] shrink-0 items-center justify-center rounded-[7px] border border-border bg-white p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 motion-safe:transition-opacity">
              {expired ? <QrCode className="size-20 text-brand" /> : (
                <>
                  <QrCodeView text={url} moduleSize={3} className="size-full" label={label} />
                  <ZoomIn className="absolute -bottom-1 -right-1 size-6 rounded-full border border-border bg-surface p-1 text-foreground group-hover:text-brand" />
                </>
              )}
            </button>
          </DialogTrigger>
        </Hint>
        <DialogContent
          size="sm"
          closeLabel={t("exportClose")}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            title.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1} className="outline-none">{label}</DialogTitle>
            <DialogDescription>{description} · {time}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex justify-center">
            <div className="size-[min(72vw,55vh,360px)] rounded-[var(--radius)] bg-white p-3">
              <QrCodeView text={url} moduleSize={7} className="size-full" label={label} />
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
      <div className="min-w-0 flex-1 space-y-2">
        <div role={expired ? "status" : undefined}>
          <Badge variant={expired ? "warning" : "info"} className="tabular-nums">
            <Clock3 />{expired ? t("qrLoginExpired") : t("inviteValid", { time })}
          </Badge>
        </div>
        {!expired && <p className="text-[length:var(--text-small)]">{description}</p>}
        <Button size="xs" disabled={busy || expired} onClick={() => { if (validNow()) onCopy(); }}>
          {busy ? <Spinner /> : <Copy strokeWidth={1.75} />}
          {t("copyLink")}
        </Button>
      </div>
    </div>
  );
}

export function IntegrationSettingsSection() {
  const app = useAppState();
  const prefs = app.prefs;
  const { query } = useSettingsSearch();

  const [lan, setLan] = useState<LANWebStatus | null>(app.data?.lan_web ?? null);
  const [mcp, setMcp] = useState<MCPInfoResult | null>(null);
  const [versions, setVersions] = useState<MetaVersionsResult | null>(null);
  const [lanLoading, setLanLoading] = useState(true);
  const [mcpLoading, setMcpLoading] = useState(true);
  const [versionsLoading, setVersionsLoading] = useState(true);
  const [qrFailed, setQrFailed] = useState(false);

  const [lanBusy, setLanBusy] = useState<string | null>(null);
  const [mcpBusy, setMcpBusy] = useState<string | null>(null);
  const [versionBusy, setVersionBusy] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState<string | null>(null);
  const [portInput, setPortInput] = useState(() =>
    String(prefs.lan_web_port ?? app.data?.lan_web?.port ?? 18920),
  );
  const [keepInput, setKeepInput] = useState(String(prefs.ai_meta_versioning_keep ?? 5));
  const [daysInput, setDaysInput] = useState(String(prefs.ai_meta_versioning_max_age_days ?? 14));

  useEffect(() => {
    let alive = true;
    const initial = lan;
    void lanWebStatus().then((status) => {
      if (!alive) return;
      if (status) setLan((current) => current === initial ? status : current);
      setLanLoading(false);
    });
    void mcpInfo().then((info) => {
      if (!alive) return;
      if (info) setMcp(info);
      setMcpLoading(false);
    });
    void metaVersionsList().then((result) => {
      if (!alive) return;
      if (result) setVersions(result);
      setVersionsLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const serverPort = lan?.port ?? app.data?.lan_web?.port;
    if (prefs.lan_web_port !== undefined) setPortInput(String(prefs.lan_web_port));
    else if (serverPort !== undefined) setPortInput(String(serverPort));
  }, [prefs.lan_web_port, lan?.port, app.data?.lan_web?.port]);

  useEffect(() => {
    setKeepInput(String(prefs.ai_meta_versioning_keep ?? 5));
    setDaysInput(String(prefs.ai_meta_versioning_max_age_days ?? 14));
  }, [prefs.ai_meta_versioning_keep, prefs.ai_meta_versioning_max_age_days]);

  const enabled = prefs.lan_web_enabled === true;
  const lanOnly = prefs.lan_web_lan_only !== false;
  const mcpRedact = prefs.mcp_redact_output !== false;
  const versioningEnabled = prefs.ai_meta_versioning_enabled !== false;

  async function copyWithBusy(key: string, value: string, okMessage: string) {
    if (copyBusy) return;
    setCopyBusy(key);
    const ok = await copyText(value);
    setCopyBusy(null);
    pushToast(ok ? okMessage : zh() ? "复制失败，请手动选择文本复制" : "Copy failed", ok ? "success" : "warning");
  }

  async function toggleLanEnabled(checked: boolean) {
    if (lanBusy) return;
    setLanBusy("enable");
    const ok = await updateSettings({ lan_web_enabled: checked });
    if (ok) {
      const fresh = await lanWebStatus();
      if (fresh) setLan(fresh);
    }
    setLanBusy(null);
  }

  async function applyPort() {
    if (lanBusy) return;
    const port = Number(portInput);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      pushToast(zh() ? "端口需在 1024–65535 之间" : "Port must be 1024–65535", "warning");
      return;
    }
    setLanBusy("port");
    const ok = await updateSettings({ lan_web_port: port });
    if (ok) {
      const fresh = await lanWebStatus();
      if (fresh) setLan(fresh);
      pushToast(zh() ? `端口已更新为 ${port}` : `Port updated to ${port}`, "success");
    }
    setLanBusy(null);
  }

  async function toggleLanOnly(checked: boolean) {
    if (lanBusy) return;
    setLanBusy("lanOnly");
    const ok = await updateSettings({ lan_web_lan_only: checked });
    if (ok) {
      const fresh = await lanWebStatus();
      if (fresh) setLan(fresh);
    }
    setLanBusy(null);
  }

  async function rotatePin() {
    if (lanBusy) return;
    setLanBusy("pin");
    const fresh = await lanWebRotatePin();
    setLanBusy(null);
    if (fresh) {
      setLan(fresh);
      pushToast(zh() ? "已刷新访问码并注销旧会话" : "PIN rotated and old sessions signed out", "success");
    }
  }

  async function createQr() {
    if (lanBusy) return;
    setLanBusy("qr");
    setQrFailed(false);
    const fresh = await lanWebCreateQRToken().catch(() => null);
    setLanBusy(null);
    if (!fresh?.running || !fresh.qr_login_url || fresh.qr_login_url === lan?.qr_login_url ||
        !(Date.parse(fresh.qr_expires_at ?? "") > Date.now())) {
      setQrFailed(true);
      return;
    }
    setLan(fresh);
    pushToast(zh() ? "登录二维码已生成" : "Login QR code generated", "success");
  }

  async function toggleMcpRedact(checked: boolean) {
    if (mcpBusy) return;
    setMcpBusy("redact");
    await updateSettings({ mcp_redact_output: checked });
    setMcpBusy(null);
  }

  async function toggleVersioning(checked: boolean) {
    if (versionBusy) return;
    setVersionBusy("enable");
    const ok = await updateSettings({ ai_meta_versioning_enabled: checked });
    if (ok) {
      const fresh = await metaVersionsList();
      if (fresh) setVersions(fresh);
    }
    setVersionBusy(null);
  }

  async function saveRetention() {
    if (versionBusy) return;
    const keep = Math.max(1, Math.min(20, Number(keepInput) || 5));
    const days = Math.max(1, Math.min(90, Number(daysInput) || 14));
    setVersionBusy("policy");
    const ok = await updateSettings({
      ai_meta_versioning_keep: keep,
      ai_meta_versioning_max_age_days: days,
    });
    setVersionBusy(null);
    if (ok) {
      setKeepInput(String(keep));
      setDaysInput(String(days));
      pushToast(zh() ? "版本保留策略已更新" : "Versioning policy updated", "success");
    }
  }

  async function cleanVersions() {
    if (versionBusy) return;
    setVersionBusy("clean");
    const result = await metaVersionsClean();
    setVersionBusy(null);
    if (result) {
      setVersions(result);
      pushToast(
        zh()
          ? `已清理 ${result.cleaned_files ?? 0} 个历史文件，释放 ${formatBytes(result.freed_bytes ?? 0)}`
          : `Cleaned ${result.cleaned_files ?? 0} file(s), freed ${formatBytes(result.freed_bytes ?? 0)}`,
        "success",
      );
    }
  }

  async function restoreVersion(versionRelPath: string, originalRelPath: string) {
    if (versionBusy) return;
    setVersionBusy(`restore:${versionRelPath}`);
    const result = await metaVersionsRestore(versionRelPath);
    setVersionBusy(null);
    if (result) {
      setVersions(result);
      pushToast(zh() ? `已还原 ${originalRelPath}` : `Restored ${originalRelPath}`, "success");
    }
  }

  const mcpExecutable = mcp?.executable_path || "/path/to/session-atlas-backend";
  const mcpConfigPath = mcp?.config_path || "";
  const mcpArgs = ["-action", "mcp-stdio", ...(mcpConfigPath ? ["-config", mcpConfigPath] : [])];
  const jsonSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "session-atlas": {
              command: mcpExecutable,
              args: mcpArgs,
            },
          },
        },
        null,
        2,
      ),
    [mcpExecutable, mcpConfigPath],
  );
  const tomlSnippet = useMemo(
    () => `[mcp_servers.session-atlas]\ncommand = ${JSON.stringify(mcpExecutable)}\nargs = ${JSON.stringify(mcpArgs)}\n`,
    [mcpExecutable, mcpConfigPath],
  );
  const tools =
    mcp?.tools ??
    [
      "search_sessions",
      "get_session_overview",
      "read_session_turns",
      "find_sessions_by_file",
      "list_experience_cards",
      "list_digests",
    ];

  const lanVisible = matchesSettingsQuery(
    query,
    zh() ? "局域网只读 Web 视图" : "LAN Read-Only Web Viewer",
    INTEGRATION_SEARCH.lan,
  );
  const mcpVisible = matchesSettingsQuery(
    query,
    zh() ? "内置本地只读 MCP Server" : "Local Read-Only MCP Server",
    INTEGRATION_SEARCH.mcp,
  );
  const versionsVisible = matchesSettingsQuery(
    query,
    zh() ? "防误删与轻量版本快照（仅 ai-meta/）" : "Lightweight Versioning (ai-meta/ Only)",
    INTEGRATION_SEARCH.versions,
  );

  return (
    <>
      {lanVisible ? (
      <SettingsCard
        id="sec-lan-web"
        title={zh() ? "局域网只读 Web 视图" : "LAN Read-Only Web Viewer"}
        desc={
          zh()
            ? "默认关闭。开启后可在手机、iPad 或同局域网/Tailscale 设备浏览器中只读浏览会话、按文件反查、经验卡片与日报周报（绝不开放写操作或 AI 调用）"
            : "Disabled by default. Browse sessions, file history, experience cards and digests read-only from LAN/Tailscale browsers"
        }
        keywords={INTEGRATION_SEARCH.lan}
        action={
          lanLoading ? (
            <Skeleton className="h-5 w-16" />
          ) : (
            <Hint label={lan?.running ? zh() ? "服务正在监听" : "Service is listening" : zh() ? "服务尚未启动" : "Service is stopped"}>
              <Badge variant={lan?.running ? "success" : "secondary"} className="gap-1.5">
                <Wifi className="size-3" strokeWidth={1.75} />
                {lan?.running ? (zh() ? "运行中" : "Running") : zh() ? "未开启" : "Stopped"}
              </Badge>
            </Hint>
          )
        }
      >
        <SettingsRow
          title={zh() ? "启用局域网只读 Web" : "Enable LAN Read-Only Web"}
          desc={zh() ? "仅暴露 GET 只读查询接口与访问码登录" : "Exposes strictly read-only GET routes behind PIN/QR auth"}
          keywords="enable switch 开关"
        >
          {lanBusy === "enable" ? <Spinner /> : null}
          <Hint label={zh() ? "开启或关闭只读 Web 服务；关闭不会删除任何数据" : "Enable or disable the read-only web service"}>
            <span className="inline-flex">
              <Switch
                checked={enabled}
                busy={lanBusy === "enable"}
                onCheckedChange={(checked) => void toggleLanEnabled(checked)}
              />
            </span>
          </Hint>
        </SettingsRow>
        <SettingsRow
          title={zh() ? "监听端口" : "Listen Port"}
          desc={zh() ? "默认 18920；修改后自动平滑重启只读服务" : "Default 18920; restarts smoothly after change"}
          keywords="port 端口 18920"
        >
          <Hint
            label={zh() ? "1024–65535 之间的整数端口" : "Integer port between 1024 and 65535"}
            focusable={false}
            side="bottom"
          >
            <Input
              type="number"
              min={1024}
              max={65535}
              value={portInput}
              onChange={(event) => setPortInput(event.target.value)}
              className="w-[110px]"
            />
          </Hint>
          <Hint label={zh() ? "应用新端口并重启只读服务" : "Apply the new port and restart the service"}>
            <Button variant="outline" size="sm" onClick={() => void applyPort()} disabled={lanBusy !== null}>
              {lanBusy === "port" ? <Spinner /> : <Server strokeWidth={1.75} />}
              {zh() ? "应用端口" : "Apply"}
            </Button>
          </Hint>
        </SettingsRow>
        <SettingsRow
          title={zh() ? "仅允许局域网与组网地址（推荐）" : "Restrict to LAN & Overlay Networks"}
          desc={
            zh()
              ? "自动拦截公网 IP，仅放行 RFC 1918 私网、Tailscale (100.64.0.0/10) 与本机"
              : "Blocks public IPs; allows RFC 1918, Tailscale CGNAT and loopback"
          }
          keywords="lan only tailscale 公网"
        >
          {lanBusy === "lanOnly" ? <Spinner /> : null}
          <Hint label={zh() ? "开启后禁止公网地址访问" : "Blocks access from public IP addresses"}>
            <span className="inline-flex">
              <Switch
                checked={lanOnly}
                busy={lanBusy === "lanOnly"}
                onCheckedChange={(checked) => void toggleLanOnly(checked)}
              />
            </span>
          </Hint>
        </SettingsRow>

        {lan?.error ? (
          <div className="border-t border-border p-3">
            <Alert variant="destructive">
              <AlertTriangle strokeWidth={1.75} />
              <AlertDescription>{lan.error}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        {lanLoading ? (
          <div className="space-y-2 border-t border-border p-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : null}

        {lan?.running ? (
          <div className="space-y-3 border-t border-border bg-surface-2/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <MaskedValue key={lan.pin} id="lan-pin" value={lan.pin ?? ""} label={zh() ? "访问码" : "PIN"}
                format="pin" copyLabel={zh() ? "复制访问码" : "Copy PIN"} />
              <div className="flex flex-wrap items-center gap-1.5">
                <Hint label={zh() ? "刷新访问码并注销所有已登录会话" : "Rotate PIN and sign out existing sessions"}>
                  <Button variant="outline" size="sm" onClick={() => void rotatePin()} disabled={lanBusy !== null}>
                    {lanBusy === "pin" ? <Spinner /> : <RotateCw strokeWidth={1.75} />}
                    {zh() ? "刷新访问码" : "Rotate PIN"}
                  </Button>
                </Hint>
                <Hint label={zh() ? "生成 10 分钟内单次有效的扫码登录二维码" : "Generate a single-use QR login valid for 10 minutes"}>
                  <Button variant="brand" size="sm" onClick={() => void createQr()} disabled={lanBusy !== null}>
                    {lanBusy === "qr" ? <Spinner /> : <QrCode strokeWidth={1.75} />}
                    {lan.qr_login_url ? t("qrLoginRefresh") : zh() ? "生成扫码直登二维码" : "Generate QR Login"}
                  </Button>
                </Hint>
              </div>
            </div>

            {lan.urls?.length ? (
              <div className="space-y-1.5">
                {lan.urls.slice(0, 6).map((url, index) => (
                  <div
                    key={url}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-2.5 py-1.5"
                  >
                    <code className="min-w-0 truncate font-mono text-[11.5px]">{url}</code>
                    <Hint label={zh() ? "复制访问地址" : "Copy URL"}>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          void copyWithBusy(`url:${index}`, url, zh() ? "已复制访问地址" : "URL copied")
                        }
                        disabled={copyBusy !== null}
                      >
                        {copyBusy === `url:${index}` ? <Spinner /> : <Copy strokeWidth={1.75} />}
                        {zh() ? "复制" : "Copy"}
                      </Button>
                    </Hint>
                  </div>
                ))}
              </div>
            ) : null}

            {qrFailed && <p className="text-destructive" role="alert">{t("qrLoginFailed")}</p>}
            {lan.qr_login_url && (
              <LoginQr key={lan.qr_login_url} url={lan.qr_login_url} expiresAt={lan.qr_expires_at}
                busy={copyBusy === "qr"}
                onCopy={() => void copyWithBusy("qr", lan.qr_login_url ?? "", zh() ? "已复制扫码登录链接" : "QR link copied")}
              />
            )}
          </div>
        ) : null}
      </SettingsCard>
      ) : null}

      {mcpVisible ? (
      <SettingsCard
        id="sec-mcp"
        title={zh() ? "内置本地只读 MCP Server" : "Local Read-Only MCP Server"}
        desc={
          zh()
            ? "让 Claude Code / Cursor / Codex 等 Agent 通过标准 stdio MCP 只读检索历史会话、文件改动、经验卡片与日报周报（驱动级 SQLite 只读，绝不写入任何文件）"
            : "Expose archived sessions, file lookups, experience cards and digests to coding agents via read-only stdio MCP"
        }
        keywords={INTEGRATION_SEARCH.mcp}
        action={
          <Hint label={zh() ? "MCP 仅提供只读工具，不写入任何归档文件" : "MCP exposes read-only tools only"}>
            <Badge variant="success" className="gap-1.5">
              <ShieldCheck className="size-3" strokeWidth={1.75} />
              {zh() ? "严格只读" : "Read-Only"}
            </Badge>
          </Hint>
        }
      >
        <SettingsRow
          title={zh() ? "MCP 返回正文自动脱敏（推荐）" : "Redact Secrets in MCP Output"}
          desc={
            zh()
              ? "复用敏感凭据脱敏规则，防止历史对话中粘贴过的密钥泄露给其他模型"
              : "Applies redaction rules before returning transcript turns via MCP"
          }
          keywords="redact 脱敏 secret 密钥"
        >
          {mcpBusy === "redact" ? <Spinner /> : null}
          <Hint label={zh() ? "在返回会话正文前执行凭据脱敏" : "Redact secrets before returning transcript turns"}>
            <span className="inline-flex">
              <Switch checked={mcpRedact} busy={mcpBusy === "redact"} onCheckedChange={(checked) => void toggleMcpRedact(checked)} />
            </span>
          </Hint>
        </SettingsRow>
        <div className="space-y-2.5 border-t border-border p-3">
          {mcpLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : (
            <>
              <div className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                {zh() ? "已开放只读工具" : "Read-only tools"}:{" "}
                <span className="font-mono text-[11.5px] text-foreground">{tools.join(" · ")}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Hint label={zh() ? "复制 Claude Code / Cursor 的 MCP JSON 配置" : "Copy Claude Code / Cursor MCP JSON config"}>
                  <Button
                    variant="brand"
                    size="sm"
                    onClick={() =>
                      void copyWithBusy("mcp-json", jsonSnippet, zh() ? "已复制 MCP JSON 配置" : "Copied MCP JSON")
                    }
                    disabled={copyBusy !== null}
                  >
                    {copyBusy === "mcp-json" ? <Spinner /> : <Copy strokeWidth={1.75} />}
                    {zh() ? "复制 Claude Code / Cursor 配置 (JSON)" : "Copy Claude / Cursor Config (JSON)"}
                  </Button>
                </Hint>
                <Hint label={zh() ? "复制 Codex 的 MCP TOML 配置" : "Copy Codex MCP TOML config"}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void copyWithBusy("mcp-toml", tomlSnippet, zh() ? "已复制 Codex TOML 配置" : "Copied Codex TOML")
                    }
                    disabled={copyBusy !== null}
                  >
                    {copyBusy === "mcp-toml" ? <Spinner /> : <Copy strokeWidth={1.75} />}
                    {zh() ? "复制 Codex 配置 (TOML)" : "Copy Codex Config (TOML)"}
                  </Button>
                </Hint>
              </div>
              <pre className="max-h-[220px] overflow-auto rounded-[var(--radius)] border border-border bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed text-foreground">
                {jsonSnippet}
              </pre>
            </>
          )}
        </div>
      </SettingsCard>
      ) : null}

      {versionsVisible ? (
      <SettingsCard
        id="sec-versions"
        title={zh() ? "防误删与轻量版本快照（仅 ai-meta/）" : "Lightweight Versioning (ai-meta/ Only)"}
        desc={
          zh()
            ? "只对体积很小的 AI 产物目录（总结、经验卡片、日报、标题）保留历史旧版以防双向同步覆盖；原始会话备份 latest/ 不开版本快照，绝不撑爆磁盘"
            : "Keeps lightweight old versions for small ai-meta/ files only. Raw session backups are never versioned."
        }
        keywords={INTEGRATION_SEARCH.versions}
        action={
          <Hint label={zh() ? "版本快照仅覆盖 ai-meta/，不包含原始会话备份" : "Version snapshots cover ai-meta/ only"}>
            <Badge variant="secondary" className="gap-1.5">
              <DatabaseBackup className="size-3" strokeWidth={1.75} />
              ai-meta/.stversions
            </Badge>
          </Hint>
        }
      >
        <SettingsRow
          title={zh() ? "启用 ai-meta 历史版本保留" : "Enable ai-meta Version History"}
          desc={
            zh()
              ? "覆盖或同步冲突时自动留存旧版至 ai-meta/.stversions（不进入全文索引）"
              : "Keeps overwritten ai-meta files in ai-meta/.stversions (excluded from index)"
          }
          keywords="enable versioning 开关"
        >
          {versionBusy === "enable" ? <Spinner /> : null}
          <Hint label={zh() ? "开启或关闭 ai-meta 历史版本快照" : "Enable or disable ai-meta version snapshots"}>
            <span className="inline-flex">
              <Switch
                checked={versioningEnabled}
                busy={versionBusy === "enable"}
                onCheckedChange={(checked) => void toggleVersioning(checked)}
              />
            </span>
          </Hint>
        </SettingsRow>
        <SettingsRow
          title={zh() ? "保留上限" : "Retention Limit"}
          desc={zh() ? "默认最多保留 5 份且 14 天后自动清理" : "Default: 5 versions, 14 days"}
          keywords="keep days 保留 天数 上限"
        >
          <span className="text-[length:var(--text-small)] text-muted-foreground">{zh() ? "最多" : "Keep"}</span>
          <Hint
            label={zh() ? "每个文件最多保留 1–20 份历史版本" : "Keep 1–20 versions per file"}
            focusable={false}
            side="bottom"
          >
            <Input
              type="number"
              min={1}
              max={20}
              value={keepInput}
              onChange={(event) => setKeepInput(event.target.value)}
              className="w-[62px]"
            />
          </Hint>
          <span className="text-[length:var(--text-small)] text-muted-foreground">/</span>
          <Hint
            label={zh() ? "历史版本最长保留 1–90 天" : "Keep versions for 1–90 days"}
            focusable={false}
            side="bottom"
          >
            <Input
              type="number"
              min={1}
              max={90}
              value={daysInput}
              onChange={(event) => setDaysInput(event.target.value)}
              className="w-[62px]"
            />
          </Hint>
          <span className="text-[length:var(--text-small)] text-muted-foreground">{zh() ? "天" : "days"}</span>
          <Hint label={zh() ? "保存保留份数与天数上限" : "Save retention count and age limit"}>
            <Button variant="outline" size="sm" onClick={() => void saveRetention()} disabled={versionBusy !== null}>
              {versionBusy === "policy" ? <Spinner /> : null}
              {zh() ? "保存" : "Save"}
            </Button>
          </Hint>
        </SettingsRow>
        <div className="space-y-2.5 border-t border-border p-3">
          {versionsLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[length:var(--text-small)] text-muted-foreground">
                  {zh()
                    ? `当前历史版本占用：${versions?.total_files ?? 0} 个文件 · ${formatBytes(versions?.total_bytes ?? 0)}`
                    : `Current version storage: ${versions?.total_files ?? 0} file(s) · ${formatBytes(versions?.total_bytes ?? 0)}`}
                </div>
                <Hint label={zh() ? "按保留策略清理过期和超额的历史版本" : "Clean expired and excess versions"}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:bg-destructive-soft hover:text-destructive"
                    onClick={() => void cleanVersions()}
                    disabled={versionBusy !== null || (versions?.total_files ?? 0) === 0}
                  >
                    {versionBusy === "clean" ? <Spinner /> : <Trash2 strokeWidth={1.75} />}
                    {zh() ? "一键清理历史版本" : "Clean Old Versions"}
                  </Button>
                </Hint>
              </div>
              {versions?.items?.length ? (
                <ScrollArea className="max-h-[220px] rounded-[var(--radius)] border border-border">
                  <div>
                    {versions.items.slice(0, 30).map((item) => (
                      <div
                        key={item.version_rel_path}
                        className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-2 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[12px] text-foreground">{item.original_rel_path}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.category} · {formatBytes(item.size)} · {item.mtime.slice(0, 19).replace("T", " ")}
                          </div>
                        </div>
                        <Hint label={zh() ? "用该历史版本覆盖当前文件" : "Restore this version over the current file"}>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => void restoreVersion(item.version_rel_path, item.original_rel_path)}
                            disabled={versionBusy !== null}
                          >
                            {versionBusy === `restore:${item.version_rel_path}` ? <Spinner /> : <Undo2 strokeWidth={1.75} />}
                            {zh() ? "还原" : "Restore"}
                          </Button>
                        </Hint>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              ) : (
                <div className="rounded-[var(--radius)] border border-dashed border-border px-3 py-3 text-center text-[length:var(--text-small)] text-muted-foreground">
                  {zh() ? "暂无历史版本快照。" : "No version snapshots yet."}
                </div>
              )}
            </>
          )}
        </div>
      </SettingsCard>
      ) : null}
    </>
  );
}
