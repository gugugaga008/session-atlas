import { agentDisplayName } from "@/agents";
import { language, t } from "@/i18n";
import { state } from "@/state";
import type { SessionKey, SessionSummary } from "@/types";

// Stagger only the first screen so large result sets are immediately scrollable.
export function sessionEntrance(index: number) {
  if (index >= 12) return undefined;
  return {
    className: "motion-safe:animate-[mira-fade-in_160ms_ease-out_backwards]",
    style: { animationDelay: `${index * 10}ms` },
  };
}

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

type SessionTitleSource = Pick<SessionSummary, "relative_path" | "cwd" | "ai_title" | "snippets"> &
  Partial<Pick<SessionSummary, "agent" | "path" | "project" | "title">>;

export function projectLabel(session: SessionTitleSource): string {
  const antigravity = session.agent?.toLowerCase() === "antigravity";
  function isWorkspace(value: string): boolean {
    if (!value || looksLikeTechnicalPath(value) || UUID_RE.test(value)) return false;
    return !antigravity || !/(?:^|[\\/])brain(?:[\\/]|$)/i.test(value);
  }

  const project = session.project?.trim() ?? "";
  if (isWorkspace(project)) return project;

  const cwd = session.cwd?.trim() ?? "";
  if (!isWorkspace(cwd)) return "-";
  return cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "-";
}

export function projectTooltip(session: SessionSummary): string {
  const lines = [projectLabel(session)];
  for (const candidate of [session.project, session.cwd, session.relative_path, session.path]) {
    const value = candidate?.trim();
    if (value && !lines.includes(value)) lines.push(value);
  }
  return lines.join("\n");
}

function transcriptTitle(session: SessionTitleSource): string {
  for (const snippet of session.snippets ?? []) {
    const parts = snippet.parts?.map((part) => part.text).join("").trim();
    const text = (parts || snippet.text || "").trim().replace(/\s+/g, " ");
    if (!text || /^transcript$/i.test(text) || looksLikeTechnicalPath(text)) continue;
    const chars = Array.from(text);
    return chars.length > 80 ? chars.slice(0, 79).join("") + "…" : text;
  }
  const project = projectLabel(session);
  const id = (session.relative_path.match(UUID_RE) ?? session.path?.match(UUID_RE))?.[0].slice(0, 8);
  const label = project !== "-" ? project : language() === "zh" ? "Antigravity 会话" : "Antigravity session";
  return id ? `${label} · ${id}` : label;
}

export function titleLabel(session: SessionTitleSource, fallback = session.relative_path): string {
  const aiTitle = session.ai_title?.trim();
  if (!state.prefs.prefer_original_title && aiTitle) return aiTitle;
  if (!aiTitle && session.agent?.toLowerCase() === "antigravity" && /^transcript$/i.test(session.title?.trim() ?? "")) {
    return transcriptTitle(session);
  }
  return session.title || fallback;
}

export function originalTitleLabel(session: Pick<SessionSummary, "title" | "relative_path">): string {
  return session.title || session.relative_path;
}

export function titleTooltip(session: Pick<SessionSummary, "title" | "ai_title" | "relative_path">): string {
  const display = titleLabel(session);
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
