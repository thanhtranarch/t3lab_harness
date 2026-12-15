import { describe, expect, it } from "vitest";
import {
  capMode, DEFAULT_PERMISSION_MODE, isUserPermissionMode, parsePermissionMode, parsePolicyMode, PermissionModeSchema,
  policyLocksMode, policyMaxMode, PolicyModeSchema, USER_PERMISSION_MODES,
} from "./permissions.js";

describe("permission modes: Auto and Accept edits", () => {
  it("offers two modes to the user, Accept edits first; Auto is the default", () => {
    expect(USER_PERMISSION_MODES).toEqual(["accept-edits", "auto"]);
    expect(DEFAULT_PERMISSION_MODE).toBe("auto");
    expect(isUserPermissionMode("auto")).toBe(true);
    expect(isUserPermissionMode("ask")).toBe(false);
  });

  it("migrates a user's saved ids: Auto-approve to Auto, Ask and Read-only to Accept edits", () => {
    expect(["auto-approve", "auto-writes", "auto"].map(parsePermissionMode)).toEqual(["auto", "auto", "auto"]);
    expect(["ask", "read-only", "accept-edits"].map(parsePermissionMode)).toEqual(["accept-edits", "accept-edits", "accept-edits"]);
    expect(parsePermissionMode("full")).toBeUndefined();
    expect(PermissionModeSchema.parse("ask")).toBe("accept-edits");
    expect(PermissionModeSchema.safeParse("nope").success).toBe(false);
  });

  it("never loosens a policy: its ask and read-only stay strict levels; the old Auto-approve ids are Auto", () => {
    expect(["read-only", "ask", "accept-edits", "auto", "auto-approve", "auto-writes"].map(parsePolicyMode)).toEqual(["read-only", "ask", "accept-edits", "auto", "auto", "auto"]);
    expect(PolicyModeSchema.parse("ask")).toBe("ask");
    expect(parsePolicyMode("sometimes")).toBeUndefined();
  });

  it("caps by rank read-only < ask < accept-edits < auto; autoApprove off caps at Accept edits", () => {
    expect(policyMaxMode({})).toBe("auto");
    expect(policyMaxMode({ autoApprove: "off" })).toBe("accept-edits");
    expect(policyMaxMode({ autoApprove: "off", maxMode: "ask" })).toBe("ask");
    expect(policyMaxMode({ autoApprove: "on", maxMode: "accept-edits" })).toBe("accept-edits");
    expect(capMode("auto", { maxMode: "read-only" })).toBe("read-only");
    expect(capMode("accept-edits", { maxMode: "auto" })).toBe("accept-edits");
  });

  it("locks the chip only when the policy holds chats below Accept edits", () => {
    expect(policyLocksMode({})).toBe(false);
    expect(policyLocksMode({ autoApprove: "off" })).toBe(false);
    expect(policyLocksMode({ maxMode: "accept-edits" })).toBe(false);
    expect(policyLocksMode({ maxMode: "ask" })).toBe(true);
    expect(policyLocksMode({ maxMode: "read-only" })).toBe(true);
  });
});
