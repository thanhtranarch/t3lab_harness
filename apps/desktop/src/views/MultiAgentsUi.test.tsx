import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AgentDescriptor, BusEvent } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyThread, pendingPermissions, reduceThread, type ThreadOrchestration, type ThreadState, type ThreadTool } from "../core/thread";
import { AgentBar } from "./AgentBar";
import { AgentLanes, CompareCard, laneSentence, useThrottled } from "./AgentLanes";
import { ApprovalQueue } from "./ApprovalQueue";

/** CX11–CX14, CX16, CX17: the agent bar, the lanes, the compare card, the approval queue and the phone's rules. */
const noop = () => {};
const css = readFileSync(fileURLToPath(new URL("../app.css", import.meta.url)), "utf8");
const agent = (id: string, over: Partial<AgentDescriptor> = {}) => ({ id, name: id.toUpperCase(), status: "ready", caps: { choosesModel: id === "native" }, ...over }) as AgentDescriptor;
const agents = [agent("native", { name: "Assistant" }), agent("codex"), agent("claude"), agent("gem", { googleLogin: true })];
let seq = 0;
const ev = (type: string, payload: unknown, runId = "r1", ts = "2026-12-01T08:00:00.000Z"): BusEvent => ({ id: `e${++seq}`, seq, ts, conversationId: "c1", type, payload, from: { kind: "system", id: "hub" }, runId } as BusEvent);
const fold = (events: BusEvent[], s: ThreadState = emptyThread) => events.reduce(reduceThread, s);
const lanes = (n: number, mode: "each" | "compare" = "each") => fold([
  ev("multi.started", { orchestrationId: "o1", mode, task: "walls", agents: Array.from({ length: n }, (_, i) => ({ agentId: `a${i}`, label: `Agent ${i}`, canEdit: i === 0, ...(i === 1 ? { model: "m-1", local: true } : {}) })) }),
]);
const lane = (s: ThreadState, index: number, status: string, extra: Record<string, unknown> = {}) => fold([ev("multi.lane", { orchestrationId: "o1", index, agentId: `a${index}`, agentLabel: `Agent ${index}`, childConversationId: `c-${index}`, childRunId: `cr-${index}`, status, ...extra })], s);

afterEach(() => vi.useRealTimers());
type Node = TestRenderer.ReactTestInstance;
/** The text inside a rendered node. */
const textOf = (n: Node | string): string => (typeof n === "string" ? n : n.children.map(textOf).join(""));
const button = (root: Node, label: string) => root.find((n) => n.type === "button" && textOf(n).includes(label));

describe("thread: a message of several agents (CX10 events)", () => {
  it("adds one block with a lane per agent, then lanes, the end and the pick", () => {
    let s = lanes(3, "compare");
    expect(s.messages.map((m) => m.orchestrationId)).toEqual(["o1"]);
    const o = () => s.orchestrations.o1!;
    expect(o()).toMatchObject({ kind: "multi", mode: "compare", status: "running", task: "walls" });
    expect(o().parts.map((p) => [p.label, p.status, !!p.canEdit])).toEqual([["Agent 0", "waiting", true], ["Agent 1", "waiting", false], ["Agent 2", "waiting", false]]);
    s = lane(s, 1, "waiting", { waiting: { place: 2, of: 3 } });
    expect(laneSentence(o().parts[1]!)).toEqual({ key: "lanes.waitingLocal", vars: { place: 2, of: 3 } });
    s = lane(s, 0, "finished", { text: "A", changeSetIds: ["cs0"] });
    s = lane(s, 1, "finished", { text: "B" });
    s = fold([ev("multi.finished", { orchestrationId: "o1", status: "finished", awaitingPick: true }, "r1", "2026-12-01T08:00:09.000Z")], s);
    expect(o()).toMatchObject({ status: "finished", awaitingPick: true });
    expect(o().parts[2]!.status).toBe("waiting");
    s = fold([ev("multi.picked", { orchestrationId: "o1", choice: 1, by: "user", kept: [{ index: 1, changeSetIds: [] }], discarded: [{ index: 0, changeSetIds: ["cs0"], note: "Discarded: you kept answer 2." }] })], s);
    expect(o().awaitingPick).toBeUndefined();
    expect(o().picked).toEqual({ choice: 1, by: "user" });
    expect(o().parts.map((p) => p.sets)).toEqual(["discarded", "kept", undefined]);
  });
});

