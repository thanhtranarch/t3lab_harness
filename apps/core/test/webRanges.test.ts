/**
 * The optional OpenAI address filter's list (roadmap/l-chatgpt-tunnel-cimd.md L.3; task W15):
 * parsing OpenAI's file, CIDR matching (IPv4, IPv6, IPv4-mapped), the 24-hour refresh and the
 * one-hour retry, a failed or malformed fetch keeping the last good copy, a copy older than 7 days
 * or no copy refusing every call (and saying so), and the copy saved and read back. The fetch and
 * the clock are parameters: no network, no sleeps. The addresses below are documentation ranges.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WEB_IP_FILTER, WEB_OPENAI_RANGES_URL } from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpsRangesFetch, normalizeAddress, parseCidr, parseRangeList, WebIpRanges, type RangesFetch } from "../src/web/ranges.js";

const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const LIST = JSON.stringify({
  creationTime: "2026-12-04T02:21:41.540707",
  prefixes: [{ ipv4Prefix: "192.0.2.0/24" }, { ipv4Prefix: "198.51.100.7/32" }, { ipv6Prefix: "2001:db8:1::/48" }],
});
const LIST2 = JSON.stringify({ creationTime: "2026-12-09T00:00:00", prefixes: [{ ipv4Prefix: "203.0.113.0/24" }] });

function rig(o: { file?: string | null; answers?: (string | Error)[] } = {}) {
  const clock = { now: T0 };
  const answers = [...(o.answers ?? [LIST])];
  const calls: string[] = [];
  const fetch: RangesFetch = async (url) => {
    calls.push(url);
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (a instanceof Error) throw a;
    return a;
  };
  const ranges = new WebIpRanges({ cacheFile: o.file ?? null, fetch, now: () => clock.now, log: () => {} });
  return { ranges, clock, calls, answers };
}

describe("parsing OpenAI's list", () => {
  it("reads ipv4Prefix and ipv6Prefix entries and the creation time", () => {
    expect(parseRangeList(LIST)).toEqual({ creationTime: "2026-12-04T02:21:41.540707", prefixes: ["192.0.2.0/24", "198.51.100.7/32", "2001:db8:1::/48"] });
  });

  it("skips entries that are not a valid prefix", () => {
    const text = JSON.stringify({ prefixes: [{ ipv4Prefix: "192.0.2.0/33" }, { ipv4Prefix: "999.0.0.1/8" }, { ipv6Prefix: "2001:db8::/129" }, { other: "x" }, "1.2.3.4/8", null, { ipv4Prefix: "192.0.2.0/24" }] });
    expect(parseRangeList(text).prefixes).toEqual(["192.0.2.0/24"]);
  });

  it("refuses a file that is not JSON, has no prefixes array, or no valid prefix", () => {
    expect(() => parseRangeList("<html>")).toThrow(/not JSON/);
    expect(() => parseRangeList("[]")).toThrow(/prefixes/);
    expect(() => parseRangeList(JSON.stringify({ prefixes: {} }))).toThrow(/prefixes/);
    expect(() => parseRangeList(JSON.stringify({ prefixes: [{ ipv4Prefix: "nope" }] }))).toThrow(/no valid/);
  });

  it("parseCidr and normalizeAddress", () => {
    expect(parseCidr("10.0.0.0/8")).toEqual({ address: "10.0.0.0", bits: 8, type: "ipv4" });
    expect(parseCidr("2001:db8::/32")).toEqual({ address: "2001:db8::", bits: 32, type: "ipv6" });
    expect(parseCidr("10.0.0.0")).toBeUndefined();
    expect(normalizeAddress("::ffff:192.0.2.9")).toEqual({ address: "192.0.2.9", type: "ipv4" });
    expect(normalizeAddress("[2001:db8:1::5]")).toEqual({ address: "2001:db8:1::5", type: "ipv6" });
    expect(normalizeAddress("fe80::1%eth0")).toEqual({ address: "fe80::1", type: "ipv6" });
    expect(normalizeAddress("example.com")).toBeUndefined();
  });
});

describe("the check", () => {
  it("passes an address in a range and refuses one outside, with the reason", async () => {
    const r = rig();
    await r.ranges.refresh();
    expect(r.calls).toEqual([WEB_OPENAI_RANGES_URL]);
    expect(r.ranges.check("192.0.2.200")).toEqual({ ok: true });
    expect(r.ranges.check("198.51.100.7")).toEqual({ ok: true });
    expect(r.ranges.check("::ffff:192.0.2.1")).toEqual({ ok: true });
    expect(r.ranges.check("2001:db8:1:ffff::1")).toEqual({ ok: true });
    expect(r.ranges.check("198.51.100.8")).toMatchObject({ ok: false, reason: "outside-ranges" });
    expect(r.ranges.check("2001:db8:2::1")).toMatchObject({ ok: false, reason: "outside-ranges" });
    expect(r.ranges.check(undefined)).toMatchObject({ ok: false, reason: "no-caller-address" });
    expect(r.ranges.check("not-an-ip")).toMatchObject({ ok: false, reason: "no-caller-address" });
    const st = r.ranges.status(true, true);
    expect(st).toMatchObject({ enabled: true, state: "active", prefixes: 3, listCreatedAt: "2026-12-04T02:21:41.540707", refused: 4, source: WEB_OPENAI_RANGES_URL });
    expect(st.lastRefused).toMatchObject({ reason: "no-caller-address" });
    expect(st.error).toBeUndefined();
    expect(st.fetchedAt).toBe(new Date(T0).toISOString());
    expect(st.nextRefreshAt).toBe(new Date(T0 + WEB_IP_FILTER.refreshMs).toISOString());
  });

  it("with no list at all every call is refused, and the status says why and what to do", async () => {
    const r = rig({ answers: [new Error("HTTP 503")] });
    expect(r.ranges.check("192.0.2.1")).toMatchObject({ ok: false, reason: "no-list" });
    await r.ranges.refresh();
    expect(r.ranges.check("192.0.2.1")).toMatchObject({ ok: false, reason: "no-list" });
    const st = r.ranges.status(true, true);
    expect(st.state).toBe("refusing-all");
    expect(st.error).toContain("HTTP 503");
    expect(st.error).toContain("turn the address filter off");
    // Off: the same failure is shown, but nothing is refused.
    expect(r.ranges.status(false, true)).toMatchObject({ state: "off" });
  });
});

describe("refresh", () => {
  it("is due after 24 hours; a failed fetch keeps the last good copy and warns; retries after an hour", async () => {
    const r = rig({ answers: [LIST, new Error("no answer within 15 s"), LIST2] });
    expect(r.ranges.due()).toBe(true);
    await r.ranges.refresh();
    expect(r.ranges.due()).toBe(false);
    r.clock.now += DAY;
    expect(r.ranges.due()).toBe(true);
    await r.ranges.refresh();
    // The old copy is still used, with the error shown.
    expect(r.ranges.check("192.0.2.1")).toEqual({ ok: true });
    const st = r.ranges.status(true, true);
    expect(st).toMatchObject({ state: "active", prefixes: 3 });
    expect(st.error).toContain("no answer within 15 s");
    expect(st.nextRefreshAt).toBe(new Date(r.clock.now + WEB_IP_FILTER.retryMs).toISOString());
    expect(r.ranges.due()).toBe(false);
    r.clock.now += HOUR;
    expect(r.ranges.due()).toBe(true);
    await r.ranges.refresh();
    expect(r.ranges.check("192.0.2.1")).toMatchObject({ ok: false, reason: "outside-ranges" });
    expect(r.ranges.check("203.0.113.5")).toEqual({ ok: true });
    expect(r.ranges.status(true, true).error).toBeUndefined();
  });

  it("a malformed file keeps the last good copy", async () => {
    const r = rig({ answers: [LIST, "<html>Not found</html>"] });
    await r.ranges.refresh();
    await r.ranges.refresh();
    expect(r.ranges.check("192.0.2.1")).toEqual({ ok: true });
    expect(r.ranges.status(true, true).error).toContain("not JSON");
  });

  it("a copy older than 7 days refuses every call and says so", async () => {
    const r = rig({ answers: [LIST, new Error("HTTP 500")] });
    await r.ranges.refresh();
    r.clock.now += WEB_IP_FILTER.maxAgeMs - 1;
    expect(r.ranges.check("192.0.2.1")).toEqual({ ok: true });
    r.clock.now += 1;
    await r.ranges.refresh();
    expect(r.ranges.check("192.0.2.1")).toMatchObject({ ok: false, reason: "no-list" });
    const st = r.ranges.status(true, true);
    expect(st.state).toBe("refusing-all");
    expect(st.error).toMatch(/older than 7 days.*HTTP 500.*refused/s);
  });

  it("two refreshes at once make one fetch", async () => {
    const r = rig();
    await Promise.all([r.ranges.refresh(), r.ranges.refresh()]);
    expect(r.calls).toHaveLength(1);
  });
});

describe("the saved copy", () => {
  it("is saved after a fetch and read back by the next start (no fetch needed)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-ranges-")), "web-ip-ranges.json");
    const a = rig({ file });
    await a.ranges.refresh();
    const saved = JSON.parse(readFileSync(file, "utf8")) as { source: string; fetchedAt: string; prefixes: unknown[] };
    expect(saved).toMatchObject({ source: WEB_OPENAI_RANGES_URL, fetchedAt: new Date(T0).toISOString(), creationTime: "2026-12-04T02:21:41.540707" });
    expect(saved.prefixes).toEqual([{ ipv4Prefix: "192.0.2.0/24" }, { ipv4Prefix: "198.51.100.7/32" }, { ipv6Prefix: "2001:db8:1::/48" }]);

    const b = rig({ file, answers: [new Error("offline")] });
    expect(b.ranges.due()).toBe(false);
    expect(b.ranges.check("2001:db8:1::9")).toEqual({ ok: true });
    expect(b.calls).toHaveLength(0);
  });

  it("a damaged copy is not used and the status says so", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-ranges-")), "web-ip-ranges.json");
    writeFileSync(file, "{ nope");
    const r = rig({ file });
    expect(r.ranges.status(true, true)).toMatchObject({ state: "refusing-all", prefixes: 0 });
    expect(r.ranges.status(true, true).error).toContain("saved copy");
  });
});

describe("the real fetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (body: string, init: { status?: number; url?: string; headers?: Record<string, string> } = {}) => {
    const res = new Response(body, { status: init.status ?? 200, headers: init.headers ?? {} });
    Object.defineProperty(res, "url", { value: init.url ?? WEB_OPENAI_RANGES_URL });
    return res;
  };

  it("returns the text of a 200 https answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(LIST)));
    expect(await httpsRangesFetch()(WEB_OPENAI_RANGES_URL)).toBe(LIST);
  });

  it("refuses an HTTP error, a non-https answer and a body over the size limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer("x", { status: 404 })));
    await expect(httpsRangesFetch()(WEB_OPENAI_RANGES_URL)).rejects.toThrow("HTTP 404");
    vi.stubGlobal("fetch", vi.fn(async () => answer(LIST, { url: "http://openai.com/chatgpt-connectors.json" })));
    await expect(httpsRangesFetch()(WEB_OPENAI_RANGES_URL)).rejects.toThrow(/https/);
    vi.stubGlobal("fetch", vi.fn(async () => answer("x".repeat(2000))));
    await expect(httpsRangesFetch(1000, 1000)(WEB_OPENAI_RANGES_URL)).rejects.toThrow(/larger than/);
    vi.stubGlobal("fetch", vi.fn(async () => answer("x", { headers: { "content-length": "5000" } })));
    await expect(httpsRangesFetch(1000, 1000)(WEB_OPENAI_RANGES_URL)).rejects.toThrow(/larger than/);
  });

  it("gives up after the time limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_u: string, init: { signal: AbortSignal }) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))))),
    );
    await expect(httpsRangesFetch(20)(WEB_OPENAI_RANGES_URL)).rejects.toThrow(/no answer within/);
  });
});
