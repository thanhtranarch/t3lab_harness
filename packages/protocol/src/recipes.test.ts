import { describe, expect, it } from "vitest";
import { canonicalJson } from "./team.js";
import {
  RECIPE_SCHEMA,
  RecipeSchema,
  driftText,
  literalCandidates,
  parameterize,
  recipeDrift,
  recipeIdFrom,
  recipeProgram,
  recipeRisk,
  resolveRecipeInputs,
  scriptLiterals,
  scriptToolRefs,
} from "./recipes.js";

const SCRIPT = `// Doors on "L9" are skipped
const doors = await tools.revit.query_elements({ category: "Doors", level: "L1" });
const bad = doors.filter((d) => !/^\\d+$/.test(d.mark) && d.fireRating !== 'EI60');
print(\`Level \${"L1"}: \${bad.length} doors\`, "L1" + 'x', 10 / 2 / 1);
return { level: "L1", count: bad.length, note: "it's \\"fine\\"" };`;

describe("scriptLiterals", () => {
  it("finds string literals and skips comments, regular expressions and template text", () => {
    const values = scriptLiterals(SCRIPT).map((l) => l.value);
    expect(values).not.toContain("L9");
    expect(values).toContain("Doors");
    expect(values).toContain("EI60");
    // The "L1" inside ${…} of the template is a literal of its own.
    expect(values.filter((v) => v === "L1")).toHaveLength(4);
    expect(values.some((v) => v.includes("Level"))).toBe(false);
  });

  it("marks literals with escapes as not plain", () => {
    const note = scriptLiterals(SCRIPT).find((l) => l.value.includes("fine"))!;
    expect(note.plain).toBe(false);
  });

  it("tells a regular expression from a division", () => {
    const lits = scriptLiterals(`const a = 10 / 2 / "x".length; const r = /"/g; return "y";`).map((l) => l.value);
    expect(lits).toEqual(["x", "y"]);
  });
});

describe("literalCandidates and parameterize", () => {
  it("offers each plain value once, named from its key", () => {
    const c = literalCandidates(SCRIPT);
    const l1 = c.find((x) => x.value === "L1")!;
    expect(l1.count).toBe(4);
    expect(l1.suggestedName).toBe("level");
    expect(c.find((x) => x.value === "Doors")!.suggestedName).toBe("category");
    expect(c.some((x) => x.value.includes("fine"))).toBe(false);
  });

  it("replaces every plain literal of a value with input.<name> and makes the inputs", () => {
    const { script, inputs } = parameterize(SCRIPT, [{ value: "L1", name: "level", title: "Level" }]);
    expect(script).not.toMatch(/"L1"/);
    expect(script.match(/input\.level/g)).toHaveLength(4);
    expect(script).toContain('"L9"');
    expect(inputs).toEqual({ type: "object", properties: { level: { type: "string", default: "L1", title: "Level" } }, required: ["level"] });
  });

  it("refuses bad names, repeated names and values that are not in the script", () => {
    expect(() => parameterize(SCRIPT, [{ value: "L1", name: "1x" }])).toThrow(/valid input name/);
    expect(() => parameterize(SCRIPT, [{ value: "L1", name: "a" }, { value: "Doors", name: "a" }])).toThrow(/Two inputs/);
    expect(() => parameterize(SCRIPT, [{ value: "nope", name: "a" }])).toThrow(/not a text value/);
  });
});

describe("inputs", () => {
  const inputs = parameterize(SCRIPT, [{ value: "L1", name: "level" }]).inputs;

  it("uses the defaults, checks types and refuses unknown names", () => {
    expect(resolveRecipeInputs(inputs, {})).toEqual({ ok: true, values: { level: "L1" } });
    expect(resolveRecipeInputs(inputs, { level: "L2" })).toEqual({ ok: true, values: { level: "L2" } });
    expect(resolveRecipeInputs(inputs, { level: 3 }).ok).toBe(false);
    expect(resolveRecipeInputs(inputs, { other: "x" }).ok).toBe(false);
    expect(resolveRecipeInputs({ type: "object", properties: { n: { type: "number" } }, required: ["n"] }, { n: "4" })).toEqual({ ok: true, values: { n: 4 } });
    expect(resolveRecipeInputs({ type: "object", properties: { n: { type: "number" } }, required: ["n"] }, {}).ok).toBe(false);
  });

  it("puts the inputs in front of the script as a frozen object", () => {
    expect(recipeProgram("return input.level;", { level: "L1" })).toBe('const input = Object.freeze({"level":"L1"});\nreturn input.level;');
  });
});

describe("pins, drift and risk", () => {
  it("hashes the same schema the same whatever its key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: 2 } })).toBe(canonicalJson({ a: { c: 2, d: [1, { x: 2, y: 1 }] }, b: 1 }));
  });

  it("finds gone and changed tools and says so", () => {
    const pins = { "revit__query_elements": "sha256:a", "revit__set_parameters": "sha256:b", "files__read": "sha256:c" };
    const d = recipeDrift({ pins }, (id) => ({ "revit__query_elements": "sha256:a", "revit__set_parameters": "sha256:z" })[id]);
    expect(d).toEqual([{ toolId: "revit__set_parameters", kind: "changed" }, { toolId: "files__read", kind: "missing" }]);
    expect(driftText(d)).toMatch(/needs repair.*no longer available: files__read.*inputs changed.*revit__set_parameters/);
  });

  it("takes the highest risk", () => {
    expect(recipeRisk([])).toBe("read");
    expect(recipeRisk(["read", "write", undefined])).toBe("write");
    expect(recipeRisk(["write", "destructive", "network"])).toBe("destructive");
  });

  it("finds the tools a script names", () => {
    expect(scriptToolRefs(`await tools.revit.query_elements({}); await call("x__a-b", {}); call(name)`)).toEqual(["revit__query_elements", "x__a-b"]);
  });
});

describe("RecipeSchema", () => {
  const recipe = {
    schema: RECIPE_SCHEMA,
    id: "door-fire-rating-check",
    title: "Check door Fire Rating",
    risk: "read",
    inputs: { type: "object", properties: { level: { type: "string", default: "L1" } }, required: ["level"] },
    script: "return await tools.revit.query_elements({ level: input.level });",
    pins: { "revit__query_elements": `sha256:${"0".repeat(64)}` },
    provenance: { conversationId: "c1", runId: "r1", callId: "k1", savedAt: "2026-12-11T00:00:00.000Z" },
  };

  it("accepts a recipe and refuses ids that could leave the folder", () => {
    expect(RecipeSchema.safeParse(recipe).success).toBe(true);
    for (const id of ["../x", "A", "a.b", "a/b", ""]) expect(RecipeSchema.safeParse({ ...recipe, id }).success, id).toBe(false);
    expect(RecipeSchema.safeParse({ ...recipe, schema: "t3lab.recipe/2" }).success).toBe(false);
  });

  it("makes ids from titles, Vietnamese included", () => {
    expect(recipeIdFrom("Check door Fire Rating")).toBe("check-door-fire-rating");
    expect(recipeIdFrom("Kiểm tra cửa đi tầng 1")).toBe("kiem-tra-cua-di-tang-1");
    expect(recipeIdFrom("!!!")).toBe("recipe");
  });
});
