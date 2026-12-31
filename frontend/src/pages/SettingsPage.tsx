import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Monitor,
  MonitorPlay,
  Moon,
  Palette,
  RefreshCw,
  ScrollText,
  Search,
  SearchX,
  Server,
  Settings2,
  ShieldCheck,
  Sun,
  Type,
  Wifi,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  checkUpdate,
  chooseDirectoryDetailed,
  exportDiagnostics,
  fetchTemplates,
  getAutostart,
  openArchive,
  openUrl,
  readLogs,
  setAutostart,
  setDirectory,
  setUpdateToken,
  updateSettings,
  type ChosenDirectory,
  type PrefsPatch,
} from "@/api";
import { aiConfigGet } from "@/aiApi";
import type { AIConfig } from "@/aiTypes";
import {
  AISettingsSection,
  AI_SUBSECTION_SEARCH,
  aiConfigSearchText,
  normalizeAIConfig,
} from "@/components/settings/AISettingsSection";
import {
  IntegrationSettingsSection,
  INTEGRATION_SEARCH,
} from "@/components/settings/IntegrationSettingsSection";
import {
  matchesSettingsQuery,
  SettingsCard,
  SettingsRow,
  SettingsSearchContext,
} from "@/components/settings/settings-search";
import { PAGE_MAX_WIDTH_CLASS, PageHeader } from "@/components/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SelectField } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
import { copyText } from "@/lib/format";
import { formatLogLine } from "@/lib/logDisplay";
import { compactPath } from "@/lib/pathDisplay";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import { notifyState, pushToast, state } from "@/state";
import { APP_VERSION } from "@/version";

function zh(): boolean {
  return language() === "zh";
}

function ThemePreview({ mode }: { mode: "light" | "dark" | "system" }) {
  const pane = (dark: boolean) => (
    <div
      className={cn(
        "flex h-full min-w-0 flex-1 flex-col gap-1 p-1.5",
        dark ? "dark bg-canvas" : "bg-zinc-50",
      )}
    >
      <div className={cn("h-1.5 w-2/3 rounded-sm", dark ? "bg-border-strong" : "bg-zinc-300")} />
      <div className="flex min-h-0 flex-1 gap-1">
        <div className={cn("w-1/4 rounded-sm", dark ? "bg-sidebar" : "bg-zinc-200")} />
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-1 rounded-sm p-1",
            dark ? "border border-border bg-card" : "border border-zinc-200 bg-white",
          )}
        >
          <div className={cn("h-1 w-full rounded-sm", dark ? "bg-border-strong" : "bg-zinc-200")} />
          <div className={cn("h-1 w-3/4 rounded-sm", dark ? "bg-border-strong" : "bg-zinc-200")} />
          <div className={cn("mt-auto h-2 w-1/2 rounded-sm", dark ? "bg-brand" : "bg-[#c2703a]")} />
        </div>
      </div>
    </div>
  );
  return (
    <div className="h-[70px] overflow-hidden rounded-[6px] border border-border">
      {mode === "system" ? (
        <div className="flex h-full">
          {pane(false)}
          {pane(true)}
        </div>
      ) : (
        <div className="h-full">{pane(mode === "dark")}</div>
      )}
    </div>
  );
}

function DensityPreview({ compact }: { compact: boolean }) {
  return (
    <div className="flex h-[52px] flex-col justify-center gap-1.5 rounded-[5px] border border-border bg-surface-2 px-2">
      {Array.from({ length: compact ? 5 : 3 }).map((_, index) => (
        <div
          key={index}
          className={cn("rounded-sm bg-border-strong/70", compact ? "h-1" : "h-1.5")}
        />
      ))}
    </div>
  );
}

const SECTION_ICONS: Record<string, LucideIcon> = {
  "sec-appearance": Palette,
  "sec-preview": MonitorPlay,
  "sec-ai-models": Bot,
  "sec-ai-privacy": ShieldCheck,
  "sec-ai-title": Type,
  "sec-ai-sync": RefreshCw,
  "sec-lan-web": Wifi,
  "sec-mcp": Server,
  "sec-versions": DatabaseBackup,
  "sec-storage": HardDrive,
  "sec-system": Settings2,
  "sec-updates": Download,
  "sec-diag": ScrollText,
};

function currentSection(container: HTMLElement, sections: HTMLElement[], offset: number): string {
  const { scrollTop, scrollHeight, clientHeight } = container;
  if (!sections.length) return "";
  if (scrollTop <= 0) return sections[0].id;
  if (scrollHeight > clientHeight && scrollHeight - clientHeight - scrollTop <= 1) {
    return sections[sections.length - 1].id;
  }

  const anchor = container.getBoundingClientRect().top + offset + 1;
  for (let index = sections.length - 1; index > 0; index--) {
    if (sections[index].getBoundingClientRect().top <= anchor) return sections[index].id;
  }
  return sections[0].id;
}

