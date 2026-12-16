import type { LogLine } from "@/types";

export interface FormattedLogLine {
  structured: boolean;
  level: string;
  raw: string;
  message: string;
  localTime: string;
  utcTimestamp: string;
}

const SESSION_ATLAS_LOG_RE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+\[([A-Z]+)\]\s+(.*)$/;
const SYNCTHING_LOG_RE =
  /^(?:\[[^\]]+\]\s+)?(\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(?:\[[^\]]+\]\s+)?(INF|INFO|WRN|WARN|ERR|ERROR|DBG|DEBUG)\b:?\s*(.*)$/;

const LEVEL_ALIASES: Record<string, string> = {
  INF: "INFO",
  INFO: "INFO",
  WRN: "WARN",
  WARN: "WARN",
  ERR: "ERROR",
  ERROR: "ERROR",
  DBG: "DEBUG",
  DEBUG: "DEBUG",
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function normalizeLevel(level: string): string {
  const upper = level.toUpperCase();
  return LEVEL_ALIASES[upper] ?? upper;
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function timestampParts(raw: string): { localTime: string; utcTimestamp: string } {
  const normalized = raw
    .replace(/\//g, "-")
    .replace(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/, "$1T$2");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  if (!hasZone) {
    const match = normalized.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/);
    return {
      localTime: match ? `${match[1]} ${match[2]}` : raw,
      utcTimestamp: "",
    };
  }
  const iso = normalized.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { localTime: raw, utcTimestamp: raw };
  return {
    localTime: formatLocalDate(date),
    utcTimestamp: raw,
  };
}

export function formatLogLine(entry: Pick<LogLine, "level" | "text">): FormattedLogLine {
  const raw = entry.text;
  const trimmed = raw.trim();
  const atlasMatch = trimmed.match(SESSION_ATLAS_LOG_RE);
  if (atlasMatch) {
    const [, timestamp, rawLevel, rest] = atlasMatch;
    return {
      structured: true,
      level: normalizeLevel(rawLevel),
      raw,
      message: rest.replace(/^SessionAtlas:\s?/, ""),
      ...timestampParts(timestamp),
    };
  }
  const syncthingMatch = trimmed.match(SYNCTHING_LOG_RE);
  if (syncthingMatch) {
    const [, timestamp, rawLevel, message] = syncthingMatch;
    return {
      structured: true,
      level: normalizeLevel(rawLevel),
      raw,
      message,
      ...timestampParts(timestamp),
    };
  }
  return {
    structured: false,
    level: normalizeLevel(entry.level),
    raw,
    message: raw,
    localTime: "",
    utcTimestamp: "",
  };
}
