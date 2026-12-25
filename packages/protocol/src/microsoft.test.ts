import { describe, expect, it } from "vitest";
import { RequestSchemas, type Method } from "./api.js";
import { DEVICE_NEVER_METHODS, deviceMayCall } from "./devices.js";
import { MS_BASE_SCOPES, MS_EXTRA_SCOPES, MS_OUTLOOK_SCOPES, MS_SOURCES, MicrosoftRequestSchemas, MsClientIdSchema, MsTenantSchema, shortScope } from "./microsoft.js";

const methods = Object.keys(MicrosoftRequestSchemas) as Method[];

describe("Microsoft 365 RPC schemas (BA12, BA45)", () => {
  it("are part of the request schemas, and no paired device may call them", () => {
    expect(methods.length).toBe(8);
    for (const m of methods) {
      expect(RequestSchemas[m]).toBe(MicrosoftRequestSchemas[m as keyof typeof MicrosoftRequestSchemas]);
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m)).toBe(false);
    }
  });

  it("takes a GUID client id and a tenant id, domain or organizations; nothing else", () => {
    expect(MsClientIdSchema.safeParse("11111111-2222-3333-4444-555555555555").success).toBe(true);
    expect(MsClientIdSchema.safeParse("not-a-guid").success).toBe(false);
    for (const ok of ["organizations", "contoso.onmicrosoft.com", "11111111-2222-3333-4444-555555555555"]) expect(MsTenantSchema.safeParse(ok).success).toBe(true);
    for (const bad of ["a/b", "x?y", "common/../"]) expect(MsTenantSchema.safeParse(bad).success).toBe(false);
  });

  it("every read scope belongs to one source, and none of them is said to work after the sign-in alone (CN02)", () => {
    expect(MS_SOURCES.flatMap((s) => s.scopes).sort()).toEqual([...MS_EXTRA_SCOPES].sort());
    for (const s of MS_SOURCES) expect(s.needs).toBe(s.scopes.length ? "it" : "sign-in");
  });

  it("asks only for the base scopes at first; mail and calendar are extra; sign-in scopes are only those", () => {
    expect(MS_BASE_SCOPES.join(" ")).not.toMatch(/Mail|Calendars/);
    expect([...MS_OUTLOOK_SCOPES]).toEqual(["Mail.Read", "Calendars.Read"]);
    const s = MicrosoftRequestSchemas["microsoft.signIn"];
    expect(s.safeParse({ scopes: ["Mail.Read"] }).success).toBe(true);
    expect(s.safeParse({ scopes: ["Mail.Send"] }).success).toBe(false);
    expect(s.parse({ connect: true })).toEqual({ open: false, connect: true });
    expect(shortScope("https://graph.microsoft.com/Mail.Read")).toBe("Mail.Read");
  });
});