function useSettingsScrollSpy(query: string, visibleIds: Set<string>, hasAIConfig: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState("sec-appearance");
  const target = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const selector = [...visibleIds].map((id) => "#" + id).join(",");

  function scrollToSection(id: string) {
    const section = scrollRef.current?.querySelector<HTMLElement>("#" + id);
    if (!section) return;
    target.current = id;
    setActiveSection(id);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
    // An already aligned section may generate no scroll events at all.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      target.current = null;
    }, 800);
  }

  useLayoutEffect(() => {
    const container = scrollRef.current!;
    const sections = selector ? Array.from(container.querySelectorAll<HTMLElement>(selector)) : [];
    // Match SettingsCard's scroll margin below the sticky search field.
    const offset = sections.length ? parseFloat(getComputedStyle(sections[0]).scrollMarginTop) || 72 : 0;

    function sync() {
      const current = currentSection(container, sections, offset);
      if (target.current && current !== target.current) return;
      target.current = null;
      window.clearTimeout(timer.current);
      setActiveSection(current);
    }

    function settle() {
      if (!target.current) return;
      target.current = null;
      sync();
    }

    function onScroll() {
      sync();
      if (target.current) {
        // Older WebViews may not fire scrollend, including after an interrupted scroll.
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(settle, 160);
      }
    }

    sync();
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("scrollend", settle);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    observer?.observe(container);
    for (const section of sections) observer?.observe(section);
    return () => {
      window.clearTimeout(timer.current);
      target.current = null;
      observer?.disconnect();
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("scrollend", settle);
    };
  }, [query, selector, hasAIConfig]);

  return { scrollRef, activeSection, scrollToSection };
}

