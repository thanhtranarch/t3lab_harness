import { describe, expect, it } from "vitest";
import { RequestSchemas, type Method } from "./api.js";
import { AssistantRequestSchemas } from "./assistant.js";
import { DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, deviceMayCall } from "./devices.js";

const methods = Object.keys(AssistantRequestSchemas) as Method[];

describe("assistant RPC schemas (BA07)", () => {
  it("are part of the request schemas, and no paired device may call them", () => {
    expect(methods).toEqual(expect.arrayContaining(["assistant.cards", "assistant.card", "assistant.setState", "assistant.correct", "assistant.order", "assistant.scan", "assistant.outlook.folders", "assistant.outlook.get", "assistant.outlook.set", "assistant.zones.save", "assistant.settings.set"]));
    for (const m of methods) expect(RequestSchemas[m]).toBe(AssistantRequestSchemas[m as keyof typeof AssistantRequestSchemas]);
    // The phone's own methods (assistant.phone.*, assistant.push.*) are scoped; every other one is the PC's only.
    const phone = (x: string) => x.startsWith("assistant.phone.") || x.startsWith("assistant.push.");
    expect(deviceMayCall(["read"], "assistant.phone.today")).toBe(true);
    expect(deviceMayCall(["read"], "assistant.phone.act")).toBe(false);
    expect(deviceMayCall(["approve"], "assistant.phone.act")).toBe(true);
    expect(deviceMayCall(["send"], "assistant.phone.add")).toBe(true);
    for (const m of methods.filter(phone)) expect(DEVICE_NEVER_METHODS).not.toContain(m);
    for (const m of methods.filter((x) => !phone(x))) {
      for (const scope of ["read", "approve", "send"] as const) expect(DEVICE_SCOPE_METHODS[scope]).not.toContain(m);
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m)).toBe(false);
    }
  });

  it("assistant.cards takes a project or null (Unsorted cards of no project)", () => {
    const s = AssistantRequestSchemas["assistant.cards"];
    expect(s.safeParse({ projectId: "p1" }).success).toBe(true);
    expect(s.safeParse({ projectId: null, closed: true }).success).toBe(true);
    expect(s.safeParse({}).success).toBe(false);
  });

  it("assistant.setState: an action (dismiss with a known reason) or read", () => {
    const s = AssistantRequestSchemas["assistant.setState"];
    expect(s.safeParse({ id: "c1", action: "accept" }).success).toBe(true);
    expect(s.safeParse({ id: "c1", action: "dismiss", reason: "duplicate" }).success).toBe(true);
    expect(s.safeParse({ id: "c1", action: "dismiss", reason: "because" }).success).toBe(false);
    expect(s.safeParse({ id: "c1", action: "delete" }).success).toBe(false);
    expect(s.safeParse({ id: "c1", read: true }).success).toBe(true);
    expect(s.safeParse({ id: "c1" }).success).toBe(false);
  });

  it("assistant.correct needs a zone or a discipline; an alias is 2 to 60 characters", () => {
    const s = AssistantRequestSchemas["assistant.correct"];
    expect(s.safeParse({ id: "c1", zoneId: "t-l12" }).success).toBe(true);
    expect(s.safeParse({ id: "c1", discipline: null }).success).toBe(true);
    expect(s.safeParse({ id: "c1", zoneId: "t-l12", alias: "khu spa" }).success).toBe(true);
    expect(s.safeParse({ id: "c1", alias: "khu spa" }).success).toBe(false);
    expect(s.safeParse({ id: "c1", zoneId: "t-l12", alias: "x" }).success).toBe(false);
    expect(s.safeParse({ id: "c1", zoneId: "t-l12", alias: "x".repeat(61) }).success).toBe(false);
  });

  it("assistant.order: pinned and a manual place (null drops it)", () => {
    const s = AssistantRequestSchemas["assistant.order"];
    expect(s.safeParse({ id: "c1", pinned: true }).success).toBe(true);
    expect(s.safeParse({ id: "c1", manualOrder: null }).success).toBe(true);
    expect(s.safeParse({ id: "c1", manualOrder: -1 }).success).toBe(false);
    expect(s.safeParse({ id: "c1", manualOrder: 1.5 }).success).toBe(false);
  });
});
