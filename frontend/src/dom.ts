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
