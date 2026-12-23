import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { SHOWN_EVERY_MS, ViewActiveContext, watchWindowShown } from "../core/viewActive";
import { AgentsPanel } from "./AgentsPanel";
import { HostAddinsPanel } from "./HostAddinsPanel";
import { KeyProviderDetail } from "./KeyProviders";
import { ProvidersPanel } from "./ProvidersPanel";
import { peekProviderFocus, requestProviderFocus } from "./providerFocus";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let win: EventTarget;
let doc: EventTarget & { visibilityState: string; hidden: boolean };
beforeEach(() => {
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false });
  const kept = new Map<string, string>();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
afterEach(() => void vi.unstubAllGlobals());

describe("coming back to the window (FS05)", () => {
  it("calls once for focus and visibility together, not while hidden, and not after it stops", () => {
    let at = 1000;
    let calls = 0;
    const stop = watchWindowShown(() => calls++, SHOWN_EVERY_MS, () => at);
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(calls).toBe(1);
    at += SHOWN_EVERY_MS;
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(calls).toBe(1);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(calls).toBe(2);
    at += SHOWN_EVERY_MS;
    stop();
    win.dispatchEvent(new Event("focus"));
    expect(calls).toBe(2);
  });

  const mount = async (node: React.ReactNode, active: boolean) => {
    const calls: string[] = [];
    const core = { call: (m: string) => (calls.push(m), Promise.resolve(m === "cli.pathStatus" ? {} : [])), on: () => () => {} } as unknown as CoreClient;
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<CoreContext.Provider value={core}><ViewActiveContext.Provider value={active}>{node}</ViewActiveContext.Provider></CoreContext.Provider>);
    });
    calls.length = 0;
    await act(async () => void win.dispatchEvent(new Event("focus")));
    act(() => r.unmount());
    return calls;
  };

  it("reads the design apps and the agents again, and nothing else; a hidden view asks nothing", async () => {
    expect((await mount(<HostAddinsPanel />, true)).sort()).toEqual(["hostAddins.status", "hostApps.status", "mcpCatalog.list"]);
    expect(await mount(<AgentsPanel />, true)).toEqual(["agents.list"]);
    expect(await mount(<HostAddinsPanel />, false)).toEqual([]);
    expect(await mount(<AgentsPanel />, false)).toEqual([]);
  });
});

describe("a link to an account (FS05)", () => {
  it("opens that account's row with its key field, and is then forgotten", async () => {
    requestProviderFocus("openai");
    const core = { call: () => new Promise(() => {}), on: () => () => {} } as unknown as CoreClient;
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<CoreContext.Provider value={core}><ProvidersPanel accounts={[]} setAccounts={() => {}} /></CoreContext.Provider>);
    });
    const open = r.root.findAll((n) => n.type === "li" && String(n.props.className).includes("rl-item--open"));
    expect(open.map((n) => n.props["data-rl-id"])).toEqual(["openai"]);
    expect(r.root.findByProps({ type: "password" }).props.autoFocus).toBe(true);
    expect(peekProviderFocus()).toBeUndefined();
    // Already mounted: another link moves to that row.
    await act(async () => requestProviderFocus("gemini"));
    expect(r.root.findAll((n) => n.type === "li" && String(n.props.className).includes("rl-item--open")).map((n) => n.props["data-rl-id"])).toEqual(["gemini"]);
    act(() => r.unmount());
  });

  it("the key field takes the cursor when its form is opened", () => {
    const html = renderToStaticMarkup(<CoreContext.Provider value={{} as CoreClient}><KeyProviderDetail kind="openai" connected={false} onChange={() => {}} /></CoreContext.Provider>);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*autofocus/);
  });
});