export function SettingsPage({
  onOpenNews,
  onOpenOnboarding,
}: {
  onOpenNews?: () => void;
  onOpenOnboarding?: () => void;
}) {
  const app = useAppState();
  const prefs = app.prefs;
  const data = app.data;

  const [query, setQuery] = useState("");
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [aiConfig, setAiConfig] = useState<AIConfig | null>(null);
  const [aiLoading, setAiLoading] = useState(true);

  const [pickedDir, setPickedDir] = useState<ChosenDirectory | null>(null);
  const [pickingDir, setPickingDir] = useState(false);
  const [dirBusy, setDirBusy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [openingArchive, setOpeningArchive] = useState(false);
  const [templateCopyBusy, setTemplateCopyBusy] = useState(false);

  const [autostartBusy, setAutostartBusy] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);

  const [logsLoading, setLogsLoading] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagReport, setDiagReport] = useState<string | null>(null);
  const [diagCopyBusy, setDiagCopyBusy] = useState(false);

  useEffect(() => {
    void readLogs(state.settings.logLevel);
    void fetchTemplates();
    void getAutostart().then((enabled) => {
      if (enabled !== null) {
        state.settings.autostart = enabled;
        notifyState();
      }
    });
    let alive = true;
    void aiConfigGet().then((config) => {
      if (!alive) return;
      if (config) setAiConfig(normalizeAIConfig(config));
      setAiLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  function markBusy(key: string, busy: boolean) {
    setBusyKeys((previous) => {
      const next = new Set(previous);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function savePref(key: string, patch: PrefsPatch) {
    markBusy(key, true);
    try {
      await updateSettings(patch);
    } finally {
      markBusy(key, false);
    }
  }

  function prefSwitch(
    key: string,
    checked: boolean,
    toPatch: (value: boolean) => PrefsPatch,
    tip: string,
  ): ReactNode {
    return (
      <Hint label={tip}>
        <span className="inline-flex">
          <Switch
            checked={checked}
            busy={busyKeys.has(key)}
            onCheckedChange={(value) => void savePref(key, toPatch(value))}
          />
        </span>
      </Hint>
    );
  }

  async function pickArchiveDirectory() {
    if (pickingDir || dirBusy) return;
    setPickingDir(true);
    const picked = await chooseDirectoryDetailed();
    setPickingDir(false);
    if (picked) setPickedDir(picked);
  }

  async function confirmArchiveDirectory() {
    if (!pickedDir || dirBusy) return;
    setDirBusy(true);
    const ok = await setDirectory(pickedDir.path);
    setDirBusy(false);
    if (ok) {
      setPickedDir(null);
      pushToast(t("changeDirNotice"), "success");
    }
  }

  async function applyMigration() {
    const suggested = data?.archive_suggested_root;
    if (!suggested || migrating) return;
    setMigrating(true);
    const ok = await setDirectory(suggested);
    setMigrating(false);
    if (ok) pushToast(t("dirMigrationDone"), "success");
  }

  async function openArchiveFolder() {
    if (openingArchive) return;
    setOpeningArchive(true);
    await openArchive();
    setOpeningArchive(false);
  }

  async function copyTemplate() {
    if (templateCopyBusy) return;
    setTemplateCopyBusy(true);
    const ok = await copyText(data?.template?.content ?? "");
    setTemplateCopyBusy(false);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  async function toggleAutostart(checked: boolean) {
    if (autostartBusy) return;
    setAutostartBusy(true);
    const saved = await setAutostart(checked);
    setAutostartBusy(false);
    if (saved) {
      state.settings.autostart = checked;
      notifyState();
      pushToast(t("autostartUpdated"), "success");
    }
  }

  async function saveToken() {
    if (tokenBusy) return;
    setTokenBusy(true);
    const ok = await setUpdateToken(tokenInput);
    setTokenBusy(false);
    if (ok) {
      setTokenInput("");
      pushToast(t("tokenSaved"), "success");
    }
  }

  async function changeLogLevel(level: string) {
    state.settings.logLevel = level;
    notifyState();
    setLogsLoading(true);
    await readLogs(level);
    setLogsLoading(false);
  }

  async function exportDiagnosticsReport() {
    if (diagBusy) return;
    setDiagBusy(true);
    const report = await exportDiagnostics();
    setDiagBusy(false);
    if (report) {
      pushToast(t("diagExported"), "success");
      setDiagReport(report);
    }
  }

  async function copyDiagnosticsReport() {
    if (!diagReport || diagCopyBusy) return;
    setDiagCopyBusy(true);
    const ok = await copyText(diagReport);
    setDiagCopyBusy(false);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  const aiDynamic = aiConfigSearchText(aiConfig);
  const contrastKeywords = "对比度 默认 增强 default high contrast";
  const sectionDefs: { id: string; label: string; search: string }[] = [
    {
      id: "sec-appearance",
      label: t("navSecAppearance"),
      search: `${t("appearanceTitle")} 外观 主题 浅色 深色 跟随系统 ${contrastKeywords} 密度 紧凑 舒适 语言 重开 引导 appearance theme light dark system density compact comfortable language onboarding welcome`,
    },
    {
      id: "sec-preview",
      label: t("navSecPreview"),
      search: `${t("previewSettingsTitle")} 预览 阅读 抽屉 窗口 遮罩 自动追更 思考 系统提示词 工具调用 原标题 preview reading drawer window backdrop follow thinking system prompt tools original title`,
    },
    {
      id: "sec-ai-models",
      label: t("navSecAIModels"),
      search: `${AI_SUBSECTION_SEARCH.models} ${aiDynamic}`,
    },
    {
      id: "sec-ai-privacy",
      label: t("navSecAIPrivacy"),
      search: AI_SUBSECTION_SEARCH.privacy,
    },
    {
      id: "sec-ai-title",
      label: t("navSecAITitle"),
      search: AI_SUBSECTION_SEARCH.title,
    },
    {
      id: "sec-ai-sync",
      label: t("navSecAISync"),
      search: AI_SUBSECTION_SEARCH.sync,
    },
    {
      id: "sec-lan-web",
      label: t("navSecLANWeb"),
      search: INTEGRATION_SEARCH.lan,
    },
    {
      id: "sec-mcp",
      label: t("navSecMCP"),
      search: INTEGRATION_SEARCH.mcp,
    },
    {
      id: "sec-versions",
      label: t("navSecVersions"),
      search: INTEGRATION_SEARCH.versions,
    },
    {
      id: "sec-storage",
      label: t("navSecStorage"),
      search: `${t("storageSettingsTitle")} 存储 目录 归档 迁移 archive directory folder migration scan 扫描 间隔 interval 模板 template agentsview 复制 copy`,
    },
    {
      id: "sec-system",
      label: t("navSecSystem"),
      search: `${t("systemTitle")} 系统 自启 开机 启动 托盘 最小化 通知 桌面 autostart startup tray minimize notification`,
    },
    {
      id: "sec-updates",
      label: t("navSecUpdates"),
      search: `${t("updatesTitle")} 版本 更新 update version github token release whats new 更新内容 检查`,
    },
    {
      id: "sec-diag",
      label: t("navSecDiag"),
      search: `${t("diagTitle")} 日志 诊断 log logs diagnostics export engine 脱敏 sanitized`,
    },
  ];
  const visibleIds = new Set(
    sectionDefs
      .filter((section) => matchesSettingsQuery(query, section.search))
      // AISettingsSection renders a single loading/unavailable card until config arrives.
      .map(({ id }) => !aiConfig && id.startsWith("sec-ai-") ? "sec-ai-models" : id),
  );
  const { scrollRef, activeSection, scrollToSection } = useSettingsScrollSpy(query, visibleIds, !!aiConfig);
  const anyVisible = visibleIds.size > 0;

  const aiVisible =
    visibleIds.has("sec-ai-models") ||
    visibleIds.has("sec-ai-privacy") ||
    visibleIds.has("sec-ai-title") ||
    visibleIds.has("sec-ai-sync");
  const integrationsVisible =
    visibleIds.has("sec-lan-web") || visibleIds.has("sec-mcp") || visibleIds.has("sec-versions");

  const showMigration =
    Boolean(data?.archive_needs_subdir && data.archive_suggested_root) &&
    (!query.trim() ||
      matchesSettingsQuery(
        query,
        "迁移 目录 归档 archive migration",
        t("dirMigrationTitle"),
        t("dirMigrationHint", { path: data?.archive_suggested_root ?? "" }),
      ));
  const showTemplate =
    !query.trim() ||
    matchesSettingsQuery(query, "模板 template agentsview 复制 copy", t("templatePreview"), t("templateHint"));
  const showUpdateResult =
    Boolean(data?.update) &&
    (!query.trim() || matchesSettingsQuery(query, "更新 update release version 检查"));
  const showLogs =
    !query.trim() || matchesSettingsQuery(query, "日志 log logs engine warn error", t("diagTitle"));

  const logs = data?.logs?.lines ?? [];
  const update = data?.update;
  const tokenConfigured = update?.token_configured === true;
  const templateContent = data?.template?.content ?? "";
  const checkingUpdate = state.settings.checkingUpdate;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-border/70 bg-canvas">
        <div className={cn(PAGE_MAX_WIDTH_CLASS, "px-[var(--page-pad)] pb-3 pt-[var(--page-pad)]")}>
          <PageHeader
            title={t("navSettings")}
            description={
              zh()
                ? "管理外观、预览、AI、只读集成、存储与诊断；所有配置仅保存在本机。"
                : "Manage appearance, preview, AI, integrations, storage and diagnostics. Everything stays local."
            }
          />
        </div>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn(PAGE_MAX_WIDTH_CLASS, "flex flex-col gap-4 px-[var(--page-pad)] pb-[var(--page-pad)] pt-3")}>
      <SettingsSearchContext.Provider value={query}>
        <div className="sticky top-0 z-30 -mx-1 flex flex-nowrap items-center gap-2 rounded-[var(--radius-lg)] border border-border bg-card px-2 py-1.5 shadow-sm">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <Hint
              label={
                zh()
                  ? "实时搜索设置项、AI 供应商、脱敏、短标题、同步、集成与诊断"
                  : "Search settings, AI providers, redaction, titles, sync, integrations and diagnostics"
              }
              focusable={false}
              side="bottom"
            >
              <Input
                id="settings-search-input"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.preventDefault();
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
                placeholder={
                  zh()
                    ? "搜索设置项、AI 供应商、脱敏、短标题、同步、快捷键…"
                    : "Search settings, AI providers, redaction, short titles, sync…"
                }
                className="h-[30px] border-0 bg-transparent pl-8 shadow-none focus-visible:ring-0"
              />
            </Hint>
          </div>
          {query.trim() ? (
            <Badge variant="secondary" id="settings-search-count" className="shrink-0">
              {zh()
                ? `匹配 ${visibleIds.size} 个分组`
                : `${visibleIds.size} section(s)`}
            </Badge>
          ) : null}
          {query ? (
            <Hint label={zh() ? "清空搜索" : "Clear search"}>
              <Button
                id="settings-search-clear"
                variant="ghost"
                size="iconSm"
                onClick={() => setQuery("")}
                aria-label={zh() ? "清空搜索" : "Clear search"}
              >
                <X strokeWidth={1.75} />
              </Button>
            </Hint>
          ) : null}
        </div>

        {!anyVisible ? (
          <EmptyState
            icon={<SearchX className="size-4" strokeWidth={1.75} />}
            title={zh() ? "未找到匹配的设置项" : "No matching settings"}
            hint={
              zh()
                ? "试试更换关键词，例如：供应商、轮次、脱敏、主题、局域网"
                : "Try another keyword such as provider, turns, redaction, theme, LAN"
            }
            action={
            <Button variant="outline" size="sm" onClick={() => setQuery("")}>
              {zh() ? "清空搜索" : "Clear search"}
            </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[196px_minmax(0,1fr)]">
            <nav
              aria-label={zh() ? "设置分组导航" : "Settings sections"}
              className="top-[56px] hidden max-h-[calc(100vh-210px)] flex-col gap-0.5 overflow-y-auto rounded-[var(--radius-lg)] border border-border bg-card p-1.5 lg:sticky lg:flex"
            >
              {sectionDefs
                .filter((section) => visibleIds.has(section.id))
                .map((section) => {
                  const Icon = SECTION_ICONS[section.id] ?? Settings2;
                  const active = activeSection === section.id;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => scrollToSection(section.id)}
                      aria-controls={section.id}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "flex h-7 w-full items-center gap-2 rounded-[5px] px-2 text-left text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{section.label}</span>
                    </button>
                  );
                })}
            </nav>

            <div className="flex min-w-0 flex-col gap-3">
              {visibleIds.has("sec-appearance") ? (
                <SettingsCard
                  id="sec-appearance"
                  title={t("appearanceTitle")}
                  desc={t("themeDesc")}
                  keywords="外观 主题 主题模式 appearance theme"
                >
                  <div className="p-3">
                    <div className="mb-2 text-[length:var(--text-ui)] font-medium">{t("themeField")}</div>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(
                        [
                          { id: "system", label: t("themeSystem"), icon: Monitor },
                          { id: "light", label: t("themeLight"), icon: Sun },
                          { id: "dark", label: t("themeDark"), icon: Moon },
                        ] as const
                      ).map((option) => {
                        const selected = prefs.theme === option.id;
                        const Icon = option.icon;
                        return (
                          <Hint key={option.id} label={t("tipThemeSelect")}>
                            <button
                              type="button"
                              id={`setting-theme-${option.id}`}
                              aria-pressed={selected}
                              onClick={() => void savePref("theme", { theme: option.id })}
                              className={cn(
                                "space-y-1.5 rounded-[var(--radius)] border p-2 text-left outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring",
                                selected
                                  ? "border-brand bg-brand-soft/50 shadow-[0_0_0_1px_var(--brand)]"
                                  : "border-border hover:border-border-strong hover:bg-accent/50",
                              )}
                            >
                              <ThemePreview mode={option.id} />
                              <span className="flex items-center justify-between gap-2 px-0.5 text-[12.5px] font-medium">
                                <span className="flex items-center gap-1.5">
                                  <Icon className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                                  {option.label}
                                </span>
                                {busyKeys.has("theme") && selected ? (
                                  <Spinner />
                                ) : selected ? (
                                  <Check className="size-3.5 text-brand-foreground" strokeWidth={1.75} />
                                ) : null}
                              </span>
                            </button>
                          </Hint>
                        );
                      })}
                    </div>
                  </div>

                  <SettingsRow title={t("contrastField")} keywords={contrastKeywords}>
                    <div
                      role="group"
                      aria-label={t("contrastField")}
                      className="grid grid-cols-2 gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5"
                    >
                      {(["default", "high"] as const).map((contrast) => {
                        const selected = (prefs.contrast ?? "default") === contrast;
                        return (
                          <Button
                            key={contrast}
                            id={`setting-contrast-${contrast}`}
                            variant="ghost"
                            size="sm"
                            aria-pressed={selected}
                            onClick={() => {
                              if (!selected) void savePref("contrast", { contrast });
                            }}
                            className={cn(
                              "min-w-20 rounded-[4px]",
                              selected
                                ? "border-input bg-surface text-foreground shadow-sm hover:bg-surface"
                                : "text-muted-foreground",
                            )}
                          >
                            {selected && (busyKeys.has("contrast") ? <Spinner /> : <Check aria-hidden="true" />)}
                            {t(contrast === "high" ? "contrastHigh" : "contrastDefault")}
                          </Button>
                        );
                      })}
                    </div>
                  </SettingsRow>

                  <div className="border-t border-border p-3">
                    <div className="mb-2 text-[length:var(--text-ui)] font-medium">{t("densityField")}</div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(
                        [
                          { id: "comfortable", label: t("densityComfortable"), compact: false },
                          { id: "compact", label: t("densityCompact"), compact: true },
                        ] as const
                      ).map((option) => {
                        const selected =
                          (prefs.density === "compact") === (option.id === "compact");
                        return (
                          <Hint key={option.id} label={t("tipDensitySelect")}>
                            <button
                              type="button"
                              id={`setting-density-${option.id}`}
                              aria-pressed={selected}
                              onClick={() => void savePref("density", { density: option.id })}
                              className={cn(
                                "flex items-center gap-3 rounded-[var(--radius)] border p-2 text-left outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring",
                                selected
                                  ? "border-brand bg-brand-soft/50"
                                  : "border-border hover:border-border-strong hover:bg-accent/50",
                              )}
                            >
                              <div className="w-[88px] shrink-0">
                                <DensityPreview compact={option.compact} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-[12.5px] font-medium">{option.label}</div>
                                <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                                  {t(option.compact ? "densityCompactMeta" : "densityComfortableMeta")}
                                </div>
                              </div>
                              {busyKeys.has("density") && selected ? (
                                <Spinner />
                              ) : selected ? (
                                <Check className="size-3.5 shrink-0 text-brand-foreground" strokeWidth={1.75} />
                              ) : null}
                            </button>
                          </Hint>
                        );
                      })}
                    </div>
                  </div>

                  <SettingsRow
                    title={t("languageField")}
                    desc={t("languageDesc")}
                    keywords="语言 language 中文 english"
                  >
                    {busyKeys.has("language") ? <Spinner /> : null}
                    <Hint label={t("tipLangSelect")}>
                      <SelectField
                        value={prefs.language === "en" ? "en" : "zh"}
                        ariaLabel={t("languageField")}
                        className="w-[150px]"
                        options={[
                          { value: "zh", label: "简体中文" },
                          { value: "en", label: "English" },
                        ]}
                        onValueChange={(value) =>
                          void savePref("language", { language: value === "en" ? "en" : "zh" })
                        }
                      />
                    </Hint>
                  </SettingsRow>
                  <SettingsRow
                    title={t("welcomeAgain")}
                    desc={zh() ? "重新打开 4 步首次启动引导，可再次选择主题、语言与来源" : "Reopen the 4-step setup guide to choose theme, language and sources again"}
                    keywords="引导 onboarding welcome 首次"
                  >
                    <Hint label={zh() ? "重新打开首次启动引导" : "Reopen the setup guide"}>
                      <Button variant="outline" size="sm" onClick={() => onOpenOnboarding?.()}>
                        <Palette strokeWidth={1.75} />
                        {t("welcomeAgain")}
                      </Button>
                    </Hint>
                  </SettingsRow>
                </SettingsCard>
              ) : null}

              {visibleIds.has("sec-preview") ? (
                <SettingsCard
                  id="sec-preview"
                  title={t("previewSettingsTitle")}
                  desc={t("defaultPreviewModeDesc")}
                  keywords="预览 阅读 preview reading"
                >
                  <SettingsRow
                    title={t("defaultPreviewModeField")}
                    desc={t("defaultPreviewModeDesc")}
                    keywords="预览模式 preview mode drawer window 抽屉 窗口"
                  >
                    {busyKeys.has("preview-mode") ? <Spinner /> : null}
                    <Hint label={t("defaultPreviewModeDesc")}>
                      <SelectField
                        value={prefs.default_preview_mode === "window" ? "window" : "drawer"}
                        ariaLabel={t("defaultPreviewModeField")}
                        className="w-[200px]"
                        options={[
                          { value: "drawer", label: t("previewModeDrawer") },
                          { value: "window", label: t("previewModeWindow") },
                        ]}
                        onValueChange={(value) =>
                          void savePref("preview-mode", {
                            default_preview_mode: value === "window" ? "window" : "drawer",
                          })
                        }
                      />
                    </Hint>
                  </SettingsRow>
                  <SettingsRow
                    title={t("drawerBackdropCloseField")}
                    desc={t("drawerBackdropCloseDesc")}
                    keywords="遮罩 backdrop drawer close"
                  >
                    {prefSwitch(
                      "drawer_backdrop_close",
                      prefs.drawer_backdrop_close !== false,
                      (value) => ({ drawer_backdrop_close: value }),
                      t("drawerBackdropCloseDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("autoFollowPreviewField")}
                    desc={t("autoFollowPreviewDesc")}
                    keywords="自动追更 follow preview"
                  >
                    {prefSwitch(
                      "auto_follow_preview",
                      prefs.auto_follow_preview !== false,
                      (value) => ({ auto_follow_preview: value }),
                      t("autoFollowPreviewDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("searchIncludeThinkingField")}
                    desc={t("searchIncludeThinkingDesc")}
                    keywords="思考 thinking 搜索 search"
                  >
                    {prefSwitch(
                      "search_include_thinking",
                      prefs.search_include_thinking === true,
                      (value) => ({ search_include_thinking: value }),
                      t("searchIncludeThinkingDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("expandSystemPromptField")}
                    desc={t("expandSystemPromptDesc")}
                    keywords="系统提示词 system prompt expand"
                  >
                    {prefSwitch(
                      "preview_expand_system_prompt",
                      prefs.preview_expand_system_prompt === true,
                      (value) => ({ preview_expand_system_prompt: value }),
                      t("expandSystemPromptDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("expandThinkingField")}
                    desc={t("expandThinkingDesc")}
                    keywords="思考 thinking expand"
                  >
                    {prefSwitch(
                      "preview_expand_thinking",
                      prefs.preview_expand_thinking === true,
                      (value) => ({ preview_expand_thinking: value }),
                      t("expandThinkingDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("expandToolsField")}
                    desc={t("expandToolsDesc")}
                    keywords="工具调用 tools expand"
                  >
                    {prefSwitch(
                      "preview_expand_tools",
                      prefs.preview_expand_tools === true,
                      (value) => ({ preview_expand_tools: value }),
                      t("expandToolsDesc"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("preferOriginalTitleField")}
                    desc={t("preferOriginalTitleDesc")}
                    keywords="原标题 original title"
                  >
                    {prefSwitch(
                      "prefer_original_title",
                      prefs.prefer_original_title === true,
                      (value) => ({ prefer_original_title: value }),
                      t("preferOriginalTitleDesc"),
                    )}
                  </SettingsRow>
                </SettingsCard>
              ) : null}

              {aiVisible ? (
                <AISettingsSection
                  config={aiConfig}
                  loading={aiLoading}
                  onConfigChange={(config) => setAiConfig(config)}
                />
              ) : null}

              {integrationsVisible ? <IntegrationSettingsSection /> : null}

              {visibleIds.has("sec-storage") ? (
                <SettingsCard
                  id="sec-storage"
                  title={t("storageSettingsTitle")}
                  desc={
                    zh()
                      ? "统一管理备份副本位置、自动扫描节奏与可选的 AgentsView 只读模板。"
                      : "Manage backup locations, automatic scan cadence and the optional read-only AgentsView template."
                  }
                  keywords="存储 storage 归档 archive 目录 directory"
                >
                  <SettingsRow
                    title={t("archiveField")}
                    desc={
                      zh()
                        ? "选择其他设备备份与迁移保留数据的根目录；切换前会先确认影响范围，不会改动本机 Agent 原始目录。"
                        : "Choose the root for peer backups and migrated data; you will review the impact first, and local agent sources stay untouched."
                    }
                    keywords="归档目录 备份目录 archive directory folder"
                    controlClassName="max-w-full"
                  >
                    <Hint label={data?.archive_root || t("noData")} side="bottom">
                      <code
                        className="max-w-[350px] truncate rounded-[5px] border border-border bg-surface-2 px-2 py-1.5 font-mono text-[11.5px]"
                      >
                        {data?.archive_root ? compactPath(data.archive_root) : "—"}
                      </code>
                    </Hint>
                    <Hint label={t("tipChangeDir")}>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void pickArchiveDirectory()}
                        disabled={pickingDir || dirBusy}
                      >
                        {pickingDir ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
                        {t("changeDir")}
                      </Button>
                    </Hint>
                    <Hint label={t("tipOpenArchive")}>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void openArchiveFolder()}
                        disabled={openingArchive}
                      >
                        {openingArchive ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
                        {t("openDir")}
                      </Button>
                    </Hint>
                  </SettingsRow>

                  {showMigration ? (
                    <div className="border-t border-border p-3">
                      <Alert variant="warning">
                        <AlertTriangle strokeWidth={1.75} />
                        <AlertTitle>{t("dirMigrationTitle")}</AlertTitle>
                        <AlertDescription className="space-y-2">
                          <span>
                            {data?.archive_suggested_root
                              ? t("dirMigrationHint", { path: data.archive_suggested_root })
                              : ""}
                          </span>
                          <Hint label={t("tipDirMigration")}>
                            <Button
                              variant="brand"
                              size="sm"
                              onClick={() => void applyMigration()}
                              disabled={migrating}
                            >
                              {migrating ? <Spinner /> : <ShieldCheck strokeWidth={1.75} />}
                              {migrating
                                ? t("dirMigrationBusy")
                                : t("dirMigrationApply", { path: data?.archive_suggested_root ?? "" })}
                            </Button>
                          </Hint>
                        </AlertDescription>
                      </Alert>
                    </div>
                  ) : null}

                  <SettingsRow
                    title={t("scanIntervalField")}
                    desc={t("scanIntervalDesc")}
                    keywords="扫描 间隔 scan interval 15 30 60"
                  >
                    {busyKeys.has("scan") ? <Spinner /> : null}
                    <Hint label={t("tipScanSelect")}>
                      <SelectField
                        value={String(prefs.scan_interval_sec)}
                        ariaLabel={t("scanIntervalField")}
                        className="w-[160px]"
                        options={[
                          { value: "15", label: t("scan15") },
                          { value: "30", label: t("scan30") },
                          { value: "60", label: t("scan60") },
                        ]}
                        onValueChange={(value) =>
                          void savePref("scan", { scan_interval_sec: Number(value) })
                        }
                      />
                    </Hint>
                  </SettingsRow>

                  {showTemplate ? (
                    <div className="space-y-2 border-t border-border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-[length:var(--text-ui)] font-medium">{t("templatePreview")}</div>
                          <p className="mt-0.5 max-w-2xl text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                            {t("templateHint")}
                          </p>
                        </div>
                        <Hint label={t("tipCopyPathBtn")}>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void copyTemplate()}
                            disabled={templateCopyBusy}
                          >
                            {templateCopyBusy ? <Spinner /> : <Copy strokeWidth={1.75} />}
                            {t("copyTemplate")}
                          </Button>
                        </Hint>
                      </div>
                      <pre className="max-h-[260px] overflow-auto rounded-[var(--radius)] border border-border bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap">
                        {templateContent.trim() ? templateContent : t("templateEmpty")}
                      </pre>
                    </div>
                  ) : null}
                </SettingsCard>
              ) : null}

              {visibleIds.has("sec-system") ? (
                <SettingsCard
                  id="sec-system"
                  title={t("systemTitle")}
                  desc={
                    zh()
                      ? "控制应用随系统启动、关闭窗口后的驻留方式以及桌面通知触发条件；改动会立即保存在本机。"
                      : "Control launch at login, close-to-tray behavior and desktop notification triggers; changes are saved locally right away."
                  }
                  keywords="系统 行为 通知 system behavior notification"
                >
                  <SettingsRow
                    title={t("autostartField")}
                    desc={t("autostartDesc")}
                    keywords="开机 自启 autostart startup"
                  >
                    <Hint label={t("tipAutostartSwitch")}>
                      <span className="inline-flex">
                        <Switch
                          checked={state.settings.autostart === true}
                          busy={autostartBusy}
                          onCheckedChange={(checked) => void toggleAutostart(checked)}
                        />
                      </span>
                    </Hint>
                  </SettingsRow>
                  <SettingsRow
                    title={t("minimizeField")}
                    desc={t("minimizeDesc")}
                    keywords="托盘 最小化 tray minimize"
                  >
                    {prefSwitch(
                      "minimize_to_tray",
                      prefs.minimize_to_tray,
                      (value) => ({ minimize_to_tray: value }),
                      t("tipMinimizeSwitch"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("notifyField")}
                    desc={t("notifyDesc")}
                    keywords="通知 桌面 notify notification"
                  >
                    {prefSwitch(
                      "notify_events",
                      prefs.notify_events,
                      (value) => ({ notify_events: value }),
                      t("tipNotifySwitch"),
                    )}
                  </SettingsRow>
                </SettingsCard>
              ) : null}

              {visibleIds.has("sec-updates") ? (
                <SettingsCard
                  id="sec-updates"
                  title={t("updatesTitle")}
                  desc={t("versionSub", { version: APP_VERSION })}
                  keywords="版本 更新 update version release github"
                  action={
                    <>
                      <Hint label={zh() ? "查看当前版本的更新摘要" : "View what's new in this release"}>
                        <Button variant="outline" size="sm" onClick={() => onOpenNews?.()}>
                          {t("whatsNew")}
                        </Button>
                      </Hint>
                      <Hint label={t("tipCheckNow")}>
                        <Button
                          id="check-update-button"
                          variant="brand"
                          size="sm"
                          onClick={() => void checkUpdate()}
                          disabled={checkingUpdate}
                        >
                          {checkingUpdate ? <Spinner /> : <RefreshCw strokeWidth={1.75} />}
                          {checkingUpdate ? t("checking") : t("checkNow")}
                        </Button>
                      </Hint>
                    </>
                  }
                >
                  <SettingsRow
                    title={t("autoCheckField")}
                    desc={t("autoCheckDesc")}
                    keywords="自动 检查更新 auto update"
                  >
                    {prefSwitch(
                      "auto_check_updates",
                      prefs.auto_check_updates,
                      (value) => ({ auto_check_updates: value }),
                      t("tipAutoCheckSwitch"),
                    )}
                  </SettingsRow>
                  <SettingsRow
                    title={t("tokenField")}
                    desc={t("tokenDesc")}
                    keywords="github token 只读 read"
                    controlClassName="max-w-full"
                  >
                    <Badge variant={tokenConfigured ? "success" : "secondary"}>
                      {tokenConfigured ? t("tokenConfigured") : t("tokenNotConfigured")}
                    </Badge>
                    <Hint label={t("tipTokenInput")} focusable={false} side="bottom">
                      <Input
                        id="update-token-input"
                        type="password"
                        value={tokenInput}
                        onChange={(event) => setTokenInput(event.target.value)}
                        placeholder={t("tokenPlaceholder")}
                        autoComplete="off"
                        className="w-[220px]"
                      />
                    </Hint>
                    <Hint label={t("tipTokenSave")}>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void saveToken()}
                        disabled={tokenBusy}
                      >
                        {tokenBusy ? <Spinner /> : null}
                        {t("tokenSave")}
                      </Button>
                    </Hint>
                  </SettingsRow>
                  {showUpdateResult && update ? (
                    <div className="border-t border-border p-3">
                      {update.error ? (
                        <Alert variant="destructive">
                          <AlertTriangle strokeWidth={1.75} />
                          <AlertDescription className="space-y-1.5">
                            <div>{t("updateFailed", { error: update.error })}</div>
                            {update.auth_required ? <div>{t("updateAuthHint")}</div> : null}
                            {update.release_url ? (
                              <Hint label={zh() ? "在浏览器中打开 Release 页面" : "Open the release page in the browser"}>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => void openUrl(update.release_url!)}
                                >
                                  <ExternalLink strokeWidth={1.75} />
                                  {t("viewRelease")}
                                </Button>
                              </Hint>
                            ) : null}
                          </AlertDescription>
                        </Alert>
                      ) : update.has_update ? (
                        <Alert variant="info">
                          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                            <span>{t("updateAvailable", { version: update.latest })}</span>
                            {update.release_url ? (
                              <Hint label={zh() ? "在浏览器中打开 Release 页面" : "Open the release page in the browser"}>
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => void openUrl(update.release_url!)}
                                >
                                  <ExternalLink strokeWidth={1.75} />
                                  {t("viewRelease")}
                                </Button>
                              </Hint>
                            ) : null}
                          </AlertDescription>
                        </Alert>
                      ) : (
                        <Alert variant="success">
                          <AlertDescription>{t("upToDate", { version: update.current })}</AlertDescription>
                        </Alert>
                      )}
                    </div>
                  ) : null}
                </SettingsCard>
              ) : null}

              {visibleIds.has("sec-diag") ? (
                <SettingsCard
                  id="sec-diag"
                  title={t("diagTitle")}
                  desc={t("diagSub")}
                  keywords="日志 诊断 logs diagnostics engine"
                  action={
                    <>
                      <Hint label={t("tipLogFilter")}>
                        <SelectField
                          value={state.settings.logLevel}
                          ariaLabel={t("tipLogFilter")}
                          className="w-[150px]"
                          options={[
                            { value: "all", label: t("logAll") },
                            { value: "warn", label: t("logWarn") },
                          ]}
                          onValueChange={(value) => void changeLogLevel(value)}
                        />
                      </Hint>
                      {logsLoading ? <Spinner /> : null}
                      <Hint label={t("tipExportDiag")}>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void exportDiagnosticsReport()}
                          disabled={diagBusy}
                        >
                          {diagBusy ? <Spinner /> : <Download strokeWidth={1.75} />}
                          {t("exportDiag")}
                        </Button>
                      </Hint>
                    </>
                  }
                >
                  {showLogs ? (
                    <div className="p-3">
                      <ScrollArea className="max-h-[280px] rounded-[var(--radius)] border border-border bg-surface-2">
                        <div id="log-box" className="p-1.5 font-mono text-[11.5px] leading-relaxed">
                          {logs.length === 0 ? (
                            <div className="px-2 py-3 text-muted-foreground">
                              {state.settings.logLevel === "all" ? t("logsEmptyAll") : t("logsEmpty")}
                            </div>
                          ) : (
                            logs.map((line, index) => {
                              const display = formatLogLine(line);
                              return (
                                <div
                                  key={`${index}-${line.text.slice(0, 24)}`}
                                  className="grid grid-cols-[56px_minmax(0,1fr)] gap-2 rounded-[4px] px-2 py-0.5 hover:bg-accent/60"
                                  data-log-raw={display.raw}
                                  data-log-utc={display.utcTimestamp || undefined}
                                >
                                  <span
                                    className={cn(
                                      display.level === "WARN"
                                        ? "text-warning"
                                        : display.level === "ERROR"
                                          ? "text-destructive"
                                          : display.level === "INFO"
                                            ? "text-info"
                                            : "text-muted-foreground",
                                    )}
                                  >
                                    [{display.level}]
                                  </span>
                                  {display.structured ? (
                                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                                      {display.utcTimestamp ? (
                                        <Hint
                                          label={`UTC: ${display.utcTimestamp}`}
                                          side="bottom"
                                          collisionPadding={12}
                                        >
                                          <time
                                            dateTime={display.utcTimestamp}
                                            className="shrink-0 font-mono text-muted-foreground"
                                          >
                                            {display.localTime}
                                          </time>
                                        </Hint>
                                      ) : (
                                        <time className="shrink-0 font-mono text-muted-foreground">
                                          {display.localTime}
                                        </time>
                                      )}
                                      <span className="min-w-0 break-all text-foreground">{display.message}</span>
                                    </span>
                                  ) : (
                                    <span className="break-all text-foreground">{display.raw}</span>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </ScrollArea>
                    </div>
                  ) : null}
                </SettingsCard>
              ) : null}
            </div>
          </div>
        )}

        <Dialog
          open={pickedDir !== null}
          onOpenChange={(open) => (!open && !dirBusy ? setPickedDir(null) : undefined)}
        >
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>{t("dirConfirmTitle")}</DialogTitle>
              <DialogDescription>{t("archiveHint")}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-3">
              {pickedDir?.normalized ? (
                <Alert variant="info">
                  <AlertTitle>{t("dirWillNormalize")}</AlertTitle>
                  <AlertDescription>
                    <code className="break-all font-mono text-[11.5px]">{pickedDir.path}</code>
                  </AlertDescription>
                </Alert>
              ) : null}
              <div className="space-y-1">
                <div className="text-[length:var(--text-small)] text-muted-foreground">{t("dirConfirmText")}</div>
                <code className="block break-all rounded-[6px] border border-border bg-surface-2 px-2.5 py-2 font-mono text-[11.5px]">
                  {pickedDir?.path}
                </code>
              </div>
              <p className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                {pickedDir?.normalized ? t("dirNormalizedHint") : t("archiveHint")}
              </p>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPickedDir(null)} disabled={dirBusy}>
                {t("cancel")}
              </Button>
              <Hint label={t("tipChangeDir")}>
                <Button variant="default" onClick={() => void confirmArchiveDirectory()} disabled={dirBusy}>
                  {dirBusy ? <Spinner /> : <Check strokeWidth={1.75} />}
                  {t("changeDir")}
                </Button>
              </Hint>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={diagReport !== null} onOpenChange={(open) => (!open ? setDiagReport(null) : undefined)}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>{t("diagTitleModal")}</DialogTitle>
              <DialogDescription>{t("diagExported")}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <pre className="max-h-[52vh] overflow-auto rounded-[var(--radius)] border border-border bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap">
                {diagReport}
              </pre>
            </DialogBody>
            <DialogFooter>
              <Hint label={zh() ? "复制全部脱敏诊断内容" : "Copy the full sanitized report"}>
                <Button variant="outline" onClick={() => void copyDiagnosticsReport()} disabled={diagCopyBusy}>
                  {diagCopyBusy ? <Spinner /> : <Copy strokeWidth={1.75} />}
                  {t("diagCopy")}
                </Button>
              </Hint>
              <Button variant="default" onClick={() => setDiagReport(null)}>
                {t("confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </SettingsSearchContext.Provider>
        </div>
      </div>
    </div>
  );
}
