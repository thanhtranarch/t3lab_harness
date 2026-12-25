/** Sample team roles for the demo (RL10), written here like today.ts: you are the MEP Lead of the sample team. */
import type { AuditListRow, TeamRolesState } from "@t3lab/protocol";
import type { DemoFixture } from "./socket";

export const DEMO_ROLES: TeamRolesState = {
  role: "lead",
  teams: ["mep"],
  why: "lead",
  inForce: true,
  account: { objectId: "demo", username: "you@company.com" },
  people: [
    { who: "bim@company.com", role: "owner", teams: [] },
    { who: "arc.lead@company.com", role: "lead", teams: ["arc"] },
    { who: "you@company.com", role: "lead", teams: ["mep"] },
    { who: "pm@company.com", role: "viewer", teams: [] },
  ],
};

/** Sample "who did what" rows for Settings → Activity (RL11); the times follow the day the demo is opened. */
function demoActivity(now: number): AuditListRow[] {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const you: AuditListRow["who"] = { kind: "user", id: "user", label: "you@company.com" };
  const chat = { conversationId: "demo", chatTitle: "Door schedule", projectName: "Riverside Residences" };
  return [
    { ts: ago(95), ...chat, who: { kind: "agent", id: "native", label: "T3Lab agent" }, action: "tool_call", tool: "revit__set_parameter", risk: "write", target: "12 doors", result: "ok", role: "agent" },
    { ts: ago(94), ...chat, who: you, action: "approval_allowed", tool: "revit__set_parameter", risk: "write", result: "ok", role: "lead" },
    { ts: ago(90), ...chat, who: you, action: "changeset_applied", target: "12 doors", result: "ok", role: "lead" },
    { ts: ago(42), conversationId: "", who: { kind: "agent", id: "grant", label: "ChatGPT" }, action: "web_call", tool: "issues_create", risk: "write", result: "denied", detail: "denied", role: "agent" },
    { ts: ago(20), conversationId: "", who: { kind: "device", id: "phone", label: "Phone" }, action: "device_action", result: "ok", detail: "approval answered", role: "lead" },
  ];
}

export const withRolesDemo = (fx: DemoFixture, now = Date.now()): DemoFixture => ({
  ...fx,
  calls: { ...fx.calls, "team.roles": [{ params: {}, result: DEMO_ROLES }], "audit.list": [{ params: {}, result: { rows: demoActivity(now), truncated: false } }] },
});
