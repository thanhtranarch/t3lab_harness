/**
 * AgentTeamService (roadmap/n-agent-teams-plan.md NP.3.2): validation of a team on save, and the
 * team as agentTeams.list shows it, with live member info and `usable`. A missing or unavailable
 * agent never stops a team from loading; it is reported on the member and in `usable`.
 */
import {
  AGENT_TEAM_LIMITS,
  AgentTeamInputSchema,
  type AgentDescriptor,
  type AgentPreset,
  type AgentTeam,
  type AgentTeamInfo,
  type AgentTeamMemberInfo,
  type TeamMemberProblem,
} from "@t3lab/protocol";
import type { z } from "zod";
import type { AgentTeamStore } from "./store.js";

export class AgentTeamError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

export interface AgentTeamServiceDeps {
  store: AgentTeamStore;
  /** The agent as the registry shows it now (policy applied), or undefined when there is none. */
  agent(id: string): AgentDescriptor | undefined;
  /** A saved agent preset, for the model label. */
  preset(id: string): AgentPreset | undefined;
  /** A connected provider account of this id exists. */
  hasAccount(id: string): boolean;
  /** Team chats that still name the team (N02a adds the count; none until then). */
  chatsOf?(teamId: string): number;
}

/** A team input after the schema (defaults filled in). */
export type AgentTeamParsed = z.infer<typeof AgentTeamInputSchema>;

export interface SaveOptions {
  origin?: AgentTeam["origin"];
  templateId?: string;
  /** The Core picks the id of a new team from this text instead of its name (a template). */
  idHint?: string;
}

/** `team-` and a slug of the name, with a number when it is taken (like presetIdFor). */
export function teamIdFor(name: string, taken: (id: string) => boolean): string {
  const slug =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "team";
  let id = `team-${slug}`;
  for (let n = 2; taken(id); n++) id = `team-${slug}-${n}`;
  return id;
}

export class AgentTeamService {
  constructor(private readonly d: AgentTeamServiceDeps) {}

  list(): AgentTeamInfo[] {
    return this.d.store
      .list()
      .map((t) => this.info(t))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): AgentTeamInfo | undefined {
    const t = this.d.store.get(id);
    return t && this.info(t);
  }

  /** Validates (NP.3.2, in order) and saves a new team (no id) or a new revision of a saved one. */
  save(raw: unknown, opts: SaveOptions = {}): AgentTeamInfo {
    // 1. an id names a saved team · at most 50 teams (a new team).
    const have = (raw as { id?: unknown } | null)?.id;
    const cur = typeof have === "string" ? this.d.store.get(have) : undefined;
    if (typeof have === "string" && !cur) throw new AgentTeamError("not_found", "Team not found");
    if (!cur && this.d.store.list().length >= AGENT_TEAM_LIMITS.teams) throw new AgentTeamError("bad_request", `At most ${AGENT_TEAM_LIMITS.teams} teams.`);
    const input = this.check(raw);
    const now = new Date().toISOString();
    const templateId = cur?.templateId ?? opts.templateId;
    const saved: AgentTeam = {
      ...input,
      id: cur?.id ?? teamIdFor(opts.idHint ?? input.name, (x) => !!this.d.store.get(x)),
      origin: cur?.origin ?? opts.origin ?? "user",
      ...(templateId ? { templateId } : {}),
      revision: (cur?.revision ?? 0) + 1,
      createdAt: cur?.createdAt ?? now,
      updatedAt: now,
    };
    this.d.store.save(saved);
    return this.info(saved);
  }

  /**
   * Steps 2 and 3 of the save's validation, without saving (also plan_propose's team check, N03b):
   * the shape (unique agents, the lead is a member), every agent known, none signs in with a Google
   * account, a model only on the Assistant. Throws AgentTeamError with the save's texts.
   */
  check(raw: unknown): AgentTeamParsed {
    // 2. the shape: unique agents, the lead is a member (the schema).
    const parsed = AgentTeamInputSchema.safeParse(raw);
    if (!parsed.success) throw new AgentTeamError("bad_request", parsed.error.issues[0]?.message ?? "Invalid team");
    const input = parsed.data;
    // 3. every agent is known · none signs in with a Google account · a model only on the Assistant.
    for (const m of input.members) {
      const a = this.d.agent(m.agentId);
      if (!a) throw new AgentTeamError("not_found", `Unknown agent: ${m.agentId}`);
      if (a.googleLogin) throw new AgentTeamError("bad_request", `${a.name} signs in with a Google account and cannot be in a team.`);
      if (m.model) {
        if (!a.caps.choosesModel) throw new AgentTeamError("bad_request", `${a.name} has its own model; a model can be set only for the Assistant.`);
        if (!this.d.hasAccount(m.model.accountId)) throw new AgentTeamError("not_found", `Unknown provider account: ${m.model.accountId}`);
      }
    }
    return input;
  }

  remove(id: string): { ok: boolean; chats: number } {
    const chats = this.d.chatsOf?.(id) ?? 0;
    return { ok: this.d.store.delete(id), chats };
  }

  /** The team with live member info; a missing agent is reported, never an error. */
  info(t: AgentTeam): AgentTeamInfo {
    const members = t.members.map((m): AgentTeamMemberInfo => {
      const a = this.d.agent(m.agentId);
      const isLead = m.agentId === t.leadAgentId;
      if (!a) return { ...m, isLead, name: m.agentId, ready: false, problem: "missing", detail: "Missing agent" };
      const problem = problemOf(a, isLead);
      const preset = this.d.preset(m.agentId);
      const modelLabel = m.model?.model ?? (preset ? (preset.modelMode === "auto" ? "Auto" : preset.model) : undefined);
      const detail = a.detail ?? a.delegationLocked;
      return {
        ...m,
        isLead,
        name: a.name,
        kind: a.kind,
        ...(a.vendor ? { vendor: a.vendor } : {}),
        ready: !problem,
        ...(problem ? { problem, ...(detail ? { detail } : {}) } : {}),
        ...(modelLabel ? { modelLabel } : {}),
      };
    });
    const lead = members.find((m) => m.isLead);
    const usable = !!lead && lead.ready;
    return { ...t, members, usable, ...(!usable ? { problem: leadProblem(lead) } : {}) };
  }
}

function problemOf(a: AgentDescriptor, isLead: boolean): TeamMemberProblem | undefined {
  if (a.googleLogin) return "google_login";
  if (a.managed) return "policy";
  if (a.status !== "ready") return "unavailable";
  if (!isLead && a.delegatable === false) return "not_delegatable";
  return undefined;
}

function leadProblem(lead: AgentTeamMemberInfo | undefined): string {
  if (!lead) return "The lead is not a member.";
  if (lead.problem === "missing") return `The lead ${lead.name} is missing.`;
  return `The lead ${lead.name} cannot run${lead.detail ? `: ${lead.detail}` : lead.problem ? ` (${lead.problem})` : ""}.`;
}
