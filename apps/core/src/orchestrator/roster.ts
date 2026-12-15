import { NATIVE_AGENT_ID, PRESET_ID_PREFIX, type AgentDescriptor } from "@t3lab/protocol";

/** At most this many agents are named in the Assistant's instructions; agents_list has the rest. */
export const ROSTER_MAX = 20;

/**
 * The user's own agents (agent presets and discipline agents) as a few lines of the Assistant's
 * instructions, so a plain chat uses them: the Assistant hands a matching task to the agent made
 * for it, and splits work with several parts across them. Empty when there is none ready.
 */
export function rosterText(agents: AgentDescriptor[]): string {
  const mine = agents.filter((a) => a.id !== NATIVE_AGENT_ID && a.id.startsWith(PRESET_ID_PREFIX) && a.status === "ready" && a.enabled !== false);
  if (!mine.length) return "";
  const lines = mine.slice(0, ROSTER_MAX).map((a) => `- ${a.id}: ${a.name}${a.discipline ? ` (${a.discipline})` : ""}${a.description ? ` — ${a.description.replace(/\s+/g, " ").slice(0, 160)}` : ""}`);
  return [
    "The user made these agents for their work. Use them:",
    ...lines,
    ...(mine.length > ROSTER_MAX ? [`(${mine.length - ROSTER_MAX} more in agents_list.)`] : []),
    "When a task, or a part of it, fits one of them, give it to that agent with agent_delegate instead of doing it yourself. " +
      "When a task has parts for several of them (for example several disciplines), run them together with subagents_run, then put their answers together for the user.",
  ].join("\n");
}
