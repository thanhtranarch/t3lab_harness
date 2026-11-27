import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { BusEvent } from "./events.js";
import { buildGraph, layoutGraph, orderEvents } from "./graph.js";
import { buildSequence, mermaidText, toMermaid, type SeqItem } from "./sequence.js";
import type { ModelFallbackPayload } from "./fallback.js";

/** Events recorded from real Core runs (apps/core/test/graphFixtures.test.ts). */
const fixture = (name: string): BusEvent[] => JSON.parse(readFileSync(new URL(`../fixtures/graph/${name}.json`, import.meta.url), "utf8")) as BusEvent[];
const node = (g: ReturnType<typeof buildGraph>, label: string) => g.nodes.find((n) => n.label === label);
const flat = (items: SeqItem[]): SeqItem[] => items.flatMap((i) => (i.kind === "par" ? [i, ...i.branches.flatMap((b) => flat(b.items))] : [i]));

describe("buildGraph (5.7)", () => {
  it("delegate: the child agent sits in a delegate group one level down, with the edges between them", () => {
    const g = buildGraph(fixture("delegate"));
    const assistant = node(g, "Assistant")!;
    const fakeAgent = node(g, "Fake Agent")!;
    expect(assistant).toMatchObject({ kind: "agent", depth: 1, groupId: "root", status: "done", detail: "mock-echo" });
    expect(fakeAgent).toMatchObject({ depth: 2, status: "done" });
    expect(g.groups).toHaveLength(1);
    expect(g.groups[0]).toMatchObject({ kind: "delegate", label: "Delegated to Fake Agent", status: "done" });
    expect(fakeAgent.groupId).toBe(g.groups[0]!.id);
    const e = g.edges.find((x) => [x.from, x.to].includes(assistant.id) && [x.from, x.to].includes(fakeAgent.id))!;
    expect(e.kinds).toEqual(expect.arrayContaining(["message", "delegate"]));
    expect(e.count).toBeGreaterThanOrEqual(3);
    // The delegate's own tool calls go to its own tools node; the model is a node of its own.
    expect(node(g, "Fake Agent tools")).toMatchObject({ kind: "tool" });
    expect(g.nodes.find((n) => n.kind === "model")).toMatchObject({ label: "mock-echo", detail: "mock" });
    expect(node(g, "Harness Hub")).toBeDefined();
  });

  it("pipeline: one group with a step group per agent, in order", () => {
    const g = buildGraph(fixture("pipeline"));
    const pipe = g.groups.find((x) => x.kind === "pipeline")!;
    expect(pipe.label).toMatch(/^Pipeline: /);
    expect(g.groups.filter((x) => x.parentId === pipe.id).map((x) => x.label)).toEqual(["Step 1", "Step 2", "Step 3"]);
    expect(node(g, "Pipeline: Pipeline")).toMatchObject({ kind: "coordinator", depth: 1 });
    expect(["Fake Agent", "Second Agent", "Assistant (mock-echo)"].map((l) => node(g, l)?.depth)).toEqual([2, 2, 2]);
  });

  it("parallel: children and the judge nest under one parallel group; approvals of children reach the user", () => {
    const g = buildGraph(fixture("parallel"));
    const par = g.groups.find((x) => x.kind === "parallel")!;
    const kids = g.groups.filter((x) => x.parentId === par.id);
    expect(kids.map((k) => `${k.kind}:${k.label}`)).toEqual(["child:Answer A", "child:Answer B", "child:Answer C", "judge:Judge"]);
    expect(node(g, "Fake Agent (judge)")).toMatchObject({ depth: 2 });
    // The same agent as child A and as the judge: two nodes, one per group.
    expect(g.nodes.filter((n) => n.label.startsWith("Fake Agent") && n.kind === "agent")).toHaveLength(2);
    const approvals = g.edges.filter((e) => e.kinds.includes("approval"));
    expect(approvals.length).toBe(2);
    expect(approvals.every((e) => e.from === "user" || e.to === "user")).toBe(true);
    expect(g.groups.every((x) => x.status === "done")).toBe(true);
  });

  it("handoff and tool calls with approvals", () => {
    const h = buildGraph(fixture("handoff"));
    const e = h.edges.find((x) => x.kinds.includes("handoff"))!;
    expect([e.from, e.to]).toEqual(["agent:native", "agent:fake"]);
    const t = buildGraph(fixture("tools-approvals"));
    const files = node(t, "Files")!;
    const toFiles = t.edges.find((x) => x.to === files.id || x.from === files.id)!;
    expect(toFiles.count).toBe(4); // 2 calls, 2 results
    expect(t.edges.find((x) => x.kinds.includes("approval"))).toMatchObject({ from: "user", to: "agent:native" });
  });

  it("is live: a prefix of the events gives the state at that point (running, waiting for approval)", () => {
    const evs = orderEvents(fixture("tools-approvals"));
    const at = evs.findIndex((e) => e.type === "permission.requested");
    const g = buildGraph(evs.slice(0, at + 1));
    expect(node(g, "Assistant")!.status).toBe("waiting_permission");
    const started = evs.findIndex((e) => e.type === "run.started");
    expect(node(buildGraph(evs.slice(0, started + 1)), "Assistant")!.status).toBe("thinking");
  });

  it("runIds keeps one run and the runs it started", () => {
    const evs = fixture("tools-approvals");
    const runs = [...new Set(evs.flatMap((e) => (e.runId ? [e.runId] : [])))];
    const one = buildGraph(evs, { runIds: [runs[0]!] });
    expect(one.nodes.some((n) => n.label === "Files")).toBe(true);
    expect(one.eventCount).toBeLessThan(buildGraph(evs).eventCount);
    const par = fixture("parallel");
    const coord = par.find((e) => e.type === "run.started" && (e.payload as { coordinator?: string }).coordinator)!.runId!;
    expect(buildGraph(par, { runIds: [coord] }).nodes.length).toBe(buildGraph(par).nodes.length);
  });

  it("fallback events link the agent to the model that answered", () => {
    const evs = fixture("tools-approvals").slice(0, 3);
    const run = evs.find((e) => e.runId)!;
    const fb: BusEvent<ModelFallbackPayload> = {
      ...run, id: "zz-fallback", seq: 999, type: "model.fallback", ts: run.ts,
      payload: { requestId: "r", from: { accountId: "ollama", model: "m", label: "Ollama (this PC)", where: "this-pc" }, to: { accountId: "anthropic", model: "c", label: "Anthropic", where: "cloud" }, reason: "unreachable", detail: "refused", consent: "chat" },
    };
    const g = buildGraph([...evs, fb]);
    expect(g.edges.find((e) => e.kinds.includes("fallback"))).toMatchObject({ to: "model:anthropic:c" });
  });
});

