import { BUILTIN_DISCIPLINES, type AgentDescriptor, type BusEvent, type MemoryProposedPayload, type PermissionRequestedPayload, type QuestionAskedPayload } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThreadOrchestration } from "../core/thread";
import { RemoteApprovalsView } from "../remote/RemoteApprovals";
import { PermissionCard } from "./PermissionCard";
import { GroupDialog, groupRequestOk, HandoffDialog, HandoffNote, OrchestrationCardView, ParallelDialog, ProposalCard, SubagentsRowView, subagentAvatar, usableAgents } from "./Hub2Parts";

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
  it("subagents: a compact row with the time, stacked avatars, the count and how many work; the list on demand", () => {
    const subs: ThreadOrchestration = {
      id: "os", kind: "subagents", name: "Subagents", task: "", by: "agent", status: "running", startedAt: 1_000,
      parts: [
        { index: 0, agentId: "claude-code", label: "Your Claude Code", vendor: "Anthropic", status: "running", task: "check ARC sheets" },
        { index: 1, agentId: "codex", label: "Your Codex", vendor: "OpenAI", status: "running", task: "check MEP" },
        { index: 2, agentId: "native", label: "Assistant · m1", vendor: "gemini", status: "running", task: "check CnS" },
        { index: 3, agentId: "native", label: "Assistant · m2", vendor: "meta", status: "finished", task: "check Prefab", text: "Prefab OK.", childConversationId: "c3", changeSetIds: ["cs3"] },
      ],
    };
    const html = renderToStaticMarkup(<SubagentsRowView o={subs} onOpenChat={noop} now={21_000} />);
    expect(html).toContain("Working for 20.0 s");
    expect(html).toContain("4 subagents");
    expect(html).toContain("3 working · 1 done");
    expect(html).toContain("subs-status--run");
    // Three avatars and "+1", each a letter of who makes the agent; the list stays closed.
    expect(html.match(/class="subs-avatar"/g)).toHaveLength(3);
    expect(html).toContain(">+1<");
    expect(html).toContain(">A<");
    expect(html).not.toContain("check ARC sheets");
    expect(html).toContain('aria-expanded="false"');

    const done = renderToStaticMarkup(<SubagentsRowView o={{ ...subs, status: "finished", endedAt: 13_000, parts: subs.parts.map((p, i) => ({ ...p, status: i === 1 ? "failed" : "finished" })) }} onOpenChat={noop} now={99_000} initialOpen />);
    expect(done).toContain("Worked for 12.0 s");
    expect(done).toContain("3 done · 1 did not finish");
    expect(done).toContain("Task: check ARC sheets");
    expect(done).toContain("Prefab OK.");
    expect(done).toContain("Review in its chat");
    // The same vendor always gets the same colour; red (errors only) is never used.
    expect(subagentAvatar({ label: "x", vendor: "OpenAI" })).toEqual(subagentAvatar({ label: "y", vendor: "openai" }));
    expect(subagentAvatar({ label: "Your Gemini CLI", vendor: "Google" }).colour).toBe(subagentAvatar({ label: "Assistant · m1", vendor: "gemini" }).colour);
    expect(new Set(["Anthropic", "OpenAI", "gemini", "meta"].map((v) => subagentAvatar({ label: v, vendor: v }).colour)).size).toBe(4);
    for (const v of ["Anthropic", "OpenAI", "gemini", "meta", "mistral", "ollama"]) expect(subagentAvatar({ label: v, vendor: v }).colour).not.toContain("data-8");
  });

  it("subagents: discipline agents get their code badge in the row and in the list", () => {
    const subs: ThreadOrchestration = {
      id: "od", kind: "subagents", name: "Subagents", task: "", by: "agent", status: "finished", startedAt: 1_000, endedAt: 5_000,
      parts: [
        { index: 0, agentId: "preset-disc-arc", label: "Architecture", vendor: "mock", status: "finished", task: "check doors" },
        { index: 1, agentId: "preset-disc-mep", label: "MEP", vendor: "mock", status: "finished", task: "check ducts" },
        { index: 2, agentId: "preset-disc-mep", label: "MEP", vendor: "mock", status: "finished", task: "check pipes" },
        { index: 3, agentId: "codex", label: "Your Codex", vendor: "OpenAI", status: "finished", task: "check sheets" },
      ],
    };
    const html = renderToStaticMarkup(<SubagentsRowView o={subs} onOpenChat={noop} now={9_000} />);
    // The row: each code once, in the order of the subagents.
    expect(html).toContain('<span class="subs-disciplines"><span class="t3-tag" title="Architecture">ARC</span><span class="t3-tag" title="MEP">MEP</span></span>');
    // The list: a badge before each discipline agent's name; none for the other agent.
    const open = renderToStaticMarkup(<SubagentsRowView o={subs} onOpenChat={noop} now={9_000} initialOpen disciplines={[{ ...BUILTIN_DISCIPLINES[2]!, code: "MECH", name: "Mechanical" }, BUILTIN_DISCIPLINES[0]!]} />);
    expect(open).toContain('<span class="t3-tag" title="Mechanical">MECH</span><b>MEP</b>');
    expect(open).toContain('<span class="t3-tag" title="Architecture">ARC</span><b>Architecture</b>');
    expect(open.match(/class="t3-tag"/g)).toHaveLength(2 + 3);
    expect(open).not.toMatch(/t3-tag[^>]*>[A-Z]+<\/span><b>Your Codex/);
    // No discipline agent: no badges.
    expect(renderToStaticMarkup(<SubagentsRowView o={{ ...subs, parts: [subs.parts[3]!] }} onOpenChat={noop} now={9_000} initialOpen />)).not.toContain("t3-tag");
  });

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
    expect(html).toContain("Pipeline: Review");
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
    // A handoff keeps its two answers: no reason box.
    expect(card).not.toContain("perm-reason");
  });

  it("approval card: a reason box for Deny; the agent reads it with the refusal", () => {
    const card = renderToStaticMarkup(<PermissionCard tool={{ server: "revit", name: "set_parameter", args: { id: 1 }, risk: "write" }} onDecide={noop} />);
    expect(card).toContain("perm-reason");
    expect(card).toContain("Reason for Deny (optional)");
    expect(card).toContain('maxLength="500"');
    expect(card).toContain(">Deny<");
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
    for (const t of ["orch-steps", "Group chat", "Moderator: Second Agent, at most 6 turns", "Turn 1", "Turn 2", "Walls are EI 60.", 'title="The moderator gave no answer."', ">round-robin<", "the moderator said the task is done", "Open its chat"]) expect(html).toContain(t);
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
