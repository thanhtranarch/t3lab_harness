import type { BusEvent, RecipeInfo } from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recentFirst, rememberedInputs, rememberInputs, runInputs } from "./recipeMemory";

const recipe = (id: string, properties: RecipeInfo["inputs"]["properties"]): RecipeInfo => ({ id, title: id, risk: "read", savedAt: "", tools: [], inputs: { type: "object", properties } });
const doors = recipe("doors", { level: { type: "string" }, count: { type: "number" }, apiKey: { type: "string" }, note: { type: "string" }, code: { type: "string", title: "Access token" } });

function storage(over: Partial<Storage> = {}) {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), ...over });
  return data;
}
afterEach(() => void vi.unstubAllGlobals());

describe("remembered recipe inputs", () => {
  it("keeps them per project and never stores secrets", () => {
    const data = storage();
    rememberInputs("p1", doors, { level: "L2", count: 3, apiKey: "abc", note: "sk-123456", code: "x" });
    expect(rememberedInputs("p1", doors)).toEqual({ level: "L2", count: "3" });
    expect(rememberedInputs("p2", doors)).toEqual({});
    expect([...data.values()].join()).not.toMatch(/abc|sk-123456/);
  });

  it("drops values that no longer fit the recipe", () => {
    storage();
    rememberInputs("p1", doors, { level: "L2", count: 3 });
    expect(rememberedInputs("p1", recipe("doors", { level: { type: "boolean" }, total: { type: "number" } }))).toEqual({});
    expect(rememberedInputs("p1", recipe("doors", { count: { type: "string" } }))).toEqual({});
  });

  it("puts the recently used recipe first", () => {
    storage();
    rememberInputs("p1", doors, {}, 1);
    expect(recentFirst("p1", [{ id: "a" }, { id: "doors" }, { id: "b" }]).map((r) => r.id)).toEqual(["doors", "a", "b"]);
  });

  it("is harmless when storage throws", () => {
    const boom = () => { throw new Error("blocked"); };
    storage({ getItem: boom, setItem: boom });
    expect(() => rememberInputs("p1", doors, { level: "L2" })).not.toThrow();
    expect(rememberedInputs("p1", doors)).toEqual({});
  });

  it("reads a run's inputs from its script call", () => {
    const e = { type: "tool.call", payload: { toolId: "harness__code_run", args: { code: "", input: { level: "L2" } } } } as unknown as BusEvent;
    expect(runInputs([e])).toEqual({ level: "L2" });
    expect(runInputs([])).toBeUndefined();
  });
});
