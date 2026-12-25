/** BA47: the ask box shows cited sentences, a citation opens its card, and the switch removes the box. */
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { DEMO_PROJECT, withTodayDemo } from "../demo/today";
import type { DemoFixture } from "../demo/socket";
import { TodayAsk } from "./TodayAsk";
import { TodayView } from "./TodayView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

const answer = {
  sentences: [{ text: "2 cards open.", cites: [1, 2] }, { text: "Clash on L12.", cites: [1] }, { text: "Door D-104.", cites: [2] }],
  sources: [{ n: 1, cardId: "card_a", title: "Clash on L12" }, { n: 2, cardId: "card_b", title: "Door D-104" }],
  cardIds: ["card_a", "card_b"],
  text: "",
};

async function box(call: (...a: unknown[]) => Promise<unknown>) {
  const onOpen = vi.fn();
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={{ call } as unknown as CoreClient}><TodayAsk projectId="p1" onOpen={onOpen} /></CoreContext.Provider>); });
  const ask = async (q: string) => {
    await act(async () => r.root.findByType("input").props.onChange({ target: { value: q } }));
    await act(async () => r.root.findByType("form").props.onSubmit({ preventDefault: () => {} }));
  };
  return { r, onOpen, ask };
}

describe("Today: ask box (BA47)", () => {
  it("shows the sentences with numbered citations; a click opens the cited card", async () => {
    const call = vi.fn(async () => answer);
    const { r, onOpen, ask } = await box(call);
    await ask("  what is open?  ");
    expect(call).toHaveBeenCalledWith("assistant.ask", { projectId: "p1", question: "what is open?", lang: "en" });
    expect(r.root.findAllByType("p")).toHaveLength(3);
    const cites = r.root.findAllByProps({ className: "today-cite t3-data" });
    expect(cites.map((c) => c.props["aria-label"])).toEqual(["[1] Clash on L12", "[2] Door D-104", "[1] Clash on L12", "[2] Door D-104"]);
    await act(async () => cites[1]!.props.onClick());
    expect(onOpen).toHaveBeenCalledWith("card_b");
  });

  it("says why when the Core refuses", async () => {
    const { r, ask } = await box(vi.fn(async () => { throw new Error("off"); }));
    await ask("what is open?");
    expect(r.root.findByProps({ role: "alert" }).children.join("")).toContain("off");
  });

  it.each([[true, 1], [false, 0]])("on Today, switch %s: %i box", async (on, count) => {
    vi.stubGlobal("location", { hash: "" });
    const app = { projectId: "p1", projects: [{ id: "p1", name: "One" }], project: undefined, setView: vi.fn(), setProjectId: vi.fn() };
    const results: Record<string, unknown> = { "assistant.cards": { cards: [], unsorted: 0 }, "projectFile.get": {}, "features.get": { features: [{ id: "assistant.ask", on }] } };
    const client = { call: async (m: string) => results[m], onAssistant: () => () => {}, onState: () => () => {}, onEvent: () => () => {} } as unknown as CoreClient;
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={client}><AppStateContext.Provider value={app as unknown as AppState}><TodayView /></AppStateContext.Provider></CoreContext.Provider>); });
    expect(r.root.findAllByType(TodayAsk)).toHaveLength(count);
  });

  it("the demo answers with cited sample cards", () => {
    const demo = withTodayDemo({ calls: {} } as unknown as DemoFixture, new Date(2026, 11, 15, 10, 0, 0));
    const r = demo.live!("assistant.ask", { projectId: DEMO_PROJECT, question: "what is open?" })?.result as typeof answer;
    expect(r.sentences[0]!.cites).toEqual(r.sources.map((s) => s.n));
    expect(r.cardIds.length).toBeGreaterThan(0);
  });
});
