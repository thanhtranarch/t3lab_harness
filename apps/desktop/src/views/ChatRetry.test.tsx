import type { BusEvent, Project } from "@t3lab/protocol";
import { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppStateContext, type AppState, type Draft } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";

/** FS07: Retry a failed run, and edit the last message. */
const project: Project = { id: "p1", name: "p1", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" };
const noop = () => {};
const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
const store = new Map<string, string>();
beforeAll(() => {
  for (const k of ["window", "localStorage", "requestAnimationFrame", "document"]) saved[k] = g[k];
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.window = Object.assign(new EventTarget(), { localStorage: g.localStorage, location: { hash: "" }, setTimeout, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) });
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.document = { querySelector: () => null, addEventListener: noop, removeEventListener: noop, visibilityState: "visible", hidden: false, activeElement: null };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});

const base = { conversationId: "c1", runId: "r1", ts: "2026-12-23T00:00:00Z", from: { kind: "user", id: "u" } };
const history = [
  { ...base, id: "1", seq: 1, type: "message.created", payload: { messageId: "m1", role: "user", text: "Check the doors" } },
  { ...base, id: "2", seq: 2, type: "run.started", payload: { accountId: "old", model: "old-model" } },
  { ...base, id: "3", seq: 3, type: "run.failed", payload: { code: "auth", message: "Bad key", retryable: false } },
] as BusEvent[];

function fakeCore() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  let listener: (e: BusEvent) => void = noop;
  const answers: Record<string, () => unknown> = {
    "providers.list": () => [{ id: "now", label: "Now", kind: "openai", where: "cloud", credential: "keychain" }],
    "provider.models": () => [{ id: "now-model", displayName: "Now", caps: {} }],
    "agents.list": () => [],
    "improve.profile": () => ({}),
    "autoModel.get": () => ({ assistant: { models: [] }, codeMode: true }),
    "conversation.list": () => [{ id: "c1", projectId: "p1", title: "Doors" }],
    "chat.send": () => ({}),
  };
  const core = {
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return answers[method] ? Promise.resolve(answers[method]!()) : new Promise(noop);
    },
    onEvent: (f: (e: BusEvent) => void) => ((listener = f), noop),
    subscribe: async () => history.forEach((e) => listener(e)),
    unsubscribe: async () => {},
    hasOlder: () => false,
    onState: () => noop,
  } as unknown as CoreClient;
  return { core, sent: () => calls.filter((c) => c.method === "chat.send").map((c) => c.params) };
}

let shown: Draft;
function Harness({ core, text }: { core: CoreClient; text: string }) {
  const [draft, setDraft] = useState<Draft>({ text, images: [], attachments: [] });
  shown = draft;
  const app = {
    view: "chat", projectId: "p1", conversationId: "c1", setView: noop, setProjectId: noop, projects: [project], project, refreshProjects: async () => {}, openProjectDialog: noop, showWelcome: noop,
    setConversationId: noop, openChatAt: noop, chatFocus: undefined, clearChatFocus: noop,
    draft, setDraft: (f: (d: Draft) => Draft) => setDraft(f), skillDraft: undefined, setSkillDraft: noop, drawing: undefined, openDrawing: noop, attachToChat: noop,
    linkBanner: undefined, dismissLinkBanner: noop,
  } as unknown as AppState;
  return <CoreContext.Provider value={core}><AppStateContext.Provider value={app}><ChatView /></AppStateContext.Provider></CoreContext.Provider>;
}

const settle = () => act(async () => { await new Promise((x) => setTimeout(x, 20)); });
async function mount(core: CoreClient, text = "") {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Harness core={core} text={text} />, { createNodeMock: (el) => (el.type === "textarea" ? { focus: noop, setSelectionRange: noop } : null) });
  });
  await settle();
  return r;
}
const button = (r: TestRenderer.ReactTestRenderer, label: string) => r.root.findAll((n) => n.type === "button" && (n.props["aria-label"] === label || n.children[0] === label))[0];
const altUp = () => act(async () => {
  (g.window as EventTarget).dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowUp", altKey: true }));
});

describe("Retry and edit the last message", () => {
  it("Retry sends the message again with the model picked now and keeps the draft", async () => {
    const { core, sent } = fakeCore();
    const r = await mount(core, "half typed");
    expect(sent()).toEqual([]);
    await act(async () => button(r, "Retry")!.props.onClick());
    await settle();
    expect(sent()).toEqual([{ conversationId: "c1", text: "Check the doors", accountId: "now", model: "now-model" }]);
    expect(shown.text).toBe("half typed");
    await act(async () => r.unmount());
  });

  it("Edit fills an empty box without sending, and asks before it replaces a draft", async () => {
    const { core, sent } = fakeCore();
    const r = await mount(core, "half typed");
    await act(async () => button(r, "Edit your last message")!.props.onClick());
    expect(shown.text).toBe("half typed");
    await act(async () => button(r, "Replace with last message")!.props.onClick());
    expect(shown.text).toBe("Check the doors");
    expect(sent()).toEqual([]);
    await act(async () => r.unmount());
  });

  it("Alt+Up in an empty box does the same, and leaves a draft alone", async () => {
    const typed = await mount(fakeCore().core, "half typed");
    await altUp();
    expect(shown.text).toBe("half typed");
    await act(async () => typed.unmount());
    const { core, sent } = fakeCore();
    const r = await mount(core);
    await altUp();
    await settle();
    expect(shown.text).toBe("Check the doors");
    expect(sent()).toEqual([]);
    await act(async () => r.unmount());
  });
});
