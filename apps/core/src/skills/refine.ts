/**
 * Refine a skill while in use (roadmap/q-local-model.md Q.7.1, LM24). After a run that used a skill
 * (a skill attachment on its message, or a skills.use call), a user message that reads as a
 * correction ("no, …", "sai rồi …") makes the chat offer a fix to that skill (skills.refineCandidate).
 * Only when the user clicks does skills.refine ask the chat's own model (the run's account and model,
 * through the provider layer; never a fixed model id) for a patch, and store it as an ordinary skill
 * proposal: the chat shows its diff, and nothing is written until the user applies it.
 */
import {
  LEARNING_TRANSCRIPT_CHARS,
  SKILL_REFINE_INSTRUCTION,
  SKILL_REFINE_LABEL,
  looksLikeCorrection,
  parseSkillRefineAnswer,
  refineRunKey,
  skillRefinePrompt,
  type Actor,
  type BusEvent,
  type ChatRequest,
  type InferencePriority,
  type MessageCreatedPayload,
  type RunStartedPayload,
  type Skill,
  type SkillProposal,
  type SkillRefineCandidate,
  type StreamEvent,
  type ToolCallPayload,
} from "@t3lab/protocol";
import { readFileSync } from "node:fs";
import type { Store } from "../bus/store.js";
import { HISTORY_EVENT_TYPES, transcript, turnsFromEvents } from "../context/assembly.js";
import { untilAborted } from "../agents/native.js";
import type { LearningProviders } from "../improve/learning.js";
import type { SkillProposals } from "./proposals.js";
import { SkillError, formatSkill, type SkillStore } from "./skills.js";

/** One refinement gets this long. */
export const REFINE_TIMEOUT_MS = 120_000;

const ME: Actor = { kind: "system", id: "skill-refine", label: SKILL_REFINE_LABEL };

export interface SkillRefinerDeps {
  store: Store;
  skills: SkillStore;
  proposals: SkillProposals;
  /** The provider layer: the corrected run's account and model answer, at chat priority (the user asked for it). */
  providers: Pick<LearningProviders, "account"> & { chat(accountId: string, req: ChatRequest, priority: InferencePriority): AsyncIterable<StreamEvent> };
}

const slugOfId = (id: string) => (id.includes(":") ? id.slice(id.indexOf(":") + 1) : id).toLowerCase();

/** The skills a run used, in order: skill attachments of its message, then skills.use calls. */
export function skillsUsedInRun(events: readonly BusEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.type === "message.created") {
      const p = e.payload as MessageCreatedPayload;
      if (p.role === "user") for (const a of p.attachments ?? []) if (a.skill?.id) out.push(slugOfId(a.skill.id));
    } else if (e.type === "tool.call") {
      const p = e.payload as ToolCallPayload;
      const name = (p.args as { name?: unknown } | undefined)?.name;
      if (p.server === "skills" && p.name === "use" && typeof name === "string" && name.trim()) out.push(name.trim().replace(/^[/$]/, "").toLowerCase());
    }
  }
  return out;
}

export class SkillRefiner {
  constructor(private readonly d: SkillRefinerDeps) {}

