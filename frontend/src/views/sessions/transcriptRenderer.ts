// Read-only transcript rendering kernel shared by the slide-over preview
// drawer and the standalone preview window. Pure DOM construction only
// (textContent / createElement): zero innerHTML anywhere, zero network calls.
import {
  attachTooltip,
  badge,
  copyText,
  el,
  emptyState,
  formatBytes,
  formatDateTime,
  icon,
  numberFormat,
  skeleton,
} from "../../dom";
import { agentBrandIcon, agentDisplayName } from "../../agents";
import { language, t } from "../../i18n";
import { pushToast, state } from "../../state";
import type {
  FileTouchedItem,
  PreviewTool,
  PreviewTurn,
  PromptTOCItem,
  SessionPreview,
} from "../../types";
import {
  codeCopyButton,
  codeFoldButton,
  foldedCodeLines,
  renderFoldableCode,
  renderMarkdown,
  summarizeMarkdownImages,
} from "../../markdown";

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

function charCountLabel(text: string): string {
  const count = Array.from(text).length;
  if (count >= 10000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

function formatTurnTime(raw?: string): string {
  if (!raw) return "";
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw.length > 32 ? raw.slice(0, 32) : raw;
  return formatDateTime(parsed);
}

function prettyOrRaw(value?: string): Record<string, unknown> | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => stringValue(item)).filter(Boolean).join(" ");
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

type ToolArgs = Record<string, unknown>;

function toolArgs(source?: string): ToolArgs | null {
  const input = prettyOrRaw(source);
  if (!input) return null;
  const nested = input.arguments ?? input.args ?? input.input;
  if (typeof nested === "string") return prettyOrRaw(nested) ?? input;
  return nested && typeof nested === "object" && !Array.isArray(nested) ? nested as ToolArgs : input;
}

function toolPath(input: ToolArgs): string {
  return stringValue(input.file_path ?? input.filePath ?? input.path ?? input.Path ?? input.target_file ??
    input.TargetFile ?? input.AbsolutePath ?? input.file ?? input.filename ?? input.DirectoryPath ?? input.SearchPath).trim();
}

function toolHeadline(input: ToolArgs | null): string {
  if (!input) return "";
  const command = stringValue(input.command ?? input.cmd ?? input.CommandLine ?? input.command_line ?? input.script).trim();
  if (command) return command;
  const query = stringValue(input.pattern ?? input.Pattern ?? input.query ?? input.Query ?? input.url ?? input.Url ?? input.URL).trim();
  const path = toolPath(input);
  if (query) return [query, path].filter(Boolean).join(" · ");
  const start = input.start_line ?? input.startLine ?? input.StartLine ?? input.line ?? input.offset;
  const end = input.end_line ?? input.endLine ?? input.EndLine ??
    (typeof start === "number" && typeof input.limit === "number" && input.limit > 0 ? start + input.limit - 1 : undefined);
  const range = start == null ? "" : "L" + start + (end == null ? "" : "–" + end);
  return [path, range].filter(Boolean).join(":");
}

function toolSummary(tool: PreviewTool): string {
  const input = toolArgs(tool.input);
  let summary = tool.input?.trim() ?? "";
  if (input) {
    summary = toolHeadline(input) || stringValue(input.description ?? input.prompt ?? input.message ?? input.input);
    if (!summary) {
      const field = Object.entries(input).find(([key, value]) =>
        !["name", "tool_name", "tool", "id"].includes(key) && value != null && stringValue(value).trim());
      if (field) summary = field[0] + "=" + stringValue(field[1]);
    }
  }
  if (/patch/i.test(tool.name)) {
    const file = /^(?:\*\*\* (?:Update|Add|Delete) File: |\+\+\+ (?:b\/)?)(.+)$/m.exec(summary);
    if (file) summary = file[1];
  }
  if (/^(?:\[\s*\]|null|"")$/.test(summary)) summary = "";
  if (!summary && tool.name === "tool") {
    summary = tool.output?.trim().split("\n", 1)[0] ?? "";
  }
  summary = summary.trim().replace(/\s+/g, " ");
  return summary.length > 120 ? summary.slice(0, 120) + "…" : summary;
}

function isTerminal(tool: PreviewTool): boolean {
  return /^(bash|shell|terminal|exec)$/i.test(tool.category ?? "") ||
    /(?:bash|shell|terminal|exec_command|run_command|command_status|^exec$)/i.test(tool.name) ||
    (tool.name === "tool" && /^Command (?:output:|Working Directory:|exited with code)/i.test(tool.output ?? ""));
}

function displayToolName(tool: PreviewTool): string {
  if (tool.name && tool.name !== "tool") return tool.name;
  const envelope = prettyOrRaw(tool.input);
  const name = envelope?.tool_name ?? envelope?.tool ?? envelope?.name;
  if (typeof name === "string" && name.trim()) return name.trim();
  if (isTerminal(tool)) return language() === "zh" ? "终端" : "Terminal";
  return t("previewToolOutput");
}

function toolCategoryIcon(category: string): Parameters<typeof icon>[0] {
  switch (category) {
    case "read":
      return "file";
    case "write":
    case "edit":
      return "archive";
    case "bash":
      return "wrench";
    case "search":
      return "search";
    default:
      return "bot";
  }
}

function toolStatus(tool: PreviewTool): { text: string; cls: string } {
  const exit = isTerminal(tool) && tool.output?.match(/(?:^|\n)(?:(?:Command|Process) exited with code|Exit code:?)\s+(-?\d+)\s*$/i);
  if (exit) {
    const text = (language() === "zh" ? "退出码 " : "Exit ") + exit[1];
    return { text, cls: tool.is_error || Number(exit[1]) !== 0 ? "is-error" : "is-ok" };
  }
  if (tool.is_error) return { text: t("previewToolError"), cls: "is-error" };
  if (tool.has_output === false && !tool.output) return { text: t("previewToolNoOutput"), cls: "is-pending" };
  return { text: t("previewToolSuccess"), cls: "is-ok" };
}

/* ------------------------------------------------------------------ */
/* Diff detection and comparison                                      */
/* ------------------------------------------------------------------ */

interface DiffSpec {
  path?: string;
  oldText?: string;
  newText?: string;
  patchText?: string;
  hasBothSides?: boolean;
}

function extractDiffSpec(
  tool: PreviewTool,
  source: string,
  input: Record<string, unknown> | null,
  output: boolean,
): DiffSpec | null {
  const cat = (tool.category ?? "").toLowerCase();
  const name = tool.name.toLowerCase();
  const isEditLike =
    cat === "edit" || cat === "patch" ||
    cat === "write" ||
    name.includes("edit") ||
    name.includes("replace") ||
    name.includes("patch") ||
    name.includes("write");
  if (!isEditLike) return null;

  if (!input) {
    if (/^(?:@@|\+\+\+ |\*\*\* (?:Update|Add|Delete) File:|diff --git )/m.test(source) || /^-[^\n]*\n\+/m.test(source)) {
      return { patchText: source };
    }
    return null;
  }

  const path = toolPath(input);
  const patchText = input.patch ?? input.diff ?? input.unified_diff ?? input.patchText;
  if (typeof patchText === "string" && patchText.trim()) return { path, patchText };

  const oldRaw =
    input.old_string ?? input.oldString ?? input.oldText ?? input.old_text ?? input.old ?? input.TargetContent ?? input.search;
  const newRaw =
    input.new_string ?? input.newString ?? input.newText ?? input.new_text ?? input.new ?? input.ReplacementContent ?? input.replace;
  if (typeof oldRaw === "string" || typeof newRaw === "string") {
    return {
      path,
      hasBothSides: typeof oldRaw === "string" && typeof newRaw === "string",
      oldText: typeof oldRaw === "string" ? oldRaw : "",
      newText: typeof newRaw === "string" ? newRaw : "",
    };
  }

  // Write tool with full file content
  const contentRaw = input.content ?? input.Content ?? input.text;
  if (!output && typeof contentRaw === "string" && contentRaw.trim() && (cat === "write" || name.includes("write"))) {
    return { path, oldText: "", newText: contentRaw };
  }
  return null;
}

interface DiffLine {
  kind: "ctx" | "add" | "del" | "hunk";
  text: string;
}

const diffLimit = 400;

/** Reserve one extra line to detect truncated comparisons without constructing the full diff. */
function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const maxLines = diffLimit + 1;
  const a = oldText ? oldText.split(/\r?\n/, maxLines) : [];
  const b = newText ? newText.split(/\r?\n/, maxLines) : [];
  if (a.length === 0) {
    return b.map((line) => ({ kind: "add", text: line }));
  }
  if (b.length === 0) {
    return a.map((line) => ({ kind: "del", text: line }));
  }
  return compareSequence(a, b, maxLines);
}

