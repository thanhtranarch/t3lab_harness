import { describe, expect, it } from "vitest";
import { ROLE_MATRIX, capByRole, fromLead, narrowByProject, parseRolesFile, resolveRole, rolePeople, roleAllows, roleRefusal, withPerson, type PersonRole, type RoleAction, type RolesFile } from "./roles.js";
import { TeamEnvelopeSchema } from "./team.js";

const FILE = {
  version: 1,
  owners: ["Owner@Company.com"],
  teams: { mep: { leads: ["lead.mep@company.com"], groups: ["11111111-1111-1111-1111-111111111111"] }, arc: { leads: ["lead.arc@company.com", "oid-arc"] } },
  viewers: ["pm@company.com"],
  default: "member",
  tests: [{ who: "lead.mep@company.com", team: "mep", is: "lead" }, { who: "someone@company.com", is: "member" }],
};
const parse = (v: unknown) => parseRolesFile(JSON.stringify(v));
const roles = (parse(FILE) as { roles: RolesFile }).roles;
const who = (username: string, objectId = "x") => ({ username, objectId });

describe("roles.json (RL03)", () => {
  it("finds a person by username in any case or by object id", () => {
    expect(resolveRole(roles, who("OWNER@company.com"))).toEqual({ role: "owner", teams: [], why: "owner" });
    expect(resolveRole(roles, who("lead.mep@company.com"))).toEqual({ role: "lead", teams: ["mep"], why: "lead" });
    expect(resolveRole(roles, { objectId: "OID-ARC" })).toEqual({ role: "lead", teams: ["arc"], why: "lead" });
    expect(resolveRole(roles, who("pm@company.com")).role).toBe("viewer");
    expect(resolveRole(roles, who("new@company.com"))).toEqual({ role: "member", teams: [], why: "default" });
    expect(resolveRole(roles, undefined)).toEqual({ role: "member", teams: [], why: "signed-out" });
  });
  it("does not use a file with an unknown field, another version, bad JSON or a failed test", () => {
    expect(parse({ ...FILE, admins: [] })).toMatchObject({ error: expect.stringContaining("admins") });
    expect(parse({ ...FILE, version: 2 })).toMatchObject({ error: expect.stringContaining("version") });
    expect(parseRolesFile("{ half")).toMatchObject({ error: expect.stringContaining("not valid JSON") });
    expect(parse({ ...FILE, tests: [{ who: "pm@company.com", is: "lead" }] })).toMatchObject({ error: expect.stringContaining("pm@company.com is viewer, not lead") });
    expect(parse({ ...FILE, tests: [{ who: "lead.mep@company.com", team: "arc", is: "lead" }] })).toMatchObject({ error: expect.stringContaining("not lead (arc)") });
    expect(parseRolesFile(`\uFEFF${JSON.stringify({ version: 1 })}`)).toHaveProperty("roles");
  });
});

describe("the Owner's team-wide off list (FT12)", () => {
  it("is kept when a person changes, an unknown id is no error, and a file without it is written back without it", () => {
    const features = { disable: ["schedules", "not-yet-known"] };
    const file = (parse({ ...FILE, features }) as { roles: RolesFile }).roles;
    expect(withPerson(file, { who: "new@company.com", role: "viewer" })).toMatchObject({ roles: { features } });
    expect("features" in roles).toBe(false);
    expect(parse({ ...FILE, features: { enable: [] } })).toHaveProperty("error");
  });
});

