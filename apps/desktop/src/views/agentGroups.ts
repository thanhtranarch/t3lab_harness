import type { AgentDescriptor, McpClientId, McpClientInfo } from "@t3lab/protocol";

/**
 * Every agent the Harness knows, in three groups: ready to answer, installed but off (or not
 * answering), and not installed. The chat's agent picker and Connections → Agents use the same.
 */
export type AgentGroup = "ready" | "off" | "missing";

type AgentLike = Pick<AgentDescriptor, "status" | "kind" | "program">;

export function agentGroup(a: AgentLike): AgentGroup {
  if (a.status === "ready") return "ready";
  // A local program (ACP or command agent) that was not found. Remote agents have no program.
  if ((a.kind === "acp" || a.kind === "process") && !a.program) return "missing";
  return "off";
}

export function groupAgents<T extends AgentLike>(list: T[]): Record<AgentGroup, T[]> {
  const out: Record<AgentGroup, T[]> = { ready: [], off: [], missing: [] };
  for (const a of list) out[agentGroup(a)].push(a);
  return out;
}

/**
 * The picker's groups: first "Disciplines", the ready agents made from a discipline profile
 * (Builder → Disciplines), in profile order when `order` is given; then the groups above without
 * them. A discipline agent that is not ready stays in its own group (choosing it explains why).
 */
export function groupPickerAgents<T extends AgentLike & { discipline?: string | undefined }>(list: T[], order: readonly string[] = []): Record<AgentGroup | "disciplines", T[]> {
  const rank = (a: T) => {
    const i = order.indexOf(a.discipline!);
    return i < 0 ? order.length : i;
  };
  const disciplines = list.filter((a) => a.discipline && agentGroup(a) === "ready").sort((x, y) => rank(x) - rank(y));
  return { disciplines, ...groupAgents(list.filter((a) => !disciplines.includes(a))) };
}

/** Apps the Harness can also start as agents: in the picker they are agents, not "use T3Lab from" apps. */
const DRIVEN: Partial<Record<McpClientId, true>> = { "claude-code": true, codex: true, "gemini-cli": true, "copilot-cli": true, opencode: true };

/**
 * Apps that cannot be started from here but can use T3Lab (its tools and its agents) through
 * their MCP settings: the ones on this PC or already connected, connected first.
 */
export function otherApps(apps: McpClientInfo[]): McpClientInfo[] {
  return apps.filter((a) => !DRIVEN[a.id] && (a.found || a.connected)).sort((x, y) => Number(y.connected) - Number(x.connected));
}

/** What a picker option asks for: switch agent, or an action shown in the composer instead. */
export type PickAsk = { kind: "on" | "install"; id: string } | { kind: "app"; id: McpClientId };

export const pickValue = (kind: PickAsk["kind"], id: string) => `${kind}:${id}`;
export const MORE_APPS = "apps:more";

/** A picker value: an agent id (switch to it) or one of the prefixed actions. */
export function parsePick(value: string): { agent: string } | { ask: PickAsk } | { moreApps: true } {
  if (value === MORE_APPS) return { moreApps: true };
  const m = /^(on|install|app):(.+)$/.exec(value);
  if (!m) return { agent: value };
  return { ask: m[1] === "app" ? { kind: "app", id: m[2] as McpClientId } : { kind: m[1] as "on" | "install", id: m[2]! } };
}

/** Opens Connections → Agents at one agent: the panel reads this when it shows. */
const FOCUS_KEY = "t3.agentFocus";
export const AGENT_FOCUS_EVENT = "t3:agent-focus";

export function requestAgentFocus(id: string): void {
  try {
    sessionStorage.setItem(FOCUS_KEY, id);
  } catch {
    // Private mode: the event below still reaches a panel that is already mounted.
  }
  window.dispatchEvent(new CustomEvent(AGENT_FOCUS_EVENT, { detail: id }));
}

/** The agent asked for, if any; it stays asked for until clearAgentFocus (the panel has shown it). */
export function peekAgentFocus(): string | undefined {
  try {
    return sessionStorage.getItem(FOCUS_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearAgentFocus(): void {
  try {
    sessionStorage.removeItem(FOCUS_KEY);
  } catch {
    // Nothing kept.
  }
}
