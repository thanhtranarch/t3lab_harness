import type { AgentDescriptor, BusEvent, Project } from "@t3lab/protocol";
import { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState, type Draft } from "../core/appState";
import { savePicks } from "../core/chatPrefs";
import { EMPTY_QUEUE, enqueue, loadQueue, saveQueue } from "../core/chatQueue";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";

/** What goes out when the project's folder is set: only the message that waited for it. */
const noop = () => {};
/** How long until() waits for what must happen: far more than a busy PC needs, and less than a test may take. */
const LIMIT_MS = 10_000;
vi.setConfig({ testTimeout: 60_000 });
const codex = { id: "codex", name: "Your Codex", kind: "acp", status: "ready", caps: { choosesModel: false } } as unknown as AgentDescriptor;
const draftOf = (text: string): Draft => ({ text, images: [], attachments: [] });

const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
const store = new Map<string, string>();
beforeAll(async () => {
  // ChatView loads the waiting list on demand: read its code first, so a busy machine does not outlast settle().
  await import("./QueueStack");
  for (const k of ["window", "localStorage", "requestAnimationFrame", "document"]) saved[k] = g[k];
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.window = Object.assign(new EventTarget(), { localStorage: g.localStorage, location: { hash: "" }, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) });
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.document = { querySelector: () => null, addEventListener: noop, removeEventListener: noop, visibilityState: "visible", hidden: false };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});
beforeEach(() => store.clear());