describe("the matrix (AJ.5)", () => {
  const rows: [RoleAction, PersonRole[], string][] = [
    ["read", ["owner", "lead", "member", "viewer"], ""],
    ["propose", ["owner", "lead", "member"], "Member only"],
    ["apply", ["owner", "lead", "member"], "Member only"],
    ["approveOthers", ["owner", "lead"], "Lead only"],
    ["installAddin", ["owner", "lead", "member"], "Member only"],
    ["addListedConnector", ["owner", "lead", "member"], "Member only"],
    ["addOtherConnector", ["owner", "lead"], "Lead only"],
    ["editOwnSkills", ["owner", "lead", "member"], "Member only"],
    ["offerToTeam", ["owner", "lead", "member"], "Member only"],
    ["publish", ["owner", "lead"], "Lead only"],
    ["readOwnMail", ["owner", "lead", "member", "viewer"], ""],
    ["approveFromPhone", ["owner", "lead", "member"], "Member only"],
    ["postToTeams", ["owner", "lead", "member"], "Member only"],
    ["editRoles", ["owner"], "Owner only"],
    ["editProjectPeople", ["owner", "lead"], "Lead only"],
    ["workCards", ["owner", "lead", "member"], "Member only"],
    ["assignCards", ["owner", "lead"], "Lead only"],
    ["changeSources", ["owner", "lead"], "Lead only"],
  ];
  it("covers every action", () => expect(rows.map((r) => r[0]).sort()).toEqual(Object.keys(ROLE_MATRIX).sort()));
  it.each(rows)("%s", (action, may, refusal) => {
    for (const r of ["owner", "lead", "member", "viewer"] as const) expect(roleAllows(r, action), r).toBe(may.includes(r));
    if (refusal) expect(roleRefusal(action)).toBe(refusal);
  });
  it("a Viewer is capped at read-only and nobody gets more than the IT policy", () => {
    expect(capByRole({}, "viewer")).toEqual({ maxMode: "read-only", roleCap: "viewer" });
    for (const r of ["owner", "lead", "member"] as const) expect(capByRole({ maxMode: "ask" }, r)).toEqual({ maxMode: "ask" });
    expect(capByRole({ maxMode: "read-only", source: "p" }, "viewer")).toEqual({ maxMode: "read-only", source: "p" });
  });
});

describe("the author of a team item (RL02)", () => {
  const env = (by: unknown) => TeamEnvelopeSchema.parse({ format: 1, kind: "skill", key: "a", label: "a", version: 1, hash: "0".repeat(64), by, at: "", data: null }).by;
  it("reads items with and without an account; only a Lead or Owner counts", () => {
    expect(env({ user: "lan", machine: "PC" })).toEqual({ user: "lan", machine: "PC" });
    expect(fromLead(roles, env({ user: "lan", machine: "PC" }))).toBe(false);
    expect(fromLead(roles, env({ user: "lan", machine: "PC", account: who("lead.mep@company.com") }))).toBe(true);
    expect(fromLead(roles, env({ user: "lan", machine: "PC", account: who("owner@company.com") }))).toBe(true);
    expect(fromLead(roles, env({ user: "lan", machine: "PC", account: who("new@company.com") }))).toBe(false);
  });
});

describe("changing one person (RL10)", () => {
  const change = (c: Parameters<typeof withPerson>[1]) => withPerson(roles, c);
  const changed = (c: Parameters<typeof withPerson>[1]) => (change(c) as { roles: RolesFile }).roles;
  it("lists who the file names, the highest role first", () => {
    expect(rolePeople(roles).map((p) => [p.who, p.role, p.teams.join()])).toContainEqual(["lead.mep@company.com", "lead", "mep"]);
    expect(rolePeople(roles)[0]).toMatchObject({ who: "owner@company.com", role: "owner" });
  });
  it("moves a person and keeps the group ids", () => {
    expect(resolveRole(changed({ who: "PM@company.com", role: "lead", team: "mep" }), who("pm@company.com")).teams).toEqual(["mep"]);
    const next = changed({ who: "lead.mep@company.com", role: "member" });
    expect(resolveRole(next, who("lead.mep@company.com")).role).toBe("member");
    expect(next.teams.mep).toEqual({ leads: [], groups: roles.teams.mep!.groups });
  });
  it("keeps an Owner, and needs a team for a Lead", () => {
    expect(change({ who: "owner@company.com", role: "member" })).toEqual({ error: "The team needs an Owner" });
    expect(change({ who: "pm@company.com", role: "lead" })).toHaveProperty("error");
  });
});

describe("the project's people (RL07)", () => {
  const me = { username: "Me@Company.com", objectId: "oid-me" };
  const people = (leads: string[] = [], viewers: string[] = []) => ({ leads, viewers, applyNeeds: "self" as const });

  it("only narrows the team role", () => {
    for (const r of ["member", "viewer"] as const) expect(narrowByProject(r, people(["me@company.com"]), me), r).toBe(r);
    expect(narrowByProject("lead", people(["me@company.com"]), me)).toBe("lead");
    expect(narrowByProject("lead", people(["oid-other"]), me)).toBe("member");
    expect(narrowByProject("lead", people(), me)).toBe("lead");
    expect(narrowByProject("lead", undefined, me)).toBe("lead");
    for (const r of ["lead", "member"] as const) expect(narrowByProject(r, people(["oid-me"], ["oid-me"]), me), r).toBe("viewer");
  });
  it("leaves the Owner and a PC that is not signed in", () => {
    expect(narrowByProject("owner", people([], ["oid-me"]), me)).toBe("owner");
    expect(narrowByProject("member", people([], ["oid-me"]), undefined)).toBe("member");
  });
});
