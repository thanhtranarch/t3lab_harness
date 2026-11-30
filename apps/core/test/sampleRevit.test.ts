import { describe, expect, it } from "vitest";
import { EVAL_CASES } from "../src/improve/cases.js";
import { runChecks } from "../src/improve/evals.js";
import { sampleRevitBridge } from "../src/improve/sampleRevit.js";
import { RevitServer } from "../src/tools/revit.js";

const ctx = { conversationId: "c", rootFolder: null };

describe("sample Revit model for the eval set", () => {
  it("answers the real Revit read tools", async () => {
    const r = new RevitServer(sampleRevitBridge());
    const levels = await r.call("levels", {}, ctx);
    expect(levels.isError).toBe(false);
    expect(levels.text).toContain("3600");
    const doors = await r.call("elements", { category: "Doors", level: "Level 1", parameters: ["Mark", "Fire Rating"] }, ctx);
    expect(doors.text).toContain("D-102");
    expect(doors.text).not.toContain("D-201");
    expect((await r.call("types", { category: "OST_Doors" }, ctx)).text).toContain("1800 x 2100");
    expect((await r.call("sheets", {}, ctx)).text).toContain("A-201");
    expect((await r.call("status", {}, ctx)).text).toContain("Sample Office");
    expect((await r.call("set_parameters", { ids: [410102], parameter: "Fire Rating", value: "60 min" }, ctx)).isError).toBe(true);
  });

  it("a correct answer passes each Revit case's checks", () => {
    const good: Record<string, [string, string[]]> = {
      "revit-levels": ["There are 3 levels. Level 2 is at 3600 mm.", ["revit__levels"]],
      "revit-doors-no-rating": ["D-102 and D-104.", ["revit__elements"]],
      "revit-door-types": ["Single-Flush 900 x 2100: 4\nDouble-Flush 1800 x 2100: 1\nSingle-Flush 800 x 2100: 1", ["revit__types"]],
      "revit-sheet-revision-vi": ["Sheet A-201 đang ở revision C.", ["revit__sheets"]],
    };
    for (const [id, [answer, tools]] of Object.entries(good)) {
      const c = EVAL_CASES.find((x) => x.id === id)!;
      expect(c.tags).toContain("revit");
      expect(runChecks(c.checks, answer, tools).every((x) => x.ok), id).toBe(true);
    }
  });
});
