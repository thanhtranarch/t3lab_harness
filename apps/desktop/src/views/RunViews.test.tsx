import { readFileSync } from "node:fs";
import { buildGraph, buildSequence, type BusEvent, type ConsentRequestedPayload } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConsentCard, fallbackState } from "./LiveView";
import { GraphSvg, GraphTable } from "./RunGraph";
import { MermaidExport, SequenceSvg, layoutSequence } from "./SequenceView";
import { splitArgs, joinArgs } from "./ProcessAgentForm";

const fixture = (name: string): BusEvent[] => JSON.parse(readFileSync(new URL(`../../../../packages/protocol/fixtures/graph/${name}.json`, import.meta.url), "utf8")) as BusEvent[];

describe("Live graph rendering", () => {
  it("draws nodes, nested groups and edges for a parallel run, and the same data as a table", () => {
    const g = buildGraph(fixture("parallel"));
    const html = renderToStaticMarkup(<GraphSvg graph={g} />);
    expect(html).toContain("<svg");
    expect(html.match(/class="graph-node /g)?.length).toBe(g.nodes.length);
    expect(html.match(/class="graph-group /g)?.length).toBe(g.groups.length);
    expect(html).toContain("ANSWER A");
    expect(html).toContain("JUDGE");
    expect(html).toContain("graph-edge--lit");
    const table = renderToStaticMarkup(<GraphTable graph={g} />);
    expect(table.match(/<tr class="clickable"/g)?.length).toBe(g.edges.length);
  });

  it("shows status while a run waits for approval", () => {
    const evs = fixture("tools-approvals");
    const at = evs.findIndex((e) => e.type === "permission.requested");
    const html = renderToStaticMarkup(<GraphSvg graph={buildGraph(evs.slice(0, at + 1))} />);
    expect(html).toContain("graph-node--active");
    expect(html).toContain("needs approval");
  });
});

describe("Sequence rendering", () => {
  it("draws participants, arrows, notes and the par frame", () => {
    const m = buildSequence(fixture("parallel"), { hideModel: true });
    const html = renderToStaticMarkup(<SequenceSvg model={m} />);
    expect(html.match(/class="seq-part /g)?.length).toBe(m.participants.length);
    expect(html).toContain("par  Answer A: Fake Agent");
    expect(html).toContain("and  Answer B: Second Agent");
    expect(html).toContain("seq-msg--back");
    expect(html).toContain("seq-note");
    const lay = layoutSequence(m);
    // Rows go down the page in order.
    expect(lay.rows.every((r, i) => i === 0 || r.y > lay.rows[i - 1]!.y)).toBe(true);
  });

  it("offers the Mermaid export", () => {
    const html = renderToStaticMarkup(<MermaidExport model={buildSequence(fixture("delegate"))} name="My chat" />);
    expect(html).toContain("Copy Mermaid");
    expect(html).toContain("Save as .mmd");
  });
});

describe("Fallback consent card (4.5)", () => {
  const c: ConsentRequestedPayload = {
    consentId: "c1", kind: "cloud_fallback", reason: "unreachable", detail: "connect ECONNREFUSED", projectId: "p1", projectName: "Riverside",
    from: { accountId: "ollama", model: "m", label: "Ollama (this PC)", where: "this-pc" }, to: { accountId: "cloud", model: "c", label: "Cloud gateway", where: "cloud", host: "api.example.com" },
  };
  it("asks before the chat leaves this PC, with 'always for this project'", () => {
    const html = renderToStaticMarkup(<ConsentCard c={c} onDecide={() => {}} />);
    expect(html).toContain("Send this chat to <b>api.example.com</b>? It leaves this PC.");
    expect(html).toContain("Send for this chat");
    expect(html).toContain("Always for &quot;Riverside&quot;");
    expect(html).toContain("Don&#x27;t send");
    expect(renderToStaticMarkup(<ConsentCard c={c} onDecide={() => {}} readOnly />)).not.toContain("Send for this chat");
  });

  it("is open until answered or the run ends", () => {
    const base = { id: "e1", seq: 1, ts: "2026-11-27T10:00:00.000Z", conversationId: "x", runId: "r1", from: { kind: "system" as const, id: "permissions" } };
    const asked = { ...base, type: "consent.requested" as const, payload: c };
    expect(fallbackState([asked]).pending).toHaveLength(1);
    expect(fallbackState([asked, { ...base, id: "e2", type: "consent.resolved", payload: { consentId: "c1", decision: "deny" } }]).pending).toHaveLength(0);
    expect(fallbackState([asked, { ...base, id: "e3", type: "run.cancelled", payload: {} }]).pending).toHaveLength(0);
  });
});

describe("command agent form", () => {
  it("splits and joins arguments with quotes", () => {
    expect(splitArgs('-p {{prompt}} --output-format json --name "two words"')).toEqual(["-p", "{{prompt}}", "--output-format", "json", "--name", "two words"]);
    expect(splitArgs(joinArgs(["a b", 'say "hi"', "{{prompt}}"]))).toEqual(["a b", 'say "hi"', "{{prompt}}"]);
  });
});
