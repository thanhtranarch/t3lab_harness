/**
 * TeamStatusService (roadmap/n-agent-teams-plan.md NP.2.2, NP.2.3, NP.1.2; task N02c): the live
 * status of team chats. `teamChatStatus` is a pure function of the chat, the team, the registry and
 * what is running or waiting now; nothing is stored. The service reads those from the Runner and the
 * Hub, answers `teamChat.status`, and pushes `{ type: "team", status }` to the sockets that asked,
 * at most once per chat per 250 ms.
 *
 * Team state: idle · running · waiting_user (an approval or a question is open in the team chat while
 * the lead works) · failed / stopped (the last run of the chat ended that way, until the next run) ·
 * broken (the team is gone, or the lead is missing or unavailable). Member state: idle · queued ·
 * running · waiting_approval · waiting_question · offline · missing.
 */
import {
  EPHEMERAL_EVENT_TYPES,
  type AgentDescriptor,
  type AgentTeam,
  type BusEvent,
  type Conversation,
  type PermissionRequestedPayload,
  type QuestionAskedPayload,
  type TeamChatStatus,
  type TeamMemberState,
  type TeamMemberStatus,
  type ToolCallPayload,
} from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import type { EventBus } from "../bus/bus.js";
import { problemText } from "./brief.js";
import { memberProblem, teamGoneMessage } from "./runs.js";

/** One push per chat in this time. */
export const TEAM_PUSH_MS = 250;

/** A run going now, as `Runner.opsRuns()` shows it (the part the status reads). */
export interface StatusRun {
  runId: string;
  conversationId: string;
  agentId: string;
  parentRunId?: string;
  coordinator?: "pipeline" | "parallel" | "group" | "recipe" | "multi";
  /** Waiting for a run slot, not running yet. */
  queued?: boolean;
  /** ISO time the run started. */
  since: string;
  tool?: { name: string };
}

/** How a chat's last run ended, with the last tool it called (from the stored events). */
export interface StatusHistory {
  lastEnd?: "finished" | "failed" | "cancelled";
  lastTool?: { name: string; at: string };
}

export interface TeamStatusInput {
  conv: Conversation;
  /** The saved team now; undefined: it was removed. */
  team: AgentTeam | undefined;
  /** The team's name from the chat's `team.attached` note, when the team is gone. */
  fallbackName?: string;
  agent(id: string): AgentDescriptor | undefined;
  runs: StatusRun[];
  /** Open permission requests (any chat; the ones of this chat are used). */
  approvals: BusEvent<PermissionRequestedPayload>[];
  /** Open ask_user questions. */
  questions: BusEvent<QuestionAskedPayload>[];
  /** The member's durable chat, by agent id. */
  memberChats: Record<string, string>;
  /** The team chat's own history (its last root run), and each member chat's by agent id. */
  history: { lead: StatusHistory; members: Record<string, StatusHistory> };
  now: Date;
}

const PROBLEM_STATE: Record<string, TeamMemberState> = { missing: "missing" };

