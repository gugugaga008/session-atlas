import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  CircleAlert,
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
import {
  chooseExportDirectory,
  defaultExportDir,
  exportSessions,
  openExportDir,
  type ExportSessionsRequestPayload,
  type SessionListRequestPayload,
} from "@/api";
import { language, t } from "@/i18n";
import { describeSessionScope, type SessionScope } from "@/lib/sessionFilters";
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
  selection?: SessionScope;
  hasZstd: boolean;
}

// The desktop export API limits explicit keys and exclusions, not filtered matches.
export const MAX_EXPORT_KEYS = 5000;

function exportSummary(result: ExportSessionsResult, requested: number): string {
  if (result.format === "csv") {
    if (language() === "zh") return `已生成 ${result.count} 个 CSV 文件`;
    return result.count === 1 ? "Created 1 CSV file" : `Created ${result.count} CSV files`;
  }
  if (result.count !== requested) {
    return language() === "zh"
      ? `计划导出 ${requested} 条会话，实际导出 ${result.count} 条`
      : `Requested ${requested} sessions, exported ${result.count}`;
  }
  return t("exportDoneSummary", { n: result.count });
}

function exportWarning(result: ExportSessionsResult, requested: number): boolean {
  return result.failures.length > 0 || result.count !== (result.format === "csv" ? 1 : requested);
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
  const effectiveCount = scope?.selectAllMatching ? scope.total : scope?.keys.length ?? 0;
  const keyCount = scope?.selectAllMatching ? scope.excludedKeys.length : effectiveCount;
  const overLimit = keyCount > MAX_EXPORT_KEYS;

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
    if (!scope || busy || overLimit || !effectiveCount) return;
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
    pushToast(exportSummary(exported, effectiveCount), exportWarning(exported, effectiveCount) ? "warning" : "success");
  }

  if (!scope) return null;
  const showGranularity = format === "md" || format === "html";
  const showZstd = format === "jsonl" && scope.hasZstd;
  const singularEnglish = language() !== "zh" && effectiveCount === 1;
  const warning = result && exportWarning(result, effectiveCount);
  const ResultIcon = warning ? CircleAlert : CheckCircle2;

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
          <DialogDescription>
            {singularEnglish ? "Export 1 session" : t("exportSubtitle", { n: effectiveCount })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {scope.selection || scope.filterSummary ? (
            <Alert>
              <AlertDescription>
                {scope.selection ? <div className="font-medium">{describeSessionScope(scope.selection)}</div> : null}
                {scope.filterSummary ? t("exportFilterSummary", { summary: scope.filterSummary }) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {overLimit ? (
            <Alert variant="warning">
              <CircleAlert className="size-4 shrink-0" />
              <AlertDescription>
                {language() === "zh"
                  ? `本次需逐条指定或排除 ${keyCount} 条会话，单次上限为 ${MAX_EXPORT_KEYS} 条。请缩小筛选范围。`
                  : `This export lists ${keyCount} sessions individually. The limit is ${MAX_EXPORT_KEYS} selected or excluded sessions. Narrow the filter.`}
              </AlertDescription>
            </Alert>
          ) : null}

          <section className="space-y-1.5">
            <div className="text-[length:var(--text-small)] font-medium">{t("exportFormatLabel")}</div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {FORMATS.map(({ id, labelKey, icon: Icon }) => (
                <Button
                  key={id}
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
              ))}
            </div>
          </section>

          {showGranularity ? (
            <section className="space-y-1.5">
              <div className="text-[length:var(--text-small)] font-medium">{t("exportGranularityLabel")}</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(["full", "compact"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    disabled={busy}
                    aria-pressed={granularity === option}
                    onClick={() => {
                      setGranularity(option);
                      persist({ granularity: option });
                    }}
                    className={cn(
                      "h-auto min-h-11 rounded-[var(--radius)] border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                      granularity === option
                        ? "border-brand bg-brand-soft/45 text-foreground"
                        : "border-border bg-surface-2/60 text-muted-foreground hover:border-border-strong hover:text-foreground",
                    )}
                  >
                    <span className="block text-[12px] font-medium text-foreground">
                      {t(option === "full" ? "exportGranularityFullTitle" : "exportGranularityCompactTitle")}
                    </span>
                    <span className="mt-0.5 block whitespace-normal break-words text-[11px] leading-relaxed text-muted-foreground">
                      {t(option === "full" ? "exportGranularityFullDetail" : "exportGranularityCompactDetail")}
                    </span>
                  </button>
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
              <Switch
                checked={decompressZstd}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setDecompressZstd(checked);
                  persist({ decompressZstd: checked });
                }}
              />
            </div>
          ) : null}

          <section className="space-y-1.5">
            <div className="text-[length:var(--text-small)] font-medium">{t("exportDirLabel")}</div>
            <div className="flex gap-1.5">
              <Input
                readOnly
                value={outDir}
                placeholder={t("exportDirLoadFailed")}
                aria-label={t("exportDirLabel")}
                className="font-mono text-[11.5px]"
              />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void pickDirectory()}>
                <FolderOpen strokeWidth={1.75} />
                <span>{t("exportChooseDir")}</span>
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{t("exportDirHint")}</p>
          </section>

          {busy ? (
            <Alert variant="info">
              <Spinner label={singularEnglish ? "Exporting 1 session…" : t("exportProgress", { n: effectiveCount })} />
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {result ? (
            <Alert variant={warning ? "warning" : "success"}>
              <ResultIcon className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-medium">{t("exportDoneTitle")}</div>
                <div>{exportSummary(result, effectiveCount)}</div>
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
              <Button variant="brand" size="sm" onClick={() => void openExportDir(result.out_dir)}>
                <FolderOpen strokeWidth={1.75} />
                <span>{t("exportOpenDir")}</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                {t("exportClose")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
                {t("exportCancel")}
              </Button>
              <Button
                variant="brand"
                size="sm"
                disabled={busy || overLimit || !effectiveCount || !outDir.trim()}
                onClick={() => void startExport()}
              >
                {busy ? <Spinner /> : null}
                <span>{t("exportStart")}</span>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
