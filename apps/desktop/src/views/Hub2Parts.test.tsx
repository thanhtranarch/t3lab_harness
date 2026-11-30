import type { AgentDescriptor, BusEvent, MemoryProposedPayload, PermissionRequestedPayload, QuestionAskedPayload } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThreadOrchestration } from "../core/thread";
import { RemoteApprovalsView } from "../remote/RemoteApprovals";
import { PermissionCard } from "./PermissionCard";
import { GroupDialog, groupRequestOk, HandoffDialog, HandoffNote, OrchestrationCardView, ParallelDialog, ProposalCard, usableAgents } from "./Hub2Parts";

const noop = () => {};
const anoop = async () => {};
const agent = (id: string, patch: Partial<AgentDescriptor> = {}): AgentDescriptor =>
  ({ id, name: id.toUpperCase(), kind: "acp", status: "ready", delegatable: true, caps: { tools: true, images: false, reasoning: false, choosesModel: false }, ...patch }) as AgentDescriptor;

const parallel: ThreadOrchestration = {
  id: "o1", kind: "parallel", name: "Parallel + judge", task: "check walls", rubric: "pick B", by: "user", status: "finished", budgetShare: 3000,
  parts: [
    { index: 0, agentId: "a", label: "Fake Agent", status: "finished", text: "Answer from fake.", childConversationId: "ca", changeSetIds: ["csa"], sets: "discarded", note: "Discarded: Judge chose answer B (Second Agent)." },
    { index: 1, agentId: "b", label: "Second Agent", status: "finished", text: "Answer from fake2.", childConversationId: "cb", changeSetIds: ["csb"], sets: "kept" },
  ],
  judge: { label: "Judge", choice: 1, merged: false, reason: "The rubric asked for B." },
};

describe("Hub 2 cards", () => {
  it("parallel + judge: lanes, the chosen answer, kept and discarded change sets", () => {
    const html = renderToStaticMarkup(<OrchestrationCardView o={parallel} onOpenChat={noop} />);
    expect(html).toContain("orch-lanes");
    expect(html).toContain("Answer A");
    expect(html).toContain("Chosen");
    expect(html).toContain("Kept for review");
    expect(html).toContain("Discarded: Judge chose answer B (Second Agent).");
    expect(html).toContain("Chose answer B</b> (Second Agent). The rubric asked for B.");
    expect(html).toContain("3.0K tokens each");
    expect(html).toContain("Review in its chat");
  });

  it("pipeline: steps in order and why it stopped", () => {
    const html = renderToStaticMarkup(<OrchestrationCardView o={{ id: "o2", kind: "pipeline", name: "Review", task: "t", by: "agent", status: "failed", message: "Step 2 (B) did not finish.", parts: [{ index: 0, agentId: "a", label: "A", status: "finished", text: "ok" }, { index: 1, agentId: "b", label: "B", status: "failed" }] }} onOpenChat={noop} />);
    expect(html).toContain("Pipeline · Review");
    expect(html).toContain("Step 2");
    expect(html).toContain("started by an agent");
    expect(html).toContain("Step 2 (B) did not finish.");
  });

  it("handoff note with the summary, and the handoff approval without 'Allow for this chat'", () => {
    const note = renderToStaticMarkup(<HandoffNote h={{ handoffId: "h", fromLabel: "Assistant", toLabel: "Fake Agent", toAgentId: "fake", by: "agent", note: "take over", summary: "Handoff in T3Lab Harness: …", tokens: 300 }} />);
    expect(note).toContain("Handed off from <b>Assistant</b> to <b>Fake Agent</b> (you agreed).");
    expect(note).toContain("Handoff in T3Lab Harness");
    const card = renderToStaticMarkup(<PermissionCard tool={{ server: "hub", name: "handoff", args: { agentId: "fake2", agentLabel: "Second Agent", note: "take over" } }} onDecide={noop} />);
    expect(card).toContain("wants to hand this chat to <b>Second Agent</b>");
    expect(card).not.toContain("Allow for this chat");
  });

  it("memory proposal: Accept, Edit, Reject while proposed; the state after", () => {
    const p = { memory: { id: "m", projectId: "p", kind: "fact" as const, body: "Doors are 900 mm", status: "proposed" as const, createdAt: "", updatedAt: "" }, agentLabel: "Fake Agent", status: "proposed" as const };
    const html = renderToStaticMarkup(<ProposalCard p={p} onAccept={anoop} onEdit={anoop} onReject={anoop} />);
    for (const t of ["Memory proposed by Fake Agent", "Doors are 900 mm", ">Accept<", ">Edit<", ">Reject<", "Not used until you accept it"]) expect(html).toContain(t);
    const done = renderToStaticMarkup(<ProposalCard p={{ ...p, status: "accepted" }} onAccept={anoop} onEdit={anoop} onReject={anoop} />);
    expect(done).toContain("Accepted");
    expect(done).not.toContain(">Reject<");
  });

  it("dialogs offer only agents that may take work: no Google sign-in, not switched off", () => {
    const agents = [agent("native", { kind: "native", name: "Assistant" }), agent("fake"), agent("gemini-cli", { googleLogin: true, delegatable: false }), agent("off", { delegatable: false })];
    expect(usableAgents(agents).map((a) => a.id)).toEqual(["native", "fake"]);
    const h = renderToStaticMarkup(<HandoffDialog agents={agents} currentAgentId="native" onHandoff={anoop} onCancel={noop} />);
    expect(h).toContain(">FAKE<");
    expect(h).not.toContain("Assistant</option>");
    expect(h).not.toContain("GEMINI-CLI");
    const par = renderToStaticMarkup(<ParallelDialog agents={agents} initialTask="check" onRun={anoop} onCancel={noop} />);
    expect(par).toContain("Agents (2 to 4)");
    expect(par).not.toContain("OFF");
    const grp = renderToStaticMarkup(<GroupDialog agents={agents} initialTask="discuss" onRun={anoop} onCancel={noop} />);
    for (const t of ["Agents (2 to 5)", "Round-robin (take turns)", "Turns at most", 'value="8"', ">FAKE<", "discuss"]) expect(grp).toContain(t);
    expect(grp).not.toContain("GEMINI-CLI");
    expect(grp).not.toContain("OFF");
  });

  it("group chat: the dialog's check, and the card with its turns, a round-robin fallback and why it ended", () => {
    const ok = { agentIds: ["a", "b"], moderator: "round-robin", task: "walls", maxTurns: 8 };
    expect(groupRequestOk(ok)).toBe(true);
    expect(groupRequestOk({ ...ok, agentIds: ["a"] })).toBe(false);
    expect(groupRequestOk({ ...ok, agentIds: ["a", "b", "c", "d", "e", "f"] })).toBe(false);
    expect(groupRequestOk({ ...ok, agentIds: ["a", "a"] })).toBe(false);
    expect(groupRequestOk({ ...ok, task: "  " })).toBe(false);
    expect(groupRequestOk({ ...ok, maxTurns: 21 })).toBe(false);
    expect(groupRequestOk({ ...ok, maxTurns: 0 })).toBe(false);
    const o: ThreadOrchestration = {
      id: "o3", kind: "group", name: "Group chat", task: "discuss the walls", by: "user", status: "finished", moderator: "Second Agent", maxTurns: 6, reason: "done",
      parts: [
        { index: 0, agentId: "a", label: "Fake Agent", status: "finished", text: "Walls are EI 60.", childConversationId: "ca", pick: { by: "moderator" } },
        { index: 1, agentId: "n", label: "Assistant", status: "finished", text: "Agreed.", childConversationId: "cn", pick: { by: "fallback", note: "The moderator gave no answer." } },
      ],
    };
    const html = renderToStaticMarkup(<OrchestrationCardView o={o} onOpenChat={noop} />);
    for (const t of ["orch-steps", "Group chat", "Moderator: Second Agent · at most 6 turns", "Turn 1", "Turn 2", "Walls are EI 60.", 'title="The moderator gave no answer."', ">round-robin<", "the moderator said the task is done", "Open its chat"]) expect(html).toContain(t);
    const running = renderToStaticMarkup(<OrchestrationCardView o={{ ...o, status: "running", parts: [], moderator: "round-robin" }} onOpenChat={noop} />);
    expect(running).toContain("Moderator: Round-robin (take turns)");
    expect(running).toContain("Picking who speaks next…");
    expect(running).toContain("You can write to the group below");
    // What the user wrote: shown after the turns that had started when it was sent.
    const said = renderToStaticMarkup(<OrchestrationCardView o={{ ...o, said: [{ messageId: "m1", text: "Check the stairs too.", afterTurns: 1 }, { messageId: "m0", text: "Hello all.", afterTurns: 0 }] }} onOpenChat={noop} />);
    expect(said).toContain("orch-part--user");
    const order = ["Hello all.", "Walls are EI 60.", "Check the stairs too.", "Agreed."].map((x) => said.indexOf(x));
    expect(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1]!))).toBe(true);
    expect(said.match(/You wrote/g)).toHaveLength(2);
    expect(said).not.toContain("You can write to the group below");
  });
});

