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

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function looksLikeTechnicalPath(value: string): boolean {
  const normalized = value.trim().replace(/\\/g, "/");
  if (!normalized) return false;
  return (
    /\.system_generated(?:\/|$)/i.test(normalized) ||
    /(?:^|\/)transcript(?:_full)?\.jsonl$/i.test(normalized) ||
    (UUID_RE.test(normalized) && (normalized.includes("/") || normalized.endsWith(".jsonl")))
  );
}

export function projectLabel(session: SessionSummary): string {
  const antigravity = session.agent.toLowerCase() === "antigravity";
  const project = session.project?.trim() ?? "";
  if (project && !looksLikeTechnicalPath(project) && !(antigravity && UUID_RE.test(project))) {
    return project;
  }

  const cwd = session.cwd?.trim() ?? "";
  if (cwd && !looksLikeTechnicalPath(cwd)) {
    const base = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() ?? "";
    if (base && !UUID_RE.test(base)) return base;
  }

  const technical = [project, cwd, session.relative_path].some(looksLikeTechnicalPath);
  if (antigravity || technical) {
    const title = (session.title || session.ai_title)?.trim() ?? "";
    if (title && !looksLikeTechnicalPath(title) && !UUID_RE.test(title)) {
      if (title.toLowerCase() === "antigravity") return "Antigravity";
      return title.toLowerCase().startsWith("antigravity") ? title : `Antigravity · ${title}`;
    }
    const match = [project, cwd, session.relative_path].join("\n").match(UUID_RE);
    return match ? `Antigravity · ${match[0].slice(0, 8)}` : "Antigravity";
  }

  return project || cwd || session.relative_path;
}

export function projectTooltip(session: SessionSummary): string {
  const lines = [projectLabel(session)];
  for (const candidate of [session.project, session.cwd, session.relative_path, session.path]) {
    const value = candidate?.trim();
    if (value && !lines.includes(value)) lines.push(value);
  }
  return lines.join("\n");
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
