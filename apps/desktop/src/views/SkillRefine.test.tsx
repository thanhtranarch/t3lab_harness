import type { SkillProposal, SkillRefineCandidate, SkillVersion } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { applySkillProposal, SkillProposalCard } from "./LearningParts";
import { SkillRefineCardView } from "./SkillRefineCard";
import { SkillVersionsView } from "./SkillVersionsList";

const noop = () => {};
const withCore = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={{} as CoreClient}>{node}</CoreContext.Provider>);
const cand = (over: Partial<SkillRefineCandidate> = {}): SkillRefineCandidate => ({ conversationId: "c", messageId: "m2", runId: "r1", skillId: "user:door-tags", slug: "door-tags", name: "Door tags", shared: false, ...over });
const version = (n: number, action: SkillVersion["action"], text: string, over: Partial<SkillVersion> = {}): SkillVersion => ({
  id: `skv_${n}`, skillId: "user:door-tags", projectId: null, slug: "door-tags", version: n, action, text, by: "You", createdAt: "2026-12-14T10:00:00Z", ...over,
});
const proposal = (over: Partial<SkillProposal> = {}): SkillProposal => ({
  id: "skp_1", action: "patch", slug: "door-tags", projectId: null,
  skill: { slug: "door-tags", source: "user", name: "Door tags", description: "", arguments: [], body: "1. Tag doors on level 3." },
  before: "---\nname: Door tags\n---\n1. Tag doors.\n", after: "---\nname: Door tags\n---\n1. Tag doors on level 3.\n",
  status: "proposed", agentLabel: "Skill refinement", flags: [], createdAt: "", updatedAt: "", baseId: "user:door-tags", ...over,
});

describe("refine a skill after a correction (LM24)", () => {
  it("the chat card names the skill and offers Propose a fix and Not now; nothing is applied from it", () => {
    const html = renderToStaticMarkup(<SkillRefineCardView cand={cand()} busy={false} onPropose={noop} onDismiss={noop} />);
    expect(html).toContain("Refine a skill");
    expect(html).toContain("/door-tags");
    expect(html).toContain("Propose a fix");
    expect(html).toContain("Not now");
    expect(html).toContain("nothing changes before");
    expect(html).not.toContain(">Apply<");
    const busy = renderToStaticMarkup(<SkillRefineCardView cand={cand({ shared: true })} busy={true} error="The model proposed no change to /door-tags." onPropose={noop} onDismiss={noop} />);
    expect(busy).toContain("Asking the chat&#x27;s model for a fix");
    expect(busy).toContain("saved as your own copy");
    expect(busy).toContain(">Team<");
    expect(busy).toContain("The model proposed no change");
  });

  it("a proposed change to a shared skill is applied only as the user's own copy", async () => {
    const html = withCore(<SkillProposalCard p={proposal({ shared: true })} />);
    expect(html).toContain("Save as my copy");
    expect(html).toContain("read-only here");
    expect(html).not.toContain(">Apply<");
    expect(withCore(<SkillProposalCard p={proposal()} />)).toContain(">Apply<");
    const calls: unknown[] = [];
    const core = { call: async (m: string, p: unknown) => void calls.push([m, p]) } as unknown as CoreClient;
    await applySkillProposal(core, proposal({ shared: true }), false);
    await applySkillProposal(core, proposal(), false);
    expect(calls).toEqual([
      ["skills.save", { skill: proposal().skill, createOnly: false, proposalId: "skp_1", asCopy: true }],
      ["skills.save", { skill: proposal().skill, createOnly: false, proposalId: "skp_1" }],
    ]);
  });

  it("Skills → Versions lists versions newest first, marks the current one and offers Restore for the others", () => {
    const list = [version(3, "rollback", "C", { restoredFrom: 1 }), version(2, "patch", "B", { reason: "level was wrong" }), version(1, "original", "A", { by: "" })];
    const html = renderToStaticMarkup(<SkillVersionsView skill={{}} list={list} open="skv_2" busy={false} onToggle={noop} onRestore={noop} />);
    expect(html.indexOf("Version 3")).toBeLessThan(html.indexOf("Version 2"));
    expect(html).toContain("Restored version 1");
    expect(html).toContain("Applied change");
    expect(html).toContain("Before the first change");
    expect(html).toContain("level was wrong");
    expect(html).toContain("Current");
    expect(html.match(/>.*?Restore</g)).toHaveLength(2);
    expect(html).toContain("Hide changes");
    expect(html).toContain("diff-line");
    expect(renderToStaticMarkup(<SkillVersionsView skill={{}} list={[]} busy={false} onToggle={noop} onRestore={noop} />)).toContain("No versions yet");
  });

  it("a skill shared from the team lists its versions without Restore", () => {
    const html = renderToStaticMarkup(<SkillVersionsView skill={{ team: true }} list={[version(2, "patch", "B"), version(1, "original", "A")]} busy={false} onToggle={noop} onRestore={noop} />);
    expect(html).toContain("Roll back is not available");
    expect(html).not.toMatch(/codicon-history/);
  });
});
