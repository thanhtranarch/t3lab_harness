import { describe, expect, it } from "vitest";
import type { AgentDescriptor } from "@t3lab/protocol";
import { ROSTER_MAX, rosterText } from "../src/orchestrator/roster.js";

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "preset-arc", name: "Architecture", kind: "native", caps: {} as AgentDescriptor["caps"], status: "ready", ...over });

describe("the Assistant's roster of the user's agents", () => {
  it("names the ready presets and discipline agents, and tells it to hand them the work", () => {
    const text = rosterText([agent({ id: "native", name: "Assistant" }), agent({ discipline: "arc", description: "Doors,\n walls and rooms." }), agent({ id: "codex", name: "Codex", kind: "acp" })]);
    expect(text).toContain("- preset-arc: Architecture (arc) — Doors, walls and rooms.");
    expect(text).toContain("agent_delegate");
    expect(text).toContain("subagents_run");
    expect(text).not.toContain("Codex");
    expect(text).not.toContain("Assistant:");
  });

  it("is empty with no ready preset, and names at most ROSTER_MAX", () => {
    expect(rosterText([agent({ status: "unavailable" }), agent({ id: "preset-x", enabled: false })])).toBe("");
    const many = Array.from({ length: ROSTER_MAX + 3 }, (_, i) => agent({ id: `preset-${i}`, name: `A${i}` }));
    const text = rosterText(many);
    expect(text.match(/^- preset-/gm)).toHaveLength(ROSTER_MAX);
    expect(text).toContain("(3 more in agents_list.)");
  });
});
