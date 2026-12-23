import type { Project } from "@t3lab/protocol";
import { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppStateContext, type AppState, type Draft } from "../core/appState";
import type { CoreClient } from "../core/client";
import { loadLastModel, saveLastModel } from "../core/chatPrefs";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";
import { AgentModelChip } from "./ComposerFoot";
import { PermissionModeChip } from "./PermissionModeChip";

/** FS01, "start working at once": composer focus, the lazy new chat and the last picked model. */
const projects: Project[] = ["p1", "p2"].map((id) => ({ id, name: id, instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" }));
const noop = () => {};
const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
const store = new Map<string, string>();
/** What has the focus: `holds` true is a field, dialog or menu. */
let active: { closest(): object | null } | null = null;
const focusedOn = (holds: boolean) => ({ closest: () => (holds ? {} : null) });
let focused = 0;
beforeAll(() => {
  for (const k of ["window", "localStorage", "requestAnimationFrame", "document"]) saved[k] = g[k];
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.window = Object.assign(new EventTarget(), { localStorage: g.localStorage, location: { hash: "" }, setTimeout, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) });
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.document = { querySelector: () => null, addEventListener: noop, removeEventListener: noop, visibilityState: "visible", hidden: false, get activeElement() { return active; } };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});
beforeEach(() => {
  store.clear();
  active = null;
  focused = 0;
});

const accounts = [
  { id: "cloud", label: "Cloud", kind: "openai", where: "cloud", credential: "keychain" },
  { id: "local", label: "Local", kind: "ollama", where: "this-pc", credential: "none" },
];
function fakeCore(o: { localOnly?: string[]; accounts?: unknown[] } = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const answers: Record<string, (p: Record<string, unknown>) => unknown> = {
    "providers.list": () => o.accounts ?? accounts,
    "provider.models": (p) => ["a", "b"].map((x) => ({ id: `${p.accountId}-${x}`, displayName: x, caps: {} })),
    "fallback.get": () => ({ accounts: {}, projectConsents: {}, localOnly: o.localOnly ?? [] }),
    "agents.list": () => [],
    "conversation.list": () => [],
    "conversation.create": () => ({ id: "c1", projectId: "p1", title: "New chat" }),
    "permissions.get": () => ({ mode: "auto", chatModes: {}, projectModes: {}, rules: [], policy: {} }),
    "improve.profile": () => ({}),
    "autoModel.get": () => ({ assistant: { models: [] }, codeMode: true }),
    "permissions.setMode": (p) => ({ mode: "auto", chatModes: { c1: p.mode }, projectModes: {}, rules: [], policy: {} }),
    "chat.send": () => ({}),
  };
  const core = {
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const a = answers[method];
      return a ? Promise.resolve(a(params)) : new Promise(noop);
    },
    onEvent: () => noop,
    subscribe: async () => {},
    unsubscribe: async () => {},
    hasOlder: () => false,
    onState: () => noop,
  } as unknown as CoreClient;
  return { core, calls };
}

interface Where { view: string; projectId: string; conversationId: string | undefined }
let go: (w: Partial<Where>) => void;
let shown: Where;
let text: (t: string) => void;
function Harness({ core, start }: { core: CoreClient; start?: Partial<Where> }) {
  const [where, setWhere] = useState<Where>({ view: "chat", projectId: "p1", conversationId: undefined, ...start });
  const [draft, setDraft] = useState<Draft>({ text: "", images: [], attachments: [] });
  go = (w) => setWhere((x) => ({ ...x, ...w }));
  text = (t) => setDraft((d) => ({ ...d, text: t }));
  shown = where;
  const app = {
    ...where, setView: noop, setProjectId: noop, projects, project: projects.find((p) => p.id === where.projectId), refreshProjects: async () => {}, openProjectDialog: noop, showWelcome: noop,
    setConversationId: (conversationId: string | undefined) => go({ conversationId }), openChatAt: noop, chatFocus: undefined, clearChatFocus: noop,
    draft, setDraft: (f: (d: Draft) => Draft) => setDraft(f), skillDraft: undefined, setSkillDraft: noop, drawing: undefined, openDrawing: noop, attachToChat: noop,
    linkBanner: undefined, dismissLinkBanner: noop,
  } as unknown as AppState;
  return <CoreContext.Provider value={core}><AppStateContext.Provider value={app}><ChatView /></AppStateContext.Provider></CoreContext.Provider>;
}

const settle = () => act(async () => { await new Promise((x) => setTimeout(x, 20)); });
async function mount(core: CoreClient, start?: Partial<Where>) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Harness core={core} {...(start ? { start } : {})} />, { createNodeMock: (el) => (el.type === "textarea" ? { focus: () => focused++, setSelectionRange: noop } : null) });
  });
  await settle();
  return r;
}
const newChatButton = (r: TestRenderer.ReactTestRenderer) => r.root.findAll((n) => n.type === "button" && n.props["aria-label"] === "New chat")[0]!;
const picker = (r: TestRenderer.ReactTestRenderer) => r.root.findByType(AgentModelChip).props.model as { accountId: string; modelId: string; onAccount(id: string): void; onModel(id: string): void };

