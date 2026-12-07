import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SELF_TEST_HEADER, SELF_TEST_PATH, checkPublicUrl, connectorUrl, funnelStartArgs, funnelStopArgs, parseFunnelStatus, selfTest, showCommand,
  type SelfTestFetch,
} from "../src/web/address.js";

const answer = (status: number, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
});

describe("Funnel commands", () => {
  it("builds the start and stop commands", () => {
    expect(showCommand(funnelStartArgs(47383))).toBe("tailscale funnel --bg http://127.0.0.1:47383");
    expect(showCommand(funnelStopArgs())).toBe("tailscale funnel --https=443 off");
  });

  it("reads the Funnel status", () => {
    const on = JSON.stringify({
      TCP: { "443": { HTTPS: true } },
      Web: { "pc.tailnet.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:47383" } } } },
      AllowFunnel: { "pc.tailnet.ts.net:443": true },
    });
    expect(parseFunnelStatus(on)).toEqual({ running: true, publicUrl: "https://pc.tailnet.ts.net" });
    expect(parseFunnelStatus(on, 47383)).toEqual({ running: true, publicUrl: "https://pc.tailnet.ts.net" });
    expect(parseFunnelStatus(on, 47381)).toEqual({ running: false });
    // `tailscale serve` only (the phone route): no Funnel.
    expect(parseFunnelStatus(JSON.stringify({ Web: { "pc.tailnet.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:47382" } } } } }))).toEqual({ running: false });
    expect(parseFunnelStatus("{}")).toEqual({ running: false });
    expect(parseFunnelStatus("")).toEqual({ running: false });
    expect(parseFunnelStatus("not json")).toEqual({ running: false });
  });
});

describe("checkPublicUrl", () => {
  it("accepts a ts.net name and an address with /mcp", () => {
    expect(checkPublicUrl("https://pc.tailnet.ts.net")).toEqual({ ok: true, publicUrl: "https://pc.tailnet.ts.net" });
    expect(checkPublicUrl("  https://PC.tailnet.ts.net/  ")).toEqual({ ok: true, publicUrl: "https://pc.tailnet.ts.net" });
    expect(checkPublicUrl("https://harness.example.com:443/mcp")).toEqual({ ok: true, publicUrl: "https://harness.example.com" });
  });

  it("refuses http://", () => {
    const r = checkPublicUrl("http://pc.tailnet.ts.net");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/https:\/\//);
  });

  it("refuses port 8443 with a clear text", () => {
    const r = checkPublicUrl("https://pc.tailnet.ts.net:8443");
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/Port 8443 is refused.*only port 443/) });
  });

  it("refuses other paths, queries, user names and not-a-URL", () => {
    for (const bad of ["https://a.example.com/other", "https://a.example.com/mcp/x", "https://a.example.com/?x=1", "https://u:p@a.example.com", "pc.tailnet.ts.net", ""]) {
      expect(checkPublicUrl(bad).ok, bad).toBe(false);
    }
  });

  it("refuses loopback, private and local hosts", () => {
    for (const bad of [
      "https://localhost", "https://app.localhost", "https://127.0.0.1", "https://10.1.2.3", "https://172.20.0.1", "https://192.168.1.20",
      "https://169.254.1.1", "https://100.101.102.103", "https://[::1]", "https://[fd00::1]", "https://[fe80::1]", "https://[::ffff:127.0.0.1]",
      "https://intranet", "https://pc.local",
    ]) {
      expect(checkPublicUrl(bad).ok, bad).toBe(false);
    }
    expect(checkPublicUrl("https://8.8.8.8").ok).toBe(true);
  });

  it("builds the connector URL", () => {
    expect(connectorUrl("https://pc.tailnet.ts.net/")).toBe("https://pc.tailnet.ts.net/mcp");
    expect(connectorUrl("https://pc.tailnet.ts.net/mcp")).toBe("https://pc.tailnet.ts.net/mcp");
    expect(() => connectorUrl("http://pc.tailnet.ts.net")).toThrow(/https/);
  });
});

describe("selfTest", () => {
  afterEach(() => vi.useRealTimers());

  it("is ready when the answer carries the same value", async () => {
    const fetch = vi.fn<SelfTestFetch>(async (_url, init) => answer(200, { [SELF_TEST_HEADER]: init.headers[SELF_TEST_HEADER]! }));
    const r = await selfTest("https://pc.tailnet.ts.net", fetch, "n-123");
    expect(r.result).toBe("ready");
    expect(fetch.mock.calls[0]![0]).toBe(`https://pc.tailnet.ts.net${SELF_TEST_PATH}`);
    expect(fetch.mock.calls[0]![1].redirect).toBe("manual");
  });

  it("fails on a wrong nonce", async () => {
    const r = await selfTest("https://pc.tailnet.ts.net", async () => answer(200, { [SELF_TEST_HEADER]: "other" }), "n-123");
    expect(r.result).toBe("wrong-address");
    const none = await selfTest("https://pc.tailnet.ts.net", async () => answer(200), "n-123");
    expect(none.result).toBe("wrong-address");
  });

  it("fails on a timeout after 10 s", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetch: SelfTestFetch = (_url, init) =>
      new Promise(() => {
        init.signal.addEventListener("abort", () => (aborted = true));
      });
    const p = selfTest("https://pc.tailnet.ts.net", fetch, "n-123");
    await vi.advanceTimersByTimeAsync(9_999);
    let done = false;
    void p.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(r).toMatchObject({ result: "unreachable", detail: expect.stringMatching(/10 s/) });
    expect(aborted).toBe(true);
  });

  it("is unreachable on a network error and on an error status with the right value", async () => {
    const err = await selfTest("https://pc.tailnet.ts.net", async () => { throw new Error("getaddrinfo ENOTFOUND"); }, "n-123");
    expect(err).toMatchObject({ result: "unreachable", detail: "getaddrinfo ENOTFOUND" });
    const bad = await selfTest("https://pc.tailnet.ts.net", async () => answer(502, { [SELF_TEST_HEADER]: "n-123" }), "n-123");
    expect(bad).toMatchObject({ result: "unreachable", detail: "HTTP 502" });
  });

  it("does not fetch an address that is not allowed", async () => {
    const fetch = vi.fn<SelfTestFetch>();
    const r = await selfTest("http://pc.tailnet.ts.net", fetch, "n-123");
    expect(r.result).toBe("wrong-address");
    expect(fetch).not.toHaveBeenCalled();
  });
});
