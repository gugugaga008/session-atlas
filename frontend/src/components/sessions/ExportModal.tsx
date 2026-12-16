import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  FileJson2,
  FolderOpen,
  Globe2,
  ListTree,
  ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import {
  chooseExportDirectory,
  defaultExportDir,
  exportSessions,
  openExportDir,
  type ExportSessionsRequestPayload,
  type SessionListRequestPayload,
} from "@/api";
import { t } from "@/i18n";
import {
  pushToast,
  readStoredJson,
  STORAGE_KEYS,
  writeStoredJson,
  type ExportPrefs,
} from "@/state";
import type { ExportSessionsResult, SessionKey } from "@/types";
import { cn } from "@/lib/utils";

export interface ExportScope {
  total: number;
  selectAllMatching: boolean;
  keys: SessionKey[];
  excludedKeys: SessionKey[];
  filter: SessionListRequestPayload | null;
  filterSummary: string;
  hasZstd: boolean;
}

type ExportFormat = ExportPrefs["format"];

const DEFAULT_PREFS: ExportPrefs = {
  format: "md",
  granularity: "full",
  decompressZstd: true,
  lastDir: "",
};

function readPrefs(): ExportPrefs {
  const stored = readStoredJson<Partial<ExportPrefs>>(STORAGE_KEYS.exportPrefs, {});
  const format: ExportFormat =
    stored.format === "jsonl" || stored.format === "html" || stored.format === "csv" || stored.format === "md"
      ? stored.format
      : DEFAULT_PREFS.format;
  return {
    format,
    granularity: stored.granularity === "compact" ? "compact" : "full",
    decompressZstd: stored.decompressZstd !== false,
    lastDir: typeof stored.lastDir === "string" ? stored.lastDir : "",
  };
}

const FORMATS: { id: ExportFormat; labelKey: string; icon: typeof FileJson2 }[] = [
  { id: "jsonl", labelKey: "exportFormatJsonl", icon: FileJson2 },
  { id: "md", labelKey: "exportFormatMd", icon: BookOpen },
  { id: "html", labelKey: "exportFormatHtml", icon: Globe2 },
  { id: "csv", labelKey: "exportFormatCsv", icon: ListTree },
];

