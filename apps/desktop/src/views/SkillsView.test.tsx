import type { Skill } from "@t3lab/protocol";
import type { ReactNode } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { SkillsView } from "./SkillsView";

const app = vi.hoisted(() => ({ setDraft: vi.fn(), setView: vi.fn() }));
const skill: Skill = { id: "built-in:qa", slug: "model-qa", source: "built-in", name: "Model QA", description: "", arguments: [], body: "Check." };
vi.mock("../core/appState", () => ({ useAppState: () => ({ projectId: "", setSkillDraft: () => {}, ...app }) }));
vi.mock("../core/useCore", async (original) => ({ ...(await original<typeof import("../core/useCore")>()), useCore: () => ({}) }));
vi.mock("../core/coreData", () => ({ useCoreData: () => ({ data: [skill], loading: false, refresh: async () => {} }) }));
vi.mock("./ViewShell", () => ({
  ViewShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ViewHeader: ({ actions }: { actions: ReactNode }) => <header>{actions}</header>,
  ViewBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ViewEmpty: () => null,
}));
vi.mock("./LearningParts", () => ({ ScanFlags: () => null, WaitingSkillProposals: () => null, flagsOf: () => [], isFlaggedError: () => false }));

describe("Skills: Use in chat (UI14)", () => {
  it("opens Chat with /name in the box in one click, keeping what was written", () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => { r = TestRenderer.create(<SkillsView />); });
    const button = r.root.findAll((n) => n.type === "button" && n.children.includes("Use in chat"))[0]!;
    act(() => button.props.onClick());
    expect(app.setView).toHaveBeenCalledWith("chat");
    const update = app.setDraft.mock.calls[0]![0] as (d: { text: string }) => { text: string };
    expect(update({ text: "" }).text).toBe("/model-qa ");
    expect(update({ text: "level 2" }).text).toBe("/model-qa level 2");
    act(() => r.unmount());
  });
});
