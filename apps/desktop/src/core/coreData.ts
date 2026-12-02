import type { Method, Params, Results } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CoreClient } from "./client";
import { useCore } from "./useCore";
import { useViewActive } from "./viewActive";

/** The part of the client the cache needs (tests pass a fake with only `call`). */
type Caller = Pick<CoreClient, "call">;

export const readKey = (method: Method, params: unknown) => `${method} ${JSON.stringify(params ?? {})}`;

interface Entry {
  value?: unknown;
  has: boolean;
  /** Number of the newest request whose answer is stored: an older answer never replaces a newer one. */
  stored: number;
  inflight?: Promise<unknown>;
  listeners: Set<() => void>;
}

/**
 * Last known answers of read calls (lists and settings the views show), per Core connection.
 * A view shows the last answer at once and asks again in the background (stale-while-revalidate):
 * nothing is cleared while the new answer is on its way.
 */
export class ReadCache {
  private readonly entries = new Map<string, Entry>();
  private seq = 0;

  constructor(private readonly core: Caller) {}

  private entry(key: string): Entry {
    let e = this.entries.get(key);
    if (!e) this.entries.set(key, (e = { has: false, stored: 0, listeners: new Set() }));
    return e;
  }

  peek<M extends Method>(method: M, params: Params<M>): Results[M] | undefined {
    return this.entries.get(readKey(method, params))?.value as Results[M] | undefined;
  }

  peekKey(key: string): unknown {
    return this.entries.get(key)?.value;
  }

  /**
   * Asks the Core and keeps the answer. An identical request already on its way is shared, unless
   * `force` (after a change the view made, the answer must come from a request sent after it).
   */
  fetch<M extends Method>(method: M, params: Params<M>, opts: { force?: boolean } = {}): Promise<Results[M]> {
    const key = readKey(method, params);
    const e = this.entry(key);
    if (e.inflight && !opts.force) return e.inflight as Promise<Results[M]>;
    const n = ++this.seq;
    const p = this.core.call(method, params).then((value) => {
      if (n > e.stored) this.store(e, value, n);
      return value;
    });
    e.inflight = p;
    const done = () => { if (e.inflight === p) e.inflight = undefined; };
    p.then(done, done);
    return p;
  }

  /** A view changed the data itself (a new item, a switch): every view showing it updates. */
  set<M extends Method>(method: M, params: Params<M>, value: Results[M] | ((prev: Results[M] | undefined) => Results[M])): void {
    this.setKey(readKey(method, params), value as unknown);
  }

  setKey(key: string, value: unknown): void {
    const e = this.entry(key);
    const next = typeof value === "function" ? (value as (prev: unknown) => unknown)(e.value) : value;
    this.store(e, next, ++this.seq);
  }

  subscribe(key: string, cb: () => void): () => void {
    const e = this.entry(key);
    e.listeners.add(cb);
    return () => e.listeners.delete(cb);
  }

  private store(e: Entry, value: unknown, n: number): void {
    e.stored = n;
    if (e.has && Object.is(e.value, value)) return;
    e.value = value;
    e.has = true;
    for (const cb of [...e.listeners]) cb();
  }
}

const caches = new WeakMap<object, ReadCache>();
export function readCacheFor(core: Caller): ReadCache {
  let c = caches.get(core);
  if (!c) caches.set(core, (c = new ReadCache(core)));
  return c;
}

/**
 * Fills the cache with reads the views need, so a view opened for the first time shows its data in
 * its first frame. Only reads of local state belong here: nothing that reaches the network or
 * starts a check. Failures are left to the view to show.
 */
export function prefetchReads(core: Caller, reads: [Method, unknown][]): void {
  const cache = readCacheFor(core);
  for (const [method, params] of reads) void cache.fetch(method, params as never).catch(() => {});
}

export interface CoreData<T> {
  /** The last known answer: shown at once, replaced when the new one comes. */
  data: T | undefined;
  /** The last request failed (the data shown, if any, is older). */
  error?: string;
  /** Nothing to show yet: the first answer is on its way. */
  loading: boolean;
  /** Asks again now (after a change), and resolves with the answer, or undefined when it failed. */
  refresh: () => Promise<T | undefined>;
  /** Changes the shown data at once (a change the view made); every view showing it updates. */
  set: (value: T | ((prev: T | undefined) => T)) => void;
}

/**
 * A read call's answer for a view: the last known answer at once, then the new one. It asks again
 * when the params change and each time the view shows again after being hidden, never while the
 * view is hidden. `params` undefined: nothing to ask yet (no project picked).
 */
export function useCoreData<M extends Method>(method: M, params: Params<M> | undefined): CoreData<Results[M]> {
  const core = useCore();
  const cache = readCacheFor(core);
  const key = params === undefined ? undefined : readKey(method, params);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const subscribe = useCallback((cb: () => void) => (key ? cache.subscribe(key, cb) : () => {}), [cache, key]);
  const snapshot = () => (key ? cache.peekKey(key) : undefined) as Results[M] | undefined;
  const data = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [error, setError] = useState<{ key: string; message: string }>();
  const active = useViewActive();

  const load = useCallback(
    (force: boolean): Promise<Results[M] | undefined> => {
      if (!key || paramsRef.current === undefined) return Promise.resolve(undefined);
      return cache.fetch(method, paramsRef.current, { force }).then(
        (v) => {
          setError((e) => (e ? undefined : e));
          return v;
        },
        (e: unknown) => {
          setError({ key, message: e instanceof Error ? e.message : String(e) });
          return undefined;
        },
      );
    },
    [cache, method, key],
  );
  useEffect(() => {
    if (active) void load(false);
  }, [load, active]);

  const refresh = useCallback(() => load(true), [load]);
  const set = useCallback((value: Results[M] | ((prev: Results[M] | undefined) => Results[M])) => {
    if (key) cache.setKey(key, value);
  }, [cache, key]);
  const err = error && error.key === key ? error.message : undefined;
  return { data, ...(err ? { error: err } : {}), loading: key !== undefined && data === undefined && !err, refresh, set };
}
