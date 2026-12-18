/**
 * Skill proposals (docs/architecture.md 11, skills): an agent (skills.propose, or skill_propose
 * through the Hub) or the learning review proposes a new skill or a patch to one. A proposal is a
 * row that waits for the user, like a memory proposal; the chat and the Skills screen show it with
 * a diff. Apply is the user's skills.save (UI token only) with the proposal's id; nothing here
 * writes a skill file. A proposal always targets the project's .t3lab/skills folder (or the user's
 * skills when the project has no folder), never a .claude/skills folder. At most
 * SKILL_PROPOSALS_PER_RUN per chat run, its delegates and its learning review included.
 */
import { readFileSync } from "node:fs";
import {
  MAX_SKILL_CHARS,
  SKILL_PROPOSALS_PER_RUN,
  SKILL_SLUG,
  SkillInputSchema,
  applySkillPatch,
  renderSkill,
  scanText,
  type Actor,
  type Skill,
  type SkillProposal,
  type SkillProposalAction,
  type SkillProposalStatus,
  type SkillProposedPayload,
  type SkillResolvedPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import type { Db } from "../db/database.js";
import { SkillError, formatSkill, parseSkill, type SkillStore } from "./skills.js";

interface Row {
  id: string;
  project_id: string | null;
  action: string;
  slug: string;
  body_json: string;
  status: string;
  run_id: string | null;
  conversation_id: string | null;
  created_at: string;
  updated_at: string;
}

type Body = Omit<SkillProposal, "id" | "action" | "slug" | "projectId" | "status" | "createdAt" | "updatedAt">;

const toProposal = (r: Row): SkillProposal => ({
  ...(JSON.parse(r.body_json) as Body),
  id: r.id,
  action: r.action as SkillProposalAction,
  slug: r.slug,
  projectId: r.project_id,
  status: r.status as SkillProposalStatus,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface ProposeInput {
  action: SkillProposalAction;
  slug: string;
  /** create: the whole skill file (front matter and steps), or only the steps. */
  content?: string;
  /** patch: exact text of the skill file and what replaces it. */
  patch?: { old: string; new: string };
  reason?: string;
  projectId: string | null;
  /** Who proposes. */
  agentLabel: string;
  from: Actor;
  /** The chat run the proposal counts against (the chat's run, also for a delegate). */
  runKey: string;
  /** The chat and message it came from; the skill.proposed event goes to that chat. */
  source?: { conversationId: string; messageId: string; runId: string };
  via?: SkillProposedPayload["via"];
  /** Proposed after the run ended (the learning review): the event is not one of the run's own. */
  afterRun?: boolean;
}

const USER: Actor = { kind: "user", id: "user", label: "You" };

export class SkillProposals {
  constructor(
    private readonly db: Db,
    private readonly skills: SkillStore,
    private readonly o: { projectFolder: (projectId: string) => string | null | undefined; userSkills: boolean; bus?: EventBus; now?: () => Date },
  ) {}

  private now(): string {
    return (this.o.now?.() ?? new Date()).toISOString();
  }

  get(id: string): SkillProposal | undefined {
    const r = this.db.prepare("SELECT * FROM skill_proposal WHERE id = ?").get(id) as Row | undefined;
    return r && toProposal(r);
  }

  /** Proposals that wait: of this project and those without one, oldest first. Without a project: all. */
  pending(projectId?: string): SkillProposal[] {
    const rows = (projectId
      ? this.db.prepare("SELECT * FROM skill_proposal WHERE status = 'proposed' AND (project_id IS NULL OR project_id = ?) ORDER BY created_at, rowid").all(projectId)
      : this.db.prepare("SELECT * FROM skill_proposal WHERE status = 'proposed' ORDER BY created_at, rowid").all()) as unknown as Row[];
    return rows.map(toProposal);
  }

  /** The latest proposal made under a run key (a chat run, or one correction: refineRunKey). */
  forRun(runKey: string): SkillProposal | undefined {
    const r = this.db.prepare("SELECT * FROM skill_proposal WHERE run_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(runKey) as Row | undefined;
    return r && toProposal(r);
  }

  /** Proposals made for a chat run so far. */
  countForRun(runKey: string): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM skill_proposal WHERE run_id = ?").get(runKey) as { n: number }).n);
  }

  /** Where a proposal is saved: the project's .t3lab/skills when the project has a folder, else the user's skills. */
  private target(projectId: string | null): "project" | "user" {
    if (projectId && this.o.projectFolder(projectId)) return "project";
    if (this.o.userSkills) return "user";
    throw new SkillError("bad_request", "Not proposed: this chat's project has no folder, and user skills are not available here.");
  }

  /** The text of a skill as a patch sees it: its file, or the skill written out when it has none. */
  currentText(existing: Skill): string {
    try {
      return existing.path && existing.source !== "built-in" ? readFileSync(existing.path, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n") : formatSkill(existing);
    } catch {
      return formatSkill(existing);
    }
  }

  /** Checks and stores a proposal; throws a SkillError the agent can act on. */
  propose(input: ProposeInput): SkillProposal {
    const slug = input.slug.trim().replace(/^[/$]/, "").toLowerCase();
    if (!SKILL_SLUG.test(slug)) throw new SkillError("bad_request", "slug must be lower-case letters, digits and -, e.g. check-door-tags.");
    if (this.countForRun(input.runKey) >= SKILL_PROPOSALS_PER_RUN) {
      throw new SkillError("forbidden", `Not proposed: this chat run already proposed ${SKILL_PROPOSALS_PER_RUN === 1 ? "a skill" : `${SKILL_PROPOSALS_PER_RUN} skills`}, the most one run may. Mention the idea in your answer instead.`);
    }
    const projectId = input.projectId;
    const existing = this.skills.list(projectId ?? undefined).find((s) => s.slug === slug);
    let before = "";
    let after: string;
    let source: "project" | "user";
    if (input.action === "create") {
      if (existing) throw new SkillError("bad_request", `A skill /${slug} exists already. Propose a patch to it (action "patch"), or pick another slug.`);
      const content = (input.content ?? "").replace(/\r\n/g, "\n").trim();
      if (!content) throw new SkillError("bad_request", "content is required for create: the skill file (--- name: … description: … ---, then the steps).");
      source = this.target(projectId);
      after = content.startsWith("---") ? `${content}\n` : formatSkill({ name: slug, description: "", arguments: [], body: content });
    } else {
      if (!existing) throw new SkillError("not_found", `No skill /${slug} to patch. Skills: ${this.skills.list(projectId ?? undefined).map((s) => s.slug).join(", ") || "none"}.`);
      if (!input.patch) throw new SkillError("bad_request", "patch is required for a patch: { old, new } with the exact text to replace.");
      // A skill of this project's .t3lab folder or of the user's skills is patched in place; a built-in
      // or a Claude Code skill gets a copy of the same name, which then takes its place here.
      const inPlace = (existing.source === "project" || existing.source === "user") && !existing.claude && !existing.command;
      source = inPlace ? (existing.source as "project" | "user") : this.target(projectId);
      before = this.currentText(existing);
      try {
        after = applySkillPatch(before, input.patch.old, input.patch.new);
      } catch (err) {
        throw new SkillError("bad_request", err instanceof Error ? err.message : String(err));
      }
      if (after === before) throw new SkillError("bad_request", "The patch changes nothing.");
    }
    const parsed = parseSkill(after, slug, source);
    if (!parsed.body.trim()) throw new SkillError("bad_request", "The skill has no steps after the front matter.");
    if (parsed.body.length >= MAX_SKILL_CHARS) throw new SkillError("bad_request", `The skill is too long (at most ${MAX_SKILL_CHARS} characters of steps).`);
    try {
      renderSkill({ name: parsed.name, body: parsed.body, arguments: parsed.arguments.map((a) => ({ ...a, required: false })) }, {});
    } catch (err) {
      throw new SkillError("bad_request", err instanceof Error ? err.message : String(err));
    }
    const skill = SkillInputSchema.parse({
      slug, source, ...(source === "project" && projectId ? { projectId } : {}),
      name: parsed.name, description: parsed.description, arguments: parsed.arguments, ...(parsed.agent ? { agent: parsed.agent } : {}), body: parsed.body,
    }) as SkillProposal["skill"];
    const flags = scanText(after).findings;
    const body: Body = {
      skill, before, after, ...(existing && input.action === "patch" ? { baseId: existing.id, ...(existing.team ? { shared: true } : {}) } : {}), agentLabel: input.agentLabel,
      ...(input.reason?.trim() ? { reason: input.reason.trim().slice(0, 500) } : {}), flags, ...(input.source ? { source: input.source } : {}),
    };
    const id = `skp_${ulid()}`;
    const ts = this.now();
    this.db
      .prepare("INSERT INTO skill_proposal (id, project_id, action, slug, body_json, status, run_id, conversation_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?)")
      .run(id, projectId, input.action, slug, JSON.stringify(body), input.runKey, input.source?.conversationId ?? null, ts, ts);
    const proposal = this.get(id)!;
    if (input.source && this.o.bus) {
      this.o.bus.publish<SkillProposedPayload>({
        conversationId: input.source.conversationId, ...(input.afterRun ? {} : { runId: input.source.runId }), type: "skill.proposed", from: input.from, to: { kind: "system", id: "skills", label: "Skills" },
        payload: { proposal, ...(input.via ? { via: input.via } : {}) },
      });
    }
    return proposal;
  }

  private resolve(id: string, status: "applied" | "rejected", skillId?: string): SkillProposal {
    const p = this.get(id);
    if (!p) throw new SkillError("not_found", "This skill proposal is gone.");
    if (p.status !== "proposed") throw new SkillError("bad_request", `This skill proposal was ${p.status} already.`);
    this.db.prepare("UPDATE skill_proposal SET status = ?, updated_at = ? WHERE id = ?").run(status, this.now(), id);
    const next = this.get(id)!;
    if (p.source && this.o.bus) {
      this.o.bus.publish<SkillResolvedPayload>({
        conversationId: p.source.conversationId, type: "skill.resolved", from: USER, to: { kind: "system", id: "skills", label: "Skills" },
        payload: { proposalId: id, status, ...(skillId ? { skillId } : {}) },
      });
    }
    return next;
  }

  /** The user's skills.save with this proposal's id wrote the skill. */
  applied(id: string, skillId: string): SkillProposal {
    return this.resolve(id, "applied", skillId);
  }

  reject(id: string): SkillProposal {
    return this.resolve(id, "rejected");
  }
}
