import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Activity, Archive, BookOpen, Bot, Box, CalendarDays, Check, ChevronDown, ChevronLeft,
  ChevronRight, Clock, CloudUpload, Columns3, Copy, Database, Download, ExternalLink, FileText,
  FolderOpen, Globe, KeyRound, Laptop, LayoutGrid, Link as LinkIcon, List, ListFilter, MessageCircle,
  MessageSquareText, MonitorSmartphone, PanelLeft, PanelsTopLeft, QrCode, RefreshCw, Search,
  Settings as SettingsIcon, ShieldCheck, Sun, Table2, Trash2, TriangleAlert, User, Wifi, Wrench, X, Zap, ZoomIn,
} from "lucide-react";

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

export const icons = {
  archive: Archive, grid: LayoutGrid, folder: FolderOpen, chat: MessageSquareText, devices: MonitorSmartphone,
  gear: SettingsIcon, search: Search, refresh: RefreshCw, cloud: CloudUpload, database: Database, wifi: Wifi,
  sun: Sun, globe: Globe, file: FileText, shield: ShieldCheck, copy: Copy, external: ExternalLink, check: Check,
  alert: TriangleAlert, user: User, bot: Bot, clock: Clock, link: LinkIcon, qr: QrCode, trash: Trash2, book: BookOpen,
  wrench: Wrench, activity: Activity, zap: Zap, message: MessageCircle, chevronDown: ChevronDown,
  chevronLeft: ChevronLeft, chevronRight: ChevronRight, panel: PanelLeft, laptop: Laptop, zoom: ZoomIn,
  key: KeyRound, download: Download, table: Table2, cards: PanelsTopLeft, columns: Columns3, x: X,
  filter: ListFilter, calendar: CalendarDays, list: List, cube: Box,
};

export function icon(name: keyof typeof icons, size = 16): SVGSVGElement {
  const markup = renderToStaticMarkup(
    createElement(icons[name], {
      width: size,
      height: size,
      strokeWidth: 1.75,
      className: "ui-icon",
      "aria-hidden": "true",
      focusable: "false",
    }),
  );
  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return svg;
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
  tip.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - bounds.width - 8)))}px`;
  tip.style.top = `${Math.round(top)}px`;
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

export function completeTooltips(container: HTMLElement): void {
  for (const target of container.querySelectorAll<HTMLElement>("button, input:not([type=hidden]), select, textarea, summary")) {
    if (target.closest("[data-tooltip]")) continue;
    const field = target.closest(".settings-row, .mp-field, .ai-route-row");
    const hint = field?.querySelector(".settings-row-desc, .mp-label, label")?.textContent;
    const message = target.title || target.getAttribute("aria-label") || target.getAttribute("placeholder") || hint || target.textContent;
    if (!message?.trim()) continue;
    target.removeAttribute("title");
    attachTooltip(target.closest<HTMLElement>(".switch") ?? target, message.trim());
  }
}

export function button(
  text: string,
  onClick: () => void,
  options: { primary?: boolean; small?: boolean; ghost?: boolean; danger?: boolean; disabled?: boolean; title?: string; icon?: keyof typeof icons; tooltip?: string; id?: string } = {},
): HTMLButtonElement {
  const btn = el("button", "btn");
  btn.type = "button";
  if (options.primary) btn.classList.add("btn-primary");
  if (options.small) btn.classList.add("btn-sm");
  if (options.ghost) btn.classList.add("btn-ghost");
  if (options.danger) btn.classList.add("btn-danger");
  if (options.disabled) btn.disabled = true;
  if (options.id) btn.id = options.id;
  if (options.icon) btn.append(icon(options.icon, options.small ? 12 : 14));
  attachTooltip(btn, options.tooltip || options.title || (() => btn.textContent ?? ""));
  btn.append(el("span", "btn-label", text));
  btn.addEventListener("click", onClick);
  return btn;
}

export function setButtonLabel(btn: HTMLButtonElement, text: string): void {
  const label = btn.querySelector(".btn-label");
  if (label) label.textContent = text;
  else btn.textContent = text;
}

export function setButtonBusy(btn: HTMLButtonElement, busy: boolean, busyLabel?: string): void {
  const label = btn.querySelector(".btn-label");
  btn.classList.toggle("is-busy", busy);
  btn.setAttribute("aria-busy", String(busy));
  btn.disabled = busy;
  if (busy && busyLabel && label) {
    btn.dataset.busyLabel ??= label.textContent ?? "";
    label.textContent = busyLabel;
  } else if (!busy && label && btn.dataset.busyLabel !== undefined) {
    label.textContent = btn.dataset.busyLabel;
    delete btn.dataset.busyLabel;
  }
}

export function badge(kind: "green" | "indigo" | "warn" | "danger" | "neutral", text: string): HTMLSpanElement {
  return el("span", `badge badge-${kind}`, text);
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

export function setInputValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement !== input && input.value !== value) input.value = value;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
