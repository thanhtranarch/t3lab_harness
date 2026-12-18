/**
 * LM27: the optimizer works on the text of one skill, measured on the offline BIM eval set
 * (evals/bim). The skill text goes after the set's instructions; an optimizer model reads what
 * failed in one eval group and writes new texts; each is measured on the same group. A candidate
 * wins only if the group's score is not worse, the cost (tokens per item) is not higher, and it is
 * better in one of the two; with the set guard on, the whole set's score must not be worse either.
 *
 * Nothing is applied: the winner is a proposal the user reviews (`pnpm eval:bim --skill`).
 */
import { z } from "zod";
import { MAX_SKILL_CHARS } from "@t3lab/protocol";
import type { BimGroup, BimItem, BimItemResult, BimSet } from "../evals/bim.js";

export interface SkillText {
  name: string;
  text: string;
}

export interface SkillScore {
  items: number;
  /** Mean item score, 0..1. */
  score: number;
  /** Input + output tokens per item. */
  tokensPerItem: number;
  avgMs: number;
}

export interface SkillCandidateResult {
  text: string;
  rationale: string;
  group: SkillScore;
  set?: SkillScore;
  /** Why it lost, when it did. */
  lost?: string;
}

export interface SkillOptimizeResult {
  skill: string;
  group: string;
  base: { group: SkillScore; set?: SkillScore };
  candidates: SkillCandidateResult[];
  best?: number;
}

/** The set's instructions with the skill after them. */
export function withSkill(system: string, skill: SkillText): string {
  return `${system.trim()}\n\nSkill "${skill.name}" (follow it when the request fits):\n${skill.text.trim()}`;
}

export function skillScore(results: readonly BimItemResult[]): SkillScore {
  const n = Math.max(1, results.length);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    items: results.length,
    score: r3(results.reduce((s, r) => s + r.score, 0) / n),
    tokensPerItem: Math.round(results.reduce((s, r) => s + (r.inputTokens ?? 0) + (r.outputTokens ?? 0), 0) / n),
    avgMs: Math.round(results.reduce((s, r) => s + r.durationMs, 0) / n),
  };
}

/** The request to the optimizer model: the skill, the group and what failed. */
export function skillOptimizerPrompt(skill: SkillText, group: BimGroup, results: readonly BimItemResult[], n: number): string {
  const rows = results.map((r) => {
    const item = group.items.find((i) => i.id === r.id);
    return { item: r.id, question: item?.prompt.slice(0, 300), score: r.score, failedChecks: r.checks.filter((c) => !c.ok).map((c) => c.label), answer: r.answer.slice(0, 300), ...(r.error ? { error: r.error.slice(0, 200) } : {}) };
  });
  return [
    "You improve the text of one skill: instructions an AI assistant for BIM engineers follows when a request fits.",
    `It was tested on the eval group "${group.group}" (${group.title}): ${group.description}`,
    `Write up to ${n} new versions of the skill text that should raise the score first, then use fewer tokens.`,
    "Keep it general: never put the answer to a test question in it. Keep what already works. Plain text, at most 4000 characters.",
    `Skill name: ${skill.name}`,
    `Current text:\n${skill.text.slice(0, MAX_SKILL_CHARS)}`,
    `Results: ${JSON.stringify(rows)}`,
    'Reply with JSON only: {"candidates":[{"text":"...","rationale":"one sentence"}]}',
  ].join("\n\n");
}

const Candidates = z.object({ candidates: z.array(z.object({ text: z.string().min(1).max(MAX_SKILL_CHARS), rationale: z.string().max(600).default("") })).max(8) });

