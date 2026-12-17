import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBimSet } from "../src/evals/bim.js";
import { PackRegistry } from "../src/packs/loader.js";
import { evaluateRule } from "../src/rules/engine.js";

/**
 * The knowledge-pack groups of evals/bim (BK19) against the packs themselves: each group names an
 * installed pack, the health-rules cases give the same verdict in the rule engine with the pack's
 * real rules, and the ISO items cite checklist ids that exist in the pack.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const set = loadBimSet(join(ROOT, "evals", "bim"));
const registry = new PackRegistry({ builtin: fileURLToPath(new URL("../src/knowledge/packs", import.meta.url)) });
const rule = (id: string) => registry.resolve("core-bim")!.pack.rules.find((r) => r.id === id)!;
const group = (g: string) => set.groups.find((x) => x.group === g)!;
const verdictOf = (itemId: string) => /ANSWER: (\w+)/.exec(group("health-rules").items.find((i) => i.id === itemId)!.reference as string)![1]!.toLowerCase();

describe("evals/bim groups per knowledge pack (BK19)", () => {
  it("every group that names a pack names an installed one", () => {
    const installed = new Set(registry.list().map((p) => p.id));
    const named = set.groups.filter((g) => g.pack).map((g) => [g.group, g.pack]);
    expect(named).toEqual([["iso19650", "iso19650"], ["naming-containers", "iso19650"], ["health-rules", "core-bim"], ["vietnam-bim", "vietnam"]]);
    for (const [, p] of named) expect(installed.has(p!), p).toBe(true);
  });

  it("the health-rules cases give the same verdict in the rule engine with the Core BIM pack's rules", () => {
    const doors = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, category: i < 30 ? "Doors" : "Windows", name: `E${i + 1}`, values: { Mark: i === 7 ? "" : `M-${i + 1}` } }));
    const cases: [string, string, unknown][] = [
      ["hr-01", "MH-001", { get_warnings: { total: 412 } }],
      ["hr-02", "MH-020", { model_health_stats: { cadImports: 7 } }],
      ["hr-03", "MH-081", { elements: { "Doors,Windows": doors } }],
      ["hr-04", "MH-022", { model_health_stats: { links: [{ name: "STR.rvt", loaded: true }, { name: "MEP.rvt", loaded: true }, { name: "SITE.rvt", loaded: true }] } }],
      ["hr-05", "MH-091", { model_health_stats: { datums: [{ name: "Level 1", pinned: true }, { name: "Level 2", pinned: false }, { name: "Grid A", pinned: false }, { name: "Grid B", pinned: true }] } }],
    ];
    expect(cases.map(([i]) => i)).toEqual(group("health-rules").items.map((i) => i.id));
    for (const [item, id, values] of cases) {
      const out = evaluateRule(rule(id), { values: values as Record<string, unknown> });
      expect(out.outcome, `${item} ${id}: ${out.message}`).toBe(verdictOf(item));
    }
  });

  it("the ISO items cite checklist ids that exist in the ISO 19650 pack, with the same wording", async () => {
    const iso = registry.list().find((p) => p.id === "iso19650")!;
    const { readFileSync } = await import("node:fs");
    const text = iso.documents!.filter((d) => d.startsWith("checklists/")).map((d) => readFileSync(join(iso.dir, d), "utf8")).join("\n");
    for (const it of group("iso19650").items) {
      for (const row of (it.context ?? "").split("\n").filter((l) => /^\| ISO-/.test(l))) {
        const [, id, check] = row.split("|").map((c) => c.trim());
        expect(text, id).toContain(`| ${id} |`);
        const line = text.split("\n").find((l) => l.startsWith(`| ${id} |`))!;
        expect(line.split("|")[2]!.trim(), id).toBe(check);
      }
    }
  });
});
