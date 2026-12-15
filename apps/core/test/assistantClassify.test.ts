import { indexZones, parseZones, type ZoneIndex } from "@t3lab/assistant-core";
import { describe, expect, it } from "vitest";
import { CLASSIFY_RULES, classify, type ClassifyContext } from "../src/assistant/classify.js";
import { HOTEL_LINES, HOTEL_SHEET_NAMING, HOTEL_ZONES, type HotelLine } from "./fixtures/assistant/hotel.js";

function hotel(): ZoneIndex {
  const p = parseZones(HOTEL_ZONES);
  if (!p.ok) throw new Error(p.errors.join("; "));
  expect(p.warnings).toEqual([]);
  return indexZones(p.zones);
}

const ctx = (): ClassifyContext => ({ zones: hotel(), sheetNaming: HOTEL_SHEET_NAMING });
const ok = (want: string | string[] | null, got: string | undefined) => (want === null ? got === undefined : Array.isArray(want) ? !!got && want.includes(got) : got === want);

function run(line: HotelLine, c: ClassifyContext) {
  return classify({ title: line.title, ...(line.excerpt ? { excerpt: line.excerpt } : {}), ...(line.path ? { path: line.path } : {}), ...(line.issue ? { issue: line.issue } : {}) }, c);
}

describe("assistant classifier: rules only (BA06)", () => {
  it("the hotel fixture has 100 lines in Vietnamese and English", () => {
    expect(HOTEL_LINES).toHaveLength(100);
    expect(HOTEL_LINES.some((l) => /[ạảãàáâầấậẩẫăằắặẳẵđêềếệểễôồốộổỗơờớợởỡưừứựửữ]/i.test(l.title))).toBe(true);
  });

  it("sorts at least 90 % of the hotel lines right (zone and discipline), and each result names its rule", () => {
    const c = ctx();
    const wrong: string[] = [];
    for (const line of HOTEL_LINES) {
      const r = run(line, c);
      const right = ok(line.zone, r.zone?.value) && ok(line.discipline, r.discipline?.value);
      if (!right) wrong.push(`${line.title} → zone ${r.zone?.value ?? "-"} (${r.zone?.reason ?? ""}), discipline ${r.discipline?.value ?? "-"} (${r.discipline?.reason ?? ""})`);
      for (const g of [r.zone, r.discipline, r.package]) {
        if (!g) continue;
        expect(CLASSIFY_RULES).toContain(g.rule);
        expect(g.reason.length).toBeGreaterThan(5);
        expect(g.by).toBe("rule");
      }
      expect(r.unsorted).toBe(!r.zone);
    }
    const right = HOTEL_LINES.length - wrong.length;
    if (right < 90) console.log(wrong.join("\n"));
    // Today: 96; the four misses need words no rule knows ("pump room", "door", "vật liệu hoàn thiện" for a project without fit-out).
    expect(wrong.length).toBeLessThanOrEqual(10);
    expect(right).toBeGreaterThanOrEqual(90);
  });

  it("gives the reason a person reads: alias, level pattern, naming rule, issue field, path", () => {
    const c = ctx();
    const a = classify({ title: "Điều chỉnh đầu phun chữa cháy hành lang tầng 12" }, c);
    expect(a.zone).toMatchObject({ value: "t-l12-cor", rule: "alias" });
    expect(a.zone!.reason).toContain("hành lang");
    expect(a.discipline).toMatchObject({ value: "mep-fp", rule: "discipline-word" });

    const l = classify({ title: "Revised slab thickness for level 10" }, c);
    expect(l.zone).toMatchObject({ value: "t-l10", rule: "level" });
    expect(l.zone!.reason).toBe("level pattern 'level 10' → L10");

    const n = classify({ title: "Sheet PDF changed: FP-12-101 Sprinkler layout.pdf", path: "04_MEP/FP-12-101 Sprinkler layout.pdf" }, c);
    expect(n.zone).toMatchObject({ value: "t-l12", rule: "naming-rule" });
    expect(n.zone!.reason).toContain("project naming rule");

    const i = classify({ title: "New clash: Duct clashes with beam", issue: { discipline: "mep-hvac", level: "Level 12" } }, c);
    expect(i.zone).toMatchObject({ value: "t-l12", rule: "issue-field" });
    expect(i.discipline).toMatchObject({ value: "mep-hvac", rule: "issue-field", reason: "issue discipline 'mep-hvac'" });

    const p = classify({ title: "Revit model changed: model.rvt", path: "Models/03_STR/Tower/model.rvt" }, c);
    expect(p.zone).toMatchObject({ value: "t", rule: "path" });
    expect(p.discipline).toMatchObject({ value: "str", rule: "path" });
  });

  it("nothing found: Unsorted, with no guess", () => {
    const r = classify({ title: "Lunch on Friday?" }, ctx());
    expect(r).toEqual({ zones: [], disciplines: [], unsorted: true });
    // Without a project's zones only the discipline is found.
    const d = classify({ title: "Sprinkler layout at L12" });
    expect(d.unsorted).toBe(true);
    expect(d.discipline?.value).toBe("mep-fp");
  });

  it("an alias a correction taught sorts the next line with the same words", () => {
    const c = ctx();
    expect(classify({ title: "Khu spa: thiếu ống gió" }, c).unsorted).toBe(true);
    const taught = classify({ title: "Khu spa: thiếu ống gió" }, { ...c, aliases: [{ kind: "zone", phrase: "khu spa", value: "p-l3" }] });
    expect(taught.zone).toMatchObject({ value: "p-l3", rule: "user-alias", reason: "matched your alias 'Khu spa' (from a correction)" });
    // An alias for a zone the project does not have is ignored.
    expect(classify({ title: "Khu spa" }, { ...c, aliases: [{ kind: "zone", phrase: "khu spa", value: "nope" }] }).unsorted).toBe(true);
    const disc = classify({ title: "Kiểm tra BMS phòng máy" }, { ...c, aliases: [{ kind: "discipline", phrase: "BMS", value: "mep-elv" }] });
    expect(disc.discipline).toMatchObject({ value: "mep-elv", rule: "user-alias" });
  });

  it("a more specific zone wins over the zone it is in, and a level that names an area narrows to it", () => {
    const c = ctx();
    expect(classify({ title: "Tháp: thay đổi tầng 12" }, c).zone?.value).toBe("t-l12");
    expect(classify({ title: "Door clash", excerpt: "In the corridor", issue: { level: "L13" } }, c).zone?.value).toBe("t-l13-cor");
    // "hành lang" is an alias of both corridors: with the level named it is that corridor; alone, the tower that holds both.
    expect(classify({ title: "Hành lang tầng 13 thiếu đèn" }, c).zone?.value).toBe("t-l13-cor");
    const both = classify({ title: "Kiểm tra hành lang" }, c).zone;
    expect(both).toMatchObject({ value: "t" });
    expect(both!.reason).toContain("both in Tower");
    // Two places in different buildings: no zone.
    expect(classify({ title: "Duct at B2 and L12" }, c).unsorted).toBe(true);
  });
});
