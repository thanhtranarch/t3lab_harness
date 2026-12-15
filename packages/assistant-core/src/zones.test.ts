import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import {
  MAX_ALIASES,
  MAX_ZONES,
  canonicalLevel,
  disciplineLabel,
  fitDiscipline,
  indexZones,
  isInDiscipline,
  isWithinZone,
  parentDiscipline,
  parseZones,
  resolveZone,
  serializeZones,
  zoneLabel,
  type ZonesBlock,
} from "./zones.js";

function ok(raw: unknown): { zones: ZonesBlock; warnings: string[] } {
  const r = parseZones(raw);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r;
}

describe("parseZones", () => {
  it("reads the hotel block with no warnings", () => {
    const { zones, warnings } = ok(HOTEL_ZONES_JSON);
    expect(warnings).toEqual([]);
    expect(zones.tree.map((n) => n.id)).toEqual(["b", "p", "t"]);
    expect(zones.disciplines).toContain("mep-hvac");
    expect(zones.packages[0]).toEqual({ id: "facade", name: "Façade", aliases: ["mặt dựng"] });
    expect(zones.milestones[0]).toEqual({ id: "ifc-tower", name: "IFC tower", date: "2027-02-15", zones: ["t"] });
  });

  it("round-trips: serialize then parse gives the same block, and JSON text too", () => {
    const a = ok(HOTEL_ZONES_JSON).zones;
    const text = JSON.stringify(serializeZones(a));
    const b = ok(JSON.parse(text)).zones;
    expect(b).toEqual(a);
    expect(JSON.stringify(serializeZones(b))).toBe(text);
  });

  it("a missing block is an empty one, so old project files still read", () => {
    expect(ok(undefined).zones).toEqual({ tree: [], disciplines: [], packages: [], milestones: [] });
    expect(ok(null).zones.tree).toEqual([]);
    expect(ok({}).zones).toEqual({ tree: [], disciplines: [], packages: [], milestones: [] });
    expect(serializeZones(ok({}).zones)).toEqual({});
  });

  it("refuses a block that is not an object", () => {
    expect(parseZones([1, 2])).toEqual({ ok: false, errors: ["zones: must be an object"] });
    expect(parseZones("zones")).toEqual({ ok: false, errors: ["zones: must be an object"] });
  });

  it("drops personal and permission keys with a warning, anywhere in the block", () => {
    const { zones, warnings } = ok({
      subscriptions: [{ user: "minh@example.com", zones: ["t"] }],
      quietHours: "18:30-07:30",
      tree: [{ id: "t", name: "Tower", owner: "Lan", children: [{ id: "t-l1", name: "L1", Quiet_Hours: "x" }] }],
      packages: [{ id: "facade", name: "Façade", emails: ["a@b.c"] }],
      milestones: [{ id: "m", name: "M", date: "2027-01-01", zones: ["t"], members: ["Huy"] }],
      permissions: { allow: ["*"] },
    });
    expect(warnings).toHaveLength(7);
    expect(warnings.every((w) => w.includes("personal or permission key"))).toBe(true);
    expect(warnings.some((w) => w.startsWith("zones.tree[0].children[0].Quiet_Hours"))).toBe(true);
    expect(JSON.stringify(serializeZones(zones))).not.toMatch(/minh|Lan|a@b|Huy|18:30/);
  });

  it("drops unknown keys with a warning", () => {
    const { warnings } = ok({ tree: [{ id: "t", name: "Tower", colour: "red" }], extra: 1 });
    expect(warnings).toEqual(["zones.extra: unknown key, ignored", "zones.tree[0].colour: unknown key, ignored"]);
  });

  it("refuses bad ids, repeated ids and missing names", () => {
    const r = parseZones({ tree: [{ id: "Tower 1", name: "Tower" }, { id: "p", name: "" }, { id: "p", name: "Podium" }] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toContain('zones.tree[0].id: "Tower 1" is not a valid id (lower-case letters, digits and -)');
    expect(r.errors).toContain("zones.tree[1].name: must not be empty");
    expect(r.errors).toContain('zones.tree[2].id: "p" is used twice');
  });

  it("limits the tree to three levels", () => {
    const deep = { tree: [{ id: "a", name: "A", children: [{ id: "b", name: "B", children: [{ id: "c", name: "C", children: [{ id: "d", name: "D" }] }] }] }] };
    const r = parseZones(deep);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/at most 3 levels/);
  });

  it("limits the number of zones and aliases", () => {
    const many = { tree: Array.from({ length: MAX_ZONES + 1 }, (_, i) => ({ id: `z${i}`, name: `Z${i}` })) };
    expect(parseZones(many).ok).toBe(false);
    const aliases = { tree: [{ id: "t", name: "T", aliases: Array.from({ length: MAX_ALIASES + 1 }, (_, i) => `a${i}`) }] };
    const r = parseZones(aliases);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual([`zones.tree[0].aliases: at most ${MAX_ALIASES} entries`]);
  });

  it("drops a repeated alias (same after folding) with a warning", () => {
    const { zones, warnings } = ok({ tree: [{ id: "t-l12", name: "L12", aliases: ["tầng 12", "Tang 12", "12F"] }] });
    expect(zones.tree[0]?.aliases).toEqual(["tầng 12", "12F"]);
    expect(warnings).toHaveLength(1);
  });

  it("checks milestone dates and drops milestone zones that do not exist", () => {
    const bad = parseZones({ milestones: [{ id: "m", name: "M", date: "2027-02-30", zones: [] }] });
    expect(bad.ok).toBe(false);
    const { zones, warnings } = ok({ tree: [{ id: "t", name: "Tower" }], milestones: [{ id: "m", name: "M", date: "2027-02-28", zones: ["t", "x"] }] });
    expect(zones.milestones[0]?.zones).toEqual(["t"]);
    expect(warnings).toEqual(['zones.milestones[0].zones[1]: no zone "x" in the tree, dropped']);
  });

  it("lower-cases disciplines and drops repeats", () => {
    const { zones, warnings } = ok({ disciplines: ["ARC", "str", "arc"] });
    expect(zones.disciplines).toEqual(["arc", "str"]);
    expect(warnings).toHaveLength(1);
    expect(parseZones({ disciplines: ["mep hvac"] }).ok).toBe(false);
  });
});

describe("index and resolve", () => {
  const index = indexZones(ok(HOTEL_ZONES_JSON).zones);

  it("gives each zone a kind, depth, path and level", () => {
    expect(resolveZone(index, "t")).toMatchObject({ kind: "building", depth: 1, path: ["t"] });
    expect(resolveZone(index, "t-l12")).toMatchObject({ kind: "level", depth: 2, level: "L12", parentId: "t" });
    expect(resolveZone(index, "t-l12-cor")).toMatchObject({ kind: "area", depth: 3, level: "L12", path: ["t", "t-l12", "t-l12-cor"], scopeBox: "SB_L12_COR" });
    expect(resolveZone(index, "t-rf")).toMatchObject({ kind: "level", level: "RF" });
    expect(resolveZone(index, "nope")).toBeUndefined();
  });

  it("knows what is inside what", () => {
    expect(isWithinZone(index, "t-l12-cor", "t")).toBe(true);
    expect(isWithinZone(index, "t-l12-cor", "t-l12-cor")).toBe(true);
    expect(isWithinZone(index, "p-l1", "t")).toBe(false);
    expect(zoneLabel(index, "t-l12-cor")).toBe("Tower › L12 › Corridor");
  });

  it("a level named like a level is a level even without the level field", () => {
    const i = indexZones(ok({ tree: [{ id: "x", name: "Tầng 5", children: [{ id: "x-a", name: "Gym" }] }] }).zones);
    expect(resolveZone(i, "x")).toMatchObject({ kind: "level", level: "L5" });
    expect(resolveZone(i, "x-a")).toMatchObject({ kind: "area", level: "L5" });
  });
});

describe("canonicalLevel", () => {
  it.each([
    ["L12", "L12"],
    ["l-12", "L12"],
    ["Level 12", "L12"],
    ["LEVEL 03", "L3"],
    ["12F", "L12"],
    ["Tầng 12", "L12"],
    ["tang 12", "L12"],
    ["B1", "B1"],
    ["Hầm 2", "B2"],
    ["Tầng hầm 1", "B1"],
    ["Basement 2", "B2"],
    ["Roof", "RF"],
    ["Mái", "RF"],
    ["RF", "RF"],
    ["Tầng trệt", "L1"],
    ["Ground floor", "L1"],
  ])("%s → %s", (name, level) => expect(canonicalLevel(name)).toBe(level));

  it("T12 is a level only when asked (T1 is often a tower)", () => {
    expect(canonicalLevel("T12")).toBeUndefined();
    expect(canonicalLevel("T12", { allowT: true })).toBe("L12");
  });

  it.each(["Tower", "Corridor", "Lobby", "L12 corridor", ""])("%s is not a level", (name) => expect(canonicalLevel(name)).toBeUndefined());
});

describe("disciplines", () => {
  it("groups sub-disciplines", () => {
    expect(parentDiscipline("mep-hvac")).toBe("mep");
    expect(parentDiscipline("arc")).toBe("arc");
    expect(isInDiscipline("mep-hvac", "mep")).toBe(true);
    expect(isInDiscipline("mep", "mep-hvac")).toBe(false);
    expect(isInDiscipline("mepx", "mep")).toBe(false);
    expect(disciplineLabel("mep-fp")).toBe("MEP-FP");
    expect(disciplineLabel("fitout")).toBe("Fit-out");
  });

  it("fits a discipline to the project's list", () => {
    expect(fitDiscipline("mep-el", ["arc", "mep"])).toBe("mep");
    expect(fitDiscipline("mep-el", ["mep-el"])).toBe("mep-el");
    expect(fitDiscipline("str", ["arc"])).toBeUndefined();
    expect(fitDiscipline("str", [])).toBe("str");
  });
});
