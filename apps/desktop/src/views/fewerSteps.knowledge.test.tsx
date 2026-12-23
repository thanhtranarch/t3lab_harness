import type { KnowledgeBase } from "@t3lab/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { KnowledgeView, suggestedName } from "./KnowledgeView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = { id: "p1", name: "P", instructions: "", rootFolder: "D:\\Work\\Riverside", createdAt: "" };
const kb = { id: "k1", projectId: "p1", name: "Specs", sources: [], documents: [], chunking: { maxTokens: 500, overlap: 0.1 }, settings: { rerank: { mode: "off" }, rewrite: { llm: false } } } as unknown as KnowledgeBase;
const hit = { documentId: "d", path: "fire.pdf", page: 2, snippet: "doors", marks: [], text: "Fire doors are 60 minutes." };

async function mount(bases: KnowledgeBase[]) {
  const openTaskDraft = vi.fn();
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  const call = vi.fn(async (method: string) => {
    if (method === "knowledge.list") return bases;
    if (method === "localModel.state") return { packs: [] };
    if (method === "knowledge.retrieve") return { hits: [hit], queries: [], notes: [], dropped: { belowScore: 0, belowCutoff: 0 } };
    if (method === "composer.resolve") return { attachments: [{ attachment: { kind: "text", name: "Specs", text: "x" } }] };
    return [];
  });
  const core = { call, onState: () => () => {}, watchApprovals: async () => () => {} } as unknown as CoreClient;
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <CoreContext.Provider value={core}>
        <AppStateContext.Provider value={{ projectId: "p1", project, openTaskDraft } as unknown as AppState}><KnowledgeView /></AppStateContext.Provider>
      </CoreContext.Provider>,
    );
  });
  return { r, call, openTaskDraft };
}

describe("a new knowledge base", () => {
  it("is named after the folder until the user types a name", async () => {
    expect(suggestedName("D:\\Work\\Riverside", [{ name: "Riverside" }])).toBe("Riverside 2");
    const { r } = await mount([]);
    await act(async () => r.root.findAllByType("button").find((b) => b.children.includes("New knowledge base"))!.props.onClick());
    const name = () => r.root.findAllByType("input").find((i) => i.props.autoFocus)!;
    expect(name().props.value).toBe("Riverside");
    await act(async () => name().props.onChange({ target: { value: "" } }));
    expect(name().props.value).toBe("");
  });
});

describe("Ask in chat", () => {
  it("hands the question and the passages to a draft, and sends nothing", async () => {
    const { r, call, openTaskDraft } = await mount([kb]);
    const box = r.root.findAllByType("input").find((i) => i.props["aria-label"] === "Search the knowledge base")!;
    await act(async () => box.props.onChange({ target: { value: "fire doors?" } }));
    await act(async () => r.root.findAllByType("button").find((b) => b.children.includes("Ask in chat"))!.props.onClick());
    expect(openTaskDraft).toHaveBeenCalledWith(expect.objectContaining({ prompt: "fire doors?", projectId: "p1", title: "Specs", from: "knowledge" }));
    const [chip] = openTaskDraft.mock.calls[0]![0].attachments;
    expect(chip.ref.text).toContain("Fire doors are 60 minutes.");
    expect(chip.resolved).toBeDefined();
    expect(call.mock.calls.map((c) => c[0])).not.toContain("message.send");
  });
});
