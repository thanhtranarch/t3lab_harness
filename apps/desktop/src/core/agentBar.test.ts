import { describe, expect, it } from "vitest";
import { EMPTY_BAR, addAgent, addRefusal, addable, afterSend, barMax, costFactor, editors, localModels, oneModelForAll, removeAgent, restoreBar, sendAgents, toggleEditor, type AgentBarState } from "./agentBar";
import type { AgentDescriptor } from "@t3lab/protocol";

/** CX11: the agent bar's rules (W.4.2, QCX3–QCX5, QCX7). The Core checks them again (CX10, CX15). */
const primary = { agentId: "native", accountId: "acc", model: "m1" };
const two: AgentBarState = { extra: [{ agentId: "codex" }], mode: "each" };

describe("agent bar (CX11)", () => {
  it("holds at most 4 chips, or fewer when the IT policy says so; each agent once", () => {
    expect(barMax()).toBe(4);
    expect(barMax(2)).toBe(2);
    expect(barMax(9)).toBe(4);
    expect(barMax(0)).toBe(1);
    let b = EMPTY_BAR;
    for (const id of ["a", "b", "c", "d"]) b = addAgent(b, "native", { agentId: id }, 4);
    expect(b.extra.map((x) => x.agentId)).toEqual(["a", "b", "c"]);
    expect(addRefusal(b, "native", "d", 4)).toBe("full");
    expect(addRefusal(two, "native", "codex", 4)).toBe("already");
    expect(addRefusal(two, "native", "native", 4)).toBe("already");
    expect(addRefusal(two, "native", "claude", 2)).toBe("full");
  });

  it("one chip is a plain send; two or more send the agents, the mode and the one that can edit", () => {
    expect(sendAgents(primary, EMPTY_BAR)).toBeUndefined();
    expect(sendAgents(primary, two)).toEqual({ mode: "each", agents: [{ agentId: "native", accountId: "acc", model: "m1" }, { agentId: "codex" }] });
    const marked = toggleEditor(two, "codex");
    expect(sendAgents(primary, marked)!.agents[1]).toEqual({ agentId: "codex", canEdit: true });
    // Compare: everyone stages apart, so nobody is marked.
    expect(sendAgents(primary, { ...marked, mode: "compare" })!.agents.some((a) => a.canEdit)).toBe(false);
    expect(toggleEditor(marked, "codex").editor).toBeUndefined();
  });

  it("shows who can edit: each the first, pipeline the last, compare all, or the marked one", () => {
    const three: AgentBarState = { extra: [{ agentId: "codex" }, { agentId: "claude" }], mode: "each" };
    expect([...editors(primary, three)]).toEqual(["native"]);
    expect([...editors(primary, { ...three, mode: "pipeline" })]).toEqual(["claude"]);
    expect([...editors(primary, { ...three, mode: "compare" })]).toEqual(["native", "codex", "claude"]);
    expect([...editors(primary, { ...three, editor: "codex" })]).toEqual(["codex"]);
    expect(removeAgent({ ...three, editor: "codex" }, "codex")).toEqual({ extra: [{ agentId: "claude" }], mode: "each" });
  });

  it("an agent added with @ answers one message, then leaves the bar (QCX3); it is never saved", () => {
    const b = addAgent(two, "native", { agentId: "claude", once: true }, 4);
    expect(afterSend(b)).toEqual(two);
    expect(afterSend(two)).toBe(two);
    expect(restoreBar({ ...b, mode: "compare" }, 4)).toEqual({ extra: [{ agentId: "codex" }], mode: "compare" });
    expect(restoreBar({ extra: [{ agentId: "a" }, { agentId: "b" }, { agentId: "c" }], mode: "bogus" as never }, 2)).toEqual({ extra: [{ agentId: "a" }], mode: "each" });
    expect(restoreBar(undefined, 4)).toBe(EMPTY_BAR);
  });

  it("cost before send: about N answers", () => {
    expect(costFactor(EMPTY_BAR)).toBe(1);
    expect(costFactor({ extra: [{ agentId: "a" }, { agentId: "b" }, { agentId: "c" }], mode: "lead" })).toBe(4);
  });

  it("local models (CX16, QCX7): two different ones are refused with one fix; one shared runs in turn", () => {
    const isLocal = (id: string) => id.startsWith("lan");
    expect(localModels([{ agentId: "native", accountId: "cloud", model: "x" }, { agentId: "b", accountId: "cloud", model: "y" }], isLocal).state).toBe("none");
    expect(localModels([{ agentId: "native", accountId: "lan1", model: "q" }, { agentId: "p", accountId: "lan1", model: "q" }], isLocal).state).toBe("queued");
    const mixed = localModels([{ agentId: "native", accountId: "lan1", model: "q" }, { agentId: "p", accountId: "lan2", model: "r" }, { agentId: "codex" }], isLocal);
    expect(mixed).toEqual({ state: "mixed", first: { accountId: "lan1", model: "q" } });
    const fixed = oneModelForAll({ extra: [{ agentId: "p", accountId: "lan2", model: "r" }, { agentId: "codex" }], mode: "each" }, mixed.first!);
    expect(fixed.extra).toEqual([{ agentId: "p", accountId: "lan1", model: "q" }, { agentId: "codex" }]);
  });

  it("offers ready agents that can be given work, not on the bar yet, never a Google sign-in", () => {
    const a = (id: string, over: Partial<AgentDescriptor> = {}) => ({ id, name: id, status: "ready", caps: { choosesModel: false }, ...over }) as AgentDescriptor;
    const list = [a("native"), a("codex"), a("claude"), a("gem", { googleLogin: true }), a("off", { delegatable: false }), a("down", { status: "unavailable" })];
    expect(addable(list, "native", two).map((x) => x.id)).toEqual(["claude"]);
  });
});
