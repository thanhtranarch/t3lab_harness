/**
 * The agent bar of the composer (CX11, roadmap/w-chat-ux.md W.4.2): the chat's agent (the first chip,
 * picked as today) and up to three more, the way they work together (mode) and the one that can edit.
 * The set holds for the chat until changed; an `@agent` picked in a message adds that agent for that
 * message only (QCX3). Pure functions: ChatView keeps the state, the Core enforces the rules again.
 */
import { MULTI_AGENTS_MAX, multiWriter, type AgentDescriptor, type MultiAgent, type MultiMode } from "@t3lab/protocol";

/** One more agent of the bar (not the chat's own agent, which is the first chip). */
export interface BarAgent {
  agentId: string;
  /** For an agent that chooses its model (the native Assistant on another model). */
  accountId?: string;
  model?: string;
  /** Added by `@name` for the next message only (QCX3). */
  once?: boolean;
}

export interface AgentBarState {
  extra: BarAgent[];
  mode: MultiMode;
  /** The agent marked "Can edit"; undefined: the mode's default (each: first, lead: lead, pipeline: last). */
  editor?: string;
}

export const EMPTY_BAR: AgentBarState = { extra: [], mode: "each" };

/** How many chips the bar may hold now: 4, or less when the IT policy says so (QCX4, QCX5). */
export const barMax = (policyMax?: number): number => Math.max(1, Math.min(MULTI_AGENTS_MAX, policyMax ?? MULTI_AGENTS_MAX));

/** Why an agent cannot be added, or undefined when it can. */
export function addRefusal(bar: AgentBarState, primary: string, agentId: string, max: number): "already" | "full" | undefined {
  if (agentId === primary || bar.extra.some((a) => a.agentId === agentId)) return "already";
  if (1 + bar.extra.length >= max) return "full";
  return undefined;
}

/** Adds an agent at the end (or does nothing when it cannot be added). */
export function addAgent(bar: AgentBarState, primary: string, agent: BarAgent, max: number): AgentBarState {
  if (addRefusal(bar, primary, agent.agentId, max)) return bar;
  return { ...bar, extra: [...bar.extra, agent] };
}

export function removeAgent(bar: AgentBarState, agentId: string): AgentBarState {
  const extra = bar.extra.filter((a) => a.agentId !== agentId);
  const { editor, ...rest } = bar;
  return editor === agentId ? { ...rest, extra } : { ...bar, extra };
}

/** Marks one agent "Can edit" (again on the same agent: back to the mode's default). */
export function toggleEditor(bar: AgentBarState, agentId: string): AgentBarState {
  const { editor, ...rest } = bar;
  return editor === agentId ? rest : { ...bar, editor: agentId };
}

/** After a send: the agents added for one message go. */
export const afterSend = (bar: AgentBarState): AgentBarState => (bar.extra.some((a) => a.once) ? { ...bar, extra: bar.extra.filter((a) => !a.once) } : bar);

/** Every chip in order: the chat's agent first. */
export function barAgents(primary: BarAgent, bar: AgentBarState): BarAgent[] {
  return [primary, ...bar.extra];
}

/** Who can edit, per chip (compare: everyone, each staging apart). */
export function editors(primary: BarAgent, bar: AgentBarState): Set<string> {
  const all = barAgents(primary, bar);
  const w = multiWriter(bar.mode, all.map((a) => ({ agentId: a.agentId, canEdit: a.agentId === bar.editor })));
  return new Set(w === "all" ? all.map((a) => a.agentId) : w ? [w] : []);
}

/** What chat.send gets for a message to several agents; undefined with one chip (a plain send). */
export function sendAgents(primary: BarAgent, bar: AgentBarState): { agents: MultiAgent[]; mode: MultiMode } | undefined {
  const all = barAgents(primary, bar);
  if (all.length < 2) return undefined;
  return {
    mode: bar.mode,
    agents: all.map((a) => ({
      agentId: a.agentId,
      ...(a.accountId && a.model ? { accountId: a.accountId, model: a.model } : {}),
      ...(bar.editor === a.agentId && bar.mode !== "compare" ? { canEdit: true } : {}),
    })),
  };
}

/**
 * Before send (W.4.5): about how many times the cost of one answer this message takes. Each, compare
 * and pipeline: one answer per agent; lead: the lead and its helpers, about the same.
 */
export const costFactor = (bar: AgentBarState): number => 1 + bar.extra.length;

/**
 * The local models of the chips (W.4.5, QCX7): "mixed" when two different local models are picked
 * (the Core refuses it), "queued" when several chips share one local model (they run in turn).
 */
export function localModels(chips: readonly BarAgent[], isLocal: (accountId: string) => boolean): { state: "none" | "queued" | "mixed"; first?: { accountId: string; model: string } } {
  const local = chips.filter((c) => c.accountId && c.model && isLocal(c.accountId)) as Required<Pick<BarAgent, "accountId" | "model">>[];
  const keys = new Set(local.map((c) => `${c.accountId}\u0000${c.model}`));
  const first = local[0] ? { accountId: local[0].accountId, model: local[0].model } : undefined;
  if (keys.size > 1) return { state: "mixed", ...(first ? { first } : {}) };
  if (local.length > 1) return { state: "queued", ...(first ? { first } : {}) };
  return { state: "none" };
}

/** "Use one model for all": every chip that chooses its model gets the first local one. */
export function oneModelForAll(bar: AgentBarState, model: { accountId: string; model: string }): AgentBarState {
  return { ...bar, extra: bar.extra.map((a) => (a.accountId && a.model ? { ...a, ...model } : a)) };
}

/** Agents the "+ agent" menu offers: ready, can be given work, never a Google sign-in, not on the bar yet. */
export function addable(agents: readonly AgentDescriptor[], primary: string, bar: AgentBarState): AgentDescriptor[] {
  return agents.filter((a) => a.status === "ready" && a.delegatable !== false && !a.googleLogin && a.id !== primary && !bar.extra.some((x) => x.agentId === a.id));
}

/** Reads a saved bar (chatPrefs), dropping what is not valid any more. */
export function restoreBar(saved: Partial<AgentBarState> | undefined, max: number): AgentBarState {
  if (!saved) return EMPTY_BAR;
  const mode = saved.mode && ["each", "compare", "lead", "pipeline"].includes(saved.mode) ? saved.mode : "each";
  const extra = (saved.extra ?? []).filter((a) => a && typeof a.agentId === "string" && !a.once).slice(0, Math.max(0, max - 1));
  return { extra, mode, ...(typeof saved.editor === "string" ? { editor: saved.editor } : {}) };
}