describe("phone Approvals tab (9.7)", () => {
  const base = { id: "1", seq: 1, ts: "", conversationId: "c1", from: { kind: "agent" as const, id: "fake" } };
  const q = { ...base, type: "question.asked", payload: { questionId: "q1", question: "Which level?", options: ["L1", "L2"], agentLabel: "Fake Agent", expiresAt: "" } } as BusEvent<QuestionAskedPayload>;
  const h = { ...base, type: "permission.requested", payload: { requestId: "p1", callId: "x", toolId: "hub__handoff", server: "hub", name: "handoff", args: { agentId: "fake2", agentLabel: "Second Agent" }, risk: "write" } } as BusEvent<PermissionRequestedPayload>;
  const m = { ...base, type: "memory.proposed", payload: { memory: { id: "m", projectId: "p", kind: "fact", body: "Doors are 900 mm", status: "proposed", createdAt: "", updatedAt: "" }, agentLabel: "Fake Agent" } } as BusEvent<MemoryProposedPayload>;
  const view = (canApprove: boolean) => renderToStaticMarkup(<RemoteApprovalsView waiting={[h]} questions={[q]} proposals={[m]} canApprove={canApprove} onResolved={noop} onOpenChat={noop} titleOf={() => "Walls"} onDecide={noop} onAnswer={noop} />);
  it("shows questions with answers, the handoff confirmation and memory proposals with Accept, Edit and Reject", () => {
    const html = view(true);
    expect(html).toContain("Question from Fake Agent");
    expect(html).toContain(">L2<");
    expect(html).toContain("wants to hand this chat to <b>Second Agent</b>");
    expect(html).toContain("Doors are 900 mm");
    for (const t of [">Accept<", ">Edit<", ">Reject<"]) expect(html).toContain(t);
    expect(html).toContain("Memories that are already active are edited at the PC");
  });
  it("without the approve scope: no answer buttons", () => {
    const html = view(false);
    expect(html).not.toContain(">L2<");
    expect(html).toContain("This device may not approve or answer.");
    expect(html).not.toContain(">Accept<");
  });
});
