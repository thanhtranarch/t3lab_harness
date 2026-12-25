import type { BusEvent } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteApp } from "./RemoteApp";

/** The phone's Approvals tab: a visible waiting count, and opening it once when something waits at the start. */
const core = vi.hoisted(() => ({ features: undefined as unknown, waiting: [] as BusEvent[], emit: (_e: BusEvent) => {}, load: Promise.resolve() }));
vi.mock("../core/client", () => ({
  CoreClient: class {
    onState(f: (s: string) => void) { f("open"); return () => {}; }
    connect() {}
    close() {}
    call(method: string) { return Promise.resolve(method === "features.get" ? core.features : { scopes: ["read", "approve"] }); }
    async watchApprovals(cb: (e: BusEvent) => void) {
      core.emit = cb;
      await core.load;
      core.waiting.forEach(cb);
      return () => {};
    }
  },
}));
vi.mock("./deviceAuth", () => ({ loadDevice: () => ({ token: "t", name: "Phone" }), forgetDevice: () => {}, saveDevice: () => {}, codeFromHash: () => undefined, guessDeviceName: () => "", pairWithCode: async () => ({}) }));
vi.mock("./viewport", () => ({ useTwoPane: () => false, watchViewport: () => () => {} }));
vi.mock("../core/theme", () => ({ loadTheme: () => "dark", resolveTheme: () => "dark", saveTheme: () => {}, applyTheme: () => {} }));
vi.mock("./RemoteChats", () => ({ RemoteChats: () => null }));
vi.mock("./RemoteToday", () => ({ RemoteToday: () => null }));
vi.mock("./RemoteApprovals", () => ({ RemoteApprovals: () => null }));

const g = globalThis as Record<string, unknown>;
const request = (id: string) => ({ type: "permission.requested", payload: { requestId: id } }) as unknown as BusEvent;
const location = { hash: "", search: "", origin: "http://pc", host: "pc", pathname: "/" };

beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("location", location);
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => { core.features = undefined; core.waiting = []; core.load = Promise.resolve(); location.hash = ""; location.search = ""; });

async function start() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<RemoteApp />); });
  const tabs = () => r.root.findByType("nav").findAllByType("button");
  const current = () => tabs().find((b) => b.props["aria-current"] === true)!.props["aria-label"] as string;
  const approvals = () => tabs()[3]!;
  const badge = () => approvals().findAll((n) => n.type === "span" && String(n.props.className).includes("rail-badge")).map((n) => n.props.children);
  return { r, tabs, current, approvals, badge };
}

describe("phone: Approvals count and first load (FS02)", () => {
  it("shows no badge at zero, and never switches tabs later", async () => {
    const app = await start();
    expect(app.current()).toBe("Chats");
    expect(app.badge()).toEqual([]);
    expect(app.approvals().props["aria-label"]).toBe("Approvals");
    await act(async () => core.emit(request("r1")));
    expect(app.current()).toBe("Chats");
    expect(app.badge()).toEqual(["1"]);
    expect(app.approvals().props["aria-label"]).toBe("Approvals, 1 waiting");
    act(() => app.r.unmount());
  });

  it("opens Approvals when something waits on the first load", async () => {
    core.waiting = [request("r1"), request("r2")];
    const app = await start();
    expect(app.current()).toBe("Approvals, 2 waiting");
    expect(app.badge()).toEqual(["2"]);
    act(() => app.r.unmount());
  });

  it("stays when the user tapped a tab before the load ended", async () => {
    core.waiting = [request("r1")];
    let done!: () => void;
    core.load = new Promise((ok) => (done = ok));
    const app = await start();
    act(() => {
      app.r.root.findByType("nav").props.onClickCapture();
      app.tabs()[1]!.props.onClick();
    });
    await act(async () => done());
    expect(app.current()).toBe("Teams");
    expect(app.badge()).toEqual(["1"]);
    act(() => app.r.unmount());
  });

  it.each([["#today", ""], ["", "?share-text=hello"]])("keeps Today for %s%s", async (hash, search) => {
    core.waiting = [request("r1")];
    location.hash = hash;
    location.search = search;
    const app = await start();
    expect(app.current()).toBe("Today");
    act(() => app.r.unmount());
  });

  it("has no Today or Teams tab while those are off, and a link to Today says why (FT05)", async () => {
    core.features = { features: [{ id: "assistant.phoneToday", on: false, lockedBy: "parent" }, { id: "agentTeams", on: false }] };
    location.hash = "#today";
    const app = await start();
    expect(app.tabs().map((b) => b.props["aria-label"])).toEqual(["Chats", "Approvals", "Device"]);
    expect(app.r.root.findByProps({ role: "status" }).findByType("p").props.children).toBe("Needs: Assistant");
    act(() => app.r.unmount());
  });
});