describe("the message box takes the focus", () => {
  it("when Chat comes on screen, the chat or project changes, and on New chat", async () => {
    const r = await mount(fakeCore().core, { view: "inbox" });
    expect(focused).toBe(0);
    for (const change of [{ view: "chat" }, { conversationId: "c9" }, { conversationId: undefined, projectId: "p2" }]) {
      const before = focused;
      await act(async () => go(change));
      expect(focused).toBe(before + 1);
    }
    const before = focused;
    await act(async () => newChatButton(r).props.onClick());
    expect(focused).toBe(before + 1);
    await act(async () => r.unmount());
  });

  it("not while a field, dialog or menu has it", async () => {
    active = focusedOn(true);
    const r = await mount(fakeCore().core);
    await act(async () => go({ conversationId: "c9" }));
    await act(async () => newChatButton(r).props.onClick());
    expect(focused).toBe(0);
    // A button (a row of the chat list) does not hold it.
    active = focusedOn(false);
    await act(async () => go({ conversationId: "c8" }));
    expect(focused).toBe(1);
    await act(async () => r.unmount());
  });
});

describe("New chat makes no chat until the first message", () => {
  it("shows the start screen; Send creates the chat with the mode picked before", async () => {
    const { core, calls } = fakeCore();
    const r = await mount(core, { conversationId: "c9" });
    await act(async () => newChatButton(r).props.onClick());
    await settle();
    expect(shown.conversationId).toBeUndefined();
    expect(calls.filter((c) => c.method === "conversation.create")).toEqual([]);
    await act(async () => r.root.findByType(PermissionModeChip).props.onPick("accept-edits"));
    await act(async () => text("List the doors"));
    await act(async () => r.root.findByProps({ id: "prompt" }).props.onKeyDown({ key: "Enter", shiftKey: false, preventDefault: noop }));
    await settle();
    const sent = calls.filter((c) => ["conversation.create", "permissions.setMode", "chat.send"].includes(c.method));
    expect(sent.map((c) => c.method)).toEqual(["conversation.create", "permissions.setMode", "chat.send"]);
    expect(sent[1]!.params).toEqual({ mode: "accept-edits", conversationId: "c1" });
    expect(sent[2]!.params).toMatchObject({ conversationId: "c1", text: "List the doors" });
    await act(async () => r.unmount());
  });
});

describe("a new chat starts with the model last picked in the project", () => {
  it("keeps the pick over a restart", async () => {
    const first = await mount(fakeCore().core);
    await act(async () => picker(first).onAccount("local"));
    await settle();
    await act(async () => picker(first).onModel("local-b"));
    expect(loadLastModel("p1")).toEqual({ accountId: "local", model: "local-b" });
    await act(async () => first.unmount());
    const again = await mount(fakeCore().core);
    expect(picker(again)).toMatchObject({ accountId: "local", modelId: "local-b" });
    await act(async () => again.unmount());
  });

  it("falls back when the account is gone", async () => {
    saveLastModel("p1", { accountId: "removed", model: "x" });
    const r = await mount(fakeCore().core);
    expect(picker(r)).toMatchObject({ accountId: "cloud", modelId: "cloud-a" });
    await act(async () => r.unmount());
  });

  it("does not apply a remembered cloud pick when starting in a local-only project", async () => {
    saveLastModel("p1", { accountId: "cloud", model: "cloud-b" });
    const r = await mount(fakeCore({ localOnly: ["p1"] }).core);
    // The app's own default is left as it was; the remembered model is not put on it.
    expect(picker(r).modelId).not.toBe("cloud-b");
    await act(async () => r.unmount());
  });

  it("never preselects a remembered cloud account in a local-only project", async () => {
    saveLastModel("p1", { accountId: "cloud", model: "cloud-b" });
    const plain = await mount(fakeCore({ accounts: [accounts[1], accounts[0]] }).core);
    expect(picker(plain)).toMatchObject({ accountId: "cloud", modelId: "cloud-b" });
    // Switching to a local-only project leaves the remembered cloud account behind.
    await act(async () => plain.unmount());
    saveLastModel("p2", { accountId: "cloud", model: "cloud-b" });
    const { core } = fakeCore({ localOnly: ["p2"] });
    const r = await mount(core);
    expect(picker(r).accountId).toBe("cloud");
    await act(async () => go({ projectId: "p2" }));
    await settle();
    expect(picker(r).accountId).toBe("local");
    await act(async () => r.unmount());
  });
});
