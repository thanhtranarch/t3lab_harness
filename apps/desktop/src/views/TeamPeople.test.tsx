import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TeamRolesState } from "@t3lab/protocol";
import { roleLock } from "../core/roles";
import { DEMO_ROLES } from "../demo/roles";
import { RoleChipView } from "./RoleChip";
import { TeamPeopleView } from "./TeamPeople";

const noRoles: TeamRolesState = { role: "member", teams: [], why: "no-file", inForce: false };
const chip = (s: TeamRolesState) => renderToStaticMarkup(<RoleChipView state={s} onSignIn={() => {}} />);
const people = (s: TeamRolesState) => renderToStaticMarkup(<TeamPeopleView state={s} onSet={() => {}} />);

describe("role chip, People and locks (RL10)", () => {
  it("chip: role and team; Sign in without an account; nothing without a file", () => {
    expect(chip(DEMO_ROLES)).toContain("Lead · MEP");
    expect(chip(DEMO_ROLES)).not.toContain("Sign in");
    expect(chip({ role: "member", teams: [], why: "signed-out", inForce: true })).toContain("Sign in");
    expect(chip(noRoles)).toBe("");
  });
  it("People: a role menu for the Owner only", () => {
    expect(people(DEMO_ROLES)).toContain("arc.lead@company.com");
    expect(people(DEMO_ROLES)).not.toContain("<select");
    expect(people(DEMO_ROLES)).toContain("Owner only");
    expect(people({ ...DEMO_ROLES, role: "owner" })).toContain("<select");
    expect(people(noRoles)).toBe("");
  });
  it("People: a file that is not used shows the note, once", () => {
    const note = people({ ...noRoles, why: "bad-file", note: "The roles file is not used, so everyone is a Member: owners: Required" });
    expect(note).toContain("The roles file is not used, so everyone is a Member: owners: Required");
    expect(note.match(/not used/g)).toHaveLength(1);
  });
  it("locks only what the role does not allow, and nothing without a file", () => {
    expect(roleLock({ ...DEMO_ROLES, role: "member" }, "publish")).toBe("team.leadOnly");
    expect(roleLock({ ...DEMO_ROLES, role: "viewer" }, "apply")).toBe("team.memberOnly");
    expect(roleLock(DEMO_ROLES, "publish")).toBeUndefined();
    expect(roleLock({ ...noRoles, role: "viewer" }, "apply")).toBeUndefined();
    expect(roleLock(undefined, "apply")).toBeUndefined();
  });
});
