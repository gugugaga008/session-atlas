// Safe DOM-based Markdown renderer. Every piece of dynamic text is inserted
// via textContent / createElement — innerHTML is never used anywhere, so
// conversation content, file paths, and tool output cannot inject markup.
//
// Supported constructs: headings, paragraphs, bold/italic/strikethrough,
// inline code, links (shown as text + URL), nested ordered/unordered lists,
// blockquotes, tables, horizontal rules and fenced code blocks with a
// language badge and a one-click copy button.

import { attachTooltip, copyText, el, icon } from "./dom";
import { language, t } from "./i18n";

interface InlineRule {
  pattern: RegExp;
  build: (match: RegExpExecArray) => Node[];
}

function inlineCode(text: string): HTMLElement {
  const code = el("code", "md-inline-code", text);
  return code;
}

// Match local paths (including spaces and parentheses) and remote destinations alike.
const imagePattern = /!\[([^\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)/;
const allImages = new RegExp(imagePattern.source, "g");

function imageCaption(alt: string, destination: string): string {
  const source = destination.trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, "").replace(/^<(.*)>$/, "$1");
  const filename = /^data:/i.test(source) ? "" : source.split(/[?#]/, 1)[0].split(/[\\/]/).pop();
  const label = alt.trim() || (language() === "zh" ? "图片" : "Image");
  return filename && filename !== label ? `${label} · ${filename}` : label;
}

export function summarizeMarkdownImages(text: string): string {
  return text.replace(allImages, (_, alt, destination) => imageCaption(alt, destination));
}

function imageBadge(caption: string): HTMLElement {
  const badge = el("span", "md-image-badge");
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", caption);
  badge.append(icon("file", 13), document.createTextNode(caption));
  return badge;
}

const inlineRules: InlineRule[] = [
  {
    // `code`
    pattern: /`([^`\n]+)`/,
    build: (match) => [inlineCode(match[1])],
  },
  {
    // **bold** / __bold__
    pattern: /\*\*([^*\n]+)\*\*|__([^_\n]+)__/,
    build: (match) => {
      const strong = el("strong", "", match[1] ?? match[2] ?? "");
      return [strong];
    },
  },
  {
    // *italic* or _italic_
    pattern: /(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])_([^_\n]+)_(?![\w_])/,
    build: (match) => {
      const em = el("em", "", match[1] ?? match[2] ?? "");
      return [em];
    },
  },
  {
    // ~~strikethrough~~
    pattern: /~~([^~\n]+)~~/,
    build: (match) => {
      const del = el("del", "md-del", match[1]);
      return [del];
    },
  },
  {
    pattern: imagePattern,
    build: (match) => [imageBadge(imageCaption(match[1], match[2]))],
  },
  {
    // [label](url) — rendered as text plus the URL; never a clickable anchor
    // so previewed conversation content cannot navigate the app webview.
    pattern: /\[([^\]\n]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/i,
    build: (match) => {
      const span = el("span", "md-link");
      if (match[1]) span.append(document.createTextNode(match[1] + " "));
      span.append(inlineCode(match[2]));
      return [span];
    },
  },
  {
    // Preserve emphasis delimiters inside plain URLs as literal characters.
    pattern: /https?:\/\/[^\s<>]+/i,
    build: (match) => [el("span", "md-url", match[0])],
  },
];

function appendInline(target: HTMLElement, text: string): void {
  let rest = text;
  let guard = 0;
  while (rest.length > 0 && guard < 2000) {
    guard++;
    let bestIndex = -1;
    let bestMatch: RegExpExecArray | null = null;
    let bestRule: InlineRule | null = null;
    for (const rule of inlineRules) {
      const match = rule.pattern.exec(rest);
      if (match && match.index >= 0 && (bestIndex === -1 || match.index < bestIndex)) {
        bestIndex = match.index;
        bestMatch = match;
        bestRule = rule;
      }
    }
    if (!bestRule || !bestMatch || bestIndex === -1) {
      target.append(document.createTextNode(rest));
      return;
    }
    if (bestIndex > 0) target.append(document.createTextNode(rest.slice(0, bestIndex)));
    target.append(...bestRule.build(bestMatch));
    rest = rest.slice(bestIndex + bestMatch[0].length);
  }
  if (rest.length > 0) target.append(document.createTextNode(rest));
}

function splitListItem(line: string): { ordered: boolean; text: string; indent: number } | null {
  const indent = line.length - line.trimStart().length;
  const content = line.trimStart();
  const bullet = /^([-*+])\s+(.*)$/.exec(content);
  if (bullet) return { ordered: false, text: bullet[2], indent };
  const ordered = /^(\d{1,3})[.)]\s+(.*)$/.exec(content);
  if (ordered) return { ordered: true, text: ordered[2], indent };
  return null;
}

const CODE_KEYWORDS = new Set([
  "function", "const", "let", "var", "return", "if", "else", "for", "while", "switch", "case", "break", "continue",
  "class", "interface", "type", "enum", "export", "import", "from", "as", "async", "await", "try", "catch", "finally",
  "throw", "new", "true", "false", "null", "undefined", "void", "typeof", "instanceof", "extends", "implements",
  "package", "func", "struct", "map", "chan", "go", "defer", "select", "range", "nil", "err", "error", "pub", "fn",
  "impl", "mod", "use", "match", "mut", "ref", "self", "Self", "def", "lambda", "with", "yield", "pass", "None",
  "True", "False", "SELECT", "FROM", "WHERE", "INSERT", "INTO", "UPDATE", "DELETE", "CREATE", "TABLE", "INDEX",
  "JOIN", "LEFT", "INNER", "ORDER", "BY", "GROUP", "LIMIT", "OFFSET", "AND", "OR", "NOT", "IN", "AS", "ON",
]);

function highlightCodeLine(container: HTMLElement, line: string, lang: string): void {
  if (lang === "diff" || lang === "patch") {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      container.append(el("span", "tok-diff-add", line));
      return;
    }
    if (line.startsWith("-") && !line.startsWith("---")) {
      container.append(el("span", "tok-diff-del", line));
      return;
    }
    if (line.startsWith("@@")) {
      container.append(el("span", "tok-diff-hunk", line));
      return;
    }
  }
  const tokenRe = /(\/\/[^\n]*|#[^\n]*$|--[^\n]*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      container.append(document.createTextNode(line.slice(lastIndex, match.index)));
    }
    const [full, comment, str, num, ident] = match;
    if (comment && ((lang !== "html" && lang !== "css") || comment.startsWith("//"))) {
      container.append(el("span", "tok-comment", full));
    } else if (str) {
      container.append(el("span", "tok-string", full));
    } else if (num) {
      container.append(el("span", "tok-number", full));
    } else if (ident && CODE_KEYWORDS.has(ident)) {
      container.append(el("span", "tok-keyword", full));
    } else {
      container.append(document.createTextNode(full));
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < line.length) {
    container.append(document.createTextNode(line.slice(lastIndex)));
  }
}

export function codeCopyButton(source: string, label: string, hint: string): HTMLButtonElement {
  const button = el("button", "md-code-copy", label);
  button.type = "button";
  button.setAttribute("aria-live", "polite");
  attachTooltip(button, hint);
  let reset: number | undefined;
  button.addEventListener("click", async () => {
    window.clearTimeout(reset);
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    const ok = await copyText(source);
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.dataset.feedback = ok ? "success" : "error";
    button.textContent = ok ? t("copied") : t("copyFailed");
    reset = window.setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = label;
    }, 1600);
  });
  return button;
}

export const foldedCodeLines = 12;

// Keep the full source for copying. Build the remainder only on expansion or find.
export function renderFoldableCode(
  head: HTMLElement,
  source: string,
  render: (text: string) => void,
): void {
  const maxChars = 6000;
  const snippet = source.slice(0, maxChars).split("\n", foldedCodeLines + 1);
  if (snippet.length <= foldedCodeLines && source.length <= maxChars) {
    render(source);
    return;
  }
  const excerpt = snippet.slice(0, foldedCodeLines).join("\n") + "\n…";
  head.append(codeFoldButton((open) => render(open ? source : excerpt)));
}

export function codeFoldButton(onChange: (open: boolean) => void): HTMLButtonElement {
  const toggle = el("button", "tool-expand-btn code-fold");
  toggle.type = "button";
  const setOpen = (open: boolean) => {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open
      ? language() === "zh" ? "收起" : "Collapse"
      : language() === "zh" ? "展开全部" : "Show all";
    onChange(open);
  };
  toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
  setOpen(false);
  return toggle;
}

function renderCodeBlock(source: string, info: string): HTMLElement {
  const wrap = el("div", "md-code");
  const head = el("div", "md-code-head");
  const lang = (info.trim().split(/\s+/)[0] || "text").toLowerCase();
  head.append(el("span", "md-code-lang", lang));
  const pre = el("pre", "md-pre");
  const code = el("code", "md-code-body");
  renderFoldableCode(head, source, (text) => {
    code.replaceChildren();
    if (text.length > 24_000 || lang === "text" || lang === "plain") {
      code.textContent = text;
      return;
    }
    text.split("\n").forEach((line, index) => {
      if (index) code.append(document.createTextNode("\n"));
      highlightCodeLine(code, line, lang);
    });
  });
  head.append(codeCopyButton(source, t("mdCopyCode"), t("tipCopyCode")));
  pre.append(code);
  wrap.append(head, pre);
  return wrap;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|");
}

function renderTable(header: string, alignment: string[], rows: string[][]): HTMLElement {
  const table = el("table", "md-table");
  const thead = el("thead");
  const headRow = el("tr");
  splitTableRow(header).forEach((cell, index) => {
    const th = el("th", "", "");
    if (alignment[index]) th.style.textAlign = alignment[index];
    appendInline(th, cell.trim());
    headRow.append(th);
  });
  thead.append(headRow);
  const tbody = el("tbody");
  for (const row of rows) {
    const tr = el("tr");
    row.forEach((cell, index) => {
      const td = el("td", "", "");
      if (alignment[index]) td.style.textAlign = alignment[index];
      appendInline(td, cell.trim());
      tr.append(td);
    });
    tbody.append(tr);
  }
  table.append(thead, tbody);
  const scroll = el("div", "md-table-scroll");
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Table");
  scroll.tabIndex = 0;
  scroll.append(table);
  return scroll;
}

function tableAlignment(separator: string): string[] {
  return splitTableRow(separator).map((cell) => {
    const value = cell.trim();
    if (value.startsWith(":") && value.endsWith(":")) return "center";
    if (value.endsWith(":")) return "right";
    return "left";
  });
}

/**
 * Renders a Markdown-ish source string into a safe DOM tree.
 * The returned element has class "md-body"; callers may add modifiers.
 */
export function renderMarkdown(source: string): HTMLElement {
  const root = el("div", "md-body");
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let paragraph: HTMLElement | null = null;
  const flushParagraph = (): void => {
    if (paragraph && paragraph.textContent !== "") root.append(paragraph);
    paragraph = null;
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    // Fenced code block
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      flushParagraph();
      const fence = trimmed.slice(0, 3);
      const info = trimmed.slice(3);
      const body: string[] = [];
      index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence)) {
        body.push(lines[index]);
        index++;
      }
      index++; // closing fence (may be missing at EOF)
      root.append(renderCodeBlock(body.join("\n"), info));
      continue;
    }

    // Empty line ends the paragraph
    if (trimmed === "") {
      flushParagraph();
      index++;
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      const level = Math.min(heading[1].length + 1, 6);
      const h = document.createElement(`h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6");
      h.className = `md-h${level}`;
      appendInline(h, heading[2]);
      root.append(h);
      index++;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\s*(\1\s*){2,}$/.test(trimmed)) {
      flushParagraph();
      root.append(el("hr", "md-hr"));
      index++;
      continue;
    }

    // Table: header line + separator line
    if (trimmed.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph();
      const header = trimmed;
      const alignment = tableAlignment(lines[index + 1]);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().includes("|") && lines[index].trim() !== "") {
        rows.push(splitTableRow(lines[index]));
        index++;
      }
      root.append(renderTable(header, alignment, rows));
      continue;
    }

    // Blockquote (consecutive lines merged, inner markdown rendered)
    if (trimmed.startsWith(">")) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith(">")) {
        quoteLines.push(lines[index].trim().replace(/^>\s?/, ""));
        index++;
      }
      const quote = el("blockquote", "md-quote");
      quote.append(renderMarkdown(quoteLines.join("\n")));
      root.append(quote);
      continue;
    }

    // Lists (nested by indentation)
    const firstItem = splitListItem(line);
    if (firstItem) {
      flushParagraph();
      const parsed: { ordered: boolean; text: string; indent: number }[] = [];
      let baseIndent = firstItem.indent;
      while (index < lines.length) {
        const item = splitListItem(lines[index]);
        if (!item) {
          // A blank line inside a list keeps the list open only when the next
          // non-empty line is another item of the same list.
          if (lines[index].trim() === "" && index + 1 < lines.length && splitListItem(lines[index + 1])) {
            index++;
            continue;
          }
          break;
        }
        if (item.indent < baseIndent) break;
        if (parsed.length === 0) baseIndent = item.indent;
        parsed.push(item);
        index++;
      }
      root.append(buildList(parsed, baseIndent));
      continue;
    }

    // Session messages use single newlines as readable line breaks.
    if (!paragraph) {
      paragraph = el("p", "md-p");
      appendInline(paragraph, trimmed);
    } else {
      paragraph.append(el("br"));
      appendInline(paragraph, trimmed);
    }
    index++;
  }
  flushParagraph();
  return root;
}