/** The status of one team chat (role lead). Pure. */
export function teamChatStatus(i: TeamStatusInput): TeamChatStatus {
  const ct = i.conv.team;
  if (ct?.role !== "lead") throw new Error("Not a team chat");
  const leadId = ct.leadAgentId;
  const team = i.team;
  const conv = i.conv;

  // Open approvals and questions whose chat is this team chat; `via` names the member that asks.
  const waitingApproval = new Set<string>();
  const waitingQuestion = new Set<string>();
  let waiting = 0;
  for (const e of i.approvals) {
    if (e.conversationId !== conv.id) continue;
    waiting++;
    waitingApproval.add(e.payload.via?.agentId ?? leadId);
  }
  for (const e of i.questions) {
    if (e.conversationId !== conv.id || e.payload.durable) continue;
    waiting++;
    waitingQuestion.add(e.payload.via?.agentId ?? leadId);
  }

  const leadRun = i.runs.find((r) => r.conversationId === conv.id && !r.parentRunId && (r.agentId === leadId || r.coordinator));
  const memberRun = (agentId: string): StatusRun | undefined => {
    const chat = i.memberChats[agentId];
    return chat ? i.runs.find((r) => r.conversationId === chat && !r.coordinator) : undefined;
  };

  const roster = team ? team.members.map((m) => ({ agentId: m.agentId, role: m.role })) : [];
  if (!roster.some((m) => m.agentId === leadId)) roster.unshift({ agentId: leadId, role: "Lead" });
  roster.sort((a, b) => Number(b.agentId === leadId) - Number(a.agentId === leadId));

  const members: TeamMemberStatus[] = roster.map((m) => {
    const isLead = m.agentId === leadId;
    const a = i.agent(m.agentId);
    const run = isLead ? leadRun : memberRun(m.agentId);
    const hist = isLead ? i.history.lead : i.history.members[m.agentId];
    const problem = memberProblem(a, isLead);
    let state: TeamMemberState = "idle";
    let detail: string | undefined;
    if (run) {
      state = waitingApproval.has(m.agentId) ? "waiting_approval" : waitingQuestion.has(m.agentId) ? "waiting_question" : run.queued ? "queued" : "running";
    } else if (problem) {
      state = PROBLEM_STATE[problem] ?? "offline";
      detail = problemText(problem, a?.detail ?? a?.delegationLocked);
    }
    const chat = isLead ? conv.id : i.memberChats[m.agentId];
    return {
      agentId: m.agentId,
      name: a?.name ?? m.agentId,
      role: m.role,
      isLead,
      state,
      ...(detail ? { detail } : {}),
      ...(chat ? { conversationId: chat } : {}),
      ...(run ? { runId: run.runId, since: run.since, ...(run.tool ? { tool: { name: run.tool.name } } : {}) } : {}),
      ...(hist?.lastTool ? { lastTool: { ...hist.lastTool } } : {}),
      ...(hist?.lastEnd ? { lastEnd: hist.lastEnd } : {}),
    };
  });

  // The team state (NP.2.2): a running lead first, then broken, then how the last run ended.
  const leadMember = members.find((m) => m.isLead)!;
  let problem: string | undefined;
  if (!team) problem = teamGoneMessage(ct.teamId);
  else if (!team.members.some((m) => m.agentId === leadId)) problem = `The lead ${leadMember.name} is no longer a member of ${team.name}.`;
  else {
    const p = memberProblem(i.agent(leadId), true);
    if (p) problem = `The lead ${leadMember.name} is not available (${problemText(p, i.agent(leadId)?.detail ?? i.agent(leadId)?.delegationLocked)}).`;
  }
  let state: TeamChatStatus["state"];
  if (leadRun) state = waiting > 0 ? "waiting_user" : "running";
  else if (problem) state = "broken";
  else if (i.history.lead.lastEnd === "failed") state = "failed";
  else if (i.history.lead.lastEnd === "cancelled") state = "stopped";
  else state = "idle";

  return {
    conversationId: conv.id,
    title: conv.title,
    projectId: conv.projectId,
    teamId: ct.teamId,
    teamName: team?.name ?? i.fallbackName ?? ct.teamId,
    leadAgentId: leadId,
    state,
    ...(state === "broken" && problem ? { problem } : {}),
    ...(!team ? { teamGone: true } : {}),
    ...(leadRun ? { runId: leadRun.runId } : {}),
    members,
    waiting,
    ...(ct.plannerSessionId ? { plannerSessionId: ct.plannerSessionId } : {}),
    updatedAt: i.now.toISOString(),
  };
}

export interface TeamStatusDeps {
  store: Store;
  bus: EventBus;
  team(id: string): AgentTeam | undefined;
  agent(id: string): AgentDescriptor | undefined;
  runs(): StatusRun[];
  approvals(): BusEvent<PermissionRequestedPayload>[];
  questions(): BusEvent<QuestionAskedPayload>[];
  now?: () => Date;
}

const END_TYPES = ["run.finished", "run.failed", "run.cancelled"] as const;
const HISTORY_TYPES = ["run.started", ...END_TYPES, "tool.call"];
const ENDS = { "run.finished": "finished", "run.failed": "failed", "run.cancelled": "cancelled" } as const;

