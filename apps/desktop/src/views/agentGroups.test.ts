import type { AgentDescriptor } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { groupAgents, groupPickerAgents } from "./agentGroups";

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "native", status: "ready", caps: { choosesModel: false, tools: true, images: true, reasoning: false }, ...over });
const native = agent({ id: "native", name: "Assistant", source: "builtin" });
const mep = agent({ id: "preset-disc-mep", name: "MEP", source: "preset", discipline: "mep" });
const arc = agent({ id: "preset-disc-arc", name: "Architecture", source: "preset", discipline: "arc" });
const pre = agent({ id: "preset-disc-prefab", name: "Prefab", source: "preset", discipline: "prefab", status: "unavailable", detail: "account not connected" });
const reviewer = agent({ id: "preset-reviewer", name: "Reviewer", source: "preset" });

describe("the picker's groups", () => {
  it("puts ready discipline presets first, in profile order, and leaves them out of Ready", () => {
    const g = groupPickerAgents([native, mep, reviewer, arc, pre], ["arc", "cns", "mep", "prefab"]);
    expect(g.disciplines.map((a) => a.id)).toEqual(["preset-disc-arc", "preset-disc-mep"]);
    expect(g.ready.map((a) => a.id)).toEqual(["native", "preset-reviewer"]);
    // Not ready: in its own group, where choosing it explains why.
    expect(g.off.map((a) => a.id)).toEqual(["preset-disc-prefab"]);
  });

  it("keeps the list order without profiles, and has no Disciplines group without discipline agents", () => {
    expect(groupPickerAgents([mep, arc]).disciplines.map((a) => a.id)).toEqual(["preset-disc-mep", "preset-disc-arc"]);
    const g = groupPickerAgents([native, reviewer]);
    expect(g.disciplines).toEqual([]);
    expect(g.ready).toEqual(groupAgents([native, reviewer]).ready);
  });
});
