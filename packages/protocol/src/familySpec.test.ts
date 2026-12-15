import { describe, expect, it } from "vitest";
import { ARTIFACT_FRAME_TYPES, ARTIFACT_TYPES, ArtifactCreateArgsSchema, artifactFileName, artifactMaxBytes, checkArtifactText } from "./artifacts.js";
import {
  FAMILY_SPEC_MAX_BYTES, FAMILY_SPEC_SCHEMA, FAMILY_SPEC_SCHEMA_HASH, FAMILY_SPEC_SHAPE,
  checkFamilySpec, evalFamilyFormula, familyGeometry, familySpecText, parseFamilyFormula, parseFamilySpec, type FamilySpec,
} from "./familySpec.js";
import { sha256Hex } from "./schedules.js";
import { canonicalJson } from "./team.js";

const assumed = { assumed: true } as const;

/** A spec as a test changes it: any field may be set to anything. */
interface Loose {
  [key: string]: unknown;
  parameters: Record<string, unknown>[];
  planes: Record<string, unknown>[];
  solids: Record<string, unknown>[];
  types: { name: string; values_mm: Record<string, number> }[];
}

/** A table: a top on four legs, two types. */
const TABLE: Loose = {
  schema: FAMILY_SPEC_SCHEMA,
  name: "Table 1200",
  category: "Furniture",
  template: null,
  product: { maker: "Acme", model: "T-1200", datasheet: { file: "table.pdf", page: 2 } },
  parameters: [
    { name: "Width", kind: "length", scope: "type", value_mm: 1200, min_mm: 600, max_mm: 2400, source: { file: "table.pdf", page: 2 } },
    { name: "Depth", kind: "length", scope: "type", value_mm: 600, source: { url: "https://example.com/t-1200", quote: "depth 600 mm" } },
    { name: "Height", kind: "length", scope: "type", value_mm: 750, source: assumed },
    { name: "Top Thickness", kind: "length", scope: "type", value_mm: 30, source: assumed },
    { name: "Leg", kind: "length", scope: "type", value_mm: 50, source: { user: true } },
    { name: "Top Underside", kind: "length", scope: "type", formula: "Height - Top Thickness" },
    { name: "Finish", kind: "material", scope: "instance", value: "Oak", source: assumed },
  ],
  planes: [
    { name: "Left", axis: "x", at: "-Width / 2" },
    { name: "Right", axis: "x", at: "Width / 2" },
    { name: "Front", axis: "y", at: "-Depth / 2" },
    { name: "Back", axis: "y", at: "Depth / 2" },
    { name: "Left Leg", axis: "x", at: "-Width / 2 + Leg" },
    { name: "Right Leg", axis: "x", at: "Width / 2 - Leg" },
    { name: "Front Leg", axis: "y", at: "-Depth / 2 + Leg" },
    { name: "Back Leg", axis: "y", at: "Depth / 2 - Leg" },
  ],
  solids: [
    { kind: "extrusion", profile: ["Left", "Right", "Front", "Back"], from: "Top Underside", to: "Height", void: false },
    { kind: "extrusion", profile: ["Left", "Left Leg", "Front", "Front Leg"], from: 0, to: "Top Underside", void: false },
    { kind: "extrusion", profile: ["Right Leg", "Right", "Front", "Front Leg"], from: 0, to: "Top Underside", void: false },
    { kind: "extrusion", profile: ["Left", "Left Leg", "Back Leg", "Back"], from: 0, to: "Top Underside", void: false },
    { kind: "extrusion", profile: ["Right Leg", "Right", "Back Leg", "Back"], from: 0, to: "Top Underside", void: false },
  ],
  types: [{ name: "1200 x 600", values_mm: {} }, { name: "1800 x 800", values_mm: { Width: 1800, Depth: 800 } }],
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** The table with one change, checked. */
const changed = (edit: (s: Loose) => void) => {
  const s = clone(TABLE);
  edit(s);
  return checkFamilySpec(s);
};
const errorsOf = (r: ReturnType<typeof checkFamilySpec>) => (r.ok ? [] : r.errors).join("\n");

describe("the format", () => {
  it("has its hash pinned", () => {
    expect(`sha256:${sha256Hex(canonicalJson(FAMILY_SPEC_SHAPE))}`).toBe(FAMILY_SPEC_SCHEMA_HASH);
    expect(FAMILY_SPEC_SCHEMA).toBe("t3lab.familyspec/1");
  });
});

describe("parse", () => {
  it("takes the table", () => {
    const r = parseFamilySpec(JSON.stringify(TABLE));
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.spec.types.map((t) => t.name)).toEqual(["1200 x 600", "1800 x 800"]);
  });

  it("takes the basin of the design card and fills the defaults", () => {
    const r = checkFamilySpec({
      schema: FAMILY_SPEC_SCHEMA, name: "Basin 600", category: "PlumbingFixtures",
      parameters: [
        { name: "Width", kind: "length", scope: "type", value_mm: 600, source: { file: "datasheet.pdf", page: 2 } },
        { name: "Depth", kind: "length", scope: "type", value_mm: 450, source: { url: "https://example.com/basin", quote: "depth 450 mm" } },
        { name: "Height", kind: "length", scope: "type", value_mm: 850, source: assumed },
        { name: "Bowl Width", kind: "length", scope: "type", formula: "Width - 100" },
      ],
      planes: [
        { name: "Left", axis: "x", at: "-Width / 2" }, { name: "Right", axis: "x", at: "Width / 2" },
        { name: "Front", axis: "y", at: 0 }, { name: "Back", axis: "y", at: "Depth" },
      ],
      solids: [{ kind: "extrusion", profile: ["Left", "Right", "Front", "Back"], from: 0, to: "Height" }],
      types: [{ name: "600", values_mm: { Width: 600 } }, { name: "800", values_mm: { Width: 800 } }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.template).toBeNull();
    expect(r.spec.solids[0]!.void).toBe(false);
    const g = familyGeometry(r.spec, "800");
    expect(g).toMatchObject({ ok: true, geometry: { values: { Width: 800, "Bowl Width": 700 }, boxes: [{ x0: -400, x1: 400, y0: 0, y1: 450, z0: 0, z1: 850 }] } });
  });

  it("writes the same text for the same spec", () => {
    const r = parseFamilySpec(JSON.stringify(TABLE));
    if (!r.ok) throw new Error("table");
    const text = familySpecText(r.spec);
    expect(familySpecText((parseFamilySpec(text) as { spec: FamilySpec }).spec)).toBe(text);
  });
});

describe("reject", () => {
  it("text that is not JSON, and another schema", () => {
    expect(errorsOf(parseFamilySpec("{"))).toMatch(/not JSON/);
    expect(changed((s) => { s.schema = "t3lab.familyspec/2"; }).ok).toBe(false);
    expect(changed((s) => { s.category = "Walls"; }).ok).toBe(false);
  });

  it("unknown fields", () => {
    expect(errorsOf(changed((s) => { s.script = "import clr"; }))).toMatch(/Unrecognized key/);
    expect(changed((s) => { s.parameters[0]!.code = "x"; }).ok).toBe(false);
  });

  it("a name that is there twice", () => {
    expect(errorsOf(changed((s) => { s.parameters[1]!.name = "Width"; }))).toMatch(/Parameter "Width" is there twice/);
    expect(errorsOf(changed((s) => { s.types[1]!.name = "1200 x 600"; }))).toMatch(/Type "1200 x 600" is there twice/);
    expect(errorsOf(changed((s) => { s.planes[1]!.name = "Left"; }))).toMatch(/Plane "Left" is there twice/);
  });

  it("a value and a formula together, or neither", () => {
    expect(errorsOf(changed((s) => { s.parameters[0]!.formula = "Depth * 2"; }))).toMatch(/not both/);
    expect(errorsOf(changed((s) => { delete s.parameters[5]!.formula; }))).toMatch(/no value and no formula/);
  });

  it("a value with no source", () => {
    expect(errorsOf(changed((s) => { delete s.parameters[2]!.source; }))).toMatch(/"Height": the value has no source/);
    expect(changed((s) => { s.parameters[2]!.source = { assumed: false }; }).ok).toBe(false);
    expect(changed((s) => { s.parameters[2]!.source = { url: "javascript:alert(1)", quote: "x" }; }).ok).toBe(false);
  });

  it("a formula that reads something else than this spec's parameters", () => {
    expect(errorsOf(changed((s) => { s.parameters[5]!.formula = "Height - Nothing"; }))).toMatch(/no parameter "Nothing"/);
    expect(errorsOf(changed((s) => { s.parameters[5]!.formula = "Height - Finish"; }))).toMatch(/"Finish" is a material/);
    expect(errorsOf(changed((s) => { s.parameters[5]!.formula = "eval(Height)"; }))).toMatch(/eval\(\) is not a function/);
    expect(errorsOf(changed((s) => { s.parameters[5]!.formula = "Height.constructor"; }))).toMatch(/"\." is not allowed/);
    expect(errorsOf(changed((s) => { s.planes[0]!.at = "-Wide / 2"; }))).toMatch(/Plane "Left": there is no parameter "Wide"/);
  });

  it("formulas in a circle", () => {
    const r = changed((s) => {
      s.parameters[5]!.formula = "Height - Rim";
      s.parameters.push({ name: "Rim", kind: "length", scope: "type", formula: "Top Underside / 2" });
    });
    expect(errorsOf(r)).toMatch(/go in a circle: Top Underside → Rim → Top Underside/);
  });

  it("a type outside a parameter's range, or one that sets a formula", () => {
    expect(errorsOf(changed((s) => { s.types[1]!.values_mm = { Width: 3000 }; }))).toMatch(/Type "1800 x 800", Width: 3000 mm is above the maximum 2400 mm/);
    expect(errorsOf(changed((s) => { s.types[1]!.values_mm = { "Top Underside": 700 }; }))).toMatch(/not a formula/);
    expect(errorsOf(changed((s) => { s.types[1]!.values_mm = { Length: 700 }; }))).toMatch(/no parameter with this name/);
    expect(changed((s) => { s.types = []; }).ok).toBe(false);
  });

  it("a solid on planes that are not there, or with no size", () => {
    expect(errorsOf(changed((s) => { s.solids[0]!.profile = ["Left", "Right", "Front", "Rear"]; }))).toMatch(/Solid 1: there is no plane "Rear"/);
    expect(errorsOf(changed((s) => { s.solids[0]!.profile = ["Left", "Right", "Left Leg", "Back"]; }))).toMatch(/two x planes and two y planes/);
    expect(errorsOf(changed((s) => { s.types[1]!.values_mm = { Leg: 0 }; }))).toMatch(/Solid 2 has no size in type "1800 x 800"/);
    expect(errorsOf(changed((s) => { s.solids[0]!.to = "Height / (Leg - 50)"; }))).toMatch(/division by zero/);
  });

  it("a length past the limit", () => {
    expect(changed((s) => { s.parameters[0]!.value_mm = 1e9; }).ok).toBe(false);
  });
});

describe("formulas", () => {
  const run = (src: string, vars: Record<string, number> = {}) => {
    const f = parseFamilyFormula(src);
    if (!f.ok) throw new Error(f.error);
    return evalFamilyFormula(f.node, (n) => vars[n]!);
  };

  it("works out arithmetic, names with spaces and the four functions", () => {
    expect(run("1 + 2 * 3")).toBe(7);
    expect(run("-(1 + 2) * 3")).toBe(-9);
    expect(run("Bowl Width - 100 / 4", { "Bowl Width": 500 })).toBe(475);
    expect(run("if(Width > 600, 50, 30)", { Width: 800 })).toBe(50);
    expect(run("if(Width <= 600, 50, 30)", { Width: 800 })).toBe(30);
    expect(run("max(abs(-3), min(10, 4), 1.5)")).toBe(4);
    expect(parseFamilyFormula("Width + if(A = 1, B, C)")).toMatchObject({ ok: true, names: ["Width", "A", "B", "C"] });
  });

  it("refuses everything else", () => {
    for (const bad of ["", "1 +", "(1", "1 2", "a[0]", "'x'", "1; 2", "if(1, 2)", "abs()", "__proto__", "a => a", "1 < 2 < 3", "(".repeat(40) + "1" + ")".repeat(40)]) {
      expect(parseFamilyFormula(bad).ok, bad).toBe(false);
    }
  });
});

describe("geometry", () => {
  const spec = (parseFamilySpec(JSON.stringify(TABLE)) as { spec: FamilySpec }).spec;

  it("gives each extrusion as a box for the first type", () => {
    const g = familyGeometry(spec);
    if (!g.ok) throw new Error(g.errors.join());
    expect(g.geometry.type).toBe("1200 x 600");
    expect(g.geometry.values).toMatchObject({ Width: 1200, Depth: 600, Height: 750, "Top Underside": 720 });
    expect(g.geometry.values).not.toHaveProperty("Finish");
    expect(g.geometry.boxes).toEqual([
      { solid: 0, x0: -600, x1: 600, y0: -300, y1: 300, z0: 720, z1: 750, void: false },
      { solid: 1, x0: -600, x1: -550, y0: -300, y1: -250, z0: 0, z1: 720, void: false },
      { solid: 2, x0: 550, x1: 600, y0: -300, y1: -250, z0: 0, z1: 720, void: false },
      { solid: 3, x0: -600, x1: -550, y0: 250, y1: 300, z0: 0, z1: 720, void: false },
      { solid: 4, x0: 550, x1: 600, y0: 250, y1: 300, z0: 0, z1: 720, void: false },
    ]);
  });

  it("follows a type's own values", () => {
    const g = familyGeometry(spec, "1800 x 800");
    if (!g.ok) throw new Error(g.errors.join());
    expect(g.geometry.boxes[0]).toMatchObject({ x0: -900, x1: 900, y0: -400, y1: 400 });
    expect(familyGeometry(spec, "nope")).toMatchObject({ ok: false });
  });
});

describe("the family artifact type", () => {
  it("is a type the app draws, not the frame", () => {
    expect(ARTIFACT_TYPES).toContain("family");
    expect(ARTIFACT_FRAME_TYPES as readonly string[]).not.toContain("family");
    expect(artifactMaxBytes("family")).toBe(FAMILY_SPEC_MAX_BYTES);
    expect(artifactFileName("Table 1200", "family")).toBe("Table-1200.json");
  });

  it("holds a valid spec only", () => {
    const text = JSON.stringify(TABLE);
    expect(checkArtifactText("family", text)).toBeNull();
    expect(checkArtifactText("family", "# Table")).toMatch(/not a valid family spec.*not JSON/);
    expect(checkArtifactText("family", JSON.stringify({ ...TABLE, types: [] }))).toMatch(/not a valid family spec/);
    expect(checkArtifactText("family", `${" ".repeat(FAMILY_SPEC_MAX_BYTES)}${text}`)).toMatch(/at most 65536 bytes/);
    expect(ArtifactCreateArgsSchema.safeParse({ title: "Table", type: "family", text }).success).toBe(true);
    expect(ArtifactCreateArgsSchema.safeParse({ title: "Table", type: "family", text: "{}" }).success).toBe(false);
  });
});