export class TeamStatusService {
  private readonly watchers = new Set<(s: TeamChatStatus) => void>();
  private off: (() => void) | undefined;
  private readonly last = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly d: TeamStatusDeps) {}

  /** The status of one chat; undefined when it is not a team chat (role lead). */
  forChat(conversationId: string): TeamChatStatus | undefined {
    const conv = this.d.store.getConversation(conversationId);
    return conv?.team?.role === "lead" ? this.build(conv) : undefined;
  }

  /** The team chats, newest first (at most 100); of one project when given. */
  list(projectId?: string): TeamChatStatus[] {
    return this.d.store.teamChats(projectId, 100).map((c) => this.build(c));
  }

  /** Pushes every change to `send` (one per chat per 250 ms) until the returned function is called. */
  watch(send: (s: TeamChatStatus) => void): () => void {
    this.watchers.add(send);
    this.off ??= this.d.bus.subscribeAll((e) => this.onEvent(e));
    return () => {
      this.watchers.delete(send);
      if (!this.watchers.size) this.stop();
    };
  }

  /** For the Core's shutdown: a socket's close event can come after the database is closed, so no push may be left waiting. */
  close(): void {
    this.watchers.clear();
    this.stop();
  }

  private stop(): void {
    this.off?.();
    this.off = undefined;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** The team chat an event belongs to: its own chat, or the parent of a member's chat. */
  private teamChatOf(conversationId: string): string | undefined {
    const t = this.d.store.getConversation(conversationId)?.team;
    return t?.role === "lead" ? conversationId : t?.role === "member" ? t.parentConversationId : undefined;
  }

  private onEvent(e: BusEvent): void {
    if (EPHEMERAL_EVENT_TYPES.has(e.type) || e.type === "message.created" || e.type === "model.request" || e.type === "model.response" || e.type === "reasoning.summary") return;
    const chat = this.teamChatOf(e.conversationId);
    if (!chat) return;
    const now = Date.now();
    const at = this.last.get(chat);
    if (at === undefined || now - at >= TEAM_PUSH_MS) return this.push(chat);
    if (this.timers.has(chat)) return;
    const timer = setTimeout(() => {
      this.timers.delete(chat);
      this.push(chat);
    }, TEAM_PUSH_MS - (now - at));
    timer.unref?.();
    this.timers.set(chat, timer);
  }

  private push(chat: string): void {
    this.last.set(chat, Date.now());
    const status = this.forChat(chat);
    if (!status) return;
    for (const w of [...this.watchers]) {
      try {
        w(status);
      } catch {
        // A socket's error must not stop the others.
      }
    }
  }

  private history(conversationId: string, root: boolean): StatusHistory {
    const events = this.d.store.events(conversationId, 0, HISTORY_TYPES);
    // Runs with a parent belong to the lead's run; the chat's own state follows its root runs.
    const rootRuns = new Set<string>();
    for (const e of events) if (e.type === "run.started" && e.runId && !(e.payload as { parent?: unknown; coordinator?: unknown }).parent) rootRuns.add(e.runId);
    const out: StatusHistory = {};
    for (const e of events) {
      if (e.type === "tool.call") {
        out.lastTool = { name: (e.payload as ToolCallPayload).name, at: e.ts };
      } else if (e.type !== "run.started" && (!root || (e.runId && rootRuns.has(e.runId)))) {
        out.lastEnd = ENDS[e.type as keyof typeof ENDS];
      } else if (e.type === "run.started" && (!root || (e.runId && rootRuns.has(e.runId)))) {
        delete out.lastEnd;
      }
    }
    return out;
  }

  private build(conv: Conversation): TeamChatStatus {
    const ct = conv.team;
    if (ct?.role !== "lead") throw new Error("Not a team chat");
    const team = this.d.team(ct.teamId);
    const fallbackName = team
      ? undefined
      : (this.d.store.events(conv.id, 0, ["team.attached"]).at(-1)?.payload as { teamName?: string } | undefined)?.teamName;
    const memberChats: Record<string, string> = {};
    const members: Record<string, StatusHistory> = {};
    for (const m of team?.members ?? []) {
      const c = this.d.store.teamMemberChat(conv.id, m.agentId);
      if (c) {
        memberChats[m.agentId] = c.id;
        members[m.agentId] = this.history(c.id, false);
      }
    }
    return teamChatStatus({
      conv,
      team,
      ...(fallbackName ? { fallbackName } : {}),
      agent: (id) => this.d.agent(id),
      runs: this.d.runs(),
      approvals: this.d.approvals(),
      questions: this.d.questions(),
      memberChats,
      history: { lead: this.history(conv.id, true), members },
      now: this.d.now?.() ?? new Date(),
    });
  }
}
