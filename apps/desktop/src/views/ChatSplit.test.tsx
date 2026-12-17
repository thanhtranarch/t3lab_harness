import type { BusEvent, Project } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppStateContext, type AppState, type Draft } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";
import { messageListRenders } from "./MessageList";

/**
 * CX02: ChatView is split into ChatHeader, MessageList and Composer. A key press changes the draft
 * (app state) and draws ChatView and the composer again, never the memoised message list.
 */
const project: Project = { id: "p1", name: "Riverside", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" };
const noop = () => {};
const appWith = (draft: Draft, conversationId?: string) => ({
  view: "chat", setView: noop, projectId: project.id, setProjectId: noop, projects: [project], project, refreshProjects: async () => {}, openProjectDialog: noop, showWelcome: noop,
  conversationId, setConversationId: noop, openChatAt: noop, chatFocus: undefined, clearChatFocus: noop,
  draft, setDraft: noop, skillDraft: undefined, setSkillDraft: noop, drawing: undefined, openDrawing: noop, attachToChat: noop,
  linkBanner: undefined, dismissLinkBanner: noop,
}) as unknown as AppState;

/** A Core that answers lists with [] and replays one chat's events to its listener. */
function fakeCore(events: BusEvent[]) {
  const listeners: ((e: BusEvent) => void)[] = [];
  const core = {
    // Nothing else answers: the chat draws from the events alone.
    call: () => new Promise(() => {}),
    onEvent: (f: (e: BusEvent) => void) => (listeners.push(f), () => listeners.splice(listeners.indexOf(f), 1)),
    subscribe: async () => { for (const e of events) listeners.forEach((l) => l(e)); },
    unsubscribe: async () => {},
    hasOlder: () => false,
    onState: () => noop,
    emit: (e: BusEvent) => listeners.forEach((l) => l(e)),
  };
  return core as unknown as CoreClient & { emit(e: BusEvent): void };
}

const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
beforeAll(() => {
  for (const k of ["window", "localStorage", "requestAnimationFrame", "document"]) saved[k] = g[k];
  const store = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.window = Object.assign(new EventTarget(), { localStorage: g.localStorage, location: { hash: "" }, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) });
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.document = { querySelector: () => null, addEventListener: noop, removeEventListener: noop, visibilityState: "visible", hidden: false };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});

const ev = (seq: number, type: string, payload: unknown, runId?: string): BusEvent => ({ id: `e${seq}`, seq, ts: "2026-12-01T08:00:00.000Z", conversationId: "c1", type, payload, from: type === "message.created" && (payload as { role: string }).role === "user" ? { kind: "user", id: "user" } : { kind: "model", id: "m", label: "m" }, ...(runId ? { runId } : {}) } as BusEvent);

describe("ChatView split (CX02)", () => {
  it("a key press draws the composer, not the message list", async () => {
    const events = [
      ev(1, "message.created", { messageId: "u1", role: "user", text: "List the doors" }),
      ev(2, "run.started", { accountId: "mock", model: "m" }, "r1"),
      ev(3, "message.created", { messageId: "a1", role: "assistant", text: "There are 14 doors." }, "r1"),
      ev(4, "run.finished", { finishReason: "stop" }, "r1"),
    ];
    const core = fakeCore(events);
    const view = (text: string) => (
      <CoreContext.Provider value={core}><AppStateContext.Provider value={appWith({ text, images: [], attachments: [] }, "c1")}><ChatView /></AppStateContext.Provider></CoreContext.Provider>
    );
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => { r = TestRenderer.create(view("")); });
    await act(async () => { await new Promise((x) => setTimeout(x, 30)); });
    // The thread is on screen.
    expect(JSON.stringify(r.toJSON())).toContain("There are 14 doors.");
    // CX05: an answer shows Copy and "…" on hover, nothing else; the other actions are in the menu.
    const actions = r.root.findAll((n) => n.type === "span" && n.props.className === "msg-actions");
    const answer = actions.at(-1)!;
    const buttons = answer.findAll((n) => n.type === "button").map((b) => String(b.props.className));
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain("copy-btn");
    expect(buttons[1]).toContain("answer-more");
    const before = messageListRenders.count;
    expect(before).toBeGreaterThan(0);
    for (const text of ["C", "Ch", "Che", "Chec", "Check"]) await act(async () => { r.update(view(text)); });
    // Five key presses: the text box shows the text, the list was not drawn again.
    expect(r.root.findByProps({ id: "prompt" }).props.value).toBe("Check");
    expect(messageListRenders.count).toBe(before);
    // A new event of the chat does draw it.
    await act(async () => { core.emit(ev(5, "message.created", { messageId: "u2", role: "user", text: "And windows?" })); });
    expect(messageListRenders.count).toBeGreaterThan(before);
    expect(JSON.stringify(r.toJSON())).toContain("And windows?");
    act(() => r.unmount());
  });

  it("has one status line, and it is the only role=status of the chat (CX04)", async () => {
    const core = fakeCore([]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={core}><AppStateContext.Provider value={appWith({ text: "", images: [], attachments: [] })}><ChatView /></AppStateContext.Provider></CoreContext.Provider>); });
    expect(r.root.findAll((n) => typeof n.type === "string" && n.props.role === "status")).toHaveLength(1);
    expect(r.root.findAll((n) => typeof n.type === "string" && n.props.className === "status-line status-line--idle")).toHaveLength(1);
    act(() => r.unmount());
  });
});
