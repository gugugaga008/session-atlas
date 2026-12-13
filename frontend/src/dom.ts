// DOM construction helpers, inline SVG icons, brand agent marks, tooltip
// system, and busy-state helpers. No innerHTML for dynamic content anywhere in
// this codebase.

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function svgIcon(paths: readonly string[], size = 16): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

export const icons = {
  archive: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6", "M9.5 13.5h5"],
  grid: ["M3 3h7v7H3z", "M14 3h7v7h-7z", "M3 14h7v7H3z", "M14 14h7v7h-7z"],
  folder: ["M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"],
  chat: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  devices: ["M2 4h13v10H2z", "M6 18h5", "M15 9h7v11h-7z"],
  gear: [
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
  ],
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "m20 20-3.5-3.5"],
  refresh: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"],
  cloud: ["M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25", "m8 16 4-4 4 4", "M12 12v9"],
  database: ["M12 2c4.97 0 9 1.34 9 3s-4.03 3-9 3-9-1.34-9-3 4.03-3 9-3z", "M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5", "M3 12c0 1.66 4 3 9 3s9-1.34 9-3"],
  wifi: ["M5 12.55a11 11 0 0 1 14.08 0", "M1.42 9a16 16 0 0 1 21.16 0", "M8.53 16.11a6 6 0 0 1 6.95 0", "M12 20h.01"],
  sun: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"],
  globe: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6"],
  shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"],
  copy: ["M8 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z", "M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"],
  external: ["M6 14 14 6", "M6 6h8v8"],
  check: ["M20 6 9 17l-5-5"],
  alert: ["M12 9v4", "M12 17h.01", "M10.3 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.7 3.86a2 2 0 0 0-3.4 0z"],
  user: ["M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2", "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"],
  bot: ["M12 8V4H8", "M4 12h16", "M2 16h20", "M8 20h8", "M8 8h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z"],
  clock: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 6v6l4 2"],
  link: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
  qr: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h2v2h-2z", "M18 18h2v2h-2z", "M14 18h2", "M18 14h2"],
  trash: ["M3 6h18", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"],
  book: ["M4 19.5A2.5 2.5 0 0 1 6.5 17H20", "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"],
  wrench: ["M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"],
  activity: ["M22 12h-4l-3 9L9 3l-3 9H2"],
  zap: ["M13 2 3 14h9l-1 8 10-12h-9l1-8z"],
  message: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  chevronDown: ["m6 9 6 6 6-6"],
  chevronLeft: ["m14 6-6 6 6 6"],
  chevronRight: ["m9 6 6 6-6 6"],
  panel: ["M4 5h16v14H4z", "M14 5v14"],
  laptop: ["M5 5h14a1 1 0 0 1 1 1v9H4V6a1 1 0 0 1 1-1z", "M2 18h20"],
  zoom: ["M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10z", "m19 14-3.5-3.5", "M9 7.5v4", "M7 9.5h4"],
  key: ["M12.6 3.4a6 6 0 0 1 8.1 8.1l-1.7-1.7a4 4 0 1 0-1.4 1.4L5.6 21.2 3 21l-.2-2.6 10-10", "M15 9.4h.01"],
  download: ["M12 3v12", "m7 10 5 5 5-5", "M4 21h16"],
  table: ["M3 5h18v14H3z", "M3 10h18", "M3 15h18", "M9 5v14"],
  cards: ["M3 4h8v7H3z", "M13 4h8v7h-8z", "M3 13h8v7H3z", "M13 13h8v7h-8z"],
  columns: ["M4 4h16v16H4z", "M10 4v16", "M16 4v16"],
  x: ["M6 6l12 12", "M18 6 6 18"],
  filter: ["M3 5h18", "M6 12h12", "M10 19h4"],
  calendar: ["M4 5h16v16H4z", "M4 9h16", "M8 3v4", "M16 3v4"],
  list: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"],
} as const;

export function icon(name: keyof typeof icons, size = 16): SVGSVGElement {
  return svgIcon(icons[name], size);
}

/* ------------------------------------------------------------------ */
/* Lightweight custom tooltip system: shorter delay and better visual  */
/* quality than the native title attribute, textContent-only (XSS-safe) */
/* ------------------------------------------------------------------ */

const TOOLTIP_SHOW_DELAY_MS = 180;

let tooltipElement: HTMLDivElement | null = null;
let tooltipTimer: number | undefined;

function ensureTooltipElement(): HTMLDivElement {
  if (tooltipElement && tooltipElement.isConnected) return tooltipElement;
  tooltipElement = document.createElement("div");
  tooltipElement.className = "app-tooltip";
  tooltipElement.setAttribute("role", "tooltip");
  document.body.append(tooltipElement);
  // One global listener: any scroll or resize hides the floating tooltip.
  window.addEventListener("scroll", hideTooltip, { passive: true, capture: true });
  window.addEventListener("resize", hideTooltip, { passive: true });
  return tooltipElement;
}

function hideTooltip(): void {
  if (tooltipTimer !== undefined) {
    window.clearTimeout(tooltipTimer);
    tooltipTimer = undefined;
  }
  if (tooltipElement) tooltipElement.classList.remove("is-visible");
}

function showTooltipFor(target: HTMLElement, text: string): void {
  const tip = ensureTooltipElement();
  tip.textContent = text;
  if (!text) {
    hideTooltip();
    return;
  }
  const rect = target.getBoundingClientRect();
  tip.style.left = "0px";
  tip.style.top = "0px";
  tip.classList.add("is-visible");
  const tipRect = tip.getBoundingClientRect();
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));
  let top = rect.bottom + 7;
  if (top + tipRect.height > window.innerHeight - 8) {
    top = rect.top - tipRect.height - 7;
  }
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

