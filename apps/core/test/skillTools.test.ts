import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SKILL_PLACEHOLDER, SkillInputSchema, renderSkill } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { BUILTIN_SKILLS } from "../src/skills/builtin.js";
import type { WireTool } from "../src/hosts/client.js";
import { pinnedSnapshot } from "../src/hosts/snapshot.js";
import { parseSkill } from "../src/skills/skills.js";
import { olderAddinSnapshot } from "./scenarioAddin.js";

// The pinned release's snapshot (addins.lock.json names the fixture), so a new pin needs no edit here.
const PINNED = pinnedSnapshot("revit");
const REVIT_TOOLS = new Set(PINNED.map((t) => t.name));
const skills = BUILTIN_SKILLS.map((b) => parseSkill(b.text, b.slug, "built-in"));

// The unreleased add-in branch with create_view kinds section, elevation and callout (S02); see fixtures/revit-s02/README.md.
const S02_FILE = fileURLToPath(new URL("./fixtures/revit-s02/tools_snapshot.json", import.meta.url));
const S02 = (JSON.parse(readFileSync(S02_FILE, "utf8")) as { tools: WireTool[] }).tools;

interface ViewSchema {
  kinds: Set<string>;
  props: Set<string>;
  enums: Record<string, string[]>;
}
function createView(tools: WireTool[]): ViewSchema {
  const schema = tools.find((t) => t.name === "create_view")!.inputSchema as { properties: Record<string, { enum?: string[] }> };
  const enums = Object.fromEntries(Object.entries(schema.properties).flatMap(([k, v]) => (v.enum ? [[k, v.enum]] : [])));
  return { kinds: new Set(enums.kind ?? []), props: new Set(Object.keys(schema.properties)), enums };
}
// The older add-in (v1.0.0 as first published): create_view without section, elevation and callout.
const OLDER = olderAddinSnapshot();
const olderView = createView(OLDER);
const s02View = createView(S02);

/** Each "revit.create_view with kind <kind>, a, b and c" a skill names: the kind (when given) and the arguments. */
function createViewCalls(body: string): { kind?: string; args: string[] }[] {
  return [...body.matchAll(/revit\.create_view with kind(?: ([a-z0-9_]+))?((?:, [a-z_]+)*)(?: and ([a-z_]+))?/g)].map((m) => ({
    ...(m[1] ? { kind: m[1] } : {}),
    args: [...m[2]!.split(", ").filter(Boolean), ...(m[3] ? [m[3]] : [])],
  }));
}
/** Kinds a skill names: in the calls and in the "Kind floor_plan." lines after a call without one. */
const kindsOf = (body: string) => new Set([...createViewCalls(body).flatMap((c) => (c.kind ? [c.kind] : [])), ...[...body.matchAll(/\bKind ([a-z0-9_]+)/g)].map((m) => m[1]!)]);

describe("built-in skills against the pinned Revit add-in", () => {
  it("has the twenty-six built-in skills and parses them without warnings", () => {
    expect(skills).toHaveLength(32);
    for (const s of skills) expect(s.warning, s.id).toBeUndefined();
  });

  it("every built-in skill can be copied to the user's skills (the save schema accepts it)", () => {
    for (const s of skills) expect(SkillInputSchema.safeParse({ slug: s.slug, source: "user", name: s.name, description: s.description, arguments: s.arguments, body: s.body }).success, s.id).toBe(true);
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

describe("drawing-set skills against create_view of the S02 add-in (sections, elevations, callouts)", () => {
  it("the fixture is the unchanged S02 snapshot, and its create_view has the new kinds", () => {
    expect(createHash("sha256").update(readFileSync(S02_FILE)).digest("hex")).toBe("430cc8f8fc81e84ab06a9892d064332443ba99ae3eec3d733f63aca1ea8dbbc3");
    for (const k of ["section", "elevation", "callout"]) expect(s02View.kinds.has(k), k).toBe(true);
    // The rest of the tool list is the older add-in's: only create_view changed.
    expect(S02.map((t) => t.name).sort()).toEqual(OLDER.map((t) => t.name).sort());
    for (const k of ["section", "elevation", "callout"]) expect(olderView.kinds.has(k), k).toBe(false);
  });

  it("the pinned release has the S02 create_view: the same kinds, and every argument of it", () => {
    const pinned = createView(PINNED);
    expect(pinned.kinds).toEqual(s02View.kinds);
    // Later releases only add to it (allow_delete, the delete guard).
    expect([...pinned.props].filter((p) => !s02View.props.has(p))).toEqual(["allow_delete"]);
    expect([...s02View.props].filter((p) => !pinned.props.has(p))).toEqual([]);
  });

  it("the toilet, unit and staircase skills make elevations or sections and have arguments for them", () => {
    const want: Record<string, { kinds: string[]; args: string[] }> = {
      "set-toilet-plans": { kinds: ["elevation"], args: ["elevations", "elevation_name_pattern"] },
      "set-unit-plans": { kinds: ["section", "elevation"], args: ["sections", "section_name_pattern", "elevations", "elevation_name_pattern"] },
      "set-staircase-plans": { kinds: ["section"], args: ["sections", "section_name_pattern"] },
    };
    for (const [slug, w] of Object.entries(want)) {
      const s = skills.find((x) => x.slug === slug)!;
      expect([...kindsOf(s.body)], slug).toEqual(expect.arrayContaining(w.kinds));
      expect(s.arguments.map((a) => a.name), slug).toEqual(expect.arrayContaining(w.args));
    }
  });

  it.each(skills.map((s) => [s.id, s] as const))("%s names only create_view kinds and arguments the S02 add-in has", (_id, s) => {
    for (const k of kindsOf(s.body)) expect(s02View.kinds.has(k), `kind ${k}`).toBe(true);
    for (const c of createViewCalls(s.body)) expect(c.args.filter((a) => !s02View.props.has(a)), `kind ${c.kind ?? "(any)"}`).toEqual([]);
    // Values given to an enum argument ("axis x or y") are in its enum.
    for (const m of s.body.matchAll(/\b(axis|mode) ([a-z0-9_]+) or ([a-z0-9_]+)\b/g)) expect(s02View.enums[m[1]!]).toEqual(expect.arrayContaining([m[2], m[3]]));
  });

  it.each(skills.map((s) => [s.id, s] as const))("%s works with the older add-in too: old kinds use old arguments, new kinds are checked for first", (_id, s) => {
    for (const c of createViewCalls(s.body).filter((x) => !x.kind || olderView.kinds.has(x.kind))) expect(c.args.filter((a) => !olderView.props.has(a)), `kind ${c.kind ?? "(any)"}`).toEqual([]);
    const newer = [...kindsOf(s.body)].filter((k) => !olderView.kinds.has(k));
    for (const k of newer) {
      // Read create_view's schema before the plan, make the kind only when it is listed, else list the views and say the add-in needs the update.
      expect(s.body, k).toContain("read the input schema of revit.create_view");
      expect(s.body, k).toMatch(new RegExp(`only when (?:the kind list of revit\\.create_view has|it has) ${k}\\b`));
      expect(s.body, k).toMatch(new RegExp(`when step \\d+ found (?:the ${k} kind|a kind missing|no ${k} kind)`, "i"));
      expect(s.body, k).toContain("update the Revit add-in");
      expect(s.body, k).toContain("make nothing before the user says yes");
    }
  });
});
