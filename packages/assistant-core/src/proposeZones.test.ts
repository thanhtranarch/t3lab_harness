import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import { hintsFromText } from "./hints.js";
import { checkZonesForSave, levelAliases, proposeZones } from "./proposeZones.js";
import { buildZoneMap, OTHER_COLUMN, UNSORTED_ROW } from "./zoneMap.js";
import { indexZones, parseZones, type ZonesBlock } from "./zones.js";
import type { TaskCard } from "./cards.js";

const hotel = (): ZonesBlock => {
  const r = parseZones(HOTEL_ZONES_JSON);
  if (!r.ok) throw new Error(r.errors.join());
  return r.zones;
};

describe("proposeZones (BA10)", () => {
  it("levels become zones under Basements and Building, lowest first, with vi + en aliases", () => {
    const p = proposeZones({
      levels: [{ name: "Level 2", elevation: 4200 }, { name: "Level 1", elevation: 0 }, { name: "B1", elevation: -3500 }, { name: "Roof", elevation: 9000 }],
    });
    expect(p.zones.tree.map((n) => n.id)).toEqual(["b", "bldg"]);
    expect(p.zones.tree[1]!.children!.map((n) => n.name)).toEqual(["L1", "L2", "RF"]);
    const l2 = p.zones.tree[1]!.children![1]!;
    expect(l2).toMatchObject({ id: "bldg-l2", level: "L2" });
    expect(l2.aliases).toEqual(expect.arrayContaining(["level 2", "tầng 2", "2F"]));
    expect(p.notes.find((n) => n.id === "bldg-l2")?.reason).toBe("Revit level 'Level 2'");
    expect(checkZonesForSave(p.zones).ok).toBe(true);
    // The aliases work in the classifier: "tầng 2" finds the new zone.
    const index = indexZones(p.zones);
    expect(hintsFromText("Sửa ống gió tầng 2", { zones: index }).zones[0]?.value).toBe("bldg-l2");
  });

  it("scope boxes with a level become areas of it; worksets and folders give disciplines", () => {
    const p = proposeZones({
      levels: [{ name: "L12" }],
      scopeBoxes: ["SB_L12_COR", "Overall"],
      worksets: ["MEP-HVAC", "STR_Columns", "Shared Levels and Grids"],
      folders: ["04_MEP", "02_ARC/L12"],
    });
    const l12 = p.zones.tree[0]!.children![0]!;
    expect(l12.children).toEqual([{ id: "bldg-l12-cor", name: "Cor", scopeBox: "SB_L12_COR" }]);
    expect(p.notes.some((n) => n.id === "scopebox:Overall")).toBe(true);
    expect(p.zones.disciplines).toEqual(expect.arrayContaining(["mep-hvac", "str", "mep", "arc"]));
    expect(p.addedDisciplines.length).toBe(p.zones.disciplines.length);
  });

  it("keeps the existing zones and their ids; only new levels are added; the input is not changed", () => {
    const existing = hotel();
    const before = JSON.stringify(existing);
    const p = proposeZones({ existing, levels: [{ name: "Level 12" }, { name: "Level 14" }, { name: "B1" }] });
    expect(JSON.stringify(existing)).toBe(before);
    expect(p.added).toEqual(["bldg", "bldg-l14"]);
    expect(p.zones.tree.find((n) => n.id === "t")!.children!.map((c) => c.id)).toEqual(["t-l12", "t-l13", "t-rf"]);
    expect(checkZonesForSave(p.zones).ok).toBe(true);
  });

  it("levelAliases leaves T12 out (a tower in Vietnam) and adds the Revit name", () => {
    expect(levelAliases("L12", "Tầng 12")).toEqual(["level 12", "tầng 12", "12F"]);
    expect(levelAliases("B2", "Basement 02")).toEqual(["basement 2", "hầm 2", "Basement 02"]);
    expect(levelAliases("RF")).toEqual(["roof", "mái"]);
  });

  it("checkZonesForSave refuses a tree with a repeated id", () => {
    const z = proposeZones({ levels: [{ name: "L1" }] }).zones;
    z.tree.push({ id: "bldg", name: "Again" });
    expect(checkZonesForSave(z).ok).toBe(false);
  });
});

const card = (id: string, zone: string | undefined, disc: string | undefined, due?: string, state: TaskCard["state"] = "proposed"): TaskCard => ({
  id, kind: "task", projectId: "p", title: id, summary: [], timeline: [], resources: [], signalIds: ["s"], createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z",
  state, steps: [], links: {}, history: [],
  ...(zone ? { zone: { value: zone, confidence: 1, by: "rule" as const, reason: "x" } } : {}),
  ...(disc ? { discipline: { value: disc, confidence: 1, by: "rule" as const, reason: "x" } } : {}),
  ...(due ? { due: { date: due, from: "test" } } : {}),
});

describe("buildZoneMap (BA11)", () => {
  const index = indexZones(hotel());
  it("counts open cards and issues per level × discipline; a number for every cell; due soon marked", () => {
    const m = buildZoneMap(index, [
      card("a", "t-l12-cor", "mep-fp", "2026-12-17"),
      card("b", "t-l12", "mep-fp"),
      card("c", "t-l12", "arc"),
      card("d", "t-l12", "arc", undefined, "done"),
      card("e", undefined, "str"),
    ], [{ id: "i1", level: "Level 12", discipline: "MEP-FP" }, { id: "i2", discipline: "mep" }], { today: "2026-12-14" });
    expect(m.rows.map((x) => x.zoneId).slice(0, 3)).toEqual(["t-rf", "t-l13", "t-l12"]);
    expect(m.rows.at(-2)).toMatchObject({ zoneId: "b-b2", label: "Basements B2", group: "Basements" });
    const r = m.rows.findIndex((x) => x.zoneId === "t-l12");
    const fp = m.columns.indexOf("mep-fp");
    expect(m.cells[r]![fp]).toMatchObject({ cards: 2, issues: 1, total: 3, dueSoon: true, level: 2 });
    expect(m.cells[r]![m.columns.indexOf("arc")]).toMatchObject({ total: 1, level: 1, dueSoon: false });
    expect(m.rows.at(-1)!.zoneId).toBe(UNSORTED_ROW);
    expect(m.columns.at(-1)).toBe(OTHER_COLUMN);
    expect(m.total).toBe(6);
    for (const row of m.cells) for (const c of row) expect(typeof c.total).toBe("number");
  });
});
