// Card LM27: the optimizer rewrites one skill's text; a text wins only if the eval group is not
// worse, the cost is not higher and one of them is better (and, with the guard, the whole set too).
import { describe, expect, it } from "vitest";
import type { BimGroup, BimItem, BimItemResult, BimSet } from "../src/evals/bim.js";
import { optimizeSkill, parseSkillCandidates, pickSkillBest, skillLoss, skillOptimizerPrompt, skillResultLines, withSkill } from "../src/improve/skillOptimizer.js";

const item = (id: string): BimItem => ({ id, lang: "en", prompt: `Question ${id}`, checks: [{ kind: "contains", text: "ok" }], reference: "ok" });
const set: BimSet = {
  name: "test", version: 1, system: "You help BIM engineers.",
  groups: [
    { group: "naming", title: "Naming", description: "Sheet names against the rule.", items: [item("n1"), item("n2"), item("n3"), item("n4")] },
    { group: "other", title: "Other", description: "Everything else.", items: [item("o1"), item("o2"), item("o3"), item("o4")] },
  ],
};
const skill = { name: "Sheet naming", text: "Check each sheet name." };

/** A fake model: the skill text decides the score; "LONG" costs more tokens; "BREAKS" fails the other group. */
function fakeRun(log: string[] = []) {
  return async (s: BimSet, g: BimGroup, items: readonly BimItem[]): Promise<BimItemResult[]> => {
    log.push(`${g.group}:${items.length}`);
    const good = s.system.includes("one by one");
    const long = s.system.includes("LONG");
    const breaks = s.system.includes("BREAKS") && g.group === "other";
    return items.map((it, i) => {
      const score = breaks ? 0 : g.group === "other" || good || i < 2 ? 1 : 0;
      return { id: it.id, group: g.group, lang: "en", score, checks: [{ label: "contains ok", ok: score === 1 }], durationMs: 100, inputTokens: long ? 900 : 500, outputTokens: 100, answer: score ? "ok" : "no" };
    });
  };
}

describe("skill optimizer (LM27)", () => {
  it("puts the skill after the set's instructions and asks with the failures, no answers", () => {
    expect(withSkill("Base.", skill)).toBe('Base.\n\nSkill "Sheet naming" (follow it when the request fits):\nCheck each sheet name.');
    const prompt = skillOptimizerPrompt(skill, set.groups[0]!, [{ id: "n3", group: "naming", lang: "en", score: 0, checks: [{ label: "contains ok", ok: false }], durationMs: 1, answer: "no" }], 3);
    expect(prompt).toContain("Check each sheet name.");
    expect(prompt).toContain('"failedChecks":["contains ok"]');
    expect(prompt).toContain("never put the answer to a test question in it");
  });

  it("reads new texts only, within the limit", () => {
    const c = parseSkillCandidates('Here: {"candidates":[{"text":"Check each sheet name."},{"text":"A"},{"text":"A"},{"text":"B","rationale":"r"}]}', skill, 5);
    expect(c).toEqual([{ text: "A", rationale: "Proposed by the optimizer model." }, { text: "B", rationale: "r" }]);
    expect(() => parseSkillCandidates("no json", skill, 3)).toThrow(/JSON/);
  });

  it("a text wins only when not worse, not dearer and better in one", () => {
    const base = { items: 4, score: 0.5, tokensPerItem: 600, avgMs: 100 };
    expect(skillLoss(base, { ...base, score: 0.75 })).toBeUndefined();
    expect(skillLoss(base, { ...base, tokensPerItem: 500 })).toBeUndefined();
    expect(skillLoss(base, { ...base, score: 1, tokensPerItem: 700 })).toMatch(/tokens per item/);
    expect(skillLoss(base, { ...base, score: 0.25, tokensPerItem: 100 })).toMatch(/score/);
    expect(skillLoss(base, base)).toMatch(/no better/);
    expect(pickSkillBest([{ text: "a", rationale: "", group: { ...base, score: 0.75 } }, { text: "b", rationale: "", group: { ...base, score: 0.75, tokensPerItem: 550 } }, { text: "c", rationale: "", group: { ...base, score: 1 }, lost: "x" }])).toBe(1);
  });

  it("measures the current text and each candidate on the group; the better one wins, the dearer one loses", async () => {
    const log: string[] = [];
    const r = await optimizeSkill({
      skill, set, group: "naming", candidates: 3, run: fakeRun(log),
      ask: async () => JSON.stringify({ candidates: [{ text: "Check every name one by one. LONG", rationale: "more detail" }, { text: "Check every name one by one.", rationale: "list each" }, { text: "Be brief." }] }),
    });
    expect(r.base.group).toMatchObject({ score: 0.5, tokensPerItem: 600 });
    expect(r.candidates.map((c) => c.lost ?? "wins")).toEqual(["tokens per item 1000 > 600", "wins", "no better than the current text"]);
    expect(r.best).toBe(1);
    expect(log).toEqual(["naming:4", "naming:4", "naming:4", "naming:4"]);
    expect(skillResultLines(r).join("\n")).toContain("| candidate 2 (best) | 100% | 600 |");
  });

  it("with the set guard, a text that breaks another group loses", async () => {
    const r = await optimizeSkill({
      skill, set, group: "naming", candidates: 1, run: fakeRun(), guardSet: true,
      ask: async () => JSON.stringify({ candidates: [{ text: "Check every name one by one. BREAKS" }] }),
    });
    expect(r.candidates[0]!.group.score).toBe(1);
    expect(r.candidates[0]!.lost).toMatch(/whole set/);
    expect(r.best).toBeUndefined();
    await expect(optimizeSkill({ skill, set, group: "nope", candidates: 1, run: fakeRun(), ask: async () => "" })).rejects.toThrow(/No eval group/);
  });
});
