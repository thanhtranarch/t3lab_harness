import { describe, expect, it } from "vitest";
import type { ChatMessage, ToolSpec } from "./provider.js";
import { estimateToolSpecs } from "./autoModel.js";
import { TOOLS_LOAD_SPEC, TOOLS_LOAD_TOOL, TOOL_LOADING, loadedTools, planToolLoading, resolveToolLoad, toolIndexText, toolSummary } from "./toolLoading.js";

const spec = (name: string, description = `Does ${name}. More words that only the full definition needs.`, props = 4): ToolSpec => ({
  name,
  description,
  inputSchema: { type: "object", properties: Object.fromEntries(Array.from({ length: props }, (_, i) => [`arg_${i}`, { type: "string", description: `Argument ${i} of ${name}, ${"long text ".repeat(8)}` }])) },
});

/** About 70 tools on two servers, one the twin of the other, plus files and a hub: well over the threshold. */
function many(): ToolSpec[] {
  const revit = Array.from({ length: 30 }, (_, i) => spec(`revit__tool_${String(i).padStart(2, "0")}`));
  const twin = [...revit.slice(1).map((s) => spec(s.name.replace("revit__", "twin__"))), spec("twin__switch_instance")];
  return [spec("files__list"), spec("files__read"), spec("hub__ask_user"), spec("hub__agent_delegate"), ...revit, ...twin, spec("drawings__find", "Find text on sheets, e.g. door tags. Then more.")];
}

const loadCall = (id: string, args: unknown): ChatMessage => ({ role: "assistant", parts: [{ type: "tool_call", id, name: TOOLS_LOAD_TOOL, args }] });
const result = (callId: string, text: string): ChatMessage => ({ role: "tool", parts: [{ type: "tool_result", callId, content: [{ type: "text", text }] }] });

describe("tool index", () => {
  it("groups tools by server with a short summary, and lists a twin server by difference", () => {
    const text = toolIndexText(many(), 100_000);
    expect(text).toContain("revit (30):\n- tool_00: Does revit__tool_00.");
    expect(text).toContain("twin (30): the revit tools, called twin__<name>, without tool_00; also:\n- switch_instance: Does twin__switch_instance.");
    expect(text).not.toContain("twin__tool_05");
    // "e.g." does not end the first sentence.
    expect(text).toContain("find: Find text on sheets, e.g. door tags.");
  });

  it("shortens the summaries, then drops them, to stay in the budget", () => {
    const long = many().map((s) => ({ ...s, description: `${s.name} ${"words ".repeat(40)}.` }));
    const full = toolIndexText(long, 100_000);
    const small = toolIndexText(long, 2_500);
    expect(small.length).toBeLessThan(full.length);
    const names = toolIndexText(long, 10);
    expect(names).toContain("revit (30): tool_00, tool_01");
    expect(names).not.toContain("words");
  });

  it("cuts a summary at a word", () => {
    expect(toolSummary("Create walls from lines along the grid and levels.", 20)).toBe("Create walls from…");
    expect(toolSummary("Short.", 0)).toBe("");
  });
});

describe("planToolLoading", () => {
  it("sends everything when the definitions are few", () => {
    expect(planToolLoading([spec("files__list"), spec("revit__a")])).toBeUndefined();
  });

  it("sends the core set, the tools the chat loaded and the loader, with an index of all", () => {
    const all = many();
    expect(estimateToolSpecs(all)).toBeGreaterThan(TOOL_LOADING.minTokens);
    const plan = planToolLoading(all, { used: ["revit__tool_07", "gone__tool"] })!;
    expect(plan.offered.map((s) => s.name)).toEqual(["files__list", "files__read", "hub__ask_user", "hub__agent_delegate", "revit__tool_07", TOOLS_LOAD_TOOL]);
    expect(plan.loaded).toBe(5);
    expect(plan.indexed).toBe(all.length);
    expect(plan.instructions).toContain(TOOLS_LOAD_TOOL);
    expect(plan.instructions).toContain("hub (2):");
    expect(estimateToolSpecs(plan.offered) + Math.ceil(plan.instructions.length / 4)).toBeLessThan(estimateToolSpecs(all) / 3);
  });

  it("adds the project's frequent tools while they fit the core budget", () => {
    const big = spec("revit__huge", "Huge.", 400);
    const all = [...many(), big];
    const plan = planToolLoading(all, { frequent: ["revit__huge", "revit__tool_03", "nope__x", "twin__tool_09"] })!;
    const names = plan.offered.map((s) => s.name);
    expect(names).toContain("revit__tool_03");
    expect(names).toContain("twin__tool_09");
    expect(names).not.toContain("revit__huge");
    // The index is the same whatever is loaded: the request prefix does not change.
    expect(planToolLoading(all)!.instructions).toBe(plan.instructions);
  });
});

describe("harness__tools_load", () => {
  const all = many();

  it("loads exact names, bare names on one server, and says what it could not load", () => {
    const r = resolveToolLoad(all, { names: ["revit__tool_02", "switch_instance", "tool_04", "nope__x"] });
    expect(r.loaded).toEqual(["revit__tool_02", "twin__switch_instance"]);
    expect(r.text.split("\n")[0]).toBe("Loaded: revit__tool_02, twin__switch_instance");
    expect(r.text).toContain("tool_04 is on several servers: revit__tool_04, twin__tool_04");
    expect(r.text).toContain("nope__x: no such tool");
  });

  it("loads the best matches of a search", () => {
    const r = resolveToolLoad(all, { query: "find sheets text", limit: 2 });
    expect(r.loaded[0]).toBe("drawings__find");
    expect(r.loaded.length).toBeLessThanOrEqual(2);
    expect(resolveToolLoad(all, { server: "twin", limit: 3 }).loaded).toEqual(["twin__tool_01", "twin__tool_02", "twin__tool_03"]);
  });

  it("loads nothing without names or a query", () => {
    expect(resolveToolLoad(all, {})).toMatchObject({ loaded: [] });
    expect(resolveToolLoad(all, null).text).toMatch(/^Nothing loaded/);
  });

  it("is a valid tool spec", () => {
    expect(TOOLS_LOAD_SPEC.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
});

describe("loadedTools", () => {
  it("reads back the tools a chat called and loaded", () => {
    const r = resolveToolLoad(many(), { names: ["revit__tool_01", "twin__tool_02"] });
    const history: ChatMessage[] = [
      { role: "user", parts: [{ type: "text", text: "go" }] },
      loadCall("l1", { names: ["revit__tool_01", "twin__tool_02"] }),
      result("l1", r.text),
      { role: "assistant", parts: [{ type: "tool_call", id: "c1", name: "drawings__find", args: {} }] },
      result("c1", "Loaded: not__a_load_result"),
      loadCall("l2", { names: ["x"] }),
      result("l2", "Nothing loaded.\nx: no such tool."),
    ];
    expect([...loadedTools(history)].sort()).toEqual(["drawings__find", "revit__tool_01", "twin__tool_02"]);
  });
});