/** Both callers bound the input product before allocating the LCS table. */
function compareSequence(a: string[], b: string[], maxLines: number): DiffLine[] {
  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n && out.length < maxLines) {
    if (a[i] === b[j]) {
      out.push({ kind: "ctx", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < m && out.length < maxLines) out.push({ kind: "del", text: a[i++] });
  while (j < n && out.length < maxLines) out.push({ kind: "add", text: b[j++] });
  return out;
}

function wordChanges(before: string, after: string): DiffLine[] {
  // Avoid a quadratic token comparison for generated or minified lines.
  if (before.length + after.length <= 2048) {
    const words = /[\p{L}\p{N}_]+|\s+|[^\s]/gu;
    const left = before.match(words) ?? [];
    const right = after.match(words) ?? [];
    if (left.length && right.length && left.length * right.length <= 4096) {
      return compareSequence(left, right, left.length + right.length);
    }
  }
  return [{ kind: "del", text: before }, { kind: "add", text: after }];
}

function diffRow(line: DiffLine, changes?: DiffLine[]): HTMLElement {
  const row = el("div", "diff-line is-" + line.kind);
  const marker = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
  const code = el("span", "diff-code");
  if (line.kind === "del" || line.kind === "add") {
    const tag = line.kind === "del" ? "del" : "ins";
    for (const token of changes ?? [line]) {
      if (token.kind === "ctx") code.append(document.createTextNode(token.text));
      if (token.kind === line.kind) code.append(el(tag, "", token.text));
    }
  } else {
    code.textContent = line.text;
  }
  row.append(el("span", "diff-marker", marker), code);
  return row;
}

// Keep unified DOM order. Split mode aligns paired lines using grid coordinates only.
function appendDiffLines(host: HTMLElement, lines: DiffLine[]): void {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "ctx" || lines[i].kind === "hunk") {
      host.append(diffRow(lines[i++]));
      continue;
    }
    const group = el("div", "diff-change");
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (lines[i]?.kind === "del") removed.push(lines[i++]);
    while (lines[i]?.kind === "add") added.push(lines[i++]);
    const pairs = removed.map((line, index) => added[index] && wordChanges(line.text, added[index].text));
    for (const side of [removed, added]) {
      side.forEach((line, index) => {
        const row = diffRow(line, pairs[index]);
        row.style.gridRow = String(index + 1);
        group.append(row);
      });
    }
    host.append(group);
  }
}

function renderDiffView(spec: DiffSpec, source: string): HTMLElement {
  const box = el("div", "diff-view");
  const head = el("div", "diff-file-head");
  if (spec.path) head.append(icon("file", 12), el("code", "diff-file-path", spec.path));
  const linesWrap = el("div", "diff-lines");
  const split = el("button", "tool-expand-btn diff-mode");
  split.type = "button";
  const ratio = el("input", "diff-ratio");
  ratio.type = "range";
  ratio.min = "20";
  ratio.max = "80";
  ratio.value = "50";
  ratio.setAttribute("aria-label", language() === "zh" ? "原文宽度" : "Original width");
  attachTooltip(ratio, language() === "zh" ? "拖动调整左右栏宽度" : "Drag to resize the two columns");
  const resize = () => {
    linesWrap.style.setProperty("--diff-left", ratio.value + "%");
    ratio.setAttribute("aria-valuetext", ratio.value + "%");
  };
  ratio.addEventListener("input", resize);
  resize();
  const setSplit = (enabled: boolean) => {
    box.classList.toggle("is-split", enabled);
    ratio.hidden = !enabled;
    split.textContent = enabled
      ? language() === "zh" ? "合并对比" : "Unified"
      : language() === "zh" ? "并排对比" : "Split";
  };
  split.addEventListener("click", () => setSplit(ratio.hidden));
  setSplit(false);
  head.append(ratio, split);
  let lines: DiffLine[];
  if (spec.patchText) {
    lines = spec.patchText.split(/\r?\n/, diffLimit + 1).map((line): DiffLine => {
      if (/^(?:@@|\*\*\* |diff --git |\+\+\+ |--- )/.test(line)) return { kind: "hunk", text: line };
      if (line.startsWith("+")) return { kind: "add", text: line.slice(1) };
      if (line.startsWith("-")) return { kind: "del", text: line.slice(1) };
      return { kind: "ctx", text: line.startsWith(" ") ? line.slice(1) : line };
    });
  } else {
    lines = computeLineDiff(spec.oldText ?? "", spec.newText ?? "");
  }
  if (lines.length > foldedCodeLines) {
    head.append(codeFoldButton((open) => {
      linesWrap.replaceChildren();
      appendDiffLines(linesWrap, lines.slice(0, open ? diffLimit : foldedCodeLines));
      if (open && lines.length > diffLimit) {
        const note = language() === "zh"
          ? "仅显示部分差异，可切换至原始内容查看全文。"
          : "Partial diff. Switch to Raw for the full text.";
        linesWrap.append(el("div", "md-note", note));
      }
    }));
  } else {
    appendDiffLines(linesWrap, lines);
  }
  const code = spec.patchText ?? (spec.newText || spec.oldText);
  if (code && code !== source) {
    head.append(codeCopyButton(code, t("mdCopyCode"), t("tipCopyCode")));
  }
  box.append(head, linesWrap);
  return box;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                             */
/* ------------------------------------------------------------------ */

function copyButton(label: string, text: () => string, tooltip: string): HTMLButtonElement {
  const btn = el("button", "mini-copy-btn", label);
  btn.type = "button";
  attachTooltip(btn, () => tooltip);
  btn.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const value = text();
    if (!value) return;
    const ok = await copyText(value);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  });
  return btn;
}

function thinkingBlock(thinking: string): HTMLDetailsElement {
  const details = el("details", "thinking-block thought-line");
  if (state.prefs.preview_expand_thinking) details.open = true;
  const summary = el("summary", "thinking-head");
  const label = el("span", "thinking-label");
  label.append(icon("zap", 13), el("span", "", t("previewThinking")));
  summary.append(
    label,
    el("span", "thinking-meta", t("previewThinkingChars", { n: charCountLabel(thinking) })),
    el("span", "tool-chevron"),
  );
  const syncExpanded = () => summary.setAttribute("aria-expanded", String(details.open));
  syncExpanded();
  details.addEventListener("toggle", syncExpanded);
  const grid = el("div", "thinking-grid");
  const body = el("div", "thinking-body");
  deferDetails(details, () => body.append(renderMarkdown(thinking)));
  grid.append(body);
  details.append(summary, grid);
  if (details.open) hydrateDetails(details);
  return details;
}