/**
 * Attaches a hover/focus tooltip to an interactive control. `text` may be a
 * static string or a provider (re-evaluated on every show) for dynamic
 * content like device IDs or live counters.
 */
export function attachTooltip(target: HTMLElement, text: string | (() => string)): void {
  const resolve = (): string => (typeof text === "function" ? text() : text);
  target.addEventListener("mouseenter", () => {
    const value = resolve();
    if (!value) return;
    if (tooltipTimer !== undefined) window.clearTimeout(tooltipTimer);
    tooltipTimer = window.setTimeout(() => showTooltipFor(target, value), TOOLTIP_SHOW_DELAY_MS);
  });
  target.addEventListener("mouseleave", hideTooltip);
  target.addEventListener("focus", () => {
    const value = resolve();
    if (value) showTooltipFor(target, value);
  });
  target.addEventListener("blur", hideTooltip);
}

/* ------------------------------------------------------------------ */
/* Buttons with busy (spinner) state and a stable label span           */
/* ------------------------------------------------------------------ */

export function button(
  text: string,
  onClick: () => void,
  options: { primary?: boolean; small?: boolean; ghost?: boolean; danger?: boolean; disabled?: boolean; title?: string; icon?: keyof typeof icons; tooltip?: string; id?: string } = {},
): HTMLButtonElement {
  const btn = el("button", "btn");
  const label = el("span", "btn-label", text);
  if (options.primary) btn.classList.add("btn-primary");
  if (options.small) btn.classList.add("btn-sm");
  if (options.ghost) btn.classList.add("btn-ghost");
  if (options.danger) btn.classList.add("btn-danger");
  if (options.disabled) btn.disabled = true;
  if (options.id) btn.id = options.id;
  if (options.icon) btn.prepend(icon(options.icon, options.small ? 12 : 14));
  if (options.tooltip) attachTooltip(btn, options.tooltip);
  else if (options.title) attachTooltip(btn, options.title);
  btn.append(label);
  btn.addEventListener("click", onClick);
  return btn;
}

/** Updates a button's visible label without touching its icon. */
export function setButtonLabel(btn: HTMLButtonElement, text: string): void {
  const label = btn.querySelector(".btn-label");
  if (label) label.textContent = text;
  else btn.textContent = text;
}

/**
 * Toggles the async busy state: shows an inline spinner, disables the button,
 * and optionally swaps the label (e.g. 「正在扫描…」). Restores on completion.
 */
export function setButtonBusy(btn: HTMLButtonElement, busy: boolean, busyLabel?: string): void {
  const label = btn.querySelector(".btn-label");
  if (busy) {
    if (busyLabel && label) {
      if (!btn.dataset.busyLabel) btn.dataset.busyLabel = label.textContent ?? "";
      label.textContent = busyLabel;
    }
    btn.classList.add("is-busy");
    btn.disabled = true;
  } else {
    btn.classList.remove("is-busy");
    btn.disabled = false;
    if (btn.dataset.busyLabel && label) {
      label.textContent = btn.dataset.busyLabel;
      delete btn.dataset.busyLabel;
    }
  }
}

export function badge(kind: "green" | "indigo" | "warn" | "danger" | "neutral", text: string): HTMLSpanElement {
  const span = el("span", `badge badge-${kind}`, text);
  return span;
}

export function switchInput(
  checked: boolean,
  onChange: (checked: boolean) => void,
  disabled = false,
  title?: string,
): HTMLLabelElement {
  const label = el("label", "switch");
  const input = el("input");
  if (title) {
    // Single custom tooltip only: a native title attribute would stack a
    // second, OS-drawn bubble on top of .app-tooltip in WebView2.
    attachTooltip(label, title);
    label.setAttribute("aria-label", title);
    input.setAttribute("aria-label", title);
  }
  input.type = "checkbox";
  input.checked = checked;
  input.disabled = disabled;
  input.addEventListener("change", () => onChange(input.checked));
  label.append(input, el("span", "slider"));
  return label;
}

export function emptyState(message: string, hint?: string): HTMLDivElement {
  const box = el("div", "preview-empty");
  box.append(el("p", "", message));
  if (hint) box.append(el("p", "", hint));
  return box;
}

/** Loading skeleton block used by preview and list panes. */
export function skeleton(lines = 5): HTMLDivElement {
  const box = el("div", "skeleton-block");
  for (let i = 0; i < lines; i++) {
    const line = el("div", "skeleton-line");
    line.style.width = `${[100, 86, 93, 64, 78][i % 5]}%`;
    box.append(line);
  }
  return box;
}

export const numberFormat = new Intl.NumberFormat("en-US");

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${numberFormat.format(bytes)} B`;
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${numberFormat.format(Number((bytes / 1024 ** power).toFixed(1)))} ${units[power]}`;
}

export function formatRelative(timestampMs: number, lang: "zh" | "en"): string {
  const diff = Date.now() - timestampMs;
  const minutes = Math.round(diff / 60000);
  if (diff < 45_000) return lang === "zh" ? "刚刚" : "just now";
  if (minutes < 60) return lang === "zh" ? `${minutes} 分钟前` : `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return lang === "zh" ? `${hours} 小时前` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return lang === "zh" ? `${days} 天前` : `${days}d ago`;
  const date = new Date(timestampMs);
  return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", { month: "short", day: "numeric" }).format(date);
}

export function formatDateTime(value: string | number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

/** Sets an input value without clobbering an in-progress user edit. */
export function setInputValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement === input) return;
  if (input.value !== value) input.value = value;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
