import { useEffect, useRef, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Globe,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { AgentBrandMark, BrandLogo } from "@/components/brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import {
  chooseDirectoryDetailed,
  inDesktop,
  perform,
  setDirectory,
  setSourceEnabled,
  updateSettings,
} from "@/api";
import { agentDisplayName } from "@/agents";
import { language } from "@/i18n";
import { pushToast, state } from "@/state";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";

export const ONBOARDING_KEY = "sessionatlas.onboardingComplete";

function text(zh: string, en: string): string {
  return language() === "zh" ? zh : en;
}

const THEMES: { value: "light" | "dark" | "system"; zh: string; en: string }[] = [
  { value: "light", zh: "浅色", en: "Light" },
  { value: "dark", zh: "深色", en: "Dark" },
  { value: "system", zh: "跟随系统", en: "System" },
];

function ThemeThumb({ value }: { value: "light" | "dark" | "system" }) {
  const palette =
    value === "dark"
      ? { canvas: "#09090b", surface: "#18181b", line: "#3f3f46", accent: "#e08a5b" }
      : { canvas: "#f8f8f9", surface: "#ffffff", line: "#d4d4d8", accent: "#b5552f" };
  if (value === "system") {
    return (
      <span
        className="block h-14 w-full overflow-hidden rounded-[6px] border"
        style={{
          borderColor: palette.line,
          background: "linear-gradient(90deg, #f8f8f9 50%, #09090b 50%)",
        }}
        aria-hidden="true"
      >
        <span className="mt-2 flex gap-1 px-1.5">
          <span className="block h-9 w-3 rounded-[2px]" style={{ background: "#e4e4e7" }} />
          <span className="block h-9 flex-1 rounded-[2px]" style={{ background: "#ffffff", border: "1px solid #d4d4d8" }} />
          <span className="block h-9 flex-1 rounded-[2px]" style={{ background: "#18181b", border: "1px solid #3f3f46" }} />
        </span>
      </span>
    );
  }
  return (
    <span
      className="block h-14 w-full overflow-hidden rounded-[6px] border p-1.5"
      style={{ background: palette.canvas, borderColor: palette.line }}
      aria-hidden="true"
    >
      <span className="flex h-full gap-1">
        <span className="block w-4 rounded-[2px]" style={{ background: palette.surface, border: `1px solid ${palette.line}` }} />
        <span className="flex flex-1 flex-col gap-1 rounded-[2px] p-1" style={{ background: palette.surface }}>
          <span className="block h-1.5 w-3/4 rounded-[2px]" style={{ background: palette.accent }} />
          <span className="block h-1 w-full rounded-[2px]" style={{ background: palette.line }} />
          <span className="block h-1 w-2/3 rounded-[2px]" style={{ background: palette.line }} />
        </span>
      </span>
    </span>
  );
}