describe("agent bar (CX11, CX16)", () => {
  const props = { primary: { agentId: "native", accountId: "acc", model: "m1", label: "Assistant" }, agents, max: 4, onChange: noop };
  it("is not shown with one chip: the foot keeps its three controls (CX03); the phone's sheet shows it", () => {
    expect(renderToStaticMarkup(<AgentBar {...props} bar={{ extra: [], mode: "each" }} />)).toBe("");
    const sheet = renderToStaticMarkup(<AgentBar {...props} bar={{ extra: [], mode: "each" }} always />);
    expect(sheet).toContain("Agent</button>");
    expect(sheet).not.toContain('role="radiogroup"');
  });

  it("with two or more: chips, the mode switch, Can edit marks and the cost", () => {
    const html = renderToStaticMarkup(<AgentBar {...props} bar={{ extra: [{ agentId: "codex" }, { agentId: "claude", once: true }], mode: "each" }} />);
    expect(html.match(/role="radio"/g)).toHaveLength(4);
    for (const s of ["Ask each", "Compare", "Lead decides", "Pipeline", 'aria-checked="true"', "Remove CODEX", "Added with @ for this message only", "About 3 × the cost of one answer", 'aria-label="Can edit: Assistant"', 'aria-pressed="true"']) expect(html).toContain(s);
    // In Ask each the first chip edits; the others read only.
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    // Compare: everyone stages apart, so no mark.
    expect(renderToStaticMarkup(<AgentBar {...props} bar={{ extra: [{ agentId: "codex" }], mode: "compare" }} />)).not.toContain("aria-pressed");
  });

  it("at the limit, + Agent is off and says why", () => {
    const html = renderToStaticMarkup(<AgentBar {...props} max={2} bar={{ extra: [{ agentId: "codex" }], mode: "each" }} />);
    expect(html).toContain('title="At most 2 agents per message"');
    expect(html).toMatch(/disabled=""[^>]*title="At most 2/);
  });

  it("two different local models: the note and Use one model for all", () => {
    const onOne = vi.fn();
    const r = TestRenderer.create(<AgentBar {...props} localMix onOneModel={onOne} bar={{ extra: [{ agentId: "codex" }], mode: "each" }} />);
    expect(JSON.stringify(r.toJSON())).toContain("different local models");
    act(() => button(r.root, "Use one model for all").props.onClick());
    expect(onOne).toHaveBeenCalledTimes(1);
  });

  it("the mode switch moves with the arrow keys and Can edit moves with a click", () => {
    const onChange = vi.fn();
    const r = TestRenderer.create(<AgentBar {...props} onChange={onChange} bar={{ extra: [{ agentId: "codex" }], mode: "each" }} />);
    const group = r.root.find((n) => n.props.role === "radiogroup");
    act(() => group.props.onKeyDown({ key: "ArrowRight", preventDefault: noop, currentTarget: { querySelector: () => null } }));
    expect(onChange).toHaveBeenLastCalledWith({ extra: [{ agentId: "codex" }], mode: "compare" });
    act(() => r.root.find((n) => n.type === "button" && n.props["aria-label"] === "Can edit: CODEX").props.onClick());
    expect(onChange).toHaveBeenLastCalledWith({ extra: [{ agentId: "codex" }], mode: "each", editor: "codex" });
  });
});

describe("lanes (CX12)", () => {
  const four = () => {
    let s = lanes(4);
    s = lane(s, 0, "running");
    s = lane(s, 1, "waiting", { waiting: { place: 1, of: 2 } });
    s = lane(s, 2, "finished", { text: "Done text", summary: { tokensIn: 100, tokensOut: 20, wallMs: 4000, toolCalls: 1 } });
    return s.orchestrations.o1!;
  };

  it("four lanes as rows, one open at a time (the first that finished), a stop per running lane and Stop all", () => {
    const html = renderToStaticMarkup(<AgentLanes o={four()} live onOpenChat={noop} onStop={noop} />);
    expect(html.match(/class="lane[ "]/g)).toHaveLength(4);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html).toContain("Done text");
    for (const s of ["Ask each", "4 agents", "Stop all", "Stop Agent 0", "Waiting 1 of 2 (local model)", "m-1"]) expect(html).toContain(s);
    expect(html).not.toContain("Stop Agent 2");
  });

  it("Stop on a lane cancels that lane's run; Stop all the message's run; opening a lane closes the other", () => {
    const onStop = vi.fn();
    const r = TestRenderer.create(<AgentLanes o={four()} live onOpenChat={noop} onStop={onStop} />);
    act(() => r.root.find((n) => n.type === "button" && n.props["aria-label"] === "Stop Agent 0").props.onClick());
    expect(onStop).toHaveBeenLastCalledWith("cr-0");
    act(() => button(r.root, "Stop all").props.onClick());
    expect(onStop).toHaveBeenLastCalledWith("r1");
    const toggles = () => r.root.findAll((n) => n.type === "button" && n.props.className === "lane-toggle");
    act(() => toggles()[0]!.props.onClick());
    expect(toggles().map((b) => b.props["aria-expanded"])).toEqual([true, false, false, false]);
    act(() => toggles()[0]!.props.onClick());
    expect(toggles().every((b) => b.props["aria-expanded"] === false)).toBe(true);
  });

  it("a replayed chat has no stop buttons", () => {
    expect(renderToStaticMarkup(<AgentLanes o={four()} live={false} onOpenChat={noop} onStop={noop} />)).not.toContain("Stop");
  });

  it("updates the lanes at most every 250 ms while they stream", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const seen: number[] = [];
    function Probe({ v }: { v: number }) {
      seen.push(useThrottled(v));
      return null;
    }
    const r = TestRenderer.create(<Probe v={1} />);
    act(() => r.update(<Probe v={2} />));
    act(() => r.update(<Probe v={3} />));
    expect(seen.at(-1)).toBe(1);
    act(() => void vi.advanceTimersByTime(250));
    expect(seen.at(-1)).toBe(3);
    expect(seen).not.toContain(2);
  });
});

