import { describe, expect, it } from "vitest";
import { fewShotText, leanToolSpec, recipeExample, firstSentence, smallModelProfile } from "./smallModel.js";

describe("small-model profile (LM09)", () => {
  it("is small only on this PC or the office network, with a window up to 32k tokens; fewer tools for smaller windows", () => {
    expect(smallModelProfile({ local: false, window: 8000 })).toBeUndefined();
    expect(smallModelProfile({ local: true, window: 131_072 })).toBeUndefined();
    expect(smallModelProfile({ local: true, window: 4096 })).toEqual({ maxTools: 6, window: 4096 });
    expect(smallModelProfile({ local: true, window: 16_384 })?.maxTools).toBe(8);
    expect(smallModelProfile({ local: true, window: 32_768 })?.maxTools).toBe(12);
    expect(smallModelProfile({ local: true })?.maxTools).toBe(8);
  });

  it("makes a lean schema: short descriptions, no examples or defaults; names, types, enums and required stay", () => {
    const lean = leanToolSpec({
      name: "revit__get_elements",
      description: "List Revit elements of a category. It returns ids, names, levels and every parameter, which may be long for big models.",
      inputSchema: {
        type: "object",
        $schema: "http://json-schema.org/draft-07/schema#",
        properties: {
          category: { type: "string", enum: ["Walls", "Doors"], description: "The category. Use the English name as Revit shows it in the project browser, for example Walls.", examples: ["Walls"] },
          limit: { type: "number", default: 100, title: "Limit" },
        },
        required: ["category"],
      },
    });
    expect(lean.description).toBe("List Revit elements of a category.");
    expect(lean.inputSchema).toEqual({ type: "object", properties: { category: { type: "string", enum: ["Walls", "Doors"], description: "The category." }, limit: { type: "number" } }, required: ["category"] });
    expect(firstSentence("x".repeat(300), 10)).toHaveLength(10);
  });

  it("takes worked examples from recipes, only for tools offered, at most two", () => {
    const ex = recipeExample({ title: "Walls on a level", script: "return await tools.revit.query_elements({ category: 'Walls', level: input.level, limit: 50 });", inputs: { properties: { level: { default: "L2" } } } });
    expect(ex).toEqual({ ask: "Walls on a level", call: { name: "revit__query_elements", args: { category: "Walls", level: "L2", limit: 50 } } });
    expect(recipeExample({ title: "x", script: "const a = 1; await tools.files.read({ path: a })", inputs: { properties: {} } })).toBeUndefined();
    expect(recipeExample({ title: "x", script: "return 1", inputs: { properties: {} } })).toBeUndefined();
    const text = fewShotText([ex!, ex!, ex!, { ask: "other", call: { name: "files__read", args: {} } }], ["revit__query_elements"]);
    expect(text.match(/Call: revit__query_elements/g)).toHaveLength(2);
    expect(text).not.toContain("files__read");
    expect(fewShotText([ex!], [])).toBe("");
  });
});

import { planToolLoading } from "./toolLoading.js";

describe("fewer tools for a small model (LM09)", () => {
  const spec = (name: string) => ({ name, description: `${name} does a thing.`, inputSchema: { type: "object", properties: {} } });
  const all = ["files__read", "files__list", "revit__a", "revit__b", "revit__c", "revit__d", "drawings__search", "knowledge__search", "hub__ask_user"].map(spec);
  it("sends at most maxTools definitions: the last loaded first, then frequent, then the core set; the rest in the index", () => {
    const p = planToolLoading(all, { maxTools: 4, used: ["revit__a", "revit__b"], frequent: ["drawings__search"] })!;
    expect(p.offered.map((s) => s.name)).toEqual(["files__read", "revit__a", "revit__b", "drawings__search", "harness__tools_load"]);
    expect(p.indexed).toBe(all.length);
    expect(planToolLoading(all.slice(0, 3), { maxTools: 4 })).toBeUndefined();
  });
});
