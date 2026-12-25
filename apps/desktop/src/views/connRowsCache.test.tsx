import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ConnectionsView } from "./ConnectionsView";
import { CONN_ROWS_KEY, forgetConnRows, keepConnRows, lastConnRows, parseConnRows } from "./connRowsCache";

/** A Core that has not answered yet: every call waits. */
const waiting = { call: () => new Promise(() => {}), subscribe: () => () => {} } as unknown as CoreClient;

function fakeStore(start?: string) {
  const data = new Map<string, string>(start === undefined ? [] : [[CONN_ROWS_KEY, start]]);
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("Connections: the rows show their last known status at once", () => {
  const g = globalThis as unknown as { location?: unknown; localStorage?: unknown };
  const had = { location: g.location, localStorage: g.localStorage };
  beforeEach(() => {
    forgetConnRows();
    g.location = { hash: "", pathname: "/", search: "" };
  });
  afterEach(() => {
    forgetConnRows();
    g.location = had.location;
    g.localStorage = had.localStorage;
  });

  const render = () => renderToStaticMarkup(<CoreContext.Provider value={waiting}><ConnectionsView /></CoreContext.Provider>);
  const rowsOf = (html: string) => [...html.matchAll(/<button [^>]*class="item sect-item"[^>]*>.*?<\/button>/g)].map((m) => m[0]);

  it("a first start has nothing to show: every row waits with …", () => {
    g.localStorage = fakeStore();
    const rows = rowsOf(render());
    // AI services, Design apps & MCP, Microsoft 365, Teams, Desktop remote: the rows the Core answers for.
    // WhatsApp, Zalo (CN10) has no sign-in and asks the Core nothing: it never waits.
    expect(rows.length).toBe(6);
    const fixed = rows.filter((r) => r.includes("WhatsApp, Zalo"));
    expect(fixed).toHaveLength(1);
    expect(fixed[0]).toContain("By hand");
    expect(fixed[0]).not.toContain("…");
    for (const r of rows.filter((x) => !fixed.includes(x))) {
      expect(r).toContain("…");
      expect(r).not.toContain("data-stale");
    }
  });

  it("after a restart the rows come from localStorage before the Core's first answer, marked as last known", () => {
    g.localStorage = fakeStore(JSON.stringify({
      ai: { status: "ok", key: "nav.nAccounts", count: 3, parts: [{ key: "nav.nAccounts", count: 3 }, { key: "nav.nAgents", count: 2 }] },
      design: { status: "ok", key: "nav.nConnected", count: 57, parts: [{ key: "nav.nConnected", count: 57 }, { key: "nav.nServers", count: 3 }] },
      teams: { status: "ok", key: "teamsPost.nSet", count: 1 },
      web: { status: "ring", key: "common.off" },
      microsoft: { status: "ok", key: "ms.rowSignedIn" },
    }));
    const html = render();
    const rows = rowsOf(html);
    expect(rows.length).toBe(6);
    // No row waits: each shows what it showed last, dimmed, with the reason on hover.
    // The WhatsApp, Zalo row is not a last known answer: it is never marked as one.
    expect(rows.filter((r) => r.includes("WhatsApp, Zalo")).map((r) => r.includes("data-stale"))).toEqual([false]);
    for (const r of rows.filter((x) => !x.includes("WhatsApp, Zalo"))) {
      expect(r).not.toContain(">…<");
      expect(r).toContain('data-stale=""');
      expect(r).toContain('title="Last known, checking again…"');
    }
    expect(html).toContain("57 connected · 3 servers");
    // A combined row keeps its parts: "3 accounts · 2 agents".
    expect(html).toContain("3 accounts · 2 agents");
    // The open section's header shows the same status, marked the same way.
    expect(html).toMatch(/<span class="t3-status t3-status--ok" data-stale="">3 accounts · 2 agents<\/span>/);
  });

  it("a row with no last known status still waits, beside the ones that have one", () => {
    g.localStorage = fakeStore(JSON.stringify({ design: { status: "ok", key: "nav.nConnected", count: 12 } }));
    const rows = rowsOf(render());
    expect(rows.filter((r) => r.includes("data-stale")).length).toBe(1);
    expect(rows.filter((r) => r.includes(">…<")).length).toBe(4);
  });

  it("keeps what the Core answered: in memory for the next visit, in localStorage for the next start", () => {
    const store = fakeStore();
    keepConnRows({ tools: { status: "ok", key: "nav.nTools", count: 5 } }, store);
    keepConnRows({ mcpServices: { status: "err", key: "nav.nFailed", count: 1 } }, store);
    const both = { tools: { status: "ok", key: "nav.nTools", count: 5 }, mcpServices: { status: "err", key: "nav.nFailed", count: 1 } };
    // A later answer for one row leaves the others as they were.
    expect(lastConnRows(store)).toEqual(both);
    forgetConnRows();
    expect(lastConnRows(fakeStore(store.data.get(CONN_ROWS_KEY)))).toEqual(both);
    // Only the status, the text key and the count are stored.
    expect(Object.keys(JSON.parse(store.data.get(CONN_ROWS_KEY)!).tools).sort()).toEqual(["count", "key", "status"]);
  });

  it("ignores a stored value it cannot trust, and works without storage", () => {
    expect(parseConnRows("not json")).toEqual({});
    expect(parseConnRows("[1]")).toEqual({});
    expect(parseConnRows(JSON.stringify({
      a: { status: "ok", key: "nav.nTools", count: 2 },
      b: { status: "pink", key: "nav.nTools" },
      c: { status: "ok", key: "<b>x</b>" },
      d: { status: "ok", key: "nav.nTools", count: "2" },
      e: null,
    }))).toEqual({ a: { status: "ok", key: "nav.nTools", count: 2 } });
    // A combined row: well-formed parts are kept; one bad part drops the row.
    const parts = [{ key: "nav.nAccounts", count: 2 }, { key: "nav.nAgents", count: 1 }];
    expect(parseConnRows(JSON.stringify({ ai: { status: "ok", key: "nav.nAccounts", count: 2, parts } }))).toEqual({ ai: { status: "ok", key: "nav.nAccounts", count: 2, parts } });
    expect(parseConnRows(JSON.stringify({ ai: { status: "ok", key: "nav.nAccounts", parts: [parts[0], { key: "<i>", count: 1 }] } }))).toEqual({});
    const broken = { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("full"); } };
    expect(lastConnRows(broken)).toEqual({});
    keepConnRows({ tools: { status: "ok", key: "nav.nTools", count: 1 } }, broken);
    expect(lastConnRows(broken)).toEqual({ tools: { status: "ok", key: "nav.nTools", count: 1 } });
  });
});