/** The chat "c1" with Codex picked, in a project without a folder. */
async function openChat(opts: { queued?: string; draft: string }) {
  for (const id of ["c1", "c2"]) savePicks(id, { agentId: "codex" });
  if (opts.queued) saveQueue("c1", enqueue(EMPTY_QUEUE, draftOf(opts.queued), { agentId: "codex" })!);
  const sent: string[] = [];
  const listeners: ((e: BusEvent) => void)[] = [];
  let seq = 0;
  const emit = (type: string, runId: string, payload: unknown) =>
    [...listeners].forEach((l) => l({ id: `e${++seq}`, seq, ts: "2026-12-01T08:00:00.000Z", conversationId: "c1", runId, type, payload, from: { kind: "agent", id: "codex", label: "Codex" } } as unknown as BusEvent));
  const core = {
    call: (method: string, params: { text?: string }) => {
      if (method === "agents.list") return Promise.resolve([codex]);
      if (method === "chat.send") {
        sent.push(params.text!);
        emit("run.started", `r${sent.length}`, {});
        return Promise.resolve({});
      }
      return new Promise(() => {});
    },
    onEvent: (f: (e: BusEvent) => void) => (listeners.push(f), () => void listeners.splice(listeners.indexOf(f), 1)),
    subscribe: async () => {},
    unsubscribe: async () => {},
    hasOlder: () => false,
    onState: () => noop,
  } as unknown as CoreClient;

  let draft!: Draft;
  let setFolder!: (f: string) => void;
  let open!: (chat: { id: string; draft: string; project?: { id: string; rootFolder: string | null } }) => void;
  function App() {
    const [d, setDraft] = useState(draftOf(opts.draft));
    const [rootFolder, setRoot] = useState<string | null>(null);
    const [conversationId, setChat] = useState("c1");
    const [projectId, setProject] = useState("p1");
    const project: Project = { id: projectId, name: "Riverside", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" };
    draft = d;
    setFolder = setRoot;
    open = (chat) => {
      setChat(chat.id);
      setDraft(draftOf(chat.draft));
      if (chat.project) { setProject(chat.project.id); setRoot(chat.project.rootFolder); }
    };
    const p = { ...project, rootFolder };
    const app = {
      view: "chat", setView: noop, projectId: p.id, setProjectId: noop, projects: [p], project: p, refreshProjects: async () => {}, openProjectDialog: noop, showWelcome: noop,
      conversationId, setConversationId: noop, openChatAt: noop, chatFocus: undefined, clearChatFocus: noop,
      draft: d, setDraft, skillDraft: undefined, setSkillDraft: noop, drawing: undefined, openDrawing: noop, attachToChat: noop,
      linkBanner: undefined, dismissLinkBanner: noop,
    } as unknown as AppState;
    return <CoreContext.Provider value={core}><AppStateContext.Provider value={app}><ChatView /></AppStateContext.Provider></CoreContext.Provider>;
  }
  /** Time for something that must NOT happen: several rounds, so a chain of effects and promises can finish. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((x) => setTimeout(x, 10)); });
  };
  /** Waits for what must happen, then settles, so the checks after it also see anything extra. Each round is its own act: React renders when an act ends. */
  const until = async (what: string, holds: () => boolean) => {
    const end = Date.now() + LIMIT_MS;
    while (!holds()) {
      if (Date.now() > end) throw new Error(`Still waiting after ${LIMIT_MS} ms: ${what}`);
      await act(async () => { await new Promise((x) => setTimeout(x, 10)); });
    }
    await settle();
  };
  let r!: TestRenderer.ReactTestRenderer;
  const buttons = (find: (b: TestRenderer.ReactTestInstance) => boolean) => r.root.findAll((n) => n.type === "button" && find(n));
  const hasClass = (name: string) => (b: TestRenderer.ReactTestInstance) => String(b.props.className).split(" ").includes(name);
  const running = () => buttons(hasClass("stop-btn")).length > 0;
  const press = async (what: string, find: (b: TestRenderer.ReactTestInstance) => boolean) => {
    // Send is off until the agents are loaded; the queue's code loads on demand (lazyPart in ChatView).
    await until(`the ${what} button`, () => buttons(find).some((b) => !b.props.disabled));
    expect(buttons(find)).toHaveLength(1);
    await act(async () => { buttons(find)[0]!.props.onClick(); });
    await settle();
  };
  await act(async () => { r = TestRenderer.create(<App />); });
  await until("the agents", () => buttons(hasClass("send-btn")).some((b) => !b.props.disabled));
  return {
    sent,
    until,
    running,
    draft: () => draft.text,
    cardShown: () => r.root.findAll((n) => n.type === "section" && String(n.props.className).includes("folder-ask")).length === 1,
    send: () => press("Send", hasClass("send-btn")),
    resumeQueue: async () => {
      await press("Resume", (b) => b.children.includes("Resume"));
      await until("the queue to wait for the folder", () => loadQueue("c1").paused === "folder");
    },
    setFolder: async () => { await act(async () => setFolder("C:\\Jobs\\Riverside")); await settle(); },
    open: async (chat: Parameters<typeof open>[0]) => { await act(async () => open(chat)); await settle(); },
    endRun: async () => {
      await until("the run to show", running);
      await act(async () => emit("run.finished", `r${sent.length}`, { finishReason: "stop" }));
      await settle();
    },
    close: () => act(() => r.unmount()),
  };
}

describe("Setting the folder an agent asked for", () => {
  it("sends the composer's message when that one asked", async () => {
    const chat = await openChat({ draft: "List the doors" });
    await chat.send();
    await chat.until("the folder card", chat.cardShown);
    expect(chat.cardShown()).toBe(true);
    expect(chat.sent).toEqual([]);
    await chat.setFolder();
    await chat.until("message 1 to go out", () => chat.sent.length >= 1);
    expect(chat.sent).toEqual(["List the doors"]);
    expect(chat.draft()).toBe("");
    expect(chat.cardShown()).toBe(false);
    chat.close();
  });

  it("sends only the queued message when that one asked, and keeps the draft", async () => {
    const chat = await openChat({ queued: "Export the sheets", draft: "Half a sent" });
    await chat.resumeQueue();
    await chat.until("the folder card", chat.cardShown);
    expect(chat.cardShown()).toBe(true);
    expect(loadQueue("c1").paused).toBe("folder");
    await chat.setFolder();
    await chat.until("message 1 to go out", () => chat.sent.length >= 1);
    expect(chat.sent).toEqual(["Export the sheets"]);
    await chat.endRun();
    await chat.until("the run to end", () => !chat.running() || chat.sent.length > 1);
    expect(chat.sent).toEqual(["Export the sheets"]);
    expect(chat.draft()).toBe("Half a sent");
    chat.close();
  });

  it.each(["queue first", "composer first"])("sends the queued message, then the composer's, when both asked (%s)", async (first) => {
    const chat = await openChat({ queued: "Export the sheets", draft: "List the doors" });
    if (first === "queue first") { await chat.resumeQueue(); await chat.until("the folder card", chat.cardShown); await chat.send(); }
    else { await chat.send(); await chat.until("the folder card", chat.cardShown); await chat.resumeQueue(); }
    await chat.setFolder();
    await chat.until("message 1 to go out", () => chat.sent.length >= 1);
    // One run at a time: the composer's message waits at the end of the list.
    expect(chat.sent).toEqual(["Export the sheets"]);
    expect(chat.draft()).toBe("");
    await chat.endRun();
    await chat.until("message 2 to go out", () => chat.sent.length >= 2);
    expect(chat.sent).toEqual(["Export the sheets", "List the doors"]);
    chat.close();
  });

  it("sends nothing when another chat was opened before the folder was set", async () => {
    const chat = await openChat({ draft: "List the doors" });
    await chat.send();
    await chat.until("the folder card", chat.cardShown);
    await chat.open({ id: "c2", draft: "Half a sent" });
    await chat.until("the folder card to go", () => !chat.cardShown());
    expect(chat.cardShown()).toBe(false);
    await chat.setFolder();
    expect(chat.sent).toEqual([]);
    expect(chat.draft()).toBe("Half a sent");
    // Back in the first chat: its message waits for Send.
    await chat.open({ id: "c1", draft: "List the doors" });
    expect(chat.sent).toEqual([]);
    chat.close();
  });

  it("sends nothing when a chat of a project with a folder is opened", async () => {
    const chat = await openChat({ draft: "List the doors" });
    await chat.send();
    await chat.until("the folder card", chat.cardShown);
    await chat.open({ id: "c2", draft: "Half a sent", project: { id: "p2", rootFolder: "C:\\Jobs\\Harbour" } });
    await chat.until("the folder card to go", () => !chat.cardShown());
    expect(chat.sent).toEqual([]);
    expect(chat.draft()).toBe("Half a sent");
    chat.close();
  });
});
