const SVG_NS = "http://www.w3.org/2000/svg";
type IconNode = readonly [tag: string, attributes: Readonly<Record<string, string>>];

const DOM_ICON_NODES = {
  activity: [["path", { d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" }]],
  archive: [["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1" }], ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" }], ["path", { d: "M10 12h4" }]],
  bot: [["path", { d: "M12 8V4H8" }], ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2" }], ["path", { d: "M2 14h2" }], ["path", { d: "M20 14h2" }], ["path", { d: "M15 13v2" }], ["path", { d: "M9 13v2" }]],
  book: [["path", { d: "M12 5v16" }], ["path", { d: "M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" }]],
  clock: [["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "M12 6v6l4 2" }]],
  file: [["path", { d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" }], ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }], ["path", { d: "M10 9H8" }], ["path", { d: "M16 13H8" }], ["path", { d: "M16 17H8" }]],
  message: [["path", { d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" }]],
  search: [["path", { d: "m21 21-4.34-4.34" }], ["circle", { cx: "11", cy: "11", r: "8" }]],
  shield: [["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }], ["path", { d: "m9 12 2 2 4-4" }]],
  user: [["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" }], ["circle", { cx: "12", cy: "7", r: "4" }]],
  wrench: [["path", { d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" }]],
  zap: [["path", { d: "M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z" }]],
} as const satisfies Record<string, readonly IconNode[]>;

export type DomIconName = keyof typeof DOM_ICON_NODES;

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

export function icon(name: DomIconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "ui-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attributes] of DOM_ICON_NODES[name]) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [attribute, value] of Object.entries(attributes)) node.setAttribute(attribute, value);
    svg.append(node);
  }
  return svg;
}

// Pointer coordinates and DOMRects include the root zoom, CSS lengths do not.
export function layoutPixels(viewportPixels: number): number {
  return viewportPixels / (Number(document.documentElement.style.zoom) || 1);
}

let tooltipElement: HTMLDivElement | undefined;
let tooltipTimer: number | undefined;

function hideTooltip(): void {
  window.clearTimeout(tooltipTimer);
  tooltipElement?.classList.remove("is-visible");
}

function showTooltipFor(target: HTMLElement, text: string): void {
  if (!text || !target.isConnected) return;
  if (!tooltipElement?.isConnected) {
    tooltipElement = el("div", "app-tooltip");
    tooltipElement.setAttribute("role", "tooltip");
    document.body.append(tooltipElement);
    window.addEventListener("scroll", hideTooltip, { passive: true, capture: true });
    window.addEventListener("resize", hideTooltip, { passive: true });
    window.addEventListener("click", hideTooltip, true);
  }
  const tip = tooltipElement;
  const rect = target.getBoundingClientRect();
  tip.textContent = text;
  tip.style.left = "0px";
  tip.style.top = "0px";
  tip.classList.add("is-visible");
  const bounds = tip.getBoundingClientRect();
  const left = rect.left + rect.width / 2 - bounds.width / 2;
  const top = rect.bottom + 7 + bounds.height > window.innerHeight - 8 ? rect.top - bounds.height - 7 : rect.bottom + 7;
  const clampedLeft = Math.max(8, Math.min(left, window.innerWidth - bounds.width - 8));
  tip.style.left = `${Math.round(layoutPixels(clampedLeft))}px`;
  tip.style.top = `${Math.round(layoutPixels(top))}px`;
}

export function attachTooltip(target: HTMLElement, text: string | (() => string)): void {
  target.dataset.tooltip = "true";
  const show = () => showTooltipFor(target, typeof text === "function" ? text() : text);
  target.addEventListener("mouseenter", () => {
    window.clearTimeout(tooltipTimer);
    tooltipTimer = window.setTimeout(show, 180);
  });
  target.addEventListener("mouseleave", hideTooltip);
  target.addEventListener("focus", show);
  target.addEventListener("blur", hideTooltip);
}

export function badge(kind: "green" | "indigo" | "warn" | "danger" | "neutral", text: string): HTMLSpanElement {
  return el("span", `badge badge-${kind}`, text);
}

export function emptyState(message: string, hint?: string): HTMLDivElement {
  const box = el("div", "preview-empty");
  box.append(el("p", "", message));
  if (hint) box.append(el("p", "", hint));
  return box;
}

export function skeleton(lines = 5): HTMLDivElement {
  const box = el("div", "skeleton-block");
  for (let index = 0; index < lines; index++) {
    const line = el("div", "skeleton-line");
    line.style.width = `${[100, 86, 93, 64, 78][index % 5]}%`;
    box.append(line);
  }
  return box;
}

export const numberFormat = new Intl.NumberFormat("en-US");

export function formatSizeKiB(bytes: number): string {
  if (bytes === 0) return "0 KiB";
  const kib = bytes / 1024;
  if (kib < 0.1) return "< 0.1 KiB";
  if (kib < 1000) return `${kib.toFixed(1)} KiB`;
  return `${numberFormat.format(Math.round(kib))} KiB`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${numberFormat.format(bytes)} B`;
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${numberFormat.format(Number((bytes / (1024 ** power)).toFixed(1)))} ${units[power]}`;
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
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(date);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
