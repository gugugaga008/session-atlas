import { agentDisplayName } from "@/agents";
import { t } from "@/i18n";
import { state } from "@/state";
import type { SessionKey, SessionSummary } from "@/types";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatTimeCell(ms: number): string {
  if (!ms) return "-";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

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

export function titleTooltip(session: Pick<SessionSummary, "title" | "ai_title" | "relative_path">): string {
  const display = titleLabel(session as SessionSummary);
  const orig = originalTitleLabel(session);
  if (!state.prefs.prefer_original_title && session.ai_title?.trim() && orig && orig !== display) {
    return `${t("originalTitlePrefix")}${orig}`;
  }
  return display;
}

export function sessionAgentLabel(session: Pick<SessionSummary, "agent">): string {
  return agentDisplayName(session.agent);
}

export function sessionKey(session: SessionSummary): SessionKey {
  return {
    device_id: session.device_id,
    source_id: session.source_id,
    relative_path: session.relative_path,
  };
}
