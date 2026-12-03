import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "./client";
import { ReadCache, prefetchReads, readCacheFor, useCoreData } from "./coreData";
import { CoreContext } from "./useCore";

/** A Core whose answers the test hands out one by one. */
function fakeCore() {
  const calls: { method: string; params: unknown; resolve: (v: unknown) => void; reject: (e: Error) => void }[] = [];
  const core = {
    call: (method: string, params: unknown) => new Promise((resolve, reject) => calls.push({ method, params, resolve, reject })),
  } as unknown as CoreClient;
  return { core, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function Names() {
  const { data, loading } = useCoreData("agents.list", {});
  return <p>{loading ? "loading" : (data ?? []).map((a) => a.name).join(",")}</p>;
}

describe("ReadCache: last known answers of read calls", () => {
  it("keeps an answer, shares an identical request on its way, and asks anew when forced", async () => {
    const { core, calls } = fakeCore();
    const cache = new ReadCache(core);
    const a = cache.fetch("agents.list", {});
    const b = cache.fetch("agents.list", {});
    expect(calls).toHaveLength(1);
    calls[0]!.resolve([{ id: "native" }]);
    expect(await a).toEqual([{ id: "native" }]);
    expect(await b).toBe(await a);
    expect(cache.peek("agents.list", {})).toEqual([{ id: "native" }]);
    void cache.fetch("agents.list", {});
    void cache.fetch("agents.list", {}, { force: true });
    expect(calls).toHaveLength(3);
  });

  it("never lets an older answer replace a newer one", async () => {
    const { core, calls } = fakeCore();
    const cache = new ReadCache(core);
    const first = cache.fetch("memory.list", { projectId: "p" });
    const second = cache.fetch("memory.list", { projectId: "p" }, { force: true });
    calls[1]!.resolve(["new"]);
    await second;
    calls[0]!.resolve(["old"]);
    await first;
    expect(cache.peek("memory.list", { projectId: "p" })).toEqual(["new"]);
  });

  it("tells subscribers when the data changes, by an answer or by the view itself", async () => {
    const { core, calls } = fakeCore();
    const cache = new ReadCache(core);
    const key = 'skills.list {"projectId":"p"}';
    let seen = 0;
    const off = cache.subscribe(key, () => seen++);
    const p = cache.fetch("skills.list", { projectId: "p" });
    calls[0]!.resolve([]);
    await p;
    cache.set("skills.list", { projectId: "p" }, (prev) => [...(prev ?? []), { id: "s" } as never]);
    expect(seen).toBe(2);
    expect(cache.peekKey(key)).toEqual([{ id: "s" }]);
    off();
    cache.setKey(key, []);
    expect(seen).toBe(2);
  });

  it("keeps a failed request out of the cache and lets the next one through", async () => {
    const { core, calls } = fakeCore();
    const cache = new ReadCache(core);
    const p = cache.fetch("agents.list", {});
    calls[0]!.reject(new Error("closed"));
    await expect(p).rejects.toThrow("closed");
    expect(cache.peek("agents.list", {})).toBeUndefined();
    void cache.fetch("agents.list", {});
    expect(calls).toHaveLength(2);
  });
});

describe("useCoreData: stale while revalidate", () => {
  it("shows the last known answer in the first render, and the new one after the refresh", async () => {
    const { core, calls } = fakeCore();
    const render = () => renderToStaticMarkup(<CoreContext.Provider value={core}><Names /></CoreContext.Provider>);
    // Nothing known yet: the view says it is waiting (and reserves its place).
    expect(render()).toContain("loading");
    // Read at start (prefetch): a view opened afterwards has the data in its first frame.
    prefetchReads(core, [["agents.list", {}]]);
    calls[0]!.resolve([{ name: "Assistant" }]);
    await tick();
    expect(render()).toContain("Assistant");
    // Asked again in the background (the view shows again): the old answer stays until the new one is in.
    const again = readCacheFor(core).fetch("agents.list", {}, { force: true });
    expect(render()).toContain("Assistant");
    calls[1]!.resolve([{ name: "Assistant" }, { name: "Codex" }]);
    await again;
    expect(render()).toContain("Assistant,Codex");
  });

  it("asks nothing without params, and keeps one cache per Core connection", () => {
    const { core, calls } = fakeCore();
    function NoProject() {
      const { data, loading } = useCoreData("memory.list", undefined);
      return <p>{String(data)}:{String(loading)}</p>;
    }
    expect(renderToStaticMarkup(<CoreContext.Provider value={core}><NoProject /></CoreContext.Provider>)).toContain("undefined:false");
    expect(calls).toHaveLength(0);
    expect(readCacheFor(core)).toBe(readCacheFor(core));
    expect(readCacheFor(fakeCore().core)).not.toBe(readCacheFor(core));
  });
});
