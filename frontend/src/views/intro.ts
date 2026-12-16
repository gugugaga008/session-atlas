import { brandLogoIcon, agentBrandIcon, createSvgFromRaw, providerMarks } from "../agents";
import { inDesktop, openUrl } from "../api";
import { changesSince, compareVersions, startupFlow, type Feature } from "../changelog";
import { attachTooltip, button, el, icon } from "../dom";
import { language, t } from "../i18n";
import { APP_VERSION } from "../version";

const seenKey = "sessionatlas.lastSeenVersion";
export const welcomeKey = "sessionatlas.onboardingComplete";

export function remember(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { return; }
}

export function startIntro(created: string | undefined, welcome: () => void): void {
  let seen: string | null;
  let done: boolean;
  try {
    seen = localStorage.getItem(seenKey);
    done = localStorage.getItem(welcomeKey) === "1";
  } catch { return; }
  const flow = startupFlow(seen, APP_VERSION, created, done);
  if (flow.kind === "news") openNews(flow.previous);
  else {
    if (!seen) remember(seenKey, APP_VERSION);
    if (flow.kind === "welcome") welcome();
  }
}

export function introPanel(title: string, dismiss: () => void) {
  if (document.querySelector(".intro-layer")) return;
  const layer = el("div", "modal-backdrop intro-layer");
  const panel = el("section", "modal-card intro-panel");
  const previous = document.activeElement;
  const shell = document.querySelector<HTMLElement>(".shell");
  if (shell) shell.inert = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", title);
  panel.tabIndex = -1;
  const close = () => {
    layer.remove();
    window.removeEventListener("keydown", keydown, true);
    if (shell) shell.inert = false;
    dismiss();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  };
  function keydown(event: KeyboardEvent) {
    if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && ["k", "b"].includes(event.key.toLowerCase()))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") close();
    }
    if (event.key !== "Tab") return;
    const targets = [...panel.querySelectorAll<HTMLElement>("button:enabled,input:enabled,summary")].filter((node) => node.getClientRects().length);
    const first = targets[0];
    const last = targets.at(-1);
    if (event.shiftKey ? [panel, first].includes(document.activeElement as HTMLElement) : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
  window.addEventListener("keydown", keydown, true);
  layer.append(panel);
  document.body.append(layer);
  panel.focus();
  return { panel, close };
}

function illustration(kind: Feature["preview"]): HTMLElement {
  const art = el("div", `intro-art art-${kind}`);
  art.setAttribute("aria-hidden", "true");
  if (kind === "scan") {
    for (const [agent, name] of [["claude", "Claude Code"], ["codex", "Codex"], ["pi", "Pi"]]) {
      const line = el("div", "art-line");
      line.append(agentBrandIcon(agent), el("strong", "", name), el("span", "art-meter"), icon("check", 14));
      art.append(line);
    }
  } else if (kind === "brands") {
    for (const mark of providerMarks.slice(0, 5)) {
      const tile = el("span", "art-tile");
      tile.append(createSvgFromRaw(mark.raw, 24) ?? icon("bot"));
      art.append(tile);
    }
  } else {
    for (const glyph of ["sun", "folder", "archive", "check"] as const) {
      const tile = el("span", "art-tile");
      tile.append(icon(glyph, 18));
      art.append(tile);
    }
  }
  return art;
}

export function openNews(previous: string | null = null): void {
  const dialog = introPanel(t("whatsNew"), () => {
    try {
      const stored = localStorage.getItem(seenKey);
      if (stored && compareVersions(stored, APP_VERSION) > 0) return;
    } catch {}
    remember(seenKey, APP_VERSION);
  });
  if (!dialog) return;
  const { panel, close } = dialog;
  const lang = language();
  const history = changesSince(previous, APP_VERSION);
  const head = el("header", "intro-head");
  const title = el("div", "intro-title");
  title.append(el("h2", "", t("updatedTo", { version: APP_VERSION })),
    el("p", "", previous ? t("sinceVersion", { version: previous.replace(/^v/, "") }) : t("whatsNew")));
  const dismiss = el("button", "icon-btn");
  dismiss.append(icon("x"));
  dismiss.setAttribute("aria-label", t("gotIt"));
  attachTooltip(dismiss, t("gotIt"));
  dismiss.onclick = close;
  head.append(brandLogoIcon(44) ?? icon("archive"), title, dismiss);
  const content = el("div", "intro-scroll");
  const grid = el("div", "news-grid");
  const details = el("details", "news-summary");
  const summary = el("summary", "", t("fullNotes"));
  attachTooltip(summary, t("toggleNotes"));
  details.append(summary);
  for (const release of history) {
    const list = el("ul");
    for (const feature of release.features) {
      const card = el("article", "news-card");
      const copy = el("div");
      const [name, description] = feature[lang];
      copy.append(el("h3", "", name), el("p", "", description));
      card.append(copy, illustration(feature.preview));
      grid.append(card);
      list.append(el("li", "", description));
    }
    for (const detail of release.details) list.append(el("li", "", detail[lang]));
    details.append(el("strong", "", `v${release.version}`), list);
  }
  content.append(grid, details);
  const footer = el("footer", "intro-foot");
  const url = `https://github.com/gugugaga008/session-atlas/releases/tag/v${APP_VERSION}`;
  footer.append(button("GitHub Release", () => {
    if (inDesktop()) void openUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }, { ghost: true, icon: "external", tooltip: t("viewRelease") }), button(t("gotIt"), close, { primary: true, icon: "check" }));
  panel.append(head, content, footer);
}
