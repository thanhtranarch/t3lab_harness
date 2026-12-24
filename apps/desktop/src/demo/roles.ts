/** Sample team roles for the demo (RL10), written here like today.ts: you are the MEP Lead of the sample team. */
import type { TeamRolesState } from "@t3lab/protocol";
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

export const withRolesDemo = (fx: DemoFixture): DemoFixture => ({ ...fx, calls: { ...fx.calls, "team.roles": [{ params: {}, result: DEMO_ROLES }] } });
