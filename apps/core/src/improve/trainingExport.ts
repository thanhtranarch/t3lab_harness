/**
 * LM11: the training-data export. Approved runs (a thumbs-up, or a change set the user applied) and the
 * projects' saved recipes become chat examples with their tool calls, go through the LM10 scrubber, and
 * are written as JSONL to <data>/training on the user's click. Nothing is built while the consent setting
 * ("Use my approved runs to improve the local model") is off, and nothing is sent anywhere.
 *
 * The hold-out: an example that shares text with the offline BIM eval set (evals/holdout.ts) is left out,
 * so a model trained on the file is still measured on items it has not seen.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ApprovedRun, ApprovedRunMessage, BusEvent, ChangeSetEventPayload, ChangeSetPreviewedPayload, FewShotExample, LearningSettings, MessageCreatedPayload, ToolCallPayload, ToolResultPayload, TrainingExportResult, TrainingExample } from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import { inHoldout } from "../evals/holdout.js";
import { buildTrainingExamples, toJsonl } from "./trainingData.js";

/** The chat of one run as an approved run: the user's message, the answers, the top-level tool calls and their results. */
export function runToApproved(events: BusEvent[], runId: string): ApprovedRun {
  const messages: ApprovedRunMessage[] = [];
  let pending: ApprovedRunMessage | undefined;
  const flush = () => {
    if (pending) messages.push(pending);
    pending = undefined;
  };
  for (const e of events) {
    if (e.type === "message.created") {
      const p = e.payload as MessageCreatedPayload;
      flush();
      messages.push({ role: p.role, text: p.text });
    } else if (e.type === "tool.call") {
      const p = e.payload as ToolCallPayload;
      if (p.parentCallId) continue; // a Code Mode script's inner call: the script call stands for it
      pending ??= { role: "assistant", text: "", toolCalls: [] };
      pending.toolCalls!.push({ id: p.callId, name: p.toolId, args: p.args });
    } else if (e.type === "tool.result") {
      const p = e.payload as ToolResultPayload;
      if (p.parentCallId) continue;
      flush();
      messages.push({ role: "tool", text: p.text, toolCallId: p.callId });
    }
  }
  flush();
  return { runId, messages };
}

/** A saved recipe as an example: the ask, and its first tool call. */
export const recipeToApproved = (e: FewShotExample, i: number): ApprovedRun => ({
  runId: `recipe-${i + 1}`,
  messages: [
    { role: "user", text: e.ask },
    { role: "assistant", text: "", toolCalls: [{ id: "call_1", name: e.call.name, args: e.call.args }] },
  ],
});

/** Runs the user approved: thumbs-up votes and the runs that staged a change set the user applied. */
export function approvedRunIds(store: Store, upVoted: readonly string[], sinceIso = "1970-01-01T00:00:00.000Z"): string[] {
  const ids = new Set(upVoted);
  for (const e of store.recentEvents(["changeset.applied"], sinceIso)) {
    const set = (e.payload as ChangeSetEventPayload).changeSet;
    if (set.autoApplied) continue; // applied by the chat's mode, not by the user's look
    for (const x of store.events(e.conversationId, 0, ["changeset.updated", "changeset.previewed"])) {
      const p = x.payload as Partial<ChangeSetEventPayload & ChangeSetPreviewedPayload>;
      if (x.runId && (p.changeSet?.id ?? p.changeSetId) === set.id) ids.add(x.runId);
    }
  }
  return [...ids];
}

export interface TrainingExportDeps {
  store: Store;
  settings: () => Pick<LearningSettings, "improveLocalModel">;
  /** Run ids with a thumbs-up (autoModel feedback). */
  upVoted: () => string[];
  /** Worked examples from the projects' saved recipes. */
  recipes: () => Promise<FewShotExample[]>;
  /** <data>/training; null in tests (nothing is written). */
  dir: string | null;
  /** The eval set's fingerprints; default the ones shipped with the app. */
  heldOut?: (texts: string[]) => boolean;
  now?: () => Date;
}

export class TrainingExporter {
  /** The last file's text (tests without a folder read it here). */
  lastJsonl = "";

  constructor(private readonly d: TrainingExportDeps) {}

  async export(names: string[] = []): Promise<TrainingExportResult> {
    const removed = { path: 0, email: 0, guid: 0, id: 0, name: 0, project: 0 };
    if (!this.d.settings().improveLocalModel) return { enabled: false, examples: 0, fromRuns: 0, fromRecipes: 0, heldOut: 0, skipped: 0, removed };
    const runs = approvedRunIds(this.d.store, this.d.upVoted())
      .map((id) => runToApproved(this.d.store.runEvents(id), id))
      .filter((r) => r.messages.length);
    const recipes = (await this.d.recipes()).map(recipeToApproved);
    const projectNames = this.d.store.listProjects().map((p) => p.name);
    const opts = { names, projectNames };
    const a = buildTrainingExamples(runs, this.d.settings(), opts);
    const b = buildTrainingExamples(recipes, this.d.settings(), opts);
    for (const p of [a, b]) for (const [k, v] of Object.entries(p.removed)) removed[k as keyof typeof removed] += v;
    const held = this.d.heldOut ?? ((texts: string[]) => inHoldout(texts));
    const textsOf = (e: TrainingExample) => e.messages.flatMap((m) => [m.text, ...(m.toolCalls ?? []).map((c) => JSON.stringify(c.args))]);
    const keep = (list: TrainingExample[]) => list.filter((e) => !held(textsOf(e)));
    const runsKept = keep(a.examples);
    const recipesKept = keep(b.examples);
    const heldOut = a.examples.length - runsKept.length + (b.examples.length - recipesKept.length);
    // Neutral numbers in the file: the order says nothing about when or where a run was made.
    const all = [...runsKept, ...recipesKept].map((e, i) => ({ ...e, runId: `ex-${i + 1}` }));
    const base = { enabled: true, examples: all.length, fromRuns: runsKept.length, fromRecipes: recipesKept.length, heldOut, skipped: a.skipped + b.skipped, removed };
    if (!all.length) return base;
    this.lastJsonl = toJsonl(all);
    if (!this.d.dir) return base;
    mkdirSync(this.d.dir, { recursive: true });
    const stamp = (this.d.now?.() ?? new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = join(this.d.dir, `t3lab-training-${stamp}.jsonl`);
    writeFileSync(`${file}.part`, this.lastJsonl);
    renameSync(`${file}.part`, file);
    return { ...base, file };
  }
}
