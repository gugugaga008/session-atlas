// Responsive card grid (2–4 columns). Shares selection/ordering callbacks with
// the table view so switching views never changes the effective hit set.
import { attachTooltip, el, formatBytes, formatRelative, icon } from "../../dom";
import { agentBrandIcon, agentDisplayName } from "../../agents";
import { language, t } from "../../i18n";
import { sameSessionKey } from "../../state";
import type { SessionSummary } from "../../types";
import {
  accountPill,
  devicePill,
  formatFileFormat,
  formatTimeFull,
  projectLabel,
  renderSnippet,
  sessionFlags,
  titleLabel,
  titleTooltip,
} from "./sessionAtoms";

export interface CardCallbacks {
  onOpen: (session: SessionSummary, turnIndex?: number) => void;
  onToggleRow: (session: SessionSummary, index: number, shift: boolean) => void;
  onExportOne: (session: SessionSummary) => void;
  onLocate: (session: SessionSummary) => void;
  isSelected: (session: SessionSummary) => boolean;
  previewKey: SessionSummary | null;
}

function actionButton(
  iconName: Parameters<typeof icon>[0],
  tooltip: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = el("button", "row-action");
  btn.type = "button";
  btn.append(icon(iconName, 13));
  attachTooltip(btn, () => tooltip);
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

function cardFor(session: SessionSummary, index: number, callbacks: CardCallbacks): HTMLElement {
  const card = el("article", "session-card");
  const selected = callbacks.isSelected(session);
  if (selected) card.classList.add("is-selected");
  if (callbacks.previewKey && sameSessionKey(callbacks.previewKey, session)) {
    card.classList.add("is-previewing");
  }
  card.addEventListener("click", () => callbacks.onOpen(session));

  const head = el("div", "card-top");
  const checkbox = el("input", "row-check card-check");
  checkbox.type = "checkbox";
  checkbox.checked = selected;
  checkbox.setAttribute("aria-label", t("selectRow"));
  checkbox.addEventListener("click", (event) => {
    event.stopPropagation();
    callbacks.onToggleRow(session, index, (event as MouseEvent).shiftKey);
  });
  const agent = el("span", "card-agent");
  agent.append(agentBrandIcon(session.agent, 16), el("span", "card-agent-name", agentDisplayName(session.agent)));

  const ms = session.last_activity_ms ?? session.mtime_ns / 1e6;
  const time = el("span", "card-time", formatRelative(ms, language()));
  attachTooltip(time, () =>
    [
      `${t("metaCreated")}: ${formatTimeFull(session.created_ms ?? session.mtime_ns / 1e6)}`,
      `${t("metaLastActivity")}: ${formatTimeFull(ms)}`,
      `${t("metaLastMessage")}: ${session.last_message_ms ? formatTimeFull(session.last_message_ms) : t("metaTimeUnknown")}`,
      session.time_fallback ? t("timeFallbackTip") : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  head.append(checkbox, agent, devicePill(session, true), el("span", "card-spacer"), sessionFlags(session), time);

  const title = el("div", "card-title", titleLabel(session));
  attachTooltip(title, () => titleTooltip(session));

  const meta = el("div", "card-meta");
  const project = el("span", "card-project", projectLabel(session));
  attachTooltip(project, () => session.cwd || projectLabel(session));
  meta.append(project);
  const accountBadge = accountPill(session.account, true);
  if (accountBadge) meta.append(accountBadge);
  if (session.model) meta.append(el("span", "card-model", session.model));

  const foot = el("div", "card-foot");
  const stats = el("span", "card-stats", t("cardTurns", {
    n: session.turns,
    size: formatBytes(session.size),
    format: formatFileFormat(session.file_format),
  }));
  const actions = el("span", "row-actions card-actions");
  actions.append(
    actionButton("zoom", t("actionPreview"), () => callbacks.onOpen(session)),
    actionButton("download", t("actionExportOne"), () => callbacks.onExportOne(session)),
    actionButton("external", t("locateFile"), () => callbacks.onLocate(session)),
  );
  foot.append(stats, actions);

  if (session.snippets && session.snippets.length > 0) {
    const snippets = el("div", "card-snippets");
    for (const snip of session.snippets.slice(0, 2)) {
      snippets.append(renderSnippet(snip, (turnIdx) => callbacks.onOpen(session, turnIdx)));
    }
    card.append(head, title, meta, snippets, foot);
  } else {
    card.append(head, title, meta, foot);
  }
  return card;
}

export function renderCards(host: HTMLElement, sessions: SessionSummary[], callbacks: CardCallbacks): void {
  host.replaceChildren();
  if (!sessions.length) return;
  const grid = el("div", "session-card-grid");
  sessions.forEach((session, index) => grid.append(cardFor(session, index, callbacks)));
  host.append(grid);
}
