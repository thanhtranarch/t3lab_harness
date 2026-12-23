import type { AgentDescriptor, AgentInstallJob } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { AgentInstallDialog } from "./AgentInstallDialog";
import { WelcomeView } from "./WelcomeView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  // Enough of a document for the view shell's scrollbar probe.
  const el = () => ({ style: { setProperty: () => {} }, appendChild: <T,>(x: T) => x, remove: () => {}, offsetWidth: 0 });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, createElement: el, body: el(), documentElement: el() }));
});
afterEach(() => void vi.unstubAllGlobals());

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "acp", status: "unavailable", source: "known", enabled: false, caps: { choosesModel: false, tools: true, images: true, reasoning: true }, ...over });

type Calls = [string, unknown][];
function fake(answers: Record<string, unknown>) {
  const calls: Calls = [];
  const core = { call: (m: string, p: unknown) => (calls.push([m, p]), m in answers ? Promise.resolve(answers[m]) : new Promise(() => {})), on: () => () => {} } as unknown as CoreClient;
  return { core, calls };
}

const text = (n: TestRenderer.ReactTestInstance): string => n.children.map((c) => (typeof c === "string" ? c : text(c))).join("");
const button = (r: TestRenderer.ReactTestRenderer, label: string) => r.root.findAllByType("button").find((b) => text(b) === label);

async function wizard(agents: AgentDescriptor[]) {
  const setView = vi.fn();
  const app = { setView, refreshProjects: async () => {}, openProjectDialog: () => {}, projects: [], setDraft: () => {} } as unknown as AppState;
  const { core, calls } = fake({ "agents.list": agents, "providers.list": [], "provider.setKey": { id: "openai", kind: "openai", label: "OpenAI", credential: "session" } });
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<CoreContext.Provider value={core}><AppStateContext.Provider value={app}><WelcomeView onDone={() => {}} /></AppStateContext.Provider></CoreContext.Provider>);
  });
  return { r, calls, setView };
}

describe("set-up: the first key in the wizard (FS06)", () => {
  it("opens the key form under the cards, and saves only on Save", async () => {
    const { r, calls, setView } = await wizard([]);
    const card = () => r.root.findByProps({ "data-way": "key", type: "button" });
    await act(async () => card().props.onClick());
    expect(setView).not.toHaveBeenCalled();
    expect(card().props["aria-expanded"]).toBe(true);
    await act(async () => button(r, "OpenAI")!.props.onClick());
    const input = () => r.root.findByProps({ type: "password" });
    act(() => input().props.onChange({ target: { value: "sk-test-12345678" } }));
    expect(calls.some(([m]) => m === "provider.setKey")).toBe(false);
    await act(async () => r.root.findByProps({ className: "key-form" }).props.onSubmit({ preventDefault: () => {} }));
    expect(calls.filter(([m]) => m === "provider.setKey")).toEqual([["provider.setKey", { kind: "openai", apiKey: "sk-test-12345678" }]]);
    expect(r.root.findAllByType("p").map(text)).toContain("OpenAI: key added.");
    act(() => r.unmount());
  });

  it("lists the agents to add at once only while none is on", async () => {
    const more = (r: TestRenderer.ReactTestRenderer) => r.root.findAll((n) => n.type === "button" && String(n.props.className).includes("welcome-more"))[0]!.props["aria-expanded"];
    const off = await wizard([agent({ id: "codex", program: "x" })]);
    expect(more(off.r)).toBe(true);
    const on = await wizard([agent({ id: "codex", program: "x", enabled: true })]);
    expect(more(on.r)).toBe(false);
    act(() => (off.r.unmount(), on.r.unmount()));
  });
});

describe("set-up: turn an agent on where its install ends (FS06)", () => {
  const steps = { installSteps: [{ label: "CLI", kind: "run", command: "npm", args: ["i"] }] as AgentDescriptor["installSteps"] };

  async function install(installed: Partial<AgentDescriptor>) {
    const a = agent({ id: "codex", name: "Your Codex", ...steps });
    const after = agent({ ...a, program: "x", ...installed });
    const job: AgentInstallJob = { id: "codex", state: "done", step: 0, steps: 1, log: [], startedAt: "2026-12-23T00:00:00Z", agent: after };
    const { core, calls } = fake({ "agents.installTools": { npm: true, uv: true }, "agents.install": job, "agents.setEnabled": { ...after, enabled: true, noticeAccepted: true } });
    const onTurnedOn = vi.fn();
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<CoreContext.Provider value={core}><AgentInstallDialog agents={[a]} onClose={() => {}} onTurnedOn={onTurnedOn} /></CoreContext.Provider>);
    });
    await act(async () => button(r, "Install")!.props.onClick());
    const enabled = () => calls.filter(([m]) => m === "agents.setEnabled").map(([, p]) => p);
    return { r, enabled, onTurnedOn };
  }

  it("is off until the user presses Turn on", async () => {
    const { r, enabled, onTurnedOn } = await install({});
    expect(enabled()).toEqual([]);
    await act(async () => button(r, "Turn on")!.props.onClick());
    expect(enabled()).toEqual([{ id: "codex", enabled: true }]);
    expect(onTurnedOn).toHaveBeenCalledOnce();
    act(() => r.unmount());
  });

  it("shows the notice, whose button is the acceptance", async () => {
    const { r, enabled } = await install({ notice: "Uses your own sign-in." });
    expect(r.root.findAllByType("p").map(text)).toContain("Uses your own sign-in.");
    expect(enabled()).toEqual([]);
    await act(async () => button(r, "I understand, turn on")!.props.onClick());
    expect(enabled()).toEqual([{ id: "codex", enabled: true, acceptNotice: true }]);
    act(() => r.unmount());
  });
});
