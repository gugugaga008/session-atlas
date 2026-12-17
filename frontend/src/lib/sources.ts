import type { Source } from "@/types";

export const agentMeta: Record<string, { name: string; color: string }> = {
  antigravity: { name: "Antigravity", color: "#2563eb" },
  claude: { name: "Claude Code", color: "#c2613a" },
  codex: { name: "Codex", color: "#0f766e" },
  "deepseek-harness": { name: "DSH", color: "#4f46e5" },
  pi: { name: "Pi", color: "#7c3aed" },
};

export function agentInfo(agent: string): { name: string; color: string } {
  return agentMeta[agent.toLowerCase()] ?? { name: agent, color: "#71717a" };
}

export function groupSourcesByAgent(sources: Source[]): Map<string, Source[]> {
  const groups = new Map<string, Source[]>();
  for (const source of sources) {
    const key = source.agent.trim().toLowerCase();
    const list = groups.get(key);
    if (list) list.push(source);
    else groups.set(key, [source]);
  }
  return groups;
}

export function sourceDisplayName(source: Source): string {
  const leaf = source.path.split(/[\\/]/).filter(Boolean).pop() || source.agent;
  return `${agentInfo(source.agent).name} · ${leaf}`;
}
