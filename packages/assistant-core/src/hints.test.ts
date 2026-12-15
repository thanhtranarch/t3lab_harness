import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import { hintsFromPath, hintsFromText, mergeGuesses, parseDisciplineHints, parseLevelHints } from "./hints.js";
import { fold } from "./text.js";
import { indexZones, parseZones } from "./zones.js";

const parsed = parseZones(HOTEL_ZONES_JSON);
if (!parsed.ok) throw new Error(parsed.errors.join("; "));
const zones = indexZones(parsed.zones);

const zoneIds = (text: string) => hintsFromText(text, { zones }).zones.map((g) => g.value);
const disciplines = (text: string) => parseDisciplineHints(text).map((g) => g.value);

describe("fold", () => {
  it("removes Vietnamese diacritics and case", () => {
    expect(fold("Tầng 12 — Hành lang")).toBe("tang 12 — hanh lang");
    expect(fold("Đường ống gió")).toBe("duong ong gio");
    expect(fold("04_MEP\\L12/a.pdf")).toBe("04 mep l12 a.pdf");
  });
});

describe("level hints", () => {
  it.each([
    ["Clash at L12 near grid C", "L12", "L12"],
    ["level 12 corridor", "L12", "level 12"],
    ["Ống gió tầng 12 bị va chạm", "L12", "tầng 12"],
    ["sprinkler main 12F", "L12", "12F"],
    ["Thấm nước ở hầm 2", "B2", "hầm 2"],
    ["Pump room B1", "B1", "B1"],
    ["Chống thấm mái", "RF", "mái"],
    ["Roof drains", "RF", "Roof"],
    ["Sảnh tầng trệt", "L1", "tầng trệt"],
    ["L03 slab edge", "L3", "L03"],
  ])("%s → %s", (text, level, written) => {
    const h = parseLevelHints(text);
    expect(h.map((x) => x.level)).toEqual([level]);
    expect(h[0]?.text).toBe(written);
    expect(h[0]?.reason).toContain(written);
  });

  it("does not read levels into ordinary words", () => {
    expect(parseLevelHints("Ngày mai họp lúc 9h, ABL12 at 3pm, file v12, 2026")).toEqual([]);
    expect(parseLevelHints("Diện tích phòng")).toEqual([]);
  });

  it("T12 is a weaker hint", () => {
    const [h] = parseLevelHints("check T12 ceiling");
    expect(h?.level).toBe("L12");
    expect(h?.confidence).toBeLessThan(0.8);
  });
});

describe("zone hints (aliases in Vietnamese and English)", () => {
  it.each([
    ["Re-route the duct at L12", "t-l12"],
    ["Ống gió tầng 12 va chạm dầm", "t-l12"],
    ["Ong gio tang 12 (no diacritics)", "t-l12"],
    ["12F sprinkler main", "t-l12"],
    ["Level-12 ceiling void", "t-l12"],
    ["Corridor ceiling at L12", "t-l12-cor"],
    ["Hành lang tầng 12 thiếu đèn", "t-l12-cor"],
    ["Scope box SB_L12_COR changed", "t-l12-cor"],
    ["Thấm nước hầm 2", "b-b2"],
    ["Bếp tầng 3 thiếu thoát nước", "p-l3-kitchen"],
    ["Kitchen hood exhaust", "p-l3-kitchen"],
    ["Lobby ceiling", "p-l1-lobby"],
    ["Sảnh chính", "p-l1-lobby"],
    ["Tháp: chống thấm mái", "t-rf"],
    ["Khối đế façade mock-up", "p"],
  ])("%s → %s", (text, id) => expect(zoneIds(text)).toEqual([id]));

  it("an area name used on two levels needs the level", () => {
    expect(zoneIds("Corridor lights")).toEqual([]);
    expect(zoneIds("Corridor lights on L13")).toEqual(["t-l13-cor"]);
  });

  it("finds two zones when a text names two", () => {
    expect(zoneIds("Shafts from L12 to L13").sort()).toEqual(["t-l12", "t-l13"]);
  });

  it("each hint says why", () => {
    const [g] = hintsFromText("Ống gió tầng 12", { zones }).zones;
    expect(g).toMatchObject({ value: "t-l12", by: "rule", reason: "matched alias 'tầng 12'" });
    const [c] = hintsFromText("Corridor tầng 12", { zones }).zones;
    expect(c).toMatchObject({ value: "t-l12-cor", reason: "matched area 'Corridor' with matched alias 'tầng 12'" });
  });

  it("nothing found gives nothing (Unsorted)", () => {
    expect(zoneIds("Please send the updated fee proposal")).toEqual([]);
  });

  it("'T1' that is a building name is the building, not level 1", () => {
    const p = parseZones({ tree: [{ id: "t1", name: "T1", children: [{ id: "t1-l1", name: "L1" }] }] });
    if (!p.ok) throw new Error();
    const i = indexZones(p.zones);
    expect(hintsFromText("Tháp T1 chậm tiến độ", { zones: i }).zones.map((g) => g.value)).toEqual(["t1"]);
  });
});

