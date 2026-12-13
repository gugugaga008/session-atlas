// Small shared atoms for the table and card views (device pill, agent badge,
// quality flags, local timestamp formatting). Pure DOM, textContent only.
import { attachTooltip, el, icon } from "../../dom";
import { agentBrandIcon, agentDisplayName } from "../../agents";
import { t } from "../../i18n";
import { state } from "../../state";
import type { SearchSnippet, SessionSummary } from "../../types";

export function renderSnippet(
  snippet: SearchSnippet,
  onClick?: (turnIndex: number) => void,
): HTMLElement {
  const row = el("div", "search-snippet");
  const badge = el("span", "search-snippet-turn", t("snippetTurn", { n: snippet.turn_index + 1 }));
  const body = el("span", "search-snippet-text");
  if (snippet.parts && snippet.parts.length > 0) {
    for (const part of snippet.parts) {
      if (part.match) {
        body.append(el("mark", "search-hit", part.text));
      } else {
        body.append(document.createTextNode(part.text));
      }
    }
  } else {
    body.textContent = snippet.text;
  }
  row.append(badge, body);
  if (onClick) {
    row.classList.add("is-clickable");
    row.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick(snippet.turn_index);
    });
  }
  return row;
}

export function devicePill(
  session: { local: boolean; device_label: string; recovered?: boolean },
  small = false,
): HTMLSpanElement {
  const pill = el("span", `device-pill${session.local ? " is-local" : " is-remote"}${small ? " device-pill-sm" : ""}`);
  pill.append(icon(session.recovered ? "archive" : session.local ? "laptop" : "cloud", small ? 9 : 10));
  pill.append(
    el(
      "span",
      "",
      session.recovered
        ? t("filterDeviceRecoveredShort")
        : session.local
          ? t("localOnly")
          : session.device_label || t("remoteDevice"),
    ),
  );
  attachTooltip(
    pill,
    () =>
      session.recovered
        ? t("tipPillRecovered")
        : session.local
          ? t("tipPillLocal")
          : t("tipPillRemote", { name: session.device_label || t("remoteDevice") }),
  );
  return pill;
}

export function accountPill(account?: string, small = false): HTMLSpanElement | null {
  const value = account?.trim();
  if (!value) return null;
  const pill = el("span", `account-pill${small ? " account-pill-sm" : ""}`);
  pill.append(icon("user", small ? 9 : 10), el("span", "account-pill-text", value));
  attachTooltip(pill, () => `${t("metaAccount")}: ${value}`);
  return pill;
}

export function agentChip(agent: string, size = 16): HTMLElement {
  const wrap = el("span", "agent-cell");
  wrap.append(agentBrandIcon(agent, size), el("span", "agent-cell-name", agentDisplayName(agent)));
  return wrap;
}

export function sessionFlags(session: SessionSummary): HTMLSpanElement {
  const flags = el("span", "session-row-flags");
  if (session.has_thinking) {
    const think = el("span", "session-flag");
    think.append(icon("bot", 10));
    attachTooltip(think, () => t("sessionHasThinking"));
    flags.append(think);
  }
  if (session.has_tool_calls) {
    const tools = el("span", "session-flag");
    tools.append(icon("wrench", 10));
    attachTooltip(tools, () => t("sessionHasTools"));
    flags.append(tools);
  }
  if (session.auxiliary) {
    const aux = el("span", "session-flag is-warn");
    aux.append(icon("database", 10));
    attachTooltip(aux, () => t("sessionAux"));
    flags.append(aux);
  }
  return flags;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Local `YYYY-MM-DD HH:mm` used by the dense table. */
export function formatTimeCell(ms: number): string {
  if (!ms) return "-";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Local timestamp with seconds for tooltips. */
export function formatTimeFull(ms: number): string {
  if (!ms) return "-";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "-";
  return `${formatTimeCell(ms)}:${pad(date.getSeconds())}`;
}

export function formatFileFormat(format?: string): string {
  switch (format) {
    case "jsonl":
      return "JSONL";
    case "json":
      return "JSON";
    case "markdown":
      return "MD";
    case "text":
      return t("formatText");
    case "binary":
      return t("formatBinary");
    case "":
    case undefined:
      return "-";
    default:
      return format.toUpperCase();
  }
}

export function projectLabel(session: SessionSummary): string {
  return session.project || session.cwd || session.relative_path;
}

export function titleLabel(session: SessionSummary): string {
  if (!state.prefs.prefer_original_title && session.ai_title?.trim()) {
    return session.ai_title.trim();
  }
  return session.title || session.relative_path;
}

export function originalTitleLabel(session: Pick<SessionSummary, "title" | "relative_path">): string {
  return session.title || session.relative_path;
}

/**
 * Tooltip text for session titles: when an AI short title is active, hovering
 * immediately reveals the original title without opening the session first.
 */
export function titleTooltip(session: Pick<SessionSummary, "title" | "ai_title" | "relative_path">): string {
  const display = titleLabel(session as SessionSummary);
  const orig = originalTitleLabel(session);
  if (!state.prefs.prefer_original_title && session.ai_title?.trim() && orig && orig !== display) {
    return `${t("originalTitlePrefix")}${orig}`;
  }
  return display;
}