export function OnboardingDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const data = useAppState();
  const [step, setStep] = useState(0);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoveryFailed, setDiscoveryFailed] = useState(false);
  const [sourceBusy, setSourceBusy] = useState<Set<string>>(new Set());
  const [dirBusy, setDirBusy] = useState(false);
  const [nextBusy, setNextBusy] = useState(false);
  const [picked, setPicked] = useState("");
  const [pickedNormalized, setPickedNormalized] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!open) {
      setStep(0);
      setDiscoverBusy(false);
      setDiscoveryFailed(false);
      setSourceBusy(new Set());
      setDirBusy(false);
      setNextBusy(false);
      setPicked("");
      setPickedNormalized(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [open, step]);

  const titles = [
    text("欢迎使用 SessionAtlas", "Welcome to SessionAtlas"),
    text("选择互备来源", "Choose backup sources"),
    text("确认归档目录", "Confirm your archive"),
    text("一切就绪", "You're ready"),
  ];
  const descriptions = [
    text("集中搜索本机 AI 会话，在自己的设备之间互备。", "Search local AI sessions and back them up across your devices."),
    text("仅只读索引，绝不改动源目录。开关只决定是否参与局域网互备。", "Indexing is read-only. These switches only control LAN backup. Your originals stay untouched."),
    text("其他设备发来的副本将保存在这里，本机原始记录不会移动。", "Copies from other devices go here. Your local originals stay where they are."),
    text("从侧边栏进入「设备与互备」配对设备，或在「设置」中添加 AI 供应商。", "Pair devices under Devices in the sidebar, or add AI providers in Settings."),
  ];

  const sources = (data.data?.sources ?? []).filter((source) => source.exists);
  const currentDirectory = picked || data.data?.archive_root || text("等待后端返回数据…", "Waiting for archive data…");
  const busy = discoverBusy || dirBusy || nextBusy;

  function close() {
    try {
      localStorage.setItem(ONBOARDING_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
    onClose();
  }

  async function discover() {
    if (discoverBusy || !inDesktop()) return;
    setDiscoverBusy(true);
    setDiscoveryFailed(false);
    const result = await perform("discover", true);
    setDiscoverBusy(false);
    setDiscoveryFailed(!result);
  }

  async function chooseDirectory() {
    setDirBusy(true);
    const choice = await chooseDirectoryDetailed();
    setDirBusy(false);
    if (!choice) return;
    setPicked(choice.path);
    setPickedNormalized(choice.normalized);
  }

  async function toggleSource(sourceId: string, enabled: boolean, selected: boolean) {
    setSourceBusy((previous) => new Set(previous).add(sourceId));
    const stored = state.data?.sources.find((source) => source.id === sourceId);
    const ok = await setSourceEnabled(sourceId, null, enabled);
    setSourceBusy((previous) => {
      const next = new Set(previous);
      next.delete(sourceId);
      return next;
    });
    if (ok) {
      const name = stored ? agentDisplayName(stored.agent) : sourceId;
      pushToast(
        enabled
          ? text(`${name} 局域网互备已开启`, `${name} LAN backup enabled`)
          : text(`${name} 局域网互备已暂停（不删除任何已备份文件）`, `${name} LAN backup paused; backups stay intact`),
        enabled ? "success" : "warning",
      );
    } else if (selected) {
      pushToast(text("开关未能保存，已恢复原状态", "The switch could not be saved and was restored"), "error");
    }
  }

  async function goNext() {
    if (busy) return;
    if (step === 3) {
      close();
      return;
    }
    if (step === 2 && picked && picked !== data.data?.archive_root) {
      setNextBusy(true);
      const saved = await setDirectory(picked);
      setNextBusy(false);
      if (!saved) return;
      setPicked("");
      setPickedNormalized(false);
      setStep(3);
      return;
    }
    const next = step + 1;
    setStep(next);
    if (next === 1 && inDesktop()) void discover();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent size="default" showClose={false} className="max-w-2xl">
        <DialogHeader className="flex-row items-start gap-3">
          <BrandLogo size={44} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <DialogTitle asChild>
              <h2 ref={headingRef} tabIndex={-1} className="outline-none">
                {titles[step]}
              </h2>
            </DialogTitle>
            <p className="mt-1 text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
              {descriptions[step]}
            </p>
          </div>
        </DialogHeader>
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <div className="flex flex-1 gap-1">
            {titles.map((title, index) => (
              <Hint key={title} label={title}>
                <span
                  className={cn(
                    "block h-1.5 flex-1 rounded-full transition-colors",
                    index <= step ? "bg-brand" : "bg-surface-3",
                  )}
                />
              </Hint>
            ))}
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">{step + 1} / 4</span>
        </div>

        <DialogBody className="min-h-[280px]">
          {step === 0 ? (
            <div className="space-y-5">
              <section>
                <h3 className="mb-2 text-[length:var(--text-small)] font-medium">{text("界面语言", "Language")}</h3>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ["zh", "简体中文"],
                    ["en", "English"],
                  ].map(([value, label]) => {
                    const selected = data.prefs.language === value;
                    return (
                      <Hint key={value} label={text(`切换到 ${label}`, `Switch to ${label}`)}>
                        <Button
                          variant={selected ? "default" : "outline"}
                          className="h-auto w-full justify-start py-2.5"
                          onClick={() => void updateSettings({ language: value })}
                          aria-pressed={selected}
                        >
                          <Globe strokeWidth={1.75} />
                          <span>{label}</span>
                          {selected ? <Check className="ml-auto" strokeWidth={1.75} /> : null}
                        </Button>
                      </Hint>
                    );
                  })}
                </div>
              </section>
              <section>
                <h3 className="mb-2 text-[length:var(--text-small)] font-medium">{text("界面主题（立即生效）", "Theme (applies instantly)")}</h3>
                <div className="grid grid-cols-3 gap-2">
                  {THEMES.map((option) => {
                    const selected = data.prefs.theme === option.value;
                    const label = language() === "zh" ? option.zh : option.en;
                    return (
                      <Hint key={option.value} label={`${text("选择主题", "Choose theme")} · ${label}`}>
                        <button
                          type="button"
                          onClick={() => void updateSettings({ theme: option.value })}
                          aria-pressed={selected}
                          className={cn(
                            "rounded-[8px] border p-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                            selected ? "border-brand bg-brand-soft" : "border-border bg-surface hover:bg-accent",
                          )}
                        >
                          <ThemeThumb value={option.value} />
                          <span className="mt-2 flex items-center justify-between text-[12px] font-medium">
                            {label}
                            {selected ? <Check className="size-3.5 text-brand" strokeWidth={1.75} /> : null}
                          </span>
                        </button>
                      </Hint>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-[13px]">
                  {text(`已发现 ${sources.length} 个目录`, `${sources.length} folders found`)}
                </strong>
                <Hint label={text("刷新本机 Agent 来源发现", "Refresh local source discovery")}>
                  <Button size="sm" onClick={() => void discover()} disabled={discoverBusy || !inDesktop()}>
                    <RefreshCw className={discoverBusy ? "animate-spin" : undefined} strokeWidth={1.75} />
                    {discoverBusy ? text("正在发现…", "Discovering…") : text("刷新发现", "Discover")}
                  </Button>
                </Hint>
              </div>
              {discoveryFailed ? (
                <Alert variant="warning">
                  <AlertDescription>
                    {text("发现失败，请重试或稍后在来源页刷新。", "Discovery failed. Retry now or refresh in Sources later.")}
                  </AlertDescription>
                </Alert>
              ) : null}
              {!sources.length && !discoverBusy && !discoveryFailed ? (
                <Alert>
                  <AlertDescription>
                    {text("暂未发现来源。使用 Agent 后，可在来源页重新发现。", "No sources yet. Refresh Sources after using an agent.")}
                  </AlertDescription>
                </Alert>
              ) : null}
              <div className="space-y-1.5">
                {sources.map((source) => {
                  const pending = sourceBusy.has(source.id);
                  return (
                    <div key={source.id} className="flex items-center gap-2.5 rounded-[8px] border border-border bg-surface px-3 py-2">
                      <AgentBrandMark agent={source.agent} size={28} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium">{agentDisplayName(source.agent)}</div>
                        <Hint label={source.path} side="bottom">
                          <div className="truncate font-mono text-[11px] text-muted-foreground">{source.path}</div>
                        </Hint>
                      </div>
                      <Hint label={text("开关只控制是否参与局域网互备，不改动源目录", "Controls LAN backup only; source files stay untouched")}>
                        <span className="inline-flex">
                          <Switch
                            checked={source.enabled}
                            busy={pending}
                            onCheckedChange={(checked) => void toggleSource(source.id, checked, source.enabled)}
                            aria-label={`${agentDisplayName(source.agent)} ${text("互备开关", "backup switch")}`}
                          />
                        </span>
                      </Hint>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-3">
              <h3 className="text-[13px] font-medium">{text("最终归档路径", "Final archive path")}</h3>
              <div className="flex items-center gap-3 rounded-[8px] border border-border bg-surface-2 p-3">
                <Archive className="size-5 shrink-0 text-brand" strokeWidth={1.75} />
                <code className="min-w-0 flex-1 break-all text-[12px]">{currentDirectory}</code>
                <Hint label={text("选择目录；专属子目录会在确认后一次切换", "Pick a folder; the dedicated subfolder is applied only after confirmation")}>
                  <Button size="sm" onClick={() => void chooseDirectory()} disabled={dirBusy || !data.data}>
                    <FolderOpen className={dirBusy ? "animate-pulse" : undefined} strokeWidth={1.75} />
                    {text("选择目录…", "Change folder…")}
                  </Button>
                </Hint>
              </div>
              <div className="grid gap-2 sm:grid-cols-2" data-onboarding-archive-notes>
                <div className="flex min-h-[118px] flex-col rounded-[8px] border border-border bg-surface p-3 text-left">
                  <div className="flex items-start gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[7px] bg-brand-soft text-brand">
                      <Archive className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-foreground">
                        {text("归档目录存什么", "What the archive stores")}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {text("其他设备 → 本机归档", "Peer devices → local archive")}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
                    {text(
                      "其他设备发来的副本会整理保存在这里，本机原始会话不会被复制进归档目录。",
                      "Copies sent by other devices are organized here; local originals are not copied into the archive.",
                    )}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                    <span className="inline-flex items-center gap-1 rounded-[5px] bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      <code className="text-foreground">latest/</code>
                      {text("其他设备副本", "Peer copies")}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-[5px] bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      <code className="text-foreground">recovered/</code>
                      {text("迁移保留", "Migrated copies")}
                    </span>
                  </div>
                </div>
                <div className="flex min-h-[118px] flex-col rounded-[8px] border border-border bg-surface p-3 text-left">
                  <div className="flex items-start gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[7px] bg-success-soft text-success">
                      <ShieldCheck className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-foreground">
                        {text("绝不移动原目录", "Original folders stay untouched")}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {text("只读保护", "Read-only protection")}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
                    {text(
                      "本机 Agent 来源始终只读：不移动、不改写，也不会被并入归档副本。",
                      "Local agent sources always stay read-only: never moved, rewritten or folded into archive copies.",
                    )}
                  </p>
                  <div className="mt-auto inline-flex items-center gap-1.5 pt-2 text-[10.5px] font-medium text-success">
                    <Check className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                    {text("只读索引 · 原目录保持原位", "Read-only index · originals stay in place")}
                  </div>
                </div>
              </div>
              {pickedNormalized ? (
                <Alert variant="info">
                  <AlertDescription>
                    {text(
                      "为避免文件散落，程序已在所选目录下追加专属 SessionAtlasArchive 子目录。尚未应用，点击下一步确认。",
                      "A dedicated SessionAtlasArchive subfolder was appended so backups stay contained. Nothing changes until you confirm with Next.",
                    )}
                  </AlertDescription>
                </Alert>
              ) : null}
              {picked ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--text-small)] text-muted-foreground">
                    {text("确认前不会移动或覆盖现有归档。", "Nothing is moved until you confirm.")}
                  </span>
                  <Hint label={text("保留当前归档目录", "Keep the current archive folder")}>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setPicked("");
                        setPickedNormalized(false);
                      }}
                    >
                      {text("保留当前目录", "Keep current folder")}
                    </Button>
                  </Hint>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 3 ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
                <ShieldCheck className="size-7" strokeWidth={1.75} />
              </span>
              <strong className="text-[14px]">{text("本机来源始终只读", "Local sources always stay read-only")}</strong>
              <p className="max-w-sm text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                {text("归档目录只保存其他设备发来的副本；原始会话始终留在原处。", "The archive only stores copies sent by other devices; original sessions stay in place.")}
              </p>
            </div>
          ) : null}
        </DialogBody>

        <DialogFooter className="justify-between">
          <div>
            {step < 3 ? (
              <Hint label={text("跳过引导并保留当前设置", "Skip setup and keep current settings")}>
                <Button size="sm" variant="ghost" onClick={close} disabled={busy}>
                  {text("跳过引导", "Skip setup")}
                </Button>
              </Hint>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <Hint label={titles[step - 1]}>
                <Button size="sm" onClick={() => setStep((value) => value - 1)} disabled={busy}>
                  <ChevronLeft strokeWidth={1.75} />
                  {text("上一步", "Back")}
                </Button>
              </Hint>
            ) : null}
            <Hint label={step === 2 && picked ? text("确认并切换到最终路径", "Confirm and apply the final path") : titles[Math.min(step + 1, 3)]}>
              <Button size="sm" variant="default" onClick={() => void goNext()} disabled={busy}>
                {nextBusy || discoverBusy || dirBusy ? <RefreshCw className="animate-spin" strokeWidth={1.75} /> : null}
                {step === 3
                  ? text("进入 SessionAtlas", "Open SessionAtlas")
                  : step === 2 && picked
                    ? text("确认更换", "Confirm change")
                    : text("下一步", "Next")}
                {step < 3 && !nextBusy && !discoverBusy && !dirBusy ? <ChevronRight strokeWidth={1.75} /> : null}
              </Button>
            </Hint>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