function buildList(items: { ordered: boolean; text: string; indent: number }[], baseIndent: number): HTMLElement {
  const ordered = items[0]?.ordered ?? false;
  const list = el(ordered ? "ol" : "ul", ordered ? "md-list md-list-ordered" : "md-list");
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (!item || item.indent < baseIndent) break;
    const li = el("li");
    appendInline(li, item.text);
    i++;
    // Nested block: consecutive deeper-indented items form a child list.
    if (i < items.length && items[i].indent > item.indent) {
      const childIndent = items[i].indent;
      const children: { ordered: boolean; text: string; indent: number }[] = [];
      while (i < items.length && items[i].indent >= childIndent) {
        children.push(items[i]);
        i++;
      }
      li.append(buildList(children, childIndent));
    }
    list.append(li);
  }
  return list;
}

/** Renders Markdown into a read-only document wrapper with a title heading. */
export function renderMarkdownDocument(source: string, className = ""): HTMLElement {
  const doc = el("div", `md-document${className ? ` ${className}` : ""}`);
  doc.append(renderMarkdown(source));
  return doc;
}

/** Language helper for the copy button label refresh on language switches. */
export function markdownCopyLabel(): string {
  return t("mdCopyCode");
}

/** Keeps the copy-button labels aligned when the UI language changes. */
export function refreshMarkdownLabels(root: ParentNode = document): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>(".md-code-head .md-code-copy")) {
    if (!button.dataset.feedback) button.textContent = markdownCopyLabel();
  }
  for (const head of root.querySelectorAll<HTMLElement>(".md-code-lang")) {
    head.dataset.lang = language();
  }
}
