import { describe, expect, it } from "vitest";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import { HOTEL_FILES, HOTEL_FOLDERS, HOTEL_PEOPLE, HOTEL_RFIS, HOTEL_SPECS, HOTEL_THREADS, HOTEL_VENDORS } from "./__fixtures__/hotelProject.js";
import type { TaskCard } from "./cards.js";
import { findContext, idsIn } from "./context.js";
import { matchSpecs, parseSpecText, parseVendorCsv, spotMentions, submittalDraft } from "./specs.js";
import { answerLine, missingInfo, questionDraft, whoToAsk } from "./whoToAsk.js";
import { indexZones, parseZones } from "./zones.js";

const parsed = parseZones(HOTEL_ZONES_JSON);
if (!parsed.ok) throw new Error("fixture");
const zones = indexZones(parsed.zones);
const g = (value: string) => ({ value, confidence: 1, by: "user" as const, reason: "" });
const task = (id: string, title: string, zone?: string, disc?: string, extra: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "accepted", projectId: "p1", title, summary: [], timeline: [], resources: [], signalIds: [], steps: [], links: {}, history: [],
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", ...(zone ? { zone: g(zone) } : {}), ...(disc ? { discipline: g(disc) } : {}), ...extra,
});
const all = [...HOTEL_FOLDERS, ...HOTEL_FILES, ...HOTEL_RFIS, ...HOTEL_THREADS];

describe("context finder (BA39)", () => {
  it("reads ids", () => {
    expect(idsIn("check RFI 31 and rfi-032 at grid C-D, sheet M-12-101")).toEqual(["RFI-031", "RFI-032", "M-12-101", "GRID C–D"]);
  });

  // [task, zone, discipline, folder expected, RFI expected]
  const cases: [string, string | undefined, string | undefined, string, string][] = [
    ["Re-route the duct at L12 grid C–D, check RFI-031", "t-l12", "mep-hvac", "04_MEP/L12", "rfi:RFI-031"],
    ["Corridor ceiling height at L12", "t-l12-cor", "arc", "02_ARC/L12", "rfi:RFI-032"],
    ["Sprinkler main clash in L13 corridor", "t-l13-cor", "mep-fp", "04_MEP/L13", "rfi:RFI-033"],
    ["Drainage falls at B2 car park", "b-b2", "mep-pl", "04_MEP/B2", "rfi:RFI-034"],
    ["Kitchen exhaust riser size", "p-l3-kitchen", "mep-hvac", "04_MEP/L3/Kitchen", "rfi:RFI-035"],
    ["Lobby ceiling finish samples", "p-l1-lobby", "arc", "02_ARC/L1/Lobby", "rfi:RFI-036"],
    ["Roof drain outlets near parapet", "t-rf", "mep-pl", "02_ARC/Roof", "rfi:RFI-037"],
    ["Facade bracket fixing to slab edge (RFI-038)", undefined, "str", "05_FAC/Facade", "rfi:RFI-038"],
    ["Core wall opening at L13 grid B", "t-l13", "str", "03_STR/L13", "rfi:RFI-039"],
    ["Bathroom pod connections RFI-040", undefined, "mep-pl", "06_PODS", "rfi:RFI-040"],
  ];
  it.each(cases)("%s: the top 5 hold the folder and the RFI", (title, zone, disc, folder, rfi) => {
    const top = findContext(task("x", title, zone, disc), all, { zones, limit: 5 });
    const refs = top.map((x) => x.ref);
    expect(refs, JSON.stringify(top.map((x) => [x.ref, x.score]))).toContain(rfi);
    expect(refs.some((r) => r === folder || r.startsWith(`${folder}/`)), JSON.stringify(refs)).toBe(true);
    for (const x of top) expect(x.why.length).toBeGreaterThan(0);
  });

  it("pinned first, removed out", () => {
    const t = task("x", "Re-route the duct at L12 grid C–D", "t-l12", "mep-hvac");
    const top = findContext(t, all, { zones, pinned: ["02_ARC/Roof"], removed: ["rfi:RFI-031"] });
    expect(top[0]!.ref).toBe("02_ARC/Roof");
    expect(top.map((x) => x.ref)).not.toContain("rfi:RFI-031");
  });
});

