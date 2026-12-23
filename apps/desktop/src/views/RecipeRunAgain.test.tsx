import type { RecipeInfo, RunSummary } from "@t3lab/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { rememberInputs } from "../core/recipeMemory";
import { CoreContext } from "../core/useCore";
import { RecipeRunDialog } from "./RecipeParts";
import { RunAgainContext, RunSummaryLine } from "./RunSummaryCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const recipe = (id: string): RecipeInfo => ({ id, title: id, risk: "read", savedAt: "", tools: [], inputs: { type: "object", properties: { level: { type: "string", default: "L1" } } } });
afterEach(() => void vi.unstubAllGlobals());

async function mount(node: React.ReactNode) {
  const core = { call: async () => [recipe("areas"), recipe("doors")], onState: () => () => {} } as unknown as CoreClient;
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(<CoreContext.Provider value={core}>{node}</CoreContext.Provider>);
  });
  return r;
}

describe("Recipes: Run again", () => {
  it("opens the form with that run's inputs and runs nothing", async () => {
    const onRun = vi.fn(async () => {});
    const r = await mount(<RecipeRunDialog projectId="p-seed" seed={{ recipeId: "doors", inputs: { level: "L7", removed: "x" } }} onRun={onRun} onCancel={() => {}} />);
    expect(r.root.findByType("select").props.value).toBe("doors");
    expect(r.root.findByType("input").props.value).toBe("L7");
    expect(onRun).not.toHaveBeenCalled();
  });

  it("offers the recently used recipe first with its last inputs", async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    rememberInputs("p-last", recipe("doors"), { level: "L3" });
    const r = await mount(<RecipeRunDialog projectId="p-last" onRun={async () => {}} onCancel={() => {}} />);
    expect(r.root.findByType("select").props.value).toBe("doors");
    expect(r.root.findByType("input").props.value).toBe("L3");
  });

  it("is offered under a recipe run", async () => {
    const again = vi.fn();
    const s = { runId: "r1", status: "finished", recipe: { id: "doors", title: "Doors" }, tools: { calls: 0 }, checks: [], delegations: [] } as unknown as RunSummary;
    const r = await mount(<RunAgainContext.Provider value={again}><RunSummaryLine summary={s} onOpenRef={() => {}} /></RunAgainContext.Provider>);
    await act(async () => r.root.findAllByType("button")[0]!.props.onClick());
    expect(again).toHaveBeenCalledWith("r1", "doors");
  });
});