/** The optimizer's reply: new, non-empty texts within the skill size, at most n. */
export function parseSkillCandidates(text: string, base: SkillText, n: number): { text: string; rationale: string }[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The optimizer model did not answer with JSON");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("The optimizer model's JSON does not parse");
  }
  const parsed = Candidates.safeParse(raw);
  if (!parsed.success) throw new Error(`The optimizer's JSON does not fit: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const seen = new Set([base.text.trim()]);
  const out: { text: string; rationale: string }[] = [];
  for (const c of parsed.data.candidates) {
    const t = c.text.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push({ text: t, rationale: c.rationale || "Proposed by the optimizer model." });
    if (out.length >= n) break;
  }
  return out;
}

/** Why a candidate does not win over the base on the group, or undefined when it does. */
export function skillLoss(base: SkillScore, c: SkillScore): string | undefined {
  if (c.score < base.score) return `score ${c.score} < ${base.score}`;
  if (c.tokensPerItem > base.tokensPerItem) return `tokens per item ${c.tokensPerItem} > ${base.tokensPerItem}`;
  if (c.score === base.score && c.tokensPerItem === base.tokensPerItem) return "no better than the current text";
  return undefined;
}

/** The winner: the highest group score, then the fewest tokens, among those that did not lose. */
export function pickSkillBest(candidates: readonly SkillCandidateResult[]): number | undefined {
  let best: number | undefined;
  candidates.forEach((c, i) => {
    if (c.lost) return;
    const b = best === undefined ? undefined : candidates[best]!.group;
    if (!b || c.group.score > b.score || (c.group.score === b.score && c.group.tokensPerItem < b.tokensPerItem)) best = i;
  });
  return best;
}

export interface SkillOptimizeOptions {
  skill: SkillText;
  set: BimSet;
  group: string;
  candidates: number;
  /** Runs items with the given instructions; the model is the caller's. */
  run: (set: BimSet, group: BimGroup, items: readonly BimItem[]) => Promise<BimItemResult[]>;
  /** One plain request to the optimizer model. */
  ask: (prompt: string) => Promise<string>;
  /** Also measure the whole set for the base and each group winner: it must not be worse. */
  guardSet?: boolean;
  log?: (line: string) => void;
}

async function runSet(o: SkillOptimizeOptions, set: BimSet): Promise<BimItemResult[]> {
  const out: BimItemResult[] = [];
  for (const g of set.groups) out.push(...(await o.run(set, g, g.items)));
  return out;
}

export async function optimizeSkill(o: SkillOptimizeOptions): Promise<SkillOptimizeResult> {
  const group = o.set.groups.find((g) => g.group === o.group);
  if (!group) throw new Error(`No eval group "${o.group}" (groups: ${o.set.groups.map((g) => g.group).join(", ")})`);
  const as = (skill: SkillText): BimSet => ({ ...o.set, system: withSkill(o.set.system, skill) });
  o.log?.(`Measuring the current text on ${group.group} (${group.items.length} items)`);
  const baseResults = await o.run(as(o.skill), group, group.items);
  const base: SkillOptimizeResult["base"] = { group: skillScore(baseResults) };
  const proposed = parseSkillCandidates(await o.ask(skillOptimizerPrompt(o.skill, group, baseResults, o.candidates)), o.skill, o.candidates);
  const candidates: SkillCandidateResult[] = [];
  for (const [i, c] of proposed.entries()) {
    o.log?.(`Measuring candidate ${i + 1} of ${proposed.length}`);
    const r: SkillCandidateResult = { ...c, group: skillScore(await o.run(as({ name: o.skill.name, text: c.text }), group, group.items)) };
    const lost = skillLoss(base.group, r.group);
    if (lost) r.lost = lost;
    else if (o.guardSet) {
      base.set ??= skillScore(await runSet(o, as(o.skill)));
      r.set = skillScore(await runSet(o, as({ name: o.skill.name, text: c.text })));
      if (r.set.score < base.set.score) r.lost = `whole set ${r.set.score} < ${base.set.score}`;
    }
    candidates.push(r);
  }
  const best = pickSkillBest(candidates);
  return { skill: o.skill.name, group: group.group, base, candidates, ...(best !== undefined ? { best } : {}) };
}

/** The result as Markdown lines (for the terminal and a PR). */
export function skillResultLines(r: SkillOptimizeResult): string[] {
  const row = (label: string, s: SkillScore, set?: SkillScore, note = "") => `| ${label} | ${Math.round(s.score * 100)}% | ${s.tokensPerItem} | ${s.avgMs} | ${set ? `${Math.round(set.score * 100)}%` : "—"} | ${note} |`;
  return [
    `Skill "${r.skill}" on eval group ${r.group}:`,
    "",
    "| Text | Group score | Tokens per item | ms per item | Whole set | Note |",
    "|---|---|---|---|---|---|",
    row("current", r.base.group, r.base.set),
    ...r.candidates.map((c, i) => row(`candidate ${i + 1}${r.best === i ? " (best)" : ""}`, c.group, c.set, c.lost ?? c.rationale)),
  ];
}