describe("who to ask (BA42)", () => {
  it("knows what a re-route still needs", () => {
    expect(missingInfo(task("x", "Re-route the duct at L12 under the beams")).needs.map((n) => n.id)).toEqual(["beam_depth", "fire_rating", "approved_product"]);
    expect(missingInfo(task("x", "Re-route the duct, wall is 2 h, approved product")).needs.map((n) => n.id)).toEqual(["beam_depth"]);
    expect(missingInfo(task("x", "Send the minutes")).kind).toBe("general");
  });

  // [task, zone, discipline, expected person]
  const cases: [string, string | undefined, string | undefined, string][] = [
    ["Re-route the duct under the beams at L12 grid C–D", "t-l12", "mep-hvac", "Huy"],
    ["Beam depth at L12 grid C–D for the duct", "t-l12", "str", "Huy"],
    ["Corridor ceiling height at L12", "t-l12-cor", "arc", "Lan"],
    ["Sprinkler main in L13 corridor", "t-l13-cor", "mep-fp", "Thảo"],
    ["Drainage falls in B2", "b-b2", "mep-pl", "Đức"],
    ["Kitchen exhaust riser size", "p-l3-kitchen", "mep-hvac", "Minh"],
    ["Lobby ceiling finish", "p-l1-lobby", "arc", "Lan"],
    ["Roof drain outlets", "t-rf", "mep-pl", "Đức"],
    ["Facade bracket fixing", undefined, "str", "Façade Co (consultant)"],
    ["Core wall opening at L13", "t-l13", "str", "Huy"],
  ];
  it("the right person is in the top 2 for at least 8 of 10 tasks, each with a why", () => {
    let hits = 0;
    for (const [title, zone, disc, who] of cases) {
      const top = whoToAsk(task("x", title, zone, disc), HOTEL_PEOPLE, { zones, limit: 2 });
      if (top.some((p) => p.name === who)) hits++;
      for (const p of top) expect(p.why).toBeTruthy();
    }
    expect(hits).toBeGreaterThanOrEqual(8);
  });

  it("drafts a question and writes an answer with its source", () => {
    const t = task("x", "Re-route the duct at L12");
    expect(questionDraft(t, "Huy", missingInfo(t).needs.slice(0, 1), "en")).toBe('Hi Huy, a quick question on "Re-route the duct at L12": could you confirm the beam depth?');
    expect(questionDraft(t, "Huy", [], "vi")).toContain("Huy ơi");
    expect(answerLine("750 mm", "Huy", "08:12")).toBe("750 mm, Huy, 08:12");
  });
});

describe("supplier specs (BA43)", () => {
  // [mention text, section, clause]
  const cases: [string, string, string][] = [
    ["Fire damper 600×400 at the L12 corridor wall, 2 h", "23 33 13", "2.3"],
    ["need a smoke damper on the shaft", "23 33 13", "2.4"],
    ["VRF outdoor units on the roof", "23 81 29", "2.1"],
    ["FCU 3.5 kW in the guest room", "23 82 19", "2.2"],
    ["sprinkler heads at the lobby", "21 13 13", "2.5"],
    ["fire door at the stair, EI 60", "08 71 00", "2.1"],
    ["linear diffuser in the corridor", "23 37 13", "2.1"],
    ["booster pump in B2", "22 11 23", "2.1"],
    ["cable tray route at L13", "26 05 36", "2.1"],
    ["tấm thạch cao trần hành lang", "09 21 16", "2.2"],
  ];
  it.each(cases)("%s → %s %s", (text, section, clause) => {
    const m = matchSpecs(text, { clauses: HOTEL_SPECS, products: HOTEL_VENDORS });
    expect(m.length).toBeGreaterThan(0);
    expect(m[0]!.clauses[0]).toMatchObject({ section, clause });
  });

  it("shows approved vendors only, what fits and what to check, never a price", () => {
    const [fd] = matchSpecs("Fire damper 600×400, 2 h", { clauses: HOTEL_SPECS, products: HOTEL_VENDORS });
    expect(fd!.mention.values).toEqual(["600x400", "2 h"]);
    expect(fd!.products.map((p) => p.vendor)).toEqual(["Ruskin"]);
    expect(fd!.products[0]!.fits).toEqual(["rating 2 h", "standard UL 555"]);
    const [sd] = matchSpecs("smoke damper", { clauses: HOTEL_SPECS, products: HOTEL_VENDORS });
    expect(JSON.stringify(sd)).not.toMatch(/USD|price/i);
    expect(submittalDraft(fd!, "en")).toBe("Submittal request: fire damper (600x400, 2 h) to 23 33 13, 2.3, for example Ruskin IBD2.");
  });

  it("reads spec files and a vendor CSV (price columns dropped)", () => {
    expect(parseSpecText("01_SPEC/233313 Duct accessories.md", "2.3 Fire dampers: 2 h, UL 555\nnot a clause")).toEqual([{ section: "23 33 13", clause: "2.3", title: "Fire dampers", text: "2 h, UL 555", ref: "01_SPEC/233313 Duct accessories.md" }]);
    const v = parseVendorCsv("vendor,product,model,approved,rating,price\nRuskin,Fire damper,IBD2,yes,2 h,USD 99\nX,Fire damper,F1,no,1 h,10");
    expect(v[0]).toEqual({ vendor: "Ruskin", product: "fire damper", model: "IBD2", props: { rating: "2 h" }, approved: true });
    expect(v[1]!.approved).toBe(false);
    expect(spotMentions("nothing here")).toEqual([]);
  });
});
