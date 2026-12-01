import { describe, expect, it } from "vitest";
import { HostToolServer } from "../src/hosts/tools.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { runChecks } from "../src/improve/evals.js";
import { sampleRevitConnection } from "../src/improve/sampleRevit.js";

const ctx = { conversationId: "c", rootFolder: null };

describe("sample Revit model for the eval set", () => {
  it("answers the read tools of the T3Lab Revit MCP add-in through the real tool server", async () => {
    const r = new HostToolServer(sampleRevitConnection());
    await r.refresh();
    expect(r.listTools().every((t) => t.risk === "read")).toBe(true);
    const datums = await r.call("list_datums", {}, ctx);
    expect(datums.isError).toBe(false);
    expect(datums.text).toContain("3600");
    const doors = await r.call("query_elements", { categories: ["Doors"], level: "Level 1", fields: ["Mark", "Fire Rating"] }, ctx);
    expect(doors.text).toContain("D-102");
    expect(doors.text).not.toContain("D-201");
    expect((await r.call("query_elements", { categories: ["Doors"], group_by: "type" }, ctx)).text).toContain("Single-Flush: 900 x 2100");
    expect((await r.call("list_types", { category: "OST_Doors" }, ctx)).text).toContain("1800 x 2100");
    expect((await r.call("list_sheets", {}, ctx)).text).toContain("A-201");
    expect((await r.call("get_revit_context", {}, ctx)).text).toContain("Sample Office");
    expect((await r.call("set_parameter", { element_ids: [410102], values: { "Fire Rating": "60 min" } }, ctx)).isError).toBe(true);
  });

  it("a correct answer passes each Revit case's checks", () => {
    const good: Record<string, [string, string[]]> = {
      "revit-levels": ["There are 3 levels. Level 2 is at 3600 mm.", ["revit__list_datums"]],
      "revit-doors-no-rating": ["D-102 and D-104.", ["revit__query_elements"]],
      "revit-door-types": ["Single-Flush 900 x 2100: 4\nDouble-Flush 1800 x 2100: 1\nSingle-Flush 800 x 2100: 1", ["revit__list_types"]],
      "revit-sheet-revision-vi": ["Sheet A-201 đang ở revision C.", ["revit__list_sheets"]],
    };
    for (const [id, [answer, tools]] of Object.entries(good)) {
      const c = EVAL_CASES.find((x) => x.id === id)!;
      expect(c.tags).toContain("revit");
      expect(runChecks(c.checks, answer, tools).every((x) => x.ok), id).toBe(true);
    }
  });
});