describe("discipline hints", () => {
  it.each([
    ["Sprinkler main clash", ["mep-fp"]],
    ["Hệ thống PCCC tầng 12", ["mep-fp"]],
    ["Đường ống gió va chạm", ["mep-hvac"]],
    ["MEP-HVAC coordination", ["mep-hvac"]],
    ["MEP coordination", ["mep"]],
    ["Cấp thoát nước bếp", ["mep-pl"]],
    ["Tủ điện tầng 3", ["mep-el"]],
    ["Điện nhẹ: CCTV", ["mep-elv"]],
    ["Kết cấu dầm chuyển", ["str"]],
    ["STR rev C beams", ["str"]],
    ["Transfer beam at L12", ["str"]],
    ["Kiến trúc trần", ["arc"]],
    ["ARC partitions", ["arc"]],
  ])("%s → %s", (text, ids) => expect(disciplines(text)).toEqual(ids));

  it("does not take 'diện tích' for electrical", () => {
    expect(disciplines("Diện tích sàn tầng 3")).toEqual([]);
  });

  it("codes in prose must be upper case; in paths any case", () => {
    expect(disciplines("the str of it")).toEqual([]);
    expect(hintsFromPath("D:/Hotel/02_str/L12/beams.rvt").disciplines.map((g) => g.value)).toEqual(["str"]);
  });

  it("fits to the project's disciplines", () => {
    const p = parseZones({ disciplines: ["arc", "str", "mep"] });
    if (!p.ok) throw new Error();
    const g = parseDisciplineHints("Sprinkler clash", { zones: indexZones(p.zones) });
    expect(g.map((x) => x.value)).toEqual(["mep"]);
    expect(g[0]?.reason).toContain("mep-fp → mep");
  });
});

describe("path hints", () => {
  it("reads zone and discipline from folders and the file name", () => {
    const h = hintsFromPath("C:\\Projects\\Hotel\\04_MEP\\L12\\Corridor\\M-12-101 Sprinkler layout.pdf", { zones });
    expect(h.zones.map((g) => g.value)).toEqual(["t-l12-cor"]);
    expect(h.disciplines.map((g) => g.value)).toEqual(["mep-fp"]);
    expect(h.zones[0]?.reason).toMatch(/in the path$/);
  });

  it("reads packages", () => {
    const h = hintsFromText("Mặt dựng: shop drawings rev B", { zones });
    expect(h.packages.map((g) => g.value)).toEqual(["facade"]);
  });
});

describe("mergeGuesses", () => {
  it("keeps the most confident guess per value, deterministic order", () => {
    const m = mergeGuesses([
      { value: "b", confidence: 0.5, by: "rule", reason: "1" },
      { value: "a", confidence: 0.5, by: "rule", reason: "2" },
      { value: "b", confidence: 0.9, by: "rule", reason: "3" },
      { value: "a", confidence: 0.5, by: "rule", reason: "4" },
    ]);
    expect(m.map((g) => `${g.value}:${g.reason}`)).toEqual(["b:3", "a:2"]);
  });
});