export function ExportModal({
  open,
  onOpenChange,
  scope,
  onExported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: ExportScope | null;
  onExported?: (result: ExportSessionsResult) => void;
}) {
  const initial = useMemo(() => readPrefs(), [open]);
  const [format, setFormat] = useState<ExportFormat>(initial.format);
  const [granularity, setGranularity] = useState<"full" | "compact">(initial.granularity);
  const [decompressZstd, setDecompressZstd] = useState(initial.decompressZstd);
  const [outDir, setOutDir] = useState(initial.lastDir);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportSessionsResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const prefs = readPrefs();
    setFormat(prefs.format);
    setGranularity(prefs.granularity);
    setDecompressZstd(prefs.decompressZstd);
    setOutDir(prefs.lastDir);
    setResult(null);
    setError(null);
    setBusy(false);
    if (!prefs.lastDir) {
      void defaultExportDir().then((dir) => {
        if (!dir) return;
        setOutDir((current) => {
          if (current) return current;
          writeStoredJson(STORAGE_KEYS.exportPrefs, { ...prefs, lastDir: dir } satisfies ExportPrefs);
          return dir;
        });
      });
    }
  }, [open]);

  function persist(next: Partial<ExportPrefs> = {}): void {
    writeStoredJson(STORAGE_KEYS.exportPrefs, {
      format,
      granularity,
      decompressZstd,
      lastDir: outDir,
      ...next,
    } satisfies ExportPrefs);
  }

  async function pickDirectory(): Promise<void> {
    if (busy) return;
    const picked = await chooseExportDirectory(outDir);
    if (!picked) return;
    setOutDir(picked);
    persist({ lastDir: picked });
  }

  async function startExport(): Promise<void> {
    if (!scope || busy) return;
    if (!outDir.trim()) {
      pushToast(t("exportNeedDir"), "warning");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    const payload: ExportSessionsRequestPayload = {
      select_all_matching: scope.selectAllMatching,
      keys: scope.selectAllMatching ? [] : scope.keys,
      filter: scope.selectAllMatching ? scope.filter : null,
      excluded_keys: scope.selectAllMatching ? scope.excludedKeys : [],
      format,
      granularity,
      decompress_zstd: decompressZstd,
      out_dir: outDir.trim(),
      filter_summary: scope.filterSummary,
    };
    const exported = await exportSessions(payload);
    setBusy(false);
    if (!exported) {
      setError(t("exportFailureHint"));
      return;
    }
    setOutDir(exported.out_dir);
    persist({ lastDir: exported.out_dir });
    setResult(exported);
    onExported?.(exported);
    pushToast(t("exportDoneSummary", { n: exported.count }), exported.failures.length ? "warning" : "success");
  }

  if (!scope) return null;
  const showGranularity = format === "md" || format === "html";
  const showZstd = format === "jsonl" && scope.hasZstd;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent
        size="lg"
        closeLabel={t("exportClose")}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("exportTitle")}</DialogTitle>
          <DialogDescription>{t("exportSubtitle", { n: scope.total })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Alert>
            <AlertDescription>
              {scope.filterSummary ? t("exportFilterSummary", { summary: scope.filterSummary }) : t("exportNoSummary")}
            </AlertDescription>
          </Alert>

          <section className="space-y-1.5">
            <div className="text-[length:var(--text-small)] font-medium">{t("exportFormatLabel")}</div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {FORMATS.map(({ id, labelKey, icon: Icon }) => (
                <Hint key={id} label={t(labelKey)}>
                  <Button
                    variant={format === id ? "brand" : "outline"}
                    size="sm"
                    disabled={busy}
                    aria-pressed={format === id}
                    onClick={() => {
                      setFormat(id);
                      persist({ format: id });
                    }}
                    className="justify-start"
                  >
                    <Icon strokeWidth={1.75} />
                    <span>{t(labelKey)}</span>
                  </Button>
                </Hint>
              ))}
            </div>
          </section>

          {showGranularity ? (
            <section className="space-y-1.5">
              <div className="text-[length:var(--text-small)] font-medium">{t("exportGranularityLabel")}</div>
              <div className="inline-flex rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
                {(["full", "compact"] as const).map((option) => (
                  <Hint
                    key={option}
                    label={t(option === "full" ? "exportGranularityFull" : "exportGranularityCompact")}
                  >
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={granularity === option}
                      onClick={() => {
                        setGranularity(option);
                        persist({ granularity: option });
                      }}
                      className={cn(
                        "h-[22px] rounded-[4px] px-2.5 text-[11.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        granularity === option
                          ? "bg-surface text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t(option === "full" ? "exportGranularityFull" : "exportGranularityCompact")}
                    </button>
                  </Hint>
                ))}
              </div>
            </section>
          ) : null}

          {showZstd ? (
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface-2 px-3 py-2">
              <div>
                <div className="text-[length:var(--text-small)] font-medium">{t("exportZstdLabel")}</div>
                <div className="text-[11px] text-muted-foreground">{t("exportZstdOption")}</div>
              </div>
              <Hint label={t("exportZstdLabel")}>
                <Switch
                  checked={decompressZstd}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setDecompressZstd(checked);
                    persist({ decompressZstd: checked });
                  }}
                />
              </Hint>
            </div>
          ) : null}

          <section className="space-y-1.5">
            <div className="text-[length:var(--text-small)] font-medium">{t("exportDirLabel")}</div>
            <div className="flex gap-1.5">
              <Hint label={t("exportDirHint")}>
                <Input
                  readOnly
                  value={outDir}
                  placeholder={t("exportDirLoadFailed")}
                  aria-label={t("exportDirLabel")}
                  className="font-mono text-[11.5px]"
                />
              </Hint>
              <Hint label={t("exportChooseDir")}>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void pickDirectory()}>
                  <FolderOpen strokeWidth={1.75} />
                  <span>{t("exportChooseDir")}</span>
                </Button>
              </Hint>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{t("exportDirHint")}</p>
          </section>

          {busy ? (
            <Alert variant="info">
              <Spinner label={t("exportProgress", { n: scope.total })} />
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {result ? (
            <Alert variant={result.failures.length ? "warning" : "success"}>
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-medium">{t("exportDoneTitle")}</div>
                <div>{t("exportDoneSummary", { n: result.count })}</div>
                {result.failures.length ? (
                  <>
                    <div>{t("exportFailureSummary", { n: result.failures.length })}</div>
                    <ul className="max-h-28 space-y-0.5 overflow-y-auto font-mono text-[10.5px]">
                      {result.failures.slice(0, 8).map((failure) => (
                        <li key={`${failure.src}-${failure.error}`} className="break-all">
                          {failure.src}: {failure.error}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <div className="flex items-start gap-1.5 text-[11px]">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="break-all">{t("exportManifestHint", { path: result.manifest_path })}</span>
                </div>
              </div>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          {result ? (
            <>
              <Hint label={t("exportOpenDir")}>
                <Button variant="brand" size="sm" onClick={() => void openExportDir(result.out_dir)}>
                  <FolderOpen strokeWidth={1.75} />
                  <span>{t("exportOpenDir")}</span>
                </Button>
              </Hint>
              <Hint label={t("exportClose")}>
                <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                  {t("exportClose")}
                </Button>
              </Hint>
            </>
          ) : (
            <>
              <Hint label={t("exportCancel")}>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
                  {t("exportCancel")}
                </Button>
              </Hint>
              <Hint label={t("exportStart")}>
                <Button variant="brand" size="sm" disabled={busy || !outDir.trim()} onClick={() => void startExport()}>
                  {busy ? <Spinner /> : null}
                  <span>{t("exportStart")}</span>
                </Button>
              </Hint>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