function renderTerminalOutput(actions: HTMLElement, pre: HTMLElement, source: string): void {
  pre.classList.add("terminal-output");
  // Scan backwards so a long log doesn't allocate an array of every line.
  const log = source.trimEnd();
  let start = log.length;
  for (let line = 0; line < 3 && start > 0; line++) {
    start = log.lastIndexOf("\n", start - 1);
  }
  const tail = Math.max(start + 1, log.length - 6000);
  if (tail <= 0) {
    pre.textContent = source;
    return;
  }
  actions.append(codeFoldButton((open) => {
    pre.classList.toggle("is-tail", !open);
    pre.textContent = open ? source : log.slice(tail);
  }));
}

function toolSection(tool: PreviewTool, output: boolean): HTMLElement {
  const section = el("div", "tool-section");
  const head = el("div", "tool-section-head");
  head.append(el("span", "", t(output ? "previewToolOutput" : "previewToolInput")));
  section.append(head);
  const source = output ? tool.output : tool.input;
  if (!source) {
    section.append(el("div", "tool-empty", t("previewNoToolOutput")));
    return section;
  }

  const content = el("div", output ? "tool-output-wrap" : "tool-input-host");
  const terminal = output && isTerminal(tool);
  const parsed = terminal ? null : toolArgs(source);
  const diff = terminal ? null : extractDiffSpec(tool, source, parsed, output);
  const headline = output ? "" : toolHeadline(parsed);
  const lang = el("span", "md-code-lang");
  const actions = el("div", "tool-section-actions");
  const copy = codeCopyButton(source, t("copyPath"), t(output ? "tipCopyToolOutput" : "tipCopyToolInput"));
  head.append(lang, actions);
  const raw = () => {
    lang.textContent = terminal ? (language() === "zh" ? "终端" : "Terminal") : parsed ? "JSON" : "Text";
    content.replaceChildren();
    if (headline && headline.length <= 160 && headline !== source.trim()) {
      content.append(el("code", "tool-headline", headline));
    }
    const pre = el("pre", output ? "tool-output" : "tool-input");
    if (terminal) renderTerminalOutput(actions, pre, source);
    else renderFoldableCode(actions, source, (text) => { pre.textContent = text; });
    content.append(pre);
  };
  if (diff) {
    const toggle = el("button", "tool-expand-btn");
    toggle.type = "button";
    actions.append(toggle);
    const show = (compare: boolean) => {
      actions.querySelector(".code-fold")?.remove();
      const rawLabel = output && language() === "zh" ? "原始输出" : t("toolRawView");
      toggle.textContent = compare ? rawLabel : t("toolDiffView");
      if (compare) {
        const extension = diff.path?.match(/\.([a-z0-9+#-]{1,12})$/i)?.[1];
        lang.textContent = extension ? extension + " · Diff" : "Diff";
        content.replaceChildren(renderDiffView(diff, source));
      } else {
        raw();
      }
      actions.append(copy);
    };
    toggle.addEventListener("click", () => show(!content.querySelector(".diff-view")));
    show(true);
  } else {
    raw();
    actions.append(copy);
  }
  section.append(content);
  return section;
}

function toolBlock(tool: PreviewTool): HTMLDetailsElement {
  const details = el("details", "tool-block");
  const terminal = isTerminal(tool);
  const category = terminal ? "bash" : tool.category ?? "other";
  details.dataset.category = category;
  const status = toolStatus(tool);
  if (status.cls === "is-error") details.classList.add("has-error");
  if (state.prefs.preview_expand_tools || (terminal && tool.output)) details.open = true;
  const head = el("summary", "tool-head");
  const iconWrap = el("span", "tool-icon");
  if (terminal) {
    iconWrap.textContent = ">_";
    iconWrap.setAttribute("aria-hidden", "true");
  } else iconWrap.append(icon(toolCategoryIcon(category), 12));
  const name = el("span", "tool-name", displayToolName(tool));
  const summary = el("span", "tool-summary", toolSummary(tool));
  const statusEl = el("span", `tool-status ${status.cls}`, status.text);
  head.append(iconWrap, name);
  if (summary.textContent) head.append(summary);
  head.append(statusEl, el("span", "tool-chevron"));

  const body = el("div", "tool-body");
  deferDetails(details, () => {
    if (terminal && tool.output) {
      body.append(toolSection(tool, true));
      if (tool.input) {
        const args = el("details", "terminal-input");
        args.append(el("summary", "", t("previewToolInput")));
        deferDetails(args, () => args.append(toolSection(tool, false)));
        body.append(args);
      }
    } else {
      if (tool.input) body.append(toolSection(tool, false));
      body.append(toolSection(tool, true));
    }
  });
  details.append(head, body);
  if (details.open) hydrateDetails(details);
  return details;
}

/** Compact timeline group for 2+ tools called consecutively. */
function toolChainCard(tools: PreviewTool[], turnIndices?: number[]): HTMLDetailsElement {
  const details = el("details", "tool-chain-card");
  const errorCount = tools.filter((tool) => toolStatus(tool).cls === "is-error").length;
  if (errorCount > 0) details.classList.add("has-error");
  if (state.prefs.preview_expand_tools || errorCount > 0) details.open = true;
  if (turnIndices?.length) details.dataset.turnIndex = String(turnIndices[0]);

  const counts = new Map<string, number>();
  for (const tool of tools) {
    const name = displayToolName(tool);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const breakdown = Array.from(counts.entries())
    .slice(0, 4)
    .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
    .join(", ");

  const summary = el("summary", "tool-chain-head");
  const left = el("span", "tool-chain-left");
  left.append(
    icon("wrench", 12),
    el("span", "tool-chain-count", t("toolChainSummary", { n: tools.length })),
    el("span", "tool-chain-breakdown", breakdown),
  );
  const right = el("span", "tool-chain-right");
  if (errorCount > 0) {
    right.append(badge("danger", t("toolChainErrors", { n: errorCount })));
  }
  right.append(el("span", "tool-chevron"));
  summary.append(left, right);

  const list = el("div", "tool-chain-list");
  tools.forEach((tool, idx) => {
    const item = toolBlock(tool);
    if (turnIndices && turnIndices[idx] !== undefined) {
      item.dataset.turnIndex = String(turnIndices[idx]);
    }
    list.append(item);
  });
  details.append(summary, list);
  return details;
}

function extractToolsFromTurn(turn: PreviewTurn): PreviewTool[] {
  if (turn.tools?.length === 1 && turn.tool_name) {
    const tool = turn.tools[0];
    if ((!tool.input && turn.tool_input) || (tool.name === "tool" && turn.tool_name !== "tool")) {
      return [{ ...tool, name: tool.name === "tool" ? turn.tool_name : tool.name, input: tool.input || turn.tool_input }];
    }
  }
  if (turn.tools && turn.tools.length) return turn.tools;
  if (turn.tool_name) {
    return [
      {
        id: turn.tool_id,
        name: turn.tool_name,
        input: turn.tool_input,
        output: turn.tool_output,
        category: turn.category,
        is_error: turn.is_error,
      },
    ];
  }
  return [];
}

function turnHoverActions(turn: PreviewTurn, agentName: string, turnIdx: number): HTMLElement {
  const bar = el("div", "turn-actions");
  bar.append(
    copyButton(t("turnCopyMd"), () => markdownForTurn(turn, agentName).join("\n").trim(), t("turnCopyMd")),
    copyButton(t("turnCopyText"), () => turn.text.trim(), t("turnCopyText")),
    copyButton(
      t("turnCopyAnchor"),
      () => `#turn-${turnIdx + 1}`,
      t("turnAnchorCopied", { n: turnIdx + 1 }),
    ),
  );
  return bar;
}

export function turnCard(turn: PreviewTurn, roleLabel: string, fallbackIndex = 0): HTMLElement {
  const turnIdx = turn.turn_index ?? fallbackIndex;
  const role = turn.role === "user" ? "user" : turn.role === "assistant" ? "assistant" : turn.role === "tool" ? "tool" : turn.role === "note" ? "note" : "text";
  const card = el("article", `turn-card is-${role}`);
  card.dataset.turnIndex = String(turnIdx);
  const head = el("div", "turn-head");
  const headLeft = el("div", "turn-head-left");
  const roleEl = el("span", "turn-role");
  roleEl.append(icon(turn.role === "user" ? "user" : turn.role === "assistant" ? "bot" : turn.role === "tool" ? "wrench" : "book", 12));
  roleEl.append(
    el(
      "span",
      "",
      turn.role === "user"
        ? "User"
        : turn.role === "assistant"
          ? roleLabel
          : turn.role === "note"
            ? t("previewNote")
            : turn.role === "tool"
              ? t("previewTool")
              : t("previewText"),
    ),
  );
  headLeft.append(roleEl, el("span", "turn-num", `#${turnIdx + 1}`));
  if (turn.time) headLeft.append(el("span", "turn-time", formatTurnTime(turn.time)));
  head.append(headLeft, turnHoverActions(turn, roleLabel, turnIdx));
  card.append(head);
  if (turn.text.trim()) {
    const body = el("div", "turn-body");
    body.append(renderMarkdown(turn.text));
    card.append(body);
  }
  if (turn.thinking) card.append(thinkingBlock(turn.thinking));
  const tools = extractToolsFromTurn(turn);
  if (tools.length >= 2) {
    card.append(toolChainCard(tools));
  } else if (tools.length === 1) {
    card.append(toolBlock(tools[0]));
  }
  return card;
}

/* Hidden content is constructed on demand; anchors stay in the DOM for j/k. */
const deferredDetails = new WeakMap<HTMLDetailsElement, () => void>();

function hydrateDetails(details: HTMLDetailsElement): void {
  const build = deferredDetails.get(details);
  if (!build) return;
  deferredDetails.delete(details);
  build();
}

function deferDetails(details: HTMLDetailsElement, build: () => void): void {
  deferredDetails.set(details, build);
  details.addEventListener("toggle", () => {
    if (details.open) hydrateDetails(details);
  });
}

/** Find needs all text, including content inside closed execution groups. */
export function materializePreview(root: HTMLElement): void {
  // A live walk also visits nested details inserted while hydrating a group.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    if (walker.currentNode instanceof HTMLDetailsElement) hydrateDetails(walker.currentNode);
  }
}

export function toggleCodeBlocks(root: HTMLElement, open: boolean): void {
  for (const toggle of root.querySelectorAll<HTMLButtonElement>(`.code-fold[aria-expanded="${!open}"]`)) {
    toggle.click();
  }
}

/** Reveal a stable turn anchor and synchronously construct its hidden content. */
export function revealTurnAncestors(target: HTMLElement): void {
  let node: HTMLElement | null = target;
  while (node) {
    if (node instanceof HTMLDetailsElement) {
      hydrateDetails(node);
      node.open = true;
    }
    node = node.parentElement;
  }
}

/** Pages carry full metadata, but raw excerpts are only sent on the first page. */
export function appendPreviewPage(previous: SessionPreview, page: SessionPreview): SessionPreview {
  return {
    ...previous, ...page,
    offset_turn: previous.offset_turn ?? 0,
    raw_excerpt: page.raw_excerpt ?? previous.raw_excerpt,
    turns: [...previous.turns, ...page.turns],
  };
}

function systemPromptBlock(prompt: string): HTMLDetailsElement {
  const details = el("details", "system-prompt-block group");
  const summary = el("summary", "system-prompt-head");
  summary.append(icon("shield", 12), el("span", "", t("previewSystemPrompt")));
  summary.append(el("span", "system-prompt-meta", t("previewSystemPromptMeta", { n: charCountLabel(prompt) })));
  summary.append(el("span", "tool-chevron group-open:rotate-180"));
  const body = el("div", "system-prompt-body");
  details.append(summary, body);
  deferDetails(details, () => body.append(renderMarkdown(prompt)));
  if (state.prefs.preview_expand_system_prompt === true) {
    details.open = true;
    hydrateDetails(details);
  }
  return details;
}

function noteBlock(text: string): HTMLElement {
  const note = el("details", "note-block");
  const summary = el("summary", "note-head", t("previewDiagnosticNote"));
  const body = el("div", "note-body", text);
  note.append(summary, body);
  return note;
}

/* ------------------------------------------------------------------ */
/* AgentsView Prompt TOC & Files Touched panels                        */
/* ------------------------------------------------------------------ */

function promptLabel(source: string): string {
  const text = summarizeMarkdownImages(cleanUserMessage(source)).replace(/\s+/g, " ");
  return text.length > 60 ? text.slice(0, 60) + "…" : text;
}

export function derivePromptTOC(preview: SessionPreview): PromptTOCItem[] {
  if (preview.prompt_toc && preview.prompt_toc.length) {
    const users = new Map<number, string>();
    preview.turns.forEach((turn, index) => {
      if (turn.role === "user") users.set(turn.turn_index ?? index, turn.text);
    });
    return preview.prompt_toc.map((item) => {
      return { ...item, text: promptLabel(users.get(item.turn_index) ?? item.text) };
    });
  }
  const out: PromptTOCItem[] = [];
  preview.turns.forEach((turn, idx) => {
    if (turn.role !== "user") return;
    const text = promptLabel(turn.text);
    if (!text) return;
    out.push({
      turn_index: turn.turn_index ?? idx,
      text,
      time: turn.time,
    });
  });
  return out;
}

/** Sample crowded outlines; the chapter slider still addresses every prompt. */
export function mountTracingBeam(
  beam: HTMLElement,
  scroll: HTMLElement,
  pane: HTMLElement,
  prompts: PromptTOCItem[],
  onJump: (turn: number) => void,
): () => void {
  const fill = el("div", "tracing-beam-fill");
  beam.replaceChildren(fill);
  const anchors = el("div", "tracing-beam-anchors");
  beam.append(anchors);
  const update = () => {
    const distance = scroll.scrollHeight - scroll.clientHeight;
    const progress = distance > 0 ? Math.max(0, Math.min(1, scroll.scrollTop / distance)) : 0;
    fill.style.transform = "scaleY(" + progress + ")";
  };
  let count = -1;
  const layout = () => {
    update();
    const capacity = Math.max(2, Math.floor((beam.clientHeight || 480) / 22));
    const size = Math.min(prompts.length, capacity, 28);
    if (size === count) return;
    count = size;
    anchors.replaceChildren();
    for (let i = 0; i < size; i++) {
      const index = size === 1 ? 0 : Math.round(i * (prompts.length - 1) / (size - 1));
      const item = prompts[index];
      const button = el("button", "tracing-beam-anchor");
      button.type = "button";
      const label = (language() === "zh" ? "提问 " : "Prompt ") + (index + 1) + " · " + item.text;
      button.setAttribute("aria-label", label);
      attachTooltip(button, label);
      button.addEventListener("click", () => onJump(item.turn_index));
      anchors.append(button);
    }
  };
  layout();
  const observer = new ResizeObserver(layout);
  observer.observe(scroll);
  observer.observe(pane);
  scroll.addEventListener("scroll", update, { passive: true });
  return () => {
    observer.disconnect();
    scroll.removeEventListener("scroll", update);
  };
}

export function renderPromptTOC(
  preview: SessionPreview,
  onJump: (turnIndex: number) => void,
): { root: HTMLElement; input: HTMLInputElement } {
  const items = derivePromptTOC(preview);
  const root = el("aside", "preview-toc-panel");
  const head = el("div", "preview-toc-head");
  head.append(el("span", "preview-toc-title", t("previewTocTitle", { n: items.length })));
  const input = el("input", "input preview-toc-search");
  input.type = "search";
  input.placeholder = t("previewTocSearch");
  const list = el("div", "preview-toc-list");

  const renderItems = (filter: string): void => {
    list.replaceChildren();
    const needle = filter.trim().toLowerCase();
    const matched = needle
      ? items.filter((item) => item.text.toLowerCase().includes(needle))
      : items;
    if (!matched.length) {
      list.append(el("div", "preview-toc-empty", t("previewTocEmpty")));
      return;
    }
    for (const item of matched) {
      const btn = el("button", "preview-toc-item");
      btn.type = "button";
      const meta = el("div", "preview-toc-meta");
      meta.append(el("span", "preview-toc-turn", `#${item.turn_index + 1}`));
      if (item.time) meta.append(el("span", "preview-toc-time", formatTurnTime(item.time)));
      const text = el("div", "preview-toc-text", item.text);
      btn.append(meta, text);
      btn.addEventListener("click", () => onJump(item.turn_index));
      list.append(btn);
    }
  };
  input.addEventListener("input", () => renderItems(input.value));
  renderItems("");
  root.append(head, input, list);
  return { root, input };
}

interface Activity {
  reads?: number;
  edits?: number;
  writes?: number;
  added?: number;
  removed?: number;
}

type TouchedFile = FileTouchedItem & Activity;

function addActivity(total: Activity, activity: Activity): void {
  for (const key of ["reads", "edits", "writes", "added", "removed"] as const) {
    if (activity[key] !== undefined) total[key] = (total[key] ?? 0) + activity[key];
  }
}

// A patch can touch multiple files even when its tool has no path argument.
function patchActivity(patch: string, fallbackPath: string): Map<string, Activity> {
  const changes = new Map<string, Activity>();
  let path = fallbackPath;
  for (const line of patch.split(/\r?\n/)) {
    const header = /^\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(line);
    if (header) {
      path = header[1].trim();
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      const file = line.slice(4).split("\t", 1)[0].trim();
      if (file !== "/dev/null") path = file.replace(/^[ab]\//, "");
      continue;
    }
    if (!path || (line[0] !== "+" && line[0] !== "-")) continue;
    const delta = changes.get(path) ?? { added: 0, removed: 0 };
    if (line[0] === "+") delta.added = (delta.added ?? 0) + 1;
    else delta.removed = (delta.removed ?? 0) + 1;
    changes.set(path, delta);
  }
  if (fallbackPath && changes.size === 1) return new Map([[fallbackPath, changes.values().next().value!]]);
  return changes;
}

function fileActivity(tool: PreviewTool, input: ToolArgs | null, readOnly: boolean): Map<string, Activity> {
  const path = input ? toolPath(input) : "";
  const result = new Map<string, Activity>();
  if (path) result.set(path, {});
  if (readOnly || tool.is_error || (tool.has_output === false && !tool.output)) return result;
  // Prefer the recorded result. Many tools echo the same diff on both sides.
  const diff = extractDiffSpec(tool, tool.output ?? "", toolArgs(tool.output), true) ??
    extractDiffSpec(tool, tool.input ?? "", input, false);
  if (diff?.patchText) {
    const changes = patchActivity(diff.patchText, path || diff.path || "");
    if (changes.size) return changes;
  }
  // Full write contents alone cannot tell us what was overwritten.
  if (path && diff?.hasBothSides) {
    const lines = computeLineDiff(diff.oldText!.replace(/\r?\n$/, ""), diff.newText!.replace(/\r?\n$/, ""));
    if (lines.length <= diffLimit) {
      result.set(path, {
        added: lines.filter((line) => line.kind === "add").length,
        removed: lines.filter((line) => line.kind === "del").length,
      });
    }
  }
  return result;
}

function deriveFilesTouched(preview: SessionPreview): TouchedFile[] {
  // Indexed activity covers the entire session. Only derive missing entries and loaded line changes.
  const indexed = new Set(preview.files_touched?.map((file) => file.path));
  const files = new Map<string, TouchedFile>(preview.files_touched?.map((file) => [file.path, { ...file }]));
  preview.turns.forEach((turn, idx) => {
    const turnIdx = turn.turn_index ?? idx;
    for (const tool of extractToolsFromTurn(turn)) {
      const kind = (tool.category && tool.category !== "other" ? tool.category : tool.name).toLowerCase();
      let action: "edits" | "writes" | "reads";
      if (/edit|patch|replace/.test(kind)) action = "edits";
      else if (/write|create_file/.test(kind)) action = "writes";
      else if (/read|view_file|open_file/.test(kind)) action = "reads";
      else continue;
      const input = toolArgs(tool.input);
      for (const [path, delta] of fileActivity(tool, input, action === "reads")) {
        const item: TouchedFile = files.get(path) ?? { path, first_turn: turnIdx, last_turn: turnIdx };
        if (!indexed.has(path)) {
          item.last_turn = turnIdx;
          item[action] = (item[action] ?? 0) + 1;
        }
        addActivity(item, delta);
        files.set(path, item);
      }
    }
  });
  return Array.from(files.values());
}

interface FileDirectory {
  children: Map<string, FileDirectory>;
  files: TouchedFile[];
  total: Activity;
}

function fileTree(files: TouchedFile[]): FileDirectory {
  const root: FileDirectory = { children: new Map(), files: [], total: {} };
  for (const file of files) {
    const parts = file.path.replaceAll("\\", "/").split("/");
    parts.pop();
    let dir = root;
    addActivity(dir.total, file);
    for (const part of parts) {
      let child = dir.children.get(part);
      if (!child) {
        child = { children: new Map(), files: [], total: {} };
        dir.children.set(part, child);
      }
      dir = child;
      addActivity(dir.total, file);
    }
    dir.files.push(file);
  }
  return root;
}

function fileCounts(activity: Activity): HTMLElement {
  const counts = el("span", "preview-file-counts");
  const zh = language() === "zh";
  if (activity.reads) counts.append(badge("neutral", (zh ? "读 " : "Read ") + activity.reads));
  if (activity.edits) counts.append(badge("warn", (zh ? "改 " : "Edit ") + activity.edits));
  if (activity.writes) counts.append(badge("indigo", (zh ? "写 " : "Write ") + activity.writes));
  if (activity.added !== undefined) {
    const delta = el("span", "preview-file-delta");
    delta.append(el("span", "is-added", "+" + activity.added), el("span", "is-removed", "-" + activity.removed));
    const hint = zh ? "已加载差异中的新增和删除行数" : "Lines added and removed in loaded diffs";
    delta.setAttribute("aria-label", hint + " +" + activity.added + " -" + activity.removed);
    attachTooltip(delta, hint);
    counts.append(delta);
  }
  return counts;
}

function renderDirectory(dir: FileDirectory, onJump: (turnIndex: number) => void): HTMLElement {
  const list = el("div", "preview-files-list");
  for (let [name, child] of dir.children) {
    while (!child.files.length && child.children.size === 1) {
      const [segment, next] = child.children.entries().next().value!;
      name += "/" + segment;
      child = next;
    }
    const branch = el("details", "preview-directory");
    branch.open = true;
    const head = el("summary", "preview-directory-head");
    head.append(el("span", "tool-chevron"), el("code", "preview-file-path", name || "/"), fileCounts(child.total));
    branch.append(head, renderDirectory(child, onJump));
    list.append(branch);
  }
  for (const item of dir.files) {
    const row = el("button", "preview-file-row");
    row.type = "button";
    const filename = item.path.split(/[\\/]/).pop() || item.path;
    attachTooltip(row, () => item.path + " · " + t("previewFilesJump", { n: item.last_turn + 1 }));
    row.append(icon("file", 13), el("code", "preview-file-path", filename), fileCounts(item));
    row.addEventListener("click", () => onJump(item.last_turn));
    list.append(row);
  }
  return list;
}

export function renderFilesTouched(
  preview: SessionPreview,
  onJump: (turnIndex: number) => void,
): HTMLElement {
  const files = deriveFilesTouched(preview);
  const root = el("div", "preview-files-panel");
  if (!files.length) {
    root.append(el("div", "preview-toc-empty", t("previewFilesEmpty")));
    return root;
  }
  const tree = fileTree(files);
  const title = el("div", "preview-files-title");
  title.append(el("span", "", t("previewFilesTitle", { n: files.length })), fileCounts(tree.total));
  root.append(title, renderDirectory(tree, onJump));
  return root;
}

/* ------------------------------------------------------------------ */
/* Markdown document view                                              */
/* ------------------------------------------------------------------ */

function fenceFor(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 2);
  return "`".repeat(Math.max(3, longest + 1));
}

function markdownForTurn(turn: PreviewTurn, agentName: string): string[] {
  const out: string[] = [];
  switch (turn.role) {
    case "user":
      out.push("## User", "", turn.text.trim(), "");
      break;
    case "assistant":
      out.push(`## ${agentName}`, "");
      if (turn.text.trim()) out.push(turn.text.trim(), "");
      if (turn.thinking) out.push("> **Thinking**", ...turn.thinking.trim().split("\n").map((line) => `> ${line}`), "");
      break;
    case "tool": {
      const tools = extractToolsFromTurn(turn);
      for (const tool of tools) {
        out.push(`### Tool: ${tool.name}`, "");
        if (tool.input) {
          const fence = fenceFor(tool.input);
          out.push(fence + (tool.category === "bash" ? "bash" : "json"), tool.input, fence, "");
        }
        if (tool.output) {
          const fence = fenceFor(tool.output);
          out.push(`**${t("previewToolOutput")}**${tool.is_error ? ` (${t("previewToolError")})` : ""}`, "", fence + "text", tool.output, fence, "");
        }
      }
      break;
    }
    case "note":
      out.push(`> ${turn.text.trim()}`, "");
      break;
    default:
      if (turn.text.trim()) out.push(turn.text.trim(), "");
  }
  return out;
}

export function buildSessionMarkdown(preview: SessionPreview): string {
  const title = previewTitle(preview);
  const agentName = agentDisplayName(preview.agent);
  const meta = [
    agentName,
    preview.account,
    preview.model,
    preview.cwd,
    preview.local ? t("localOnly") : `${t("remoteBackup", { name: preview.device_label })}`,
    `${preview.turns.length} ${language() === "zh" ? "条记录" : "records"}`,
    formatBytes(preview.size),
  ].filter((part): part is string => Boolean(part && part.trim()));
  const lines = [`# ${title}`, "", `> ${meta.join(" · ")}`, ""];
  if (preview.system_prompt) {
    lines.push("> **System prompt**", ...preview.system_prompt.split("\n").map((line) => `> ${line}`), "");
  }
  for (const turn of preview.turns) {
    lines.push(...markdownForTurn(turn, agentName));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/* ------------------------------------------------------------------ */
/* Panes                                                              */
/* ------------------------------------------------------------------ */

export function renderRawPane(preview: { raw_excerpt?: string; note?: string; truncated: boolean }): HTMLElement {
  const wrap = el("div", "raw-view");
  if (!preview.raw_excerpt) {
    wrap.append(emptyState(t("rawUnavailable"), t("rawUnavailableHint")));
    return wrap;
  }
  const lines = preview.raw_excerpt.split("\n");
  const shown = lines.slice(0, 400);
  for (let i = 0; i < shown.length; i++) {
    const row = el("div", "raw-line");
    row.append(el("span", "raw-gutter", String(i + 1)), el("span", "raw-text", shown[i]));
    wrap.append(row);
  }
  if (lines.length > shown.length) {
    wrap.append(el("div", "raw-more", t("rawMore", { n: lines.length - shown.length })));
  }
  if (preview.truncated) wrap.append(el("div", "raw-more", t("truncatedNote")));
  return wrap;
}

export function renderMarkdownPane(
  preview: SessionPreview,
  mode: "rendered" | "source",
  onModeChange: (mode: "rendered" | "source") => void,
): HTMLElement {
  const wrap = el("div", "md-view");
  const document_ = buildSessionMarkdown(preview);
  if (!preview.turns.length && !preview.system_prompt) {
    wrap.append(emptyState(t("markdownUnavailable"), t("markdownUnavailableHint")));
    return wrap;
  }
  const toolbar = el("div", "md-doc-toolbar");
  const modes = el("div", "md-mode-switch");
  const renderedBtn = el("button", `mode-btn${mode === "rendered" ? " is-active" : ""}`, t("previewMarkdownRendered"));
  const sourceBtn = el("button", `mode-btn${mode === "source" ? " is-active" : ""}`, t("previewMarkdownSource"));
  for (const btn of [renderedBtn, sourceBtn]) btn.type = "button";
  renderedBtn.addEventListener("click", () => onModeChange("rendered"));
  sourceBtn.addEventListener("click", () => onModeChange("source"));
  modes.append(renderedBtn, sourceBtn);
  toolbar.append(modes, copyButton(t("previewCopyMarkdown"), () => document_, t("tipCopyMarkdown")));
  wrap.append(toolbar);
  if (mode === "source") {
    const pre = el("pre", "md-source");
    pre.textContent = document_;
    wrap.append(pre);
  } else {
    const doc = el("div", "md-document");
    doc.append(renderMarkdown(document_));
    wrap.append(doc);
  }
  return wrap;
}

function formatTimeOrUnknown(ms?: number): string {
  if (!ms) return t("metaTimeUnknown");
  return formatDateTime(ms);
}

export function renderMetadataPane(preview: SessionPreview): HTMLElement {
  const metadataEl = el("div", "transcript-flow");
  if (preview.system_prompt?.trim()) metadataEl.append(systemPromptBlock(preview.system_prompt));
  const card = el("div", "card");
  const table = el("table", "meta-table");
  const tokenText = preview.token_summary
    ? [
        preview.token_summary.input ? `in ${numberFormat.format(preview.token_summary.input)}` : "",
        preview.token_summary.output ? `out ${numberFormat.format(preview.token_summary.output)}` : "",
        preview.token_summary.cache_read ? `cache read ${numberFormat.format(preview.token_summary.cache_read)}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const created = preview.created_ms ?? 0;
  const lastActivity = preview.last_activity_ms ?? preview.mtime_ns / 1e6;
  const spanDays = created && lastActivity ? Math.max(0, (lastActivity - created) / 86_400_000) : 0;
  const spanMinutes = created && lastActivity ? Math.max(0, Math.round((lastActivity - created) / 60_000)) : 0;
  const rows: [string, string][] = [
    [t("metaAgent"), agentDisplayName(preview.agent)],
    ...(preview.account || preview.agent === "antigravity"
      ? [[t("metaAccount"), preview.account || t("filterAccountUnassigned")] as [string, string]]
      : []),
    [t("metaDevice"), preview.local ? `${t("localOnly")} · ${preview.device_label}` : preview.device_label],
    [t("metaProject"), preview.cwd || "-"],
    [t("metaModel"), preview.model || "-"],
    [t("metaThinkingLevel"), preview.thinking_level || "-"],
    [t("metaFormat"), preview.format],
    [t("metaSize"), `${formatBytes(preview.size)} (${numberFormat.format(preview.size)} bytes)`],
    [t("metaCreated"), formatTimeOrUnknown(preview.created_ms)],
    [t("metaLastMessage"), formatTimeOrUnknown(preview.last_message_ms)],
    [t("metaLastActivity"), formatTimeOrUnknown(preview.last_activity_ms)],
    [t("metaMtime"), formatDateTime(preview.mtime_ns / 1e6)],
    [
      t("metaActivitySpan"),
      t("metaActivitySpanValue", { days: spanDays.toFixed(1), minutes: numberFormat.format(spanMinutes) }),
    ],
    [
      t("metaSync"),
      preview.recovered
        ? t("metaSyncRecovered")
        : preview.local
          ? t("localOnly")
          : t("metaSyncRemote"),
    ],
  ];
  if (preview.ai_title) {
    rows.unshift([t("colTitle") + " (AI)", preview.ai_title]);
    if (preview.title) rows.splice(1, 0, [t("originalTitlePrefix").replace(/[:：]\s*$/, ""), preview.title]);
  }
  if (tokenText) rows.push([t("previewTokenSummary"), tokenText]);
  function appendRows(target: HTMLTableElement, entries: [string, string][]): void {
    for (const [key, value] of entries) {
      const tr = el("tr");
      tr.append(el("th", "", key), el("td", "", value));
      target.append(tr);
    }
  }
  appendRows(table, rows);
  card.append(table);
  if (preview.time_fallback) {
    const hint = el("div", "meta-time-hint");
    hint.append(icon("clock", 12), el("span", "", t("metaTimeFallback")));
    card.append(hint);
  }
  const advanced = el("details", "meta-advanced");
  advanced.append(el("summary", "", t("metaAdvanced")));
  const advancedBody = el("div", "meta-advanced-body");
  const technicalTable = el("table", "meta-table");
  appendRows(technicalTable, [
    [t("metaSessionId"), `${preview.device_id} / ${preview.source_id}`],
    [t("metaSource"), preview.source_id],
    [t("metaRelativePath"), preview.relative_path || "-"],
    [t("metaPath"), preview.path || "-"],
    [t("metaStrategy"), t("metaStrategyValue")],
  ]);
  advancedBody.append(technicalTable);
  if (preview.raw_excerpt) {
    const rawHead = el("div", "meta-raw-head", t("rawExcerpt"));
    advancedBody.append(rawHead);
    const pre = el("pre", "collapsible-content meta-raw");
    pre.textContent = preview.raw_excerpt;
    advancedBody.append(pre);
  }
  advanced.append(advancedBody);
  card.append(advanced);
  metadataEl.append(card);
  return metadataEl;
}

export function renderTranscriptPane(preview: SessionPreview): HTMLElement {
  const wrap = el("div", "transcript-flow");
  if (preview.system_prompt?.trim()) wrap.append(systemPromptBlock(preview.system_prompt));
  if (preview.note) wrap.append(noteBlock(preview.note));
  if (preview.turns.length) {
    const agentName = agentDisplayName(preview.agent);
    let i = 0;
    while (i < preview.turns.length) {
      const turn = preview.turns[i];
      // Group consecutive standalone tool-only turns into a single compact timeline card.
      if (turn.role === "tool" && !turn.text.trim() && !turn.thinking) {
        const groupedTools: PreviewTool[] = [];
        const groupedIndices: number[] = [];
        let j = i;
        while (j < preview.turns.length && preview.turns[j].role === "tool" && !preview.turns[j].text.trim() && !preview.turns[j].thinking) {
          const turnTools = extractToolsFromTurn(preview.turns[j]);
          const tIdx = preview.turns[j].turn_index ?? j;
          for (const tl of turnTools) {
            groupedTools.push(tl);
            groupedIndices.push(tIdx);
          }
          j++;
        }
        if (groupedTools.length >= 2) {
          wrap.append(toolChainCard(groupedTools, groupedIndices));
          i = j;
          continue;
        }
      }
      wrap.append(turnCard(turn, agentName, i));
      i++;
    }
  } else if (!wrap.childElementCount) {
    wrap.append(emptyState(t("previewNoTurnsHint")));
  }
  return wrap;
}

export function skeletonPanes(panes: HTMLElement[], lines = 6): void {
  for (const pane of panes) pane.replaceChildren(skeleton(lines));
}

/* ------------------------------------------------------------------ */
/* HTML chat view — native, two-party conversation focus               */
/* ------------------------------------------------------------------ */

interface ExecStep {
  kind: "thinking" | "tool" | "note" | "text";
  thinking?: string;
  tool?: PreviewTool;
  note?: string;
  text?: string;
  /** Original transcript turn index that produced this step. */
  turnIndex: number;
}

interface ChatMessage {
  role: "user" | "assistant";
  turnIndex: number;
  time?: string;
  text: string;
  steps: ExecStep[];
}

/** Strip transport tags only when they wrap the entire user message. */
function cleanUserMessage(source: string): string {
  const text = source.trim();
  const metadata = /^(?:<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)\b[^>]*>[\s\S]*?<\/\1\s*>\s*)+/i;
  const request = /^<(USER_REQUEST|USER_INPUT)\b[^>]*>([\s\S]*?)<\/\1\s*>([\s\S]*)$/i.exec(text.replace(metadata, ""));
  if (!request || request[3].trim().replace(metadata, "").trim()) return text;
  return request[2].trim();
}

/** Raw execution records sometimes arrive with an assistant/text role. */
function isExecutionText(text: string): boolean {
  // Only the first non-whitespace text can identify a record. Later markers,
  // including those inside fenced examples, belong to the answer itself.
  return /^\s*(?:Created At\s*:|Completed At\s*:|Command output\s*:|Showing lines\s+\d+\s*[-–]\s*\d+\b|(?:<|\[)?SYSTEM_MESSAGE\b|(?:<|\[)?MEMORY\s*\[|<\/?user_rules\b|user_rules\b)/i.test(text);
}

/** One reply per user exchange; all earlier narration belongs to execution. */
function buildChatTimeline(preview: SessionPreview): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let start = 0;
  while (start < preview.turns.length) {
    const first = preview.turns[start];
    if (first.role === "user") {
      messages.push({
        role: "user", turnIndex: first.turn_index ?? start, time: first.time,
        text: cleanUserMessage(first.text), steps: [],
      });
      start++;
    }
    let end = start;
    while (end < preview.turns.length && preview.turns[end].role !== "user") end++;
    let final = -1;
    for (let i = start; i < end; i++) {
      const turn = preview.turns[i];
      const tools = extractToolsFromTurn(turn);
      if (tools.length || turn.role === "tool") final = -1;
      else if (turn.role === "assistant" || turn.role === "text") {
        if (isExecutionText(turn.text)) final = -1;
        else if (turn.text.trim()) final = i;
      }
    }
    // The next page may still contain narration/tools from this exchange.
    if (end === preview.turns.length && preview.has_more) final = -1;
    const steps: ExecStep[] = [];
    for (let i = start; i < end; i++) {
      const turn = preview.turns[i];
      const turnIndex = turn.turn_index ?? i;
      const before = steps.length;
      if (turn.thinking?.trim()) steps.push({ kind: "thinking", thinking: turn.thinking, turnIndex });
      if (i !== final && turn.text.trim()) {
        steps.push(turn.role === "note"
          ? { kind: "note", note: turn.text, turnIndex }
          : { kind: "text", text: turn.text, turnIndex });
      }
      for (const tool of extractToolsFromTurn(turn)) steps.push({ kind: "tool", tool, turnIndex });
      // Even empty source turns remain reachable by their original index.
      if (i !== final && steps.length === before) steps.push({ kind: "text", text: "", turnIndex });
    }
    if (steps.length || final >= 0) {
      const reply = final >= 0 ? preview.turns[final] : undefined;
      messages.push({
        role: "assistant", turnIndex: reply?.turn_index ?? (final >= 0 ? final : steps[0].turnIndex),
        time: reply?.time, text: reply?.text.trim() ?? "", steps,
      });
    }
    start = end;
  }
  return messages;
}

function execCounts(steps: ExecStep[]): { tools: number; thinking: number; errors: number } {
  let tools = 0;
  let thinking = 0;
  let errors = 0;
  for (const step of steps) {
    if (step.kind === "tool") {
      tools++;
      if (step.tool?.is_error) errors++;
    } else if (step.kind === "thinking") {
      thinking++;
    } else if (step.kind === "note") {
      errors++;
    }
  }
  return { tools, thinking, errors };
}

function execStat(iconName: Parameters<typeof icon>[0], count: number, tip: string, cls: string): HTMLElement {
  const stat = el("span", `exec-stat ${cls}`);
  stat.append(icon(iconName, 11), el("span", "exec-stat-num", String(count)));
  attachTooltip(stat, () => tip);
  return stat;
}

/** Compact, collapsed-by-default execution pill that expands inline. */
function execGroup(steps: ExecStep[]): HTMLDetailsElement {
  const details = el("details", "exec-group");
  const counts = execCounts(steps);
  const summary = el("summary", "exec-pill");
  const label = el("span", "exec-pill-label");
  label.append(icon("activity", 12), el("span", "", t("execProcess")));
  summary.append(label);
  const stats = el("span", "exec-pill-stats");
  if (counts.tools) stats.append(execStat("wrench", counts.tools, t("execToolsTip"), "is-tools"));
  if (counts.thinking) stats.append(execStat("zap", counts.thinking, t("execThinkingTip"), "is-think"));
  if (counts.errors) stats.append(execStat("message", counts.errors, t("execErrorsTip"), "is-error"));
  if (stats.childElementCount) summary.append(stats);
  summary.append(el("span", "exec-pill-chevron"));
  const body = el("div", "exec-body");
  const anchors = new Map<number, HTMLElement>();
  for (const step of steps) {
    if (anchors.has(step.turnIndex)) continue;
    const anchor = el("div", "exec-step");
    anchor.dataset.turnIndex = String(step.turnIndex);
    anchors.set(step.turnIndex, anchor);
    body.append(anchor);
  }
  deferDetails(details, () => {
    for (const step of steps) {
      let node: HTMLElement;
      if (step.kind === "thinking") node = thinkingBlock(step.thinking ?? "");
      else if (step.kind === "tool" && step.tool) node = toolBlock(step.tool);
      else if (step.kind === "note") node = noteBlock(step.note ?? "");
      else {
        node = el("div", "exec-narration");
        if (isExecutionText(step.text ?? "")) node.append(el("pre", "tool-output", step.text ?? ""));
        else node.append(renderMarkdown(step.text ?? ""));
      }
      anchors.get(step.turnIndex)!.append(node);
    }
  });
  details.append(summary, body);
  return details;
}

function chatUserMessage(msg: ChatMessage): HTMLElement {
  const wrap = el("div", "chat-msg chat-msg-user");
  wrap.dataset.turnIndex = String(msg.turnIndex);
  const bubble = el("div", "chat-bubble chat-bubble-user");
  bubble.append(renderMarkdown(msg.text));
  wrap.append(bubble);
  if (msg.time) {
    const meta = el("div", "chat-meta chat-meta-user");
    meta.append(el("span", "chat-time", formatTurnTime(msg.time)));
    wrap.append(meta);
  }
  return wrap;
}

function chatAssistantMessage(msg: ChatMessage, agentName: string, agent: string): HTMLElement {
  const wrap = el("div", "chat-msg chat-msg-assistant");
  if (msg.text) wrap.dataset.turnIndex = String(msg.turnIndex);
  const avatar = el("div", "chat-avatar");
  avatar.append(agentBrandIcon(agent, 20));
  const main = el("div", "chat-main");
  const meta = el("div", "chat-meta chat-meta-assistant");
  meta.append(el("span", "chat-name", agentName));
  if (msg.time) meta.append(el("span", "chat-time", formatTurnTime(msg.time)));
  const actions = el("div", "turn-actions");
  if (msg.text) actions.append(copyButton(t("turnCopyText"), () => msg.text, t("turnCopyText")));
  meta.append(actions);
  main.append(meta);
  if (msg.steps.length) main.append(execGroup(msg.steps));
  if (msg.text) {
    const body = el("div", "chat-text chat-bubble-assistant");
    body.append(renderMarkdown(msg.text));
    main.append(body);
  }
  wrap.append(avatar, main);
  return wrap;
}

export function renderHtmlViewPane(preview: SessionPreview): HTMLElement {
  const wrap = el("div", "chat-view");
  const thread = el("div", "chat-thread");
  if (state.prefs.preview_expand_system_prompt === true && preview.system_prompt?.trim()) {
    thread.append(systemPromptBlock(preview.system_prompt));
  }
  if (preview.note) thread.append(noteBlock(preview.note));
  const messages = buildChatTimeline(preview);
  if (!messages.length && !thread.childElementCount) {
    wrap.append(emptyState(t("previewNoTurnsHint")));
    return wrap;
  }
  const agentName = agentDisplayName(preview.agent);
  for (const msg of messages) {
    thread.append(
      msg.role === "user" ? chatUserMessage(msg) : chatAssistantMessage(msg, agentName, preview.agent),
    );
  }
  wrap.append(thread);
  return wrap;
}

export function toggleAllBlocks(root: HTMLElement, open: boolean): void {
  if (open) materializePreview(root);
  toggleCodeBlocks(root, open);
  for (const details of root.querySelectorAll<HTMLDetailsElement>(
    "details.thinking-block, details.tool-block, details.terminal-input, details.tool-chain-card, details.exec-group, details.note-block, details.system-prompt-block",
  )) {
    details.open = open;
  }
}

export function previewTitle(preview: SessionPreview): string {
  if (!state.prefs.prefer_original_title && preview.ai_title?.trim()) {
    return preview.ai_title.trim();
  }
  return preview.title || preview.relative_path.split("/").pop() || preview.relative_path;
}

export function previewOriginalTitle(preview: SessionPreview): string {
  return preview.title || preview.relative_path.split("/").pop() || preview.relative_path;
}

export function previewMetaBadges(preview: SessionPreview): { badges: HTMLElement[]; sub: string[] } {
  const agentBadge = badge("neutral", agentDisplayName(preview.agent));
  agentBadge.classList.add("preview-agent-badge");
  agentBadge.prepend(agentBrandIcon(preview.agent, 16));
  const originBadge = badge(
    preview.recovered ? "warn" : preview.local ? "green" : "indigo",
    preview.recovered
      ? t("filterDeviceRecoveredShort")
      : preview.local
        ? t("localOnly")
        : t("remoteBackup", { name: preview.device_label }),
  );
  const badges: HTMLElement[] = [agentBadge, originBadge];
  if (preview.account) {
    const acc = el("span", "account-pill");
    acc.append(icon("user", 10), el("span", "account-pill-text", preview.account));
    attachTooltip(acc, () => `${t("metaAccount")}: ${preview.account}`);
    badges.push(acc);
  }
  if (preview.model) {
    const model = el("span", "model-pill", preview.model);
    attachTooltip(model, () => t("previewModel"));
    badges.push(model);
  }
  if (preview.thinking_level) {
    badges.push(el("span", "level-pill", `${t("previewThinkingLevelShort")} ${preview.thinking_level}`));
  }
  const sub: string[] = [];
  if (preview.cwd) sub.push(preview.cwd);
  sub.push(t("previewMessages", { n: preview.total_turns ?? preview.turns.length }));
  sub.push(formatBytes(preview.size));
  sub.push(formatDateTime(preview.last_activity_ms ?? preview.mtime_ns / 1e6));
  return { badges, sub };
}
