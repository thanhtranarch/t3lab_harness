// Card BA26: the assistant's eval set scores the rules, the scores stay above a floor, and
// evals/bim/RESULTS.md holds the numbers the code computes today.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_END,
  ASSISTANT_START,
  assistantResultsBlock,
  loadAssistantEval,
  scoreAssistant,
  withAssistantBlock,
} from "../src/evals/assistantEval.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "evals", "bim");
const set = loadAssistantEval(join(dir, "assistant.json"));

describe("assistant eval (BA26)", () => {
  it("has 20 items in both languages, each with a source and an expected task flag", () => {
    expect(set.items).toHaveLength(20);
    expect(new Set(set.items.map((i) => i.id)).size).toBe(20);
    expect(set.items.some((i) => i.lang === "vi")).toBe(true);
    for (const it of set.items) expect(typeof it.task).toBe("boolean");
  });

  it("the rules stay above the floor", () => {
    const s = scoreAssistant(set);
    expect(s.zone.precision).toBeGreaterThanOrEqual(0.9);
    expect(s.zone.recall).toBeGreaterThanOrEqual(0.8);
    expect(s.discipline.precision).toBeGreaterThanOrEqual(0.9);
    expect(s.discipline.recall).toBeGreaterThanOrEqual(0.75);
    expect(s.task.precision).toBeGreaterThanOrEqual(0.8);
    expect(s.task.recall).toBeGreaterThanOrEqual(0.9);
    expect(s.usefulShare).toBeGreaterThanOrEqual(0.7);
  });

  it("RESULTS.md holds the numbers of today's rules (run pnpm eval:assistant after a change)", () => {
    const md = readFileSync(join(dir, "RESULTS.md"), "utf8");
    const block = assistantResultsBlock(set, scoreAssistant(set));
    const a = md.indexOf(ASSISTANT_START) + ASSISTANT_START.length;
    expect(md.slice(a, md.indexOf(ASSISTANT_END)).trim()).toBe(block.trim());
  });

  it("replaces the block in place and adds it once when missing", () => {
    const once = withAssistantBlock("# Results\n", "A");
    expect(once).toContain(`${ASSISTANT_START}\nA\n${ASSISTANT_END}`);
    const twice = withAssistantBlock(once, "B");
    expect(twice).toContain(`${ASSISTANT_START}\nB\n${ASSISTANT_END}`);
    expect(twice.split(ASSISTANT_START)).toHaveLength(2);
  });

  it("a wrong expectation shows up as a miss and lowers precision", () => {
    const bad = { ...set, items: set.items.map((i) => (i.zone ? { ...i, zone: "b-b1" } : i)) };
    const s = scoreAssistant(bad);
    expect(s.zone.precision).toBeLessThan(0.5);
    expect(s.misses.some((m) => m.includes("expected b-b1"))).toBe(true);
  });
});
