import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchCore, POLL_MS, type WatchState } from "./coreWatch";
import { browserKind, loopbackStatus, type LoopbackPermission } from "./loopback";
import type { CoreSearch } from "./pairing";

const pairing = { id: "w_abcdefgh", token: "t3ws_tok", port: 47393 };
const NONE: CoreSearch = { kind: "none" };

/** A browser permission the test changes. */
function permission(first: LoopbackPermission) {
  let state = first;
  let cb: (() => void) | undefined;
  return {
    status: async () => ({ get: () => state, onChange: (f: () => void) => ((cb = f), () => (cb = undefined)) }),
    set: (s: LoopbackPermission, tell = true) => {
      state = s;
      if (tell) cb?.();
    },
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const settle = () => vi.advanceTimersByTimeAsync(0);

function start(first: LoopbackPermission, saved?: typeof pairing) {
  const p = permission(first);
  const box: { pairing?: typeof pairing; last?: WatchState; answer: CoreSearch } = { answer: NONE, ...(saved ? { pairing: saved } : {}) };
  const find = vi.fn(async (_p: unknown, _ms: number) => box.answer);
  const w = watchCore((s) => (box.last = s), { status: p.status, pairing: () => box.pairing, find });
  return { p, box, find, w };
}

describe("when the page may reach this PC", () => {
  it("granted: looks at page load and again every few seconds", async () => {
    const { find, box, w } = start("granted");
    await settle();
    expect(find).toHaveBeenCalledTimes(1);
    box.answer = { kind: "ready", port: 1, token: "t", version: "1" };
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(box.last?.search?.kind).toBe("ready");
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(find).toHaveBeenCalledTimes(2);
    w.stop();
  });

  it.each(["prompt", "unknown"] as const)("%s without a pairing: nothing before the click", async (state) => {
    const { find, box, w } = start(state);
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    w.lookNow();
    await settle();
    expect(find).not.toHaveBeenCalled();
    expect(box.last).toEqual({ permission: state, looking: false });
    w.ask();
    await settle();
    expect(find).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("prompt with a saved pairing: looks at page load", async () => {
    const { find, w } = start("prompt", pairing);
    await settle();
    expect(find).toHaveBeenCalledWith(pairing, 30_000);
    w.stop();
  });

  it("prompt: closed without an answer, it does not ask again until the next click or pairing", async () => {
    const { find, box, w } = start("prompt");
    await settle();
    w.ask();
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    expect(find).toHaveBeenCalledTimes(1);
    box.pairing = pairing;
    w.lookNow();
    await settle();
    expect(find).toHaveBeenCalledTimes(2);
    w.stop();
  });

  it("prompt, then Allow: goes on looking", async () => {
    const { p, find, w } = start("prompt");
    await settle();
    w.ask();
    p.set("granted");
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(find.mock.calls.length).toBeGreaterThanOrEqual(3);
    w.stop();
  });

  it("prompt, then Block: stops, and forgets what the look said", async () => {
    const { p, find, box, w } = start("prompt");
    await settle();
    w.ask();
    p.set("denied");
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(find).toHaveBeenCalledTimes(1);
    expect(box.last).toEqual({ permission: "denied", looking: false });
    w.stop();
  });

  it("denied: never looks, even with a pairing or a click, until the user allows it", async () => {
    const { p, find, box, w } = start("denied", pairing);
    await settle();
    w.ask();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(find).not.toHaveBeenCalled();
    expect(box.last?.permission).toBe("denied");
    p.set("granted");
    await settle();
    expect(find).toHaveBeenCalledTimes(1);
    w.stop();
  });

  it("not supported: after the click it looks every few seconds", async () => {
    const { find, w } = start("unknown");
    await settle();
    w.ask();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(find).toHaveBeenCalledTimes(3);
    w.stop();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(find).toHaveBeenCalledTimes(3);
  });
});

describe("the browser's permission", () => {
  it("asks only for loopback-network and reads its state", async () => {
    for (const state of ["granted", "prompt", "denied"] as const) {
      const query = vi.fn(async () => ({ state }));
      const s = await loopbackStatus({ permissions: { query } });
      expect(s.get()).toBe(state);
      s.onChange(() => {})();
      expect(query.mock.calls).toEqual([[{ name: "loopback-network" }]]);
    }
  });

  it("is unknown when the browser does not know the name or has no permissions", async () => {
    const query = async () => { throw new TypeError("not a valid enum value"); };
    expect((await loopbackStatus({ permissions: { query } })).get()).toBe("unknown");
    expect((await loopbackStatus({ permissions: {} })).get()).toBe("unknown");
    expect((await loopbackStatus({})).get()).toBe("unknown");
    expect((await loopbackStatus(undefined)).get()).toBe("unknown");
  });

  it("names the browser for the words on screen", () => {
    expect(browserKind({ userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/145.0 Safari/537.36 Edg/145.0" })).toBe("edge");
    expect(browserKind({ userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/145.0 Safari/537.36" })).toBe("chrome");
    expect(browserKind({ userAgent: "Mozilla/5.0 (Windows NT 10.0; rv:151.0) Gecko/20100101 Firefox/151.0" })).toBe("firefox");
    expect(browserKind({ userAgent: "Mozilla/5.0 (Macintosh) Version/26.2 Safari/605.1.15" })).toBeUndefined();
  });
});
