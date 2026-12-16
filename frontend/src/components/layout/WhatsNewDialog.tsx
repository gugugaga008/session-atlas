import { useMemo, useState } from "react";
import {
  Archive,
  Check,
  ExternalLink,
  FolderOpen,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { AgentBrandMark, BrandLogo, OfflineSvg } from "@/components/brand";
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
import { Hint } from "@/components/ui/tooltip";
import { providerMarks } from "@/agents";
import { changesSince, compareVersions, type Feature } from "@/changelog";
import { openUrl } from "@/api";
import { inDesktop } from "@/api";
import { language, t } from "@/i18n";
import { APP_VERSION } from "@/version";
import { useAppState } from "@/lib/store";

export const LAST_SEEN_VERSION_KEY = "sessionatlas.lastSeenVersion";

function rememberSeen(): void {
  try {
    const stored = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (stored) {
      try {
        if (compareVersions(stored, APP_VERSION) > 0) return;
      } catch {
        // Ignore a malformed legacy value and record the current version.
      }
    }
    localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_VERSION);
  } catch {
    // Local storage is optional; the dialog still works.
  }
}

function FeatureArt({ kind }: { kind: Feature["preview"] }) {
  if (kind === "scan") {
    return (
      <div className="flex flex-col gap-1.5 rounded-[8px] border border-border bg-surface-2 p-2.5" aria-hidden="true">
        {[
          ["claude", "Claude Code"],
          ["codex", "Codex"],
          ["pi", "Pi"],
        ].map(([agent, name]) => (
          <div key={agent} className="flex items-center gap-2 rounded-[6px] border border-border bg-surface px-2 py-1.5">
            <AgentBrandMark agent={agent} size={20} />
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{name}</span>
            <span className="h-1.5 w-12 rounded-full bg-surface-3">
              <span className="block h-full w-3/4 rounded-full bg-brand" />
            </span>
            <Check className="size-3.5 text-success" strokeWidth={1.75} />
          </div>
        ))}
      </div>
    );
  }
  if (kind === "brands") {
    return (
      <div className="grid grid-cols-5 gap-1.5 rounded-[8px] border border-border bg-surface-2 p-2.5" aria-hidden="true">
        {providerMarks.slice(0, 5).map((mark) => (
          <span key={mark.id} className="flex aspect-square items-center justify-center rounded-[7px] border border-border bg-surface p-2">
            <OfflineSvg raw={mark.raw} size={22} />
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-4 gap-1.5 rounded-[8px] border border-border bg-surface-2 p-2.5" aria-hidden="true">
      {[Sun, FolderOpen, Archive, Check].map((Icon, index) => (
        <span key={index} className="flex aspect-square items-center justify-center rounded-[7px] border border-border bg-surface text-muted-foreground">
          <Icon className="size-[18px]" strokeWidth={1.75} />
        </span>
      ))}
    </div>
  );
}

export function WhatsNewDialog({
  open,
  previous,
  onClose,
}: {
  open: boolean;
  previous: string | null;
  onClose: () => void;
}) {
  useAppState();
  const [showNotes, setShowNotes] = useState(false);
  const lang = language();
  const history = useMemo(() => changesSince(previous, APP_VERSION), [previous]);
  const currentFeatures = history[0]?.features ?? [];
  const releaseUrl = `https://github.com/gugugaga008/session-atlas/releases/tag/v${APP_VERSION}`;

  function close() {
    rememberSeen();
    setShowNotes(false);
    onClose();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent size="lg" showClose={false} className="max-w-4xl">
        <DialogHeader className="flex-row items-start gap-3 pr-12">
          <BrandLogo size={44} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <DialogTitle>{t("updatedTo", { version: APP_VERSION })}</DialogTitle>
            <DialogDescription>
              {previous ? t("sinceVersion", { version: previous.replace(/^v/, "") }) : t("whatsNew")}
            </DialogDescription>
          </div>
          <Hint label={t("gotIt")}>
            <button
              type="button"
              onClick={close}
              aria-label={t("gotIt")}
              className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </Hint>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-2.5 md:grid-cols-3">
            {currentFeatures.map((feature, index) => {
              const [name, description] = feature[lang];
              return (
                <article key={index} className="news-card rounded-[10px] border border-border bg-surface p-3">
                  <FeatureArt kind={feature.preview} />
                  <h3 className="mt-3 text-[13px] font-semibold tracking-tight">{name}</h3>
                  <p className="mt-1 text-[length:var(--text-small)] leading-relaxed text-muted-foreground">{description}</p>
                </article>
              );
            })}
          </div>
          <div className="rounded-[8px] border border-border bg-surface-2">
            <Hint label={t("fullNotes")}>
              <button
                type="button"
                onClick={() => setShowNotes((value) => !value)}
                className="flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-left text-[length:var(--text-small)] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={showNotes}
              >
                <span>{t("fullNotes")}</span>
                <span className="text-muted-foreground">{showNotes ? "−" : "+"}</span>
              </button>
            </Hint>
            {showNotes ? (
              <div className="space-y-3 border-t border-border px-3 py-3">
                {history.map((release) => (
                  <section key={release.version}>
                    <div className="mb-1 text-[11px] font-semibold text-brand">v{release.version}</div>
                    <ul className="space-y-1 text-[length:var(--text-small)] text-muted-foreground">
                      {release.features.map((feature, index) => (
                        <li key={index}>• {feature[lang][1]}</li>
                      ))}
                      {release.details.map((detail, index) => (
                        <li key={`detail-${index}`}>• {detail[lang]}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2 rounded-[8px] border border-border bg-surface-2 px-3 py-2 text-[length:var(--text-small)] text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-success" strokeWidth={1.75} />
            <span>{lang === "zh" ? "全部更新素材均随桌面应用离线打包。" : "Every illustration in these notes is bundled offline with the desktop app."}</span>
          </div>
        </DialogBody>
        <DialogFooter>
          <Hint label={language() === "zh" ? "在浏览器中打开 GitHub Release 页面" : "Open the GitHub Release page in your browser"}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (inDesktop()) void openUrl(releaseUrl);
                else window.open(releaseUrl, "_blank", "noopener,noreferrer");
              }}
            >
              <ExternalLink strokeWidth={1.75} />
              GitHub Release
            </Button>
          </Hint>
          <Hint label={language() === "zh" ? "关闭并记录已读版本" : "Close and remember this version"}>
            <Button variant="default" size="sm" onClick={close}>
              <Check strokeWidth={1.75} />
              {t("gotIt")}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