describe("layoutGraph", () => {
  it("is deterministic, layered by depth, and nested groups enclose their nodes without overlapping", () => {
    const g = buildGraph(fixture("parallel"));
    const a = layoutGraph(g);
    expect(layoutGraph(buildGraph(fixture("parallel")))).toEqual(a);
    const byDepth = new Map<number, number>();
    for (const n of a.nodes) {
      if (n.depth >= 99) continue;
      if (byDepth.has(n.depth)) expect(n.x).toBe(byDepth.get(n.depth));
      byDepth.set(n.depth, n.x);
    }
    expect(byDepth.get(0)! < byDepth.get(1)! && byDepth.get(1)! < byDepth.get(2)!).toBe(true);
    const rect = (r: { x: number; y: number; w: number; h: number }) => r;
    for (const gr of a.groups) {
      for (const n of a.nodes.filter((x) => x.groupId === gr.id)) {
        expect(n.x).toBeGreaterThanOrEqual(gr.x);
        expect(n.y).toBeGreaterThanOrEqual(gr.y);
        expect(n.x + n.w).toBeLessThanOrEqual(gr.x + gr.w);
        expect(n.y + n.h).toBeLessThanOrEqual(gr.y + gr.h);
      }
    }
    // Sibling groups (the children) do not overlap.
    const kids = a.groups.filter((x) => x.kind === "child" || x.kind === "judge").map(rect).sort((p, q) => p.y - q.y);
    for (let i = 1; i < kids.length; i++) expect(kids[i]!.y).toBeGreaterThanOrEqual(kids[i - 1]!.y + kids[i - 1]!.h);
    // No two nodes in one spot.
    expect(new Set(a.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(a.nodes.length);
    expect(a.edges.every((e) => e.path.startsWith("M"))).toBe(true);
  });
});

describe("buildSequence (5.7)", () => {
  it("delegate: participants in order of first appearance, solid asks and dashed answers", () => {
    const s = buildSequence(fixture("delegate"), { hideModel: true });
    expect(s.participants.map((p) => p.label)).toEqual(["You", "Assistant", "Harness Hub", "Fake Agent", "Fake Agent tools"]);
    const msgs = flat(s.items).filter((i) => i.kind === "message");
    expect(msgs[0]).toMatchObject({ from: "user", to: "agent:native", text: "ask fake to hello", dashed: false });
    const back = msgs.find((m) => m.kind === "message" && m.from.includes("agent:fake") && m.to === "agent:native");
    expect(back).toMatchObject({ dashed: true });
    expect(msgs.every((m) => m.kind !== "message" || m.text.length <= 60)).toBe(true);
  });

  it("parallel: one par block with a branch per child; the judge comes after it", () => {
    const s = buildSequence(fixture("parallel"), { hideModel: true });
    const par = s.items.find((i) => i.kind === "par");
    expect(par?.kind).toBe("par");
    if (par?.kind !== "par") return;
    expect(par.branches.map((b) => b.label)).toEqual(["Answer A: Fake Agent", "Answer B: Second Agent", "Answer C: Assistant"]);
    expect(par.branches.every((b) => b.items.length >= 2)).toBe(true);
    // Approvals of a child: a note over the user and the agent, inside its branch.
    expect(par.branches[0]!.items.some((i) => i.kind === "note" && i.over.includes("user") && /Approval/.test(i.text))).toBe(true);
    const after = s.items.slice(s.items.indexOf(par) + 1);
    expect(after.some((i) => i.kind === "note" && /Judge chose B/.test(i.text))).toBe(true);
    const m = toMermaid(s);
    expect(m).toMatch(/\n {2}par Answer A: Fake Agent\n/);
    expect(m).toMatch(/\n {2}and Answer B: Second Agent\n/);
    expect(m.match(/\n {2}end\n/g)).toHaveLength(1);
  });

  it("pipeline and handoff", () => {
    const p = buildSequence(fixture("pipeline"), { hideModel: true });
    expect(flat(p.items).some((i) => i.kind === "note" && /3 steps/.test(i.text))).toBe(true);
    const h = buildSequence(fixture("handoff"));
    expect(flat(h.items).find((i) => i.kind === "message" && i.text.startsWith("handoff"))).toMatchObject({ from: "agent:native", to: "agent:fake" });
    // Model calls are shown unless hidden.
    expect(h.participants.some((x) => x.kind === "model")).toBe(true);
    expect(buildSequence(fixture("handoff"), { hideModel: true }).participants.some((x) => x.kind === "model")).toBe(false);
  });

  it("tool calls, approvals and the hide-tools filter", () => {
    const evs = fixture("tools-approvals");
    const s = buildSequence(evs, { hideModel: true });
    const items = flat(s.items);
    expect(items.some((i) => i.kind === "message" && i.text.startsWith("write(path=notes/mock-note.txt"))).toBe(true);
    expect(items.some((i) => i.kind === "note" && i.text === "Approval: allow files write?")).toBe(true);
    expect(items.some((i) => i.kind === "message" && i.text === "Allow once" && i.dashed)).toBe(true);
    const bare = flat(buildSequence(evs, { hideModel: true, hideTools: true }).items);
    expect(bare.some((i) => i.kind === "message" && i.to.startsWith("server:"))).toBe(false);
  });
});

describe("Mermaid export", () => {
  it("escapes what Mermaid would read as syntax, HTML or an entity", () => {
    expect(mermaidText("a;b")).toBe("a#59;b");
    expect(mermaidText("#1 50% <script>alert(1)</script> & co")).toBe("#35;1 50#37; #60;script#62;alert(1)#60;/script#62; #38; co");
    expect(mermaidText("two\nlines\r\nhere")).toBe("two lines here");
    expect(mermaidText("end")).toBe("end#32;");
    expect(mermaidText("   ")).toBe("#32;");
    expect(mermaidText("Fire rating: EI 60, wall W3")).toBe("Fire rating: EI 60, wall W3");
    // The entity code itself is escaped, so "#59;" typed by a user stays visible as text.
    expect(mermaidText("#59;")).toBe("#35;59#59;");
  });

  it("writes tricky labels so every line stays one statement", () => {
    const base = fixture("tools-approvals");
    const msg = base.find((e) => e.type === "message.created" && (e.payload as { role: string }).role === "user")!;
    const tricky = "end; Note over U: hacked\n%% comment #tag <b>bold</b> -->> x";
    const evs = base.map((e) => (e.id === msg.id ? { ...e, payload: { ...(e.payload as object), text: tricky } } : e));
    const m = toMermaid(buildSequence(evs, { hideModel: true, maxChars: 200 }));
    const line = m.split("\n").find((l) => l.includes("hacked"))!;
    expect(line).toBe("  U->>A1: end#59; Note over U: hacked #37;#37; comment #35;tag #60;b#62;bold#60;/b#62; --#62;#62; x");
    // Only the intended statements: one per item and participant, no stray ";" or new lines.
    expect(m.split("\n").every((l) => !l.includes(";") || /#\d+;/.test(l))).toBe(true);
    expect(m.split("\n").filter((l) => l.startsWith("  Note over")).length).toBe(1);
    expect(m).toMatch(/^sequenceDiagram\n {2}autonumber\n {2}actor U as You\n/);
  });
});
