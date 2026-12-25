/** RL11: web chat and remote agent trails in the one Activity list, with person and role. */
import type { A2aAuditEntry, AuditListRow, TeamRolesState, WebAuditEntry } from "@t3lab/protocol";
import { auditCsv } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { auditRows, type AuditDeps } from "../src/api/auditRpc.js";
import { withRole } from "../src/api/auditSources.js";

const ts = (h: number) => `2026-12-07T0${h}:00:00.000Z`;
const web = (id: number, kind: WebAuditEntry["kind"], extra: Partial<WebAuditEntry> = {}): WebAuditEntry => ({ id, ts: ts(id), kind, outcome: "ok", address: "1.2.3.4", grantId: "g1", grantName: "ChatGPT", ...extra });
const a2a = (id: number, method: string, outcome: string): A2aAuditEntry => ({ id, ts: ts(id), method, outcome, address: "10.0.0.2", keyId: "k1", keyName: "Office bot", agentId: "checker" });

const team: TeamRolesState = { role: "lead", teams: ["mep"], why: "lead", inForce: true, account: { objectId: "o1", username: "lan@company.com" } };

const deps = (over: Partial<AuditDeps> = {}): AuditDeps => ({
  store: { eventsBetween: () => [], getConversation: () => undefined, getProject: () => undefined } as unknown as AuditDeps["store"],
  web: { audit: () => [web(1, "tools/call", { tool: "files__write", risk: "write", outcome: "denied" }), web(2, "tools/call", { tool: "files__read", risk: "read" }), web(3, "tools/list"), web(4, "revoked")] },
  a2a: { auditTrail: () => [a2a(5, "SendMessage", "completed"), a2a(6, "GetTask", "completed"), a2a(7, "refused", "http 401")] },
  team: () => team,
  ...over,
});
const q = { since: "2026-12-07T00:00:00Z", until: "2026-12-08T00:00:00Z" };

describe("activity from web chats and remote agents", () => {
  it("lists calls and access changes, oldest first; polling and reads only when asked", () => {
    const { rows } = auditRows(deps(), q);
    expect(rows.map((r) => [r.action, r.who.label, r.result, r.role])).toEqual([
      ["web_call", "ChatGPT", "denied", "agent"],
      ["web_access", "ChatGPT", "ok", "agent"],
      ["a2a_call", "Office bot", "ok", "agent"],
      ["a2a_call", "Office bot", "denied", "agent"],
    ]);
    expect(auditRows(deps(), { ...q, includeReads: true }).rows).toHaveLength(6);
    expect(auditCsv(rows).split("\r\n")[1]).toMatch(/,agent$/);
  });

  it("leaves them out for one project and outside the range", () => {
    expect(auditRows(deps(), { ...q, projectId: "p1" }).rows).toEqual([]);
    expect(auditRows(deps(), { since: ts(5), until: ts(5) }).rows).toHaveLength(1);
  });

  it("gives a user's and a phone's row this PC's person and role, only with a roles file", () => {
    const user: AuditListRow = { ts: ts(1), conversationId: "", who: { kind: "user", id: "user", label: "You" }, action: "profile_changed", result: "ok" };
    const phone: AuditListRow = { ...user, who: { kind: "device", id: "d1", label: "Phone" }, action: "device_action" };
    expect(withRole(user, team)).toMatchObject({ who: { label: "lan@company.com" }, role: "lead" });
    expect(withRole(phone, team)).toMatchObject({ who: { label: "Phone" }, role: "lead" });
    expect(withRole(user, { ...team, inForce: false }).role).toBeUndefined();
    expect(withRole(user, undefined)).toBe(user);
  });
});
