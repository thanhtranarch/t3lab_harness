import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { demoFeatureSwitches } from "../demo/features";
import type { CoreClient } from "./client";
import { readCacheFor } from "./coreData";
import { FEATURES_READ, LABS_FEATURES, LABS_KEY, SCRIPTS_KEY, detectLabsUsage, isGroupChatTitle, settleLabs, useLabs, usedLabs } from "./labs";
import { CoreContext } from "./useCore";

/** localStorage for the test (vitest runs in Node). */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

type Answers = Partial<Record<string, unknown>>;
const nothing: Answers = {
  "agents.list": [{ id: "native", kind: "native" }, { id: "codex", kind: "acp" }],
  "a2aPublish.status": { settings: { enabled: false, agents: [] } },
  "routing.get": { table: { routes: {} } },
  "conversation.list": [{ id: "c1", title: "Door schedule check" }],
};

/** A Core with real feature switches (the demo's) that answers the four questions; a missing answer is an error. */
const fakeCore = (answers: Answers = nothing) => {
  const demo = demoFeatureSwitches();
  const calls: string[] = [];
  const core = {
    call: async (method: string, params: unknown) => {
      calls.push(method);
      const own = demo.answer(method, params);
      if (own) return own.result;
      if (method === "features.set") throw new Error("locked");
      if (method in answers) return answers[method];
      throw new Error("not ready");
    },
  } as unknown as CoreClient;
  /** The four switches: on or off, or undefined while nobody decided. */
  const labs = async () => {
    const { features } = await core.call("features.get", {});
    return LABS_FEATURES.map((id) => features.find((f) => f.id === id)!.user);
  };
  return { core, calls, demo, labs };
};
const ALL_ON = [true, true, true, true];
const ALL_OFF = [false, false, false, false];
const UNDECIDED = [undefined, undefined, undefined, undefined];

describe("Labs moves into the Core", () => {
  it.each([["on", ALL_ON], ["off", ALL_OFF]] as const)("a browser with t3.labs %s: the four switches follow and the key is gone", async (saved, want) => {
    localStorage.setItem(LABS_KEY, saved);
    const { core, calls, labs } = fakeCore();
    await settleLabs(core);
    expect(await labs()).toEqual(want);
    expect(localStorage.getItem(LABS_KEY)).toBeNull();
    expect(calls).not.toContain("agents.list");
  });

  it("group chat off refuses group.run, on lets it run again", async () => {
    localStorage.setItem(LABS_KEY, "off");
    const { core, demo } = fakeCore();
    await settleLabs(core);
    expect(demo.refusal("group.run")?.code).toBe("forbidden");
    await core.call("features.set", { id: "groupChat", on: true });
    expect(demo.refusal("group.run")).toBeUndefined();
  });

  it("artifact scripts move too", async () => {
    localStorage.setItem(SCRIPTS_KEY, "on");
    const { core } = fakeCore();
    await settleLabs(core);
    expect((await core.call("features.get", {})).features.find((f) => f.id === "artifactScripts")!.on).toBe(true);
    expect(localStorage.getItem(SCRIPTS_KEY)).toBeNull();
  });

  it("keeps the key while the switch is locked (its parent is off)", async () => {
    localStorage.setItem(SCRIPTS_KEY, "on");
    const { core } = fakeCore();
    await core.call("features.set", { id: "artifacts", on: false });
    await settleLabs(core);
    expect(localStorage.getItem(SCRIPTS_KEY)).toBe("on");
  });

  it("keeps the key when the Core fails", async () => {
    localStorage.setItem(LABS_KEY, "on");
    const core = { call: () => Promise.reject(new Error("down")) } as unknown as CoreClient;
    await expect(settleLabs(core)).rejects.toThrow("down");
    expect(localStorage.getItem(LABS_KEY)).toBe("on");
  });

  it("a switch the Core already has wins", async () => {
    const { core, labs } = fakeCore();
    for (const id of LABS_FEATURES) await core.call("features.set", { id, on: false });
    localStorage.setItem(LABS_KEY, "on");
    await settleLabs(core);
    expect(await labs()).toEqual(ALL_OFF);
    expect(localStorage.getItem(LABS_KEY)).toBeNull();
  });

  it("a new install (nothing used) keeps them off, and asks only once", async () => {
    const { core, calls, labs } = fakeCore();
    await settleLabs(core);
    expect(await labs()).toEqual(ALL_OFF);
    calls.length = 0;
    await settleLabs(core);
    expect(calls).toEqual(["features.get"]);
  });

  it.each([
    ["a remote A2A agent", { "agents.list": [{ id: "a2a-x", kind: "remote" }] }],
    ["a published agent", { "a2aPublish.status": { settings: { enabled: false, agents: [{ id: "x" }] } } }],
    ["publishing turned on", { "a2aPublish.status": { settings: { enabled: true, agents: [] } } }],
    ["a routing table", { "routing.get": { table: { routes: { schedule: { kind: "native" } } } } }],
    ["a router fallback", { "routing.get": { table: { routes: {}, fallback: { kind: "native" } } } }],
    ["a group chat", { "conversation.list": [{ id: "c2", title: "Group chat of 3 agents, moderated by round-robin: wal" }] }],
  ])("an install that already used %s gets all four on", async (_what, over) => {
    const { core, labs } = fakeCore({ ...nothing, ...over });
    await settleLabs(core);
    expect(await labs()).toEqual(ALL_ON);
  });

  it("a Core that cannot answer yet decides nothing, unless what it did answer shows use", async () => {
    const { ["routing.get"]: _r, ...partial } = nothing;
    const waiting = fakeCore(partial);
    await settleLabs(waiting.core);
    expect(await waiting.labs()).toEqual(UNDECIDED);
    const used = fakeCore({ ...partial, "agents.list": [{ id: "a2a-x", kind: "remote" }] });
    await settleLabs(used.core);
    expect(await used.labs()).toEqual(ALL_ON);
  });

  it("reports what it found and what failed", async () => {
    const { ["conversation.list"]: _c, ...partial } = nothing;
    const r = await detectLabsUsage(fakeCore({ ...partial, "routing.get": { table: { routes: { a: {}, b: {} } } } }).core);
    expect(r.usage).toEqual({ remoteAgents: 0, published: 0, routes: 2 });
    expect(r.failed).toEqual(["groupChats"]);
    expect(usedLabs(r.usage)).toBe(true);
    expect(usedLabs({ remoteAgents: 0, published: 0 })).toBe(false);
  });

  it("knows a group chat by the title the Core gives it", () => {
    expect(isGroupChatTitle("Group chat of 2 agents, moderated by Codex: review the")).toBe(true);
    expect(isGroupChatTitle("Group chat about doors")).toBe(false);
    expect(isGroupChatTitle("Door schedule")).toBe(false);
  });

  it("a screen reads the Core's switch; off without a Core", async () => {
    const { core } = fakeCore();
    const Shown = () => <>{useLabs("router") ? "on" : "off"}</>;
    const shown = () => renderToStaticMarkup(<CoreContext.Provider value={core}><Shown /></CoreContext.Provider>);
    expect(renderToStaticMarkup(<Shown />)).toBe("off");
    expect(shown()).toBe("off");
    readCacheFor(core).setKey(FEATURES_READ, await core.call("features.set", { id: "router", on: true }));
    expect(shown()).toBe("on");
  });
});
