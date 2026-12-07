import { readFileSync } from "node:fs";
import { SKILL_PLACEHOLDER, renderSkill } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { BUILTIN_SKILLS } from "../src/skills/builtin.js";
import { parseSkill } from "../src/skills/skills.js";

const snapshot = JSON.parse(readFileSync(new URL("./fixtures/addins/revit-v1.1.1.tools_snapshot.json", import.meta.url), "utf8")) as { tools: { name: string }[] };
const REVIT_TOOLS = new Set(snapshot.tools.map((t) => t.name));
const skills = BUILTIN_SKILLS.map((b) => parseSkill(b.text, b.slug, "built-in"));

describe("built-in skills against the pinned Revit add-in", () => {
  it("has the eighteen built-in skills and parses them without warnings", () => {
    expect(skills).toHaveLength(18);
    for (const s of skills) expect(s.warning, s.id).toBeUndefined();
  });

  it.each(skills.map((s) => [s.id, s] as const))("%s names only tools the add-in has", (_id, s) => {
    const used = [...new Set([...`${s.body}\n${s.description}`.matchAll(/\brevit\.([a-z][a-z0-9_]*)/g)].map((m) => m[1]!))];
    expect(used.filter((t) => !REVIT_TOOLS.has(t)), "tools missing from the snapshot").toEqual([]);
  });

  it.each(skills.map((s) => [s.id, s] as const))("%s uses only declared arguments", (_id, s) => {
    const declared = new Set(s.arguments.map((a) => a.name));
    const used = [...s.body.matchAll(new RegExp(SKILL_PLACEHOLDER.source, "g"))].map((m) => m[1]!);
    expect(used.filter((n) => !declared.has(n))).toEqual([]);
    expect(() => renderSkill(s, Object.fromEntries(s.arguments.filter((a) => a.required).map((a) => [a.name, "x"])))).not.toThrow();
  });

  it("never tells the drawing-set skills to use send_code_to_revit", () => {
    for (const s of skills.filter((x) => x.slug.startsWith("set-"))) expect(s.body.replace(/Never use revit\.send_code_to_revit\./, "")).not.toContain("send_code_to_revit");
  });

  it("keeps the backslashes of the room name patterns after parsing", () => {
    const toilet = skills.find((s) => s.slug === "set-toilet-plans")!;
    expect(toilet.arguments.find((a) => a.name === "name_pattern")?.default).toBe("(?i)\\b(WC|TOILET|BATH|SHOWER|RESTROOM|VS|VỆ SINH|PHÒNG TẮM)\\b");
    expect(renderSkill(toilet, {})).toContain("`(?i)\\b(WC|TOILET|BATH|SHOWER|RESTROOM|VS|VỆ SINH|PHÒNG TẮM)\\b`");
  });
});
