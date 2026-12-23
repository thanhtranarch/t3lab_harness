import type { AgentDescriptor, BusEvent, Project } from "@t3lab/protocol";
import { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppStateContext, type AppState, type Draft } from "../core/appState";
import { savePicks } from "../core/chatPrefs";
import { EMPTY_QUEUE, enqueue, loadQueue, saveQueue } from "../core/chatQueue";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";

/** What goes out when the project's folder is set: only the message that waited for it. */
const noop = () => {};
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
  const settle = () => act(async () => { await new Promise((x) => setTimeout(x, 30)); });
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<App />); });
  await settle();
  const press = async (find: (b: TestRenderer.ReactTestInstance) => boolean) => {
    const buttons = () => r.root.findAll((n) => n.type === "button" && find(n));
    // The queue's code loads on demand (lazyPart), which can take longer than one settle() on a busy PC.
    for (let i = 0; i < 100 && !buttons().length; i++) await settle();
    expect(buttons()).toHaveLength(1);
    await act(async () => { buttons()[0]!.props.onClick(); });
    await settle();
  };
  return {
    sent,
    draft: () => draft.text,
    cardShown: () => r.root.findAll((n) => n.type === "section" && String(n.props.className).includes("folder-ask")).length === 1,
    send: () => press((b) => String(b.props.className).includes("send-btn")),
    resumeQueue: () => press((b) => b.children.includes("Resume")),
    setFolder: async () => { await act(async () => setFolder("C:\\Jobs\\Riverside")); await settle(); },
    open: async (chat: Parameters<typeof open>[0]) => { await act(async () => open(chat)); await settle(); },
    endRun: async () => { await act(async () => emit("run.finished", `r${sent.length}`, { finishReason: "stop" })); await settle(); },
    close: () => act(() => r.unmount()),
  };
}

describe("Setting the folder an agent asked for", () => {
  it("sends the composer's message when that one asked", async () => {
    const chat = await openChat({ draft: "List the doors" });
    await chat.send();
    expect(chat.cardShown()).toBe(true);
    expect(chat.sent).toEqual([]);
    await chat.setFolder();
    expect(chat.sent).toEqual(["List the doors"]);
    expect(chat.draft()).toBe("");
    expect(chat.cardShown()).toBe(false);
    chat.close();
  });

  it("sends only the queued message when that one asked, and keeps the draft", async () => {
    const chat = await openChat({ queued: "Export the sheets", draft: "Half a sent" });
    await chat.resumeQueue();
    expect(chat.cardShown()).toBe(true);
    expect(loadQueue("c1").paused).toBe("folder");
    await chat.setFolder();
    expect(chat.sent).toEqual(["Export the sheets"]);
    await chat.endRun();
    expect(chat.sent).toEqual(["Export the sheets"]);
    expect(chat.draft()).toBe("Half a sent");
    chat.close();
  });

  it.each(["queue first", "composer first"])("sends the queued message, then the composer's, when both asked (%s)", async (first) => {
    const chat = await openChat({ queued: "Export the sheets", draft: "List the doors" });
    if (first === "queue first") { await chat.resumeQueue(); await chat.send(); }
    else { await chat.send(); await chat.resumeQueue(); }
    await chat.setFolder();
    // One run at a time: the composer's message waits at the end of the list.
    expect(chat.sent).toEqual(["Export the sheets"]);
    expect(chat.draft()).toBe("");
    await chat.endRun();
    expect(chat.sent).toEqual(["Export the sheets", "List the doors"]);
    chat.close();
  });

  it("sends nothing when another chat was opened before the folder was set", async () => {
    const chat = await openChat({ draft: "List the doors" });
    await chat.send();
    await chat.open({ id: "c2", draft: "Half a sent" });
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
    await chat.open({ id: "c2", draft: "Half a sent", project: { id: "p2", rootFolder: "C:\\Jobs\\Harbour" } });
    expect(chat.sent).toEqual([]);
    expect(chat.draft()).toBe("Half a sent");
    chat.close();
  });
});