  /** The chat's latest message when it corrects a run that used a skill; null otherwise. */
  candidate(conversationId: string): SkillRefineCandidate | null {
    const conv = this.d.store.getConversation(conversationId);
    if (!conv) return null;
    const events = this.d.store.events(conversationId, 0, ["message.created", "run.started"]);
    const lastUser = [...events].reverse().find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "user");
    if (!lastUser) return null;
    const m = lastUser.payload as MessageCreatedPayload;
    if (!looksLikeCorrection(m.text)) return null;
    // The run before the correction: the one it corrects.
    const before = events.filter((e) => e.type === "run.started" && e.seq < lastUser.seq && e.runId && e.runId !== lastUser.runId);
    const run = before.at(-1);
    if (!run?.runId) return null;
    const used = skillsUsedInRun(this.d.store.runEvents(run.runId));
    const skills = this.d.skills.list(conv.projectId ?? undefined);
    const skill = [...used].reverse().map((slug) => skills.find((s) => s.slug === slug)).find((s): s is Skill => !!s && !!s.body.trim());
    if (!skill) return null;
    const p = this.d.proposals.forRun(refineRunKey(m.messageId));
    return {
      conversationId, messageId: m.messageId, runId: run.runId, skillId: skill.id, slug: skill.slug, name: skill.name, shared: !!skill.team,
      ...(p ? { proposal: { id: p.id, status: p.status } } : {}),
    };
  }

  /** The model the chat used for the corrected run (its run.started, else its answer). */
  private modelOf(runId: string): { accountId: string; model: string } | undefined {
    const events = this.d.store.runEvents(runId);
    const started = events.find((e) => e.type === "run.started") as BusEvent<RunStartedPayload> | undefined;
    const answer = [...events].reverse().find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant" && (e.payload as MessageCreatedPayload).accountId && (e.payload as MessageCreatedPayload).model);
    const a = answer?.payload as MessageCreatedPayload | undefined;
    const pick = started?.payload.accountId && started.payload.model ? { accountId: started.payload.accountId, model: started.payload.model } : a ? { accountId: a.accountId!, model: a.model! } : undefined;
    return pick && this.d.providers.account(pick.accountId) ? pick : undefined;
  }

  /** The user asked for a fix: one model call, then a proposal (nothing is written). */
  async refine(conversationId: string, messageId: string, skillId: string): Promise<SkillProposal> {
    const c = this.candidate(conversationId);
    if (!c || c.messageId !== messageId || c.skillId !== skillId) throw new SkillError("bad_request", "This correction can no longer refine the skill: the chat has moved on.");
    if (c.proposal) {
      const p = this.d.proposals.get(c.proposal.id);
      if (p) return p;
    }
    const pick = this.modelOf(c.runId);
    if (!pick) throw new SkillError("bad_request", "The chat's model for that run is not known here. Pick a model in the chat and try again.");
    const projectId = this.d.store.getConversation(conversationId)?.projectId ?? null;
    const skill = this.d.skills.get(skillId, projectId ?? undefined);
    let skillText: string;
    try {
      skillText = skill.path && skill.source !== "built-in" ? readFileSync(skill.path, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n") : formatSkill(skill);
    } catch {
      skillText = formatSkill(skill);
    }
    const all = this.d.store.events(conversationId, 0, HISTORY_EVENT_TYPES);
    const at = all.find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).messageId === messageId);
    const history = at ? all.filter((e) => e.seq <= at.seq) : all;
    const correction = at ? (at.payload as MessageCreatedPayload).text : "";
    const prompt = skillRefinePrompt({ slug: skill.slug, skillText, correction, transcript: transcript(turnsFromEvents(history, 0).slice(-3), LEARNING_TRANSCRIPT_CHARS) });
    const signal = AbortSignal.timeout(REFINE_TIMEOUT_MS);
    const req: ChatRequest = { model: pick.model, messages: [{ role: "system", parts: [{ type: "text", text: SKILL_REFINE_INSTRUCTION }] }, { role: "user", parts: [{ type: "text", text: prompt }] }], signal };
    let text = "";
    let failed: string | undefined;
    try {
      for await (const ev of untilAborted(this.d.providers.chat(pick.accountId, req, "chat"), signal)) {
        if (ev.type === "text_delta") text += ev.text;
        else if (ev.type === "error") failed = ev.message;
      }
    } catch (err) {
      failed = err instanceof Error ? err.message : String(err);
    }
    if (signal.aborted && !failed) failed = `no answer within ${REFINE_TIMEOUT_MS / 1000} s`;
    if (failed) throw new SkillError("bad_request", `The model could not propose a fix: ${failed.slice(0, 300)}`);
    const answer = parseSkillRefineAnswer(text);
    if (!answer) throw new SkillError("bad_request", `The model proposed no change to /${skill.slug}.`);
    return this.d.proposals.propose({
      action: "patch", slug: skill.slug, patch: { old: answer.old, new: answer.new }, ...(answer.reason ? { reason: answer.reason } : {}),
      projectId, agentLabel: SKILL_REFINE_LABEL, from: ME, runKey: refineRunKey(messageId),
      source: { conversationId, messageId, runId: c.runId }, afterRun: true,
    });
  }
}
