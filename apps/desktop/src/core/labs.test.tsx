import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { CoreClient } from "./client";
import { LABS_KEY, detectLabsUsage, isGroupChatTitle, loadLabs, setLabs, settleLabs, useLabs, usedLabs } from "./labs";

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
/** A Core that answers the four questions; a missing answer is an error. */
const fakeCore = (answers: Answers) => {
  const calls: string[] = [];
  const core = {
    call: (method: string) => {
      calls.push(method);
      return method in answers ? Promise.resolve(answers[method]) : Promise.reject(new Error("not ready"));
    },
  } as unknown as Pick<CoreClient, "call">;
  return { core, calls };
};
const nothing: Answers = {
  "agents.list": [{ id: "native", kind: "native" }, { id: "codex", kind: "acp" }],
  "a2aPublish.status": { settings: { enabled: false, agents: [] } },
  "routing.get": { table: { routes: {} } },
  "conversation.list": [{ id: "c1", title: "Door schedule check" }],
};

describe("Labs default", () => {
  it("a new install (nothing used) is off, and the answer is kept", async () => {
    const { core } = fakeCore(nothing);
    expect(loadLabs()).toBeUndefined();
    expect(await settleLabs(core)).toBe(false);
    expect(localStorage.getItem(LABS_KEY)).toBe("off");
  });

  it.each([
    ["a remote A2A agent", { "agents.list": [{ id: "a2a-x", kind: "remote" }] }],
    ["a published agent", { "a2aPublish.status": { settings: { enabled: false, agents: [{ id: "x" }] } } }],
    ["publishing turned on", { "a2aPublish.status": { settings: { enabled: true, agents: [] } } }],
    ["a routing table", { "routing.get": { table: { routes: { schedule: { kind: "native" } } } } }],
    ["a router fallback", { "routing.get": { table: { routes: {}, fallback: { kind: "native" } } } }],
    ["a group chat", { "conversation.list": [{ id: "c2", title: "Group chat of 3 agents, moderated by round-robin: wal" }] }],
  ])("an install that already used %s is on", async (_what, over) => {
    const { core } = fakeCore({ ...nothing, ...over });
    expect(await settleLabs(core)).toBe(true);
    expect(localStorage.getItem(LABS_KEY)).toBe("on");
  });

  it("a Core that cannot answer yet decides nothing, unless what it did answer shows use", async () => {
    const { ["routing.get"]: _r, ...partial } = nothing;
    expect(await settleLabs(fakeCore(partial).core)).toBeUndefined();
    expect(loadLabs()).toBeUndefined();
    expect(await settleLabs(fakeCore({ ...partial, "agents.list": [{ id: "a2a-x", kind: "remote" }] }).core)).toBe(true);
  });

  it("a saved choice is never changed and the Core is not asked again", async () => {
    setLabs(false);
    const { core, calls } = fakeCore({ ...nothing, "agents.list": [{ id: "a2a-x", kind: "remote" }] });
    expect(await settleLabs(core)).toBe(false);
    expect(calls).toEqual([]);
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

  it("storage blocked: the choice still holds for the session", () => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    } as unknown as Storage;
    const Shown = () => <>{useLabs() ? "on" : "off"}</>;
    expect(loadLabs()).toBeUndefined();
    expect(renderToStaticMarkup(<Shown />)).toBe("off");
    setLabs(true);
    expect(loadLabs()).toBeUndefined();
    expect(renderToStaticMarkup(<Shown />)).toBe("on");
  });
});
