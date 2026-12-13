// Export confirmation dialog shared by the toolbar, row actions and the
// standalone preview window. One clear entry: no dropdown quick-range export.
import { attachTooltip, button, el, icon, setButtonBusy } from "../../dom";
import { t } from "../../i18n";
import {
  STORAGE_KEYS,
  readStoredJson,
  pushToast,
  writeStoredJson,
  type ExportPrefs,
} from "../../state";
import type { ExportSessionsResult, SessionKey } from "../../types";
import {
  chooseExportDirectory,
  defaultExportDir,
  exportSessions,
  openExportDir,
  type ExportSessionsRequestPayload,
  type SessionListRequestPayload,
} from "../../api";

export interface ExportScope {
  total: number;
  selectAllMatching: boolean;
  keys: SessionKey[];
  excludedKeys: SessionKey[];
  filter: SessionListRequestPayload | null;
  filterSummary: string;
  /** Whether the selection may contain DSH .jsonl.zstd sessions. */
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

function formatOption(format: ExportFormat): { labelKey: string } {
  switch (format) {
    case "jsonl":
      return { labelKey: "exportFormatJsonl" };
    case "html":
      return { labelKey: "exportFormatHtml" };
    case "csv":
      return { labelKey: "exportFormatCsv" };
    default:
      return { labelKey: "exportFormatMd" };
  }
}

export function openExportModal(scope: ExportScope): void {
  if (scope.total <= 0) {
    pushToast(t("exportNoSelection"), "warning");
    return;
  }
  const prefs = readPrefs();
  let format: ExportFormat = prefs.format;
  let granularity: "full" | "compact" = prefs.granularity;
  let decompressZstd = prefs.decompressZstd;
  let outDir = prefs.lastDir;
  let busy = false;

  const backdrop = el("div", "modal-backdrop export-backdrop");
  const card = el("div", "modal-card export-modal-card");
  const body = el("div", "modal-body export-body");

  const header = el("div", "export-header");
  const heading = el("div", "");
  heading.append(
    el("div", "modal-title", t("exportTitle")),
    el("div", "export-subtitle", t("exportSubtitle", { n: scope.total })),
  );
  const closeBtn = el("button", "icon-btn export-close");
  closeBtn.type = "button";
  closeBtn.append(icon("x", 14));
  attachTooltip(closeBtn, () => t("exportClose"));
  closeBtn.addEventListener("click", () => close());
  header.append(heading, closeBtn);
  body.append(header);

  body.append(
    el(
      "div",
      "export-summary",
      scope.filterSummary ? t("exportFilterSummary", { summary: scope.filterSummary }) : t("exportNoSummary"),
    ),
  );

  const formatSection = el("div", "export-section");
  formatSection.append(el("div", "export-label", t("exportFormatLabel")));
  const formatRow = el("div", "export-format-row");
  const formatButtons = new Map<ExportFormat, HTMLButtonElement>();
  for (const option of ["jsonl", "md", "html", "csv"] as ExportFormat[]) {
    const btn = el("button", "export-format-btn");
    btn.type = "button";
    btn.append(icon(option === "csv" ? "list" : option === "html" ? "globe" : option === "md" ? "book" : "file", 13));
    btn.append(el("span", "", t(formatOption(option).labelKey)));
    btn.addEventListener("click", () => {
      if (busy) return;
      format = option;
      syncVisibility();
      syncFormatButtons();
      savePrefs();
    });
    formatButtons.set(option, btn);
    formatRow.append(btn);
  }
  formatSection.append(formatRow);
  body.append(formatSection);

  const granularitySection = el("div", "export-section");
  granularitySection.append(el("div", "export-label", t("exportGranularityLabel")));
  const granularityRow = el("div", "export-radio-row");
  const granButtons: HTMLButtonElement[] = [];
  for (const option of ["full", "compact"] as const) {
    const btn = el("button", `export-radio${granularity === option ? " is-active" : ""}`);
    btn.type = "button";
    const dot = el("span", "radio-dot");
    btn.append(dot, el("span", "", t(option === "full" ? "exportGranularityFull" : "exportGranularityCompact")));
    btn.addEventListener("click", () => {
      if (busy) return;
      granularity = option;
      syncGranularity();
      savePrefs();
    });
    granButtons.push(btn);
    granularityRow.append(btn);
  }
  granularitySection.append(granularityRow);
  body.append(granularitySection);

  const zstdSection = el("div", "export-section");
  zstdSection.append(el("div", "export-label", t("exportZstdLabel")));
  const zstdRow = el("label", "export-check-row");
  const zstdInput = el("input");
  zstdInput.type = "checkbox";
  zstdInput.checked = decompressZstd;
  zstdInput.addEventListener("change", () => {
    decompressZstd = zstdInput.checked;
    savePrefs();
  });
  zstdRow.append(zstdInput, el("span", "", t("exportZstdOption")));
  zstdSection.append(zstdRow);
  body.append(zstdSection);

  const dirSection = el("div", "export-section");
  dirSection.append(el("div", "export-label", t("exportDirLabel")));
  const dirRow = el("div", "export-dir-row");
  const dirInput = el("input", "input export-dir-input");
  dirInput.type = "text";
  dirInput.readOnly = true;
  dirInput.value = outDir;
  dirInput.placeholder = t("exportDirLoadFailed");
  const chooseBtn = button(t("exportChooseDir"), async () => {
    if (busy) return;
    const picked = await chooseExportDirectory(outDir);
    if (!picked) return;
    outDir = picked;
    dirInput.value = picked;
    savePrefs();
  }, { small: true, id: "export-choose-dir" });
  dirRow.append(dirInput, chooseBtn);
  dirSection.append(dirRow, el("div", "export-hint", t("exportDirHint")));
  body.append(dirSection);

  const status = el("div", "export-status");
  status.hidden = true;
  body.append(status);

  card.append(body);

  const actions = el("div", "modal-actions export-actions");
  const cancelBtn = button(t("exportCancel"), () => {
    if (busy) return;
    close();
  }, { small: true, ghost: true });
  const startBtn = button(t("exportStart"), () => void startExport(), {
    small: true,
    primary: true,
    id: "export-start",
  });
  actions.append(cancelBtn, startBtn);
  card.append(actions);
  backdrop.append(card);

  const onEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !busy) close();
  };
  function close(): void {
    backdrop.remove();
    document.removeEventListener("keydown", onEscape, true);
  }
  const onBackdrop = (event: MouseEvent): void => {
    if (event.target === backdrop && !busy) close();
  };
  backdrop.addEventListener("click", onBackdrop);
  document.addEventListener("keydown", onEscape, true);

  document.getElementById("modal-root")?.append(backdrop);

  function savePrefs(): void {
    writeStoredJson(STORAGE_KEYS.exportPrefs, {
      format,
      granularity,
      decompressZstd,
      lastDir: outDir,
    } satisfies ExportPrefs);
  }

  function syncFormatButtons(): void {
    for (const [option, btn] of formatButtons) btn.classList.toggle("is-active", option === format);
  }

  function syncGranularity(): void {
    for (let i = 0; i < granButtons.length; i++) {
      granButtons[i].classList.toggle("is-active", (i === 0 ? "full" : "compact") === granularity);
    }
  }

  function syncVisibility(): void {
    granularitySection.hidden = !(format === "md" || format === "html");
    zstdSection.hidden = !(format === "jsonl" && scope.hasZstd);
  }

  syncFormatButtons();
  syncGranularity();
  syncVisibility();

  if (!outDir) {
    void defaultExportDir().then((dir) => {
      if (dir && !outDir) {
        outDir = dir;
        dirInput.value = dir;
        savePrefs();
      }
    });
  }

  function requestPayload(): ExportSessionsRequestPayload {
    return {
      select_all_matching: scope.selectAllMatching,
      keys: scope.selectAllMatching ? [] : scope.keys,
      filter: scope.selectAllMatching ? scope.filter : null,
      excluded_keys: scope.selectAllMatching ? scope.excludedKeys : [],
      format,
      granularity,
      decompress_zstd: decompressZstd,
      out_dir: outDir,
      filter_summary: scope.filterSummary,
    };
  }

  async function startExport(): Promise<void> {
    if (busy) return;
    if (!outDir.trim()) {
      pushToast(t("exportNeedDir"), "warning");
      return;
    }
    busy = true;
    status.hidden = false;
    status.replaceChildren(el("div", "export-progress", t("exportProgress", { n: scope.total })));
    setButtonBusy(startBtn, true);
    cancelBtn.disabled = true;
    const exported = await exportSessions(requestPayload());
    busy = false;
    setButtonBusy(startBtn, false);
    cancelBtn.disabled = false;
    if (!exported) {
      status.replaceChildren(el("div", "export-error", t("exportFailureHint")));
      return;
    }
    outDir = exported.out_dir;
    dirInput.value = outDir;
    savePrefs();
    renderResult(exported);
  }

  function renderResult(exported: ExportSessionsResult): void {
    status.replaceChildren();
    const summary = el("div", "export-result-title");
    summary.append(icon("check", 14), el("span", "", t("exportDoneTitle")));
    status.append(summary);
    status.append(el("div", "export-result-line", t("exportDoneSummary", { n: exported.count })));
    if (exported.failures.length) {
      status.append(el("div", "export-result-line is-warn", t("exportFailureSummary", { n: exported.failures.length })));
      const list = el("ul", "export-failure-list");
      for (const failure of exported.failures.slice(0, 8)) {
        list.append(el("li", "", `${failure.src}: ${failure.error}`));
      }
      status.append(list);
    }
    const manifest = el("div", "export-manifest");
    manifest.append(icon("shield", 11), el("span", "", t("exportManifestHint", { path: exported.manifest_path })));
    status.append(manifest);

    actions.replaceChildren(
      button(t("exportOpenDir"), () => void openExportDir(exported.out_dir), { small: true, primary: true }),
      button(t("exportClose"), () => close(), { small: true, ghost: true }),
    );
  }
}
