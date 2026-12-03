import { describe, expect, it } from "vitest";
import { parseAgentCard, pickInterface, summarizeCard } from "./a2a.js";
import { A2aPublishSettingsSchema, parsePublishPath, publishMode, publishedAgentCard, rateLimitWait, remoteCallVerdict } from "./a2aPublish.js";
import type { PermissionVerdict } from "./permissions.js";

const allow: PermissionVerdict = { decision: "allow", source: "rule", reason: "Rule: Allow files__write everywhere." };

describe("A2A publish helpers", () => {
  it("is off by default", () => {
    expect(A2aPublishSettingsSchema.parse({})).toEqual({ enabled: false, agents: [] });
  });

  it("parses the routes of published agents", () => {
    expect(parsePublishPath("/a2a/spec-reader/rpc")).toEqual({ kind: "rpc", id: "spec-reader" });
    expect(parsePublishPath("/a2a/spec-reader/.well-known/agent-card.json")).toEqual({ kind: "card", id: "spec-reader" });
    expect(parsePublishPath("/.well-known/agent-card.json")).toEqual({ kind: "card" });
    for (const p of ["/a2a/", "/a2a/x", "/a2a/X/rpc", "/a2a/../rpc", "/a2a/x/rpc/more", "/api/pair"]) expect(parsePublishPath(p), p).toBeUndefined();
  });

  it("builds a card the A2A client accepts: JSONRPC 1.0, streaming, a usable bearer scheme", () => {
    const raw = publishedAgentCard({ id: "spec-reader", name: "Spec Reader", description: "", mode: "ask" }, "http://192.168.1.20:47382", "0.1.0");
    const parsed = parseAgentCard(JSON.parse(JSON.stringify(raw)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(pickInterface(parsed.card)).toEqual({ ok: true, value: { url: "http://192.168.1.20:47382/a2a/spec-reader/rpc", protocolBinding: "JSONRPC", protocolVersion: "1.0" } });
    const s = summarizeCard(parsed.card);
    expect(s).toMatchObject({ streaming: true, authRequired: true, requiredExtensions: [] });
    expect(s.authSchemes).toEqual([expect.objectContaining({ kind: "bearer", usable: true })]);
    expect(raw.description).toMatch(/wait for approval/);
  });

  it("caps the mode by the user's default and the IT policy, never looser than Ask", () => {
    expect(publishMode("ask", "auto-approve")).toBe("ask");
    expect(publishMode("ask", "read-only")).toBe("read-only");
    expect(publishMode("ask", "ask", { maxMode: "read-only" })).toBe("read-only");
    expect(publishMode("read-only", "auto-approve")).toBe("read-only");
  });

  it("remote calls: reads as decided, Hub tools never, everything else asks (Ask) or is denied (Read-only)", () => {
    const read: PermissionVerdict = { decision: "allow", source: "default", reason: "Reads run without asking." };
    expect(remoteCallVerdict(read, { risk: "read" }, "read-only")).toBe(read);
    expect(remoteCallVerdict({ ...read, decision: "deny" }, { risk: "read" }, "ask").decision).toBe("deny");
    expect(remoteCallVerdict(allow, { risk: "write" }, "ask")).toMatchObject({ decision: "ask", reason: expect.stringMatching(/approval at the PC/) });
    expect(remoteCallVerdict(allow, { risk: "write" }, "read-only").decision).toBe("deny");
    expect(remoteCallVerdict({ ...allow, decision: "deny" }, { risk: "write" }, "ask").decision).toBe("deny");
    expect(remoteCallVerdict(allow, { risk: "execute", selfApproval: true }, "ask")).toMatchObject({ decision: "deny", reason: expect.stringMatching(/Hub tools/) });
    expect(remoteCallVerdict(allow, { risk: "destructive" }, "ask").decision).toBe("ask");
  });

  it("rate limit: at most N calls in any 60 seconds", () => {
    expect(rateLimitWait([], 1000, 2)).toBe(0);
    expect(rateLimitWait([1000], 2000, 2)).toBe(0);
    expect(rateLimitWait([1000, 2000], 3000, 2)).toBe(58_000);
    expect(rateLimitWait([1000, 2000], 61_001, 2)).toBe(0);
  });
});