describe("compare card (CX13)", () => {
  const compared = (): ThreadOrchestration => {
    let s = lanes(3, "compare");
    s = lane(s, 0, "finished", { text: "Wall W1 is 200 mm.\nKeep it.", changeSetIds: ["cs0"] });
    s = lane(s, 1, "finished", { text: "Wall W1 is 250 mm.\nKeep it." });
    s = lane(s, 2, "failed", {});
    s = fold([ev("multi.finished", { orchestrationId: "o1", status: "finished", awaitingPick: true })], s);
    return s.orchestrations.o1!;
  };

  it("one tab per finished answer, Use this answer, Ask a judge agent and Keep all", () => {
    const html = renderToStaticMarkup(<CompareCard o={compared()} live judges={agents.slice(0, 2)} onPick={async () => {}} onJudge={async () => {}} />);
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    for (const s of ["Agent 0", "Agent 1", "Wall W1 is 200 mm.", "Use this answer", "Ask a judge agent", "Keep all", "Show differences", "change set: 1"]) expect(html).toContain(s);
    // The judge runs only when asked (QCX6): nothing is picked yet.
    expect(html).not.toContain("kept");
  });

  it("picks the shown tab, keeps all with null, asks the picked judge, and shows the differences", async () => {
    const onPick = vi.fn(async () => {});
    const onJudge = vi.fn(async () => {});
    const r = TestRenderer.create(<CompareCard o={compared()} live judges={agents.slice(0, 2)} onPick={onPick} onJudge={onJudge} />);
    const btn = (label: string) => button(r.root, label);
    act(() => r.root.find((n) => n.props.role === "tablist").props.onKeyDown({ key: "ArrowRight", preventDefault: noop, currentTarget: { querySelector: () => null } }));
    await act(async () => btn("Use this answer").props.onClick());
    expect(onPick).toHaveBeenLastCalledWith(1);
    await act(async () => btn("Keep all").props.onClick());
    expect(onPick).toHaveBeenLastCalledWith(null);
    act(() => r.root.findByType("select").props.onChange({ target: { value: "codex" } }));
    await act(async () => btn("Ask a judge agent").props.onClick());
    expect(onJudge).toHaveBeenCalledWith("codex");
    act(() => btn("Show differences").props.onClick());
    const text = JSON.stringify(r.toJSON());
    expect(text).toContain("1 lines added, 1 removed");
  });

  it("after the pick: who kept which answer, no buttons", () => {
    const o = { ...compared(), awaitingPick: false, picked: { choice: 1, by: "judge" as const, judge: "CODEX", reason: "Matches the schedule." } };
    const html = renderToStaticMarkup(<CompareCard o={o} live onPick={async () => {}} />);
    expect(html).toContain("CODEX picked the answer of Agent 1.");
    expect(html).toContain("Matches the schedule.");
    expect(html).not.toContain("Use this answer");
  });
});

