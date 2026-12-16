// Offline official Agent brand marks. Every SVG is compiled into the bundle
// with Vite's `?raw` import, parsed with DOMParser, and mounted as real vector
// DOM. No runtime network request, no innerHTML, and no shared SVG ids: each
// instance gets a unique suffix so repeated <mask>/<filter>/<linearGradient>
// definitions (Antigravity) cannot collide between list rows.
import claudeRaw from "./assets/agents/claude-color.svg?raw";
import openaiRaw from "./assets/agents/openai.svg?raw";
import deepseekRaw from "./assets/agents/deepseek-color.svg?raw";
import antigravityColorRaw from "./assets/agents/antigravity-color.svg?raw";
import antigravityMonoRaw from "./assets/agents/antigravity.svg?raw";
import piRaw from "./assets/agents/pi.svg?raw";
import brandLogoUrl from "./assets/brand-logo.png";
import gemini from "./assets/agents/gemini-color.svg?raw";
import ollama from "./assets/agents/ollama.svg?raw";
import qwen from "./assets/agents/qwen-color.svg?raw";
import kimi from "./assets/agents/kimi-color.svg?raw";
import azure from "./assets/agents/azure-color.svg?raw";
import openrouter from "./assets/agents/openrouter.svg?raw";

export { brandLogoUrl };

export const providerMarks = [
  { id: "openai", label: "OpenAI", raw: openaiRaw },
  { id: "anthropic", label: "Claude", raw: claudeRaw },
  { id: "deepseek", label: "DeepSeek", raw: deepseekRaw },
  { id: "gemini", label: "Google Gemini", raw: gemini },
  { id: "ollama", label: "Ollama", raw: ollama },
  { id: "qwen", label: "Qwen", raw: qwen },
  { id: "kimi", label: "Kimi", raw: kimi },
  { id: "openrouter", label: "OpenRouter", raw: openrouter },
  { id: "azure", label: "Azure", raw: azure },
];

const SVG_NS = "http://www.w3.org/2000/svg";
const parser = new DOMParser();
let instanceSeq = 0;

const rawByAgent: Record<string, readonly string[]> = {
  claude: [claudeRaw],
  codex: [openaiRaw],
  "deepseek-harness": [deepseekRaw],
  dsh: [deepseekRaw],
  deepseek: [deepseekRaw],
  antigravity: [antigravityColorRaw, antigravityMonoRaw],
  pi: [piRaw],
};

/** Canonical agent ids used by Agent pills, filters and command shortcuts. */
export const AGENT_IDS = ["pi", "deepseek-harness", "codex", "claude", "antigravity"] as const;

const agentNames: Record<string, string> = {
  pi: "Pi",
  "deepseek-harness": "DSH",
  dsh: "DSH",
  deepseek: "DSH",
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
};

export function normalizeAgent(agent: string): string {
  const key = agent.trim().toLowerCase();
  return key === "dsh" || key === "deepseek" ? "deepseek-harness" : key;
}

export function agentDisplayName(agent: string): string {
  const key = normalizeAgent(agent);
  return agentNames[key] ?? key;
}

/** SVG attribute values that may contain `url(#id)` or `#id` references. */
const REFERENCE_ATTRS = [
  "fill",
  "stroke",
  "mask",
  "filter",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "href",
  "xlink:href",
  "style",
];

function namespaceInstanceIds(root: Element): void {
  const suffix = `_ag_${++instanceSeq}`;
  const idMap = new Map<string, string>();
  for (const node of Array.from(root.querySelectorAll("[id]"))) {
    const id = node.getAttribute("id");
    if (!id) continue;
    const next = `${id}${suffix}`;
    idMap.set(id, next);
    node.setAttribute("id", next);
  }
  if (!idMap.size) return;
  const nodes: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const node of nodes) {
    for (const attr of REFERENCE_ATTRS) {
      const value = node.getAttribute(attr);
      if (!value) continue;
      let next = value;
      for (const [oldId, newId] of idMap) {
        next = next.replaceAll(`url(#${oldId})`, `url(#${newId})`);
      }
      if (attr === "href" || attr === "xlink:href") {
        for (const [oldId, newId] of idMap) {
          if (next === `#${oldId}`) next = `#${newId}`;
        }
      }
      if (next !== value) node.setAttribute(attr, next);
    }
  }
}

/**
 * Parses a compiled-in SVG source into a fresh, size-controlled SVG element.
 * Returns null when the source is not a well-formed <svg> document.
 */
export function createSvgFromRaw(raw: string, size: number, className = ""): SVGSVGElement | null {
  const doc = parser.parseFromString(raw, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || doc.getElementsByTagName("parsererror").length > 0) {
    return null;
  }
  namespaceInstanceIds(root);
  // A <title> inside an SVG can surface the browser's native tooltip; the app
  // uses a single custom tooltip layer, so drop it here.
  for (const title of Array.from(root.getElementsByTagName("title"))) title.remove();
  const imported = document.importNode(root, true) as unknown as SVGSVGElement;
  imported.setAttribute("width", String(size));
  imported.setAttribute("height", String(size));
  imported.setAttribute("aria-hidden", "true");
  imported.setAttribute("focusable", "false");
  imported.setAttribute("preserveAspectRatio", "xMidYMid meet");
  imported.removeAttribute("style");
  if (className) imported.setAttribute("class", className);
  return imported;
}

/** Neutral fallback mark for unknown agents (pure DOM, no markup strings). */
function fallbackMark(size: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M12 3 L13.4 10.6 L21 12 L13.4 13.4 L12 21 L10.6 13.4 L3 12 L10.6 10.6 Z");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

/**
 * Official Agent mark inside a fixed neutral chip. `size` is the chip edge:
 * 20px in lists/badges, 28px in cards and section headers.
 */
export function agentBrandIcon(agent: string, size = 20): HTMLElement {
  const chipSize = size >= 26 ? 28 : 20;
  const chip = document.createElement("span");
  chip.className = `agent-icon-chip${chipSize === 28 ? " is-lg" : ""}`;
  chip.dataset.agent = normalizeAgent(agent);
  chip.style.setProperty("--agent-chip-size", `${chipSize}px`);
  const glyph = Math.round(chipSize * 0.72);
  const sources = rawByAgent[normalizeAgent(agent)] ?? [];
  let svg: SVGSVGElement | null = null;
  for (const raw of sources) {
    svg = createSvgFromRaw(raw, glyph, "agent-icon-svg");
    if (svg) break;
  }
  chip.append(svg ?? fallbackMark(glyph));
  return chip;
}

/** App plate mark (same master as the Windows/macOS application icon). */
export function brandLogoIcon(size = 34): HTMLImageElement {
  const img = document.createElement("img");
  img.src = brandLogoUrl;
  img.alt = "";
  img.width = size;
  img.height = size;
  img.className = "brand-logo-img";
  img.setAttribute("aria-hidden", "true");
  img.draggable = false;
  return img;
}
