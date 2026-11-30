import { describe, expect, it } from "vitest";
import {
  A2aAgentConfigSchema,
  A2aAuthSchema,
  A2aSendMessageResponseSchema,
  A2aStreamResponseSchema,
  a2aKeyRef,
  a2aNotice,
  acceptsMode,
  agentCardUrl,
  authSchemes,
  defaultAuth,
  isA2aInterrupted,
  isA2aTerminal,
  isReservedA2aHeader,
  parseAgentCard,
  partsText,
  pickInterface,
  summarizeCard,
} from "./a2a.js";

/** The sample card of spec 8.5, cut down. */
const card = (patch: Record<string, unknown> = {}) => ({
  name: "GeoSpatial Route Planner Agent",
  description: "Provides advanced route planning.",
  supportedInterfaces: [
    { url: "https://georoute-agent.example.com/a2a/v1", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
    { url: "https://georoute-agent.example.com/a2a/grpc", protocolBinding: "GRPC", protocolVersion: "1.0" },
  ],
  provider: { organization: "Example Geo Services Inc.", url: "https://www.examplegeoservices.com" },
  version: "1.2.0",
  capabilities: { streaming: true, pushNotifications: true, extendedAgentCard: true },
  securitySchemes: { google: { openIdConnectSecurityScheme: { openIdConnectUrl: "https://accounts.google.com/.well-known/openid-configuration" } } },
  securityRequirements: [{ schemes: { google: { list: ["openid"] } } }],
  defaultInputModes: ["application/json", "text/plain"],
  defaultOutputModes: ["application/json", "image/png"],
  skills: [{ id: "route-optimizer-traffic", name: "Traffic-Aware Route Optimizer", description: "Calculates the optimal driving route.", tags: ["maps", "routing"] }],
  signatures: [{ protected: "eyJ", signature: "QFd" }],
  ...patch,
});

describe("A2A agent card", () => {
  it("finds the card at the well-known place, or takes a .json URL as the card", () => {
    expect(agentCardUrl("https://agent.example.com")).toEqual({ ok: true, url: "https://agent.example.com/.well-known/agent-card.json", host: "agent.example.com", where: "cloud" });
    expect(agentCardUrl("http://192.168.1.20:9999/some/path")).toMatchObject({ ok: true, url: "http://192.168.1.20:9999/.well-known/agent-card.json", where: "lan" });
    expect(agentCardUrl("http://localhost:8000/cards/a.json")).toMatchObject({ ok: true, url: "http://localhost:8000/cards/a.json", where: "this-pc" });
    expect(agentCardUrl("")).toMatchObject({ ok: false });
    expect(agentCardUrl("ftp://x")).toMatchObject({ ok: false, error: expect.stringMatching(/http/) });
    expect(agentCardUrl("https://user:pw@x.com")).toMatchObject({ ok: false, error: expect.stringMatching(/key field/) });
  });

  it("parses the spec's sample card and summarises it", () => {
    const r = parseAgentCard(card());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = summarizeCard(r.card);
    expect(s).toMatchObject({ name: "GeoSpatial Route Planner Agent", version: "1.2.0", provider: "Example Geo Services Inc.", streaming: true, pushNotifications: true, authRequired: true, signed: true, inputModes: ["application/json", "text/plain"] });
    expect(s.skills).toEqual([{ id: "route-optimizer-traffic", name: "Traffic-Aware Route Optimizer", description: "Calculates the optimal driving route.", tags: ["maps", "routing"] }]);
    expect(s.authSchemes).toEqual([{ name: "google", kind: "openIdConnect", usable: false }]);
    expect(pickInterface(r.card)).toMatchObject({ ok: true, value: { url: "https://georoute-agent.example.com/a2a/v1", protocolBinding: "JSONRPC" } });
  });

  it("refuses old 0.3 cards, cards without a JSONRPC 1.x interface, and cards missing required fields", () => {
    expect(parseAgentCard({ name: "Old", url: "https://x/a2a", protocolVersion: "0.3.0", skills: [] })).toMatchObject({ ok: false, error: expect.stringMatching(/older A2A 0\.3\.0/) });
    const grpc = parseAgentCard(card({ supportedInterfaces: [{ url: "x:443", protocolBinding: "GRPC", protocolVersion: "1.0" }, { url: "https://x/v0", protocolBinding: "JSONRPC", protocolVersion: "0.3" }] }));
    expect(grpc.ok && pickInterface(grpc.card)).toMatchObject({ ok: false, error: expect.stringMatching(/offers GRPC 1\.0, JSONRPC 0\.3/) });
    expect(parseAgentCard({ ...card(), supportedInterfaces: [] })).toMatchObject({ ok: false });
    const { skills: _s, ...noSkills } = card();
    expect(parseAgentCard(noSkills)).toMatchObject({ ok: false, error: expect.stringMatching(/skills/) });
    const bad = parseAgentCard(card({ supportedInterfaces: [{ url: "ws://x/rpc", protocolBinding: "jsonrpc", protocolVersion: "1.0" }] }));
    expect(bad.ok && pickInterface(bad.card)).toMatchObject({ ok: false, error: expect.stringMatching(/http/) });
  });

  it("reads security schemes: bearer and header API keys are usable, the rest are not", () => {
    const schemes = authSchemes({
      securitySchemes: {
        b: { httpAuthSecurityScheme: { scheme: "Bearer", bearerFormat: "JWT" } },
        basic: { httpAuthSecurityScheme: { scheme: "Basic" } },
        k: { apiKeySecurityScheme: { location: "header", name: "X-API-Key", description: "Office key" } },
        q: { apiKeySecurityScheme: { location: "query", name: "key" } },
        o: { oauth2SecurityScheme: { flows: {} } },
        m: { mtlsSecurityScheme: {} },
      },
    });
    expect(schemes.map((s) => [s.name, s.kind, s.usable])).toEqual([["b", "bearer", true], ["basic", "basic", false], ["k", "apiKey", true], ["q", "apiKey", false], ["o", "oauth2", false], ["m", "mtls", false]]);
    expect(schemes[2]).toMatchObject({ header: "X-API-Key", description: "Office key" });
    expect(defaultAuth(schemes)).toEqual({ kind: "bearer" });
    expect(defaultAuth(schemes.slice(1))).toEqual({ kind: "apiKey", header: "X-API-Key" });
    expect(defaultAuth([])).toEqual({ kind: "none" });
  });
});

describe("A2A messages and tasks", () => {
  it("a stream event and a SendMessage result hold exactly one member", () => {
    const task = { id: "t", contextId: "c", status: { state: "TASK_STATE_WORKING" } };
    expect(A2aStreamResponseSchema.safeParse({ task }).success).toBe(true);
    expect(A2aStreamResponseSchema.safeParse({ statusUpdate: { taskId: "t", contextId: "c", status: { state: "TASK_STATE_COMPLETED" } } }).success).toBe(true);
    expect(A2aStreamResponseSchema.safeParse({ artifactUpdate: { taskId: "t", contextId: "c", artifact: { artifactId: "a", parts: [{ text: "x" }] }, append: true } }).success).toBe(true);
    expect(A2aStreamResponseSchema.safeParse({}).success).toBe(false);
    expect(A2aStreamResponseSchema.safeParse({ task, message: { messageId: "m", role: "ROLE_AGENT", parts: [] } }).success).toBe(false);
    expect(A2aSendMessageResponseSchema.safeParse({ message: { messageId: "m", role: "ROLE_AGENT", parts: [{ text: "hi" }] } }).success).toBe(true);
    // The 0.3 "kind" discriminator is not 1.0: a bare result is not a SendMessage result.
    expect(A2aSendMessageResponseSchema.safeParse({ kind: "task", ...task }).success).toBe(false);
    // A Part holds exactly one of text, raw, url, data (4.1.6).
    expect(A2aSendMessageResponseSchema.safeParse({ message: { messageId: "m", role: "ROLE_AGENT", parts: [{ text: "a", url: "b" }] } }).success).toBe(false);
  });

  it("states: terminal and interrupted", () => {
    expect(["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"].every(isA2aTerminal)).toBe(true);
    expect(isA2aTerminal("TASK_STATE_WORKING")).toBe(false);
    expect(isA2aInterrupted("TASK_STATE_INPUT_REQUIRED") && isA2aInterrupted("TASK_STATE_AUTH_REQUIRED")).toBe(true);
    expect(isA2aInterrupted("TASK_STATE_COMPLETED")).toBe(false);
  });

  it("turns parts into chat text", () => {
    expect(partsText([{ text: "Hello " }, { text: "world" }])).toBe("Hello world");
    expect(partsText([{ data: { a: 1 }, mediaType: "application/json" }])).toContain('"a": 1');
    expect(partsText([{ url: "https://x/f.pdf", filename: "f.pdf", mediaType: "application/pdf" }])).toBe("[File f.pdf (application/pdf): https://x/f.pdf]");
    expect(partsText([{ raw: "AAAA", filename: "i.png" }])).toBe("[File i.png: 3 bytes, not shown]");
  });

  it("media types the agent accepts", () => {
    expect(acceptsMode(["image/*"], "image/png")).toBe(true);
    expect(acceptsMode(["*/*"], "image/png")).toBe(true);
    expect(acceptsMode(["text/plain"], "image/png")).toBe(false);
  });
});

describe("A2A agent config", () => {
  const cfg = {
    id: "a2a-checker-1a2b", name: "Checker", type: "a2a", cardUrl: "http://192.168.1.5:9000/.well-known/agent-card.json",
    endpoint: { url: "http://192.168.1.5:9000/rpc", protocolVersion: "1.0" },
    card: { name: "C", description: "", version: "1", streaming: false, pushNotifications: false, skills: [], inputModes: [], outputModes: [], authSchemes: [], authRequired: false, requiredExtensions: [], signed: false },
  };

  it("defaults: off, no key, 10 minutes", () => {
    expect(A2aAgentConfigSchema.parse(cfg)).toMatchObject({ enabled: false, auth: { kind: "none" }, timeoutMs: 600_000 });
    expect(A2aAgentConfigSchema.safeParse({ ...cfg, id: "native" }).success).toBe(false);
    expect(A2aAgentConfigSchema.safeParse({ ...cfg, auth: { kind: "apiKey", header: "Bad Header" } }).success).toBe(false);
  });

  it("an API key header cannot be a header the client sets itself", () => {
    for (const header of ["Content-Type", "accept", "A2A-Version", "a2a-extensions", "Host"]) {
      expect(isReservedA2aHeader(header)).toBe(true);
      expect(A2aAuthSchema.safeParse({ kind: "apiKey", header }).success).toBe(false);
    }
    expect(isReservedA2aHeader("X-API-Key")).toBe(false);
    expect(A2aAuthSchema.parse({ kind: "apiKey", header: "X-API-Key" })).toEqual({ kind: "apiKey", header: "X-API-Key" });
    expect(A2aAuthSchema.safeParse({ kind: "apiKey", header: "Authorization" }).success).toBe(true);
  });

  it("the key name and the notice", () => {
    expect(a2aKeyRef("a2a-checker-1a2b")).toBe("T3_A2A_KEY_CHECKER_1A2B");
    const lan = a2aNotice(A2aAgentConfigSchema.parse(cfg));
    expect(lan).toMatch(/192\.168\.1\.5:9000, a computer on your office network/);
    expect(lan).toMatch(/unencrypted/);
    const cloud = a2aNotice({ name: "C", endpoint: { url: "https://agent.example.com/rpc", protocolVersion: "1.0" } });
    expect(cloud).toMatch(/cloud destination/);
    expect(cloud).not.toMatch(/unencrypted/);
  });
});
