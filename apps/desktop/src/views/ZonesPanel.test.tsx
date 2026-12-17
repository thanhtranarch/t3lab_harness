import type { AssistantZoneMap, AssistantZonesBlock } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { focusTodayZone, onTodayZone, takeTodayZone } from "../core/todayFocus";
import { setLanguagePref } from "../i18n";
import { ZoneMapGrid } from "./ZoneMap";
import { editNode, ZonesEditor } from "./ZonesPanel";

const MAP: AssistantZoneMap = {
  rows: [{ zoneId: "t-l12", label: "Tower L12", group: "Tower" }, { zoneId: "unsorted", label: "Unsorted" }],
  columns: ["arc", "mep-fp", "other"],
  cells: [
    [
      { zoneId: "t-l12", discipline: "arc", cards: 1, issues: 1, total: 2, dueSoon: false, level: 1 },
      { zoneId: "t-l12", discipline: "mep-fp", cards: 3, issues: 1, total: 4, dueSoon: true, level: 2 },
      { zoneId: "t-l12", discipline: "other", cards: 0, issues: 0, total: 0, dueSoon: false, level: 0 },
    ],
    [
      { zoneId: "unsorted", discipline: "arc", cards: 0, issues: 0, total: 0, dueSoon: false, level: 0 },
      { zoneId: "unsorted", discipline: "mep-fp", cards: 0, issues: 0, total: 0, dueSoon: false, level: 0 },
      { zoneId: "unsorted", discipline: "other", cards: 1, issues: 0, total: 1, dueSoon: false, level: 1 },
    ],
  ],
  total: 7,
};

const ZONES: AssistantZonesBlock = {
  tree: [{ id: "t", name: "Tower", children: [{ id: "t-l12", name: "L12", level: "L12", aliases: ["tầng 12"], children: [{ id: "t-l12-cor", name: "Cor", scopeBox: "SB_L12_COR" }] }] }],
  disciplines: ["arc", "mep-fp"], packages: [], milestones: [],
};

const noop = () => {};

describe("zone map (BA11)", () => {
  it("shows a number in every cell, marks due soon with !, and makes each cell a button (keyboard reachable)", () => {
    const html = renderToStaticMarkup(<ZoneMapGrid map={MAP} onPick={noop} />);
    const cells = [...html.matchAll(/<button[^>]*class="zone-map-cell[^"]*"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(cells).toEqual(["2", "4!", "0", "0", "0", "1"]);
    expect(html).toContain('aria-label="Tower L12, MEP-FP: 3 tasks, 1 issues (something is due within 7 days)"');
    expect(html).toContain("<th scope=\"col\" class=\"t3-label n\">Other</th>");
    // Not a grid of chats: no chat or conversation in it (QN15).
    expect(html).not.toMatch(/chat|conversation/i);
  });

  it("the zone a cell asks for reaches Today, before or after it opens", () => {
    focusTodayZone("t-l12");
    expect(takeTodayZone()).toBe("t-l12");
    expect(takeTodayZone()).toBeUndefined();
    const heard: string[] = [];
    const off = onTodayZone((z) => heard.push(z));
    focusTodayZone("unsorted");
    off();
    expect(heard).toEqual(["unsorted"]);
    expect(takeTodayZone()).toBeUndefined();
  });
});

describe("zones editor (BA10)", () => {
  it("edits and removes nodes by id without touching the others", () => {
    const renamed = editNode(ZONES.tree, "t-l12-cor", (n) => ({ ...n, name: "Corridor" }));
    expect(renamed[0]!.children![0]!.children![0]!.name).toBe("Corridor");
    expect(ZONES.tree[0]!.children![0]!.children![0]!.name).toBe("Cor");
    expect(editNode(ZONES.tree, "t-l12", () => null)[0]!.children).toEqual([]);
  });

  it("shows Save only when the tree changed (nothing is written before Save)", () => {
    const clean = renderToStaticMarkup(<ZonesEditor zones={ZONES} dirty={false} onChange={noop} onSave={noop} onDiscard={noop} />);
    expect(clean).not.toContain(">Save<");
    expect(clean).toContain("scope box SB_L12_COR");
    const dirty = renderToStaticMarkup(<ZonesEditor zones={ZONES} dirty notes={[{ id: "t-l12", reason: "Revit level 'Level 12'" }]} onChange={noop} onSave={noop} onDiscard={noop} />);
    expect(dirty).toContain(">Save<");
    expect(dirty).toContain("Revit level &#x27;Level 12&#x27;");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels the map and the editor in Vietnamese", () => {
      expect(renderToStaticMarkup(<ZoneMapGrid map={MAP} onPick={noop} />)).toContain("Bản đồ khu vực");
      expect(renderToStaticMarkup(<ZonesEditor zones={ZONES} dirty onChange={noop} onSave={noop} onDiscard={noop} />)).toContain(">Lưu<");
    });
  });
});