describe("approval queue (CX14)", () => {
  const tool = (callId: string, via: string): ThreadTool => ({ callId, toolId: `revit.${callId}`, name: "set_parameter", server: "revit", args: {}, status: "asking", requestId: `q-${callId}`, risk: "write", via } as ThreadTool);

  it("every request of the chat and its child runs, oldest first, each with who asks", () => {
    const s = { ...emptyThread, tools: { a: tool("a", "CODEX"), b: { ...tool("b", "CLAUDE"), status: "done" as const }, c: tool("c", "CLAUDE") } };
    expect(pendingPermissions(s).map((x) => x.callId)).toEqual(["a", "c"]);
    const html = renderToStaticMarkup(<ApprovalQueue asking={pendingPermissions(s)} inProject={false} onDecide={noop} />);
    expect(html).toContain("2 approvals waiting");
    expect(html.match(/role="alertdialog"/g)).toHaveLength(2);
    expect(html).toContain("CODEX");
    expect(html).toContain("CLAUDE");
    expect(html).not.toMatch(/Allow all/i);
    expect(renderToStaticMarkup(<ApprovalQueue asking={[]} inProject={false} onDecide={noop} />)).toBe("");
  });

  it("A and D act on the focused card only", () => {
    const onDecide = vi.fn();
    const r = TestRenderer.create(<ApprovalQueue asking={[tool("a", "CODEX"), tool("c", "CLAUDE")]} inProject={false} onDecide={onDecide} />);
    const cards = r.root.findAll((n) => n.type === "section" && n.props.role === "alertdialog");
    act(() => cards[1]!.props.onKeyDown({ key: "a", preventDefault: noop, target: { tagName: "SECTION" } }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenLastCalledWith("q-c", "allow_once", undefined);
    act(() => cards[0]!.props.onKeyDown({ key: "d", preventDefault: noop, target: { tagName: "SECTION" } }));
    expect(onDecide).toHaveBeenLastCalledWith("q-a", "deny", undefined);
  });
});

describe("phone (CX17)", () => {
  it("the agent bar is a sheet with large targets; lanes and compare tabs fit 390 px in portrait", () => {
    for (const rule of [".remote-agents-sheet .agent-bar-mode { min-height: 44px;", ".remote-chat .lane-toggle, .remote-chat .lane-row { min-height: 44px; }", ".remote-chat .compare-tabs { flex-wrap: nowrap; overflow-x: auto; }", ".remote-chat .lane-model { display: none; }"]) expect(css).toContain(rule);
    const src = readFileSync(fileURLToPath(new URL("../remote/RemoteChat.tsx", import.meta.url)), "utf8");
    expect(src).toContain('sheet?.kind === "agents"');
    expect(src).toContain("<AgentLanes ");
    expect(src).toContain("<ApprovalQueue ");
    expect(src).not.toContain("ParallelDialog");
  });
});
