// Pure local SVG QR generation (no network requests, CSP-safe).
import qrcode from "qrcode-generator";

/**
 * Builds an inline SVG element encoding the given text. All modules are drawn
 * as <rect> children of a single SVG; nothing is fetched remotely.
 */
export function buildQrSvg(text: string, moduleSize = 4): SVGSVGElement {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = count * moduleSize;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.classList.add("qr-svg");
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("fill", "#ffffff");
  svg.append(bg);
  const fg = document.createElementNS("http://www.w3.org/2000/svg", "path");
  let path = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        path += `M${col * moduleSize} ${row * moduleSize}h${moduleSize}v${moduleSize}h-${moduleSize}z`;
      }
    }
  }
  fg.setAttribute("d", path);
  fg.setAttribute("fill", "#101828");
  svg.append(fg);
  return svg;
}

/**
 * Derives a stable 6-digit pairing helper code (XXX-XXX) from an invite link.
 * Both sides compute the same value from the same link, so users can visually
 * confirm they are pairing the intended devices. It is a verification aid
 * only: joining still requires the full link (or QR) with pinned certificate.
 */
export function inviteShortCode(link: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < link.length; i++) {
    hash ^= link.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const digits = String(1_000_000 + (hash % 900_000));
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}
