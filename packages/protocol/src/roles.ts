/**
 * Roles in a team (roadmap/aj-roles.md). One file in the team folder, `roles/roles.json`, says who is
 * Owner, Lead or Viewer; everybody else is a Member. Roles are team rules, not security: a person who
 * can change the program's files on their own PC can ignore them. The IT policy always wins, and a role
 * only narrows. No file, or a broken one: nobody is limited, as before roles existed (fail soft).
 *
 * The role Agent is not in the file: an agent never does more than its person. The Core keeps that with
 * the permission cap (capByRole) and the CLI token's allow-list.
 *
 * [ASSUMPTION] QRL1 is not answered: the five names of the plan are used.
 */
import { z } from "zod";
import { policyMaxMode, type PermissionPolicy } from "./permissions.js";
import type { ProjectPeople } from "./projectFile.js";
import type { TeamAccount, TeamAuthor } from "./team.js";

/** The roles of a person, the highest first. */
export const PERSON_ROLES = ["owner", "lead", "member", "viewer"] as const;
export type PersonRole = (typeof PERSON_ROLES)[number];

/** The roles file, relative to the team folder. */
export const ROLES_FILE = "roles/roles.json";
export const MAX_ROLES_FILE_BYTES = 256 * 1024;

/** A person in the file: the Entra object id, or the username (the work e-mail address). Case does not matter. */
const PersonIdSchema = z.string().trim().toLowerCase().min(1).max(320);
const PeopleSchema = z.array(PersonIdSchema).max(5000).default([]);
/** A team id: a discipline profile id (arc, cns, mep, prefab, or the office's own). */
const TeamIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "a discipline id: lower-case letters, digits and -");

export const RolesFileSchema = z
  .object({
    version: z.literal(1),
    owners: PeopleSchema,
    /** `groups` (Entra group ids) are accepted here and used once RL06 reads the groups of the account. */
    teams: z.record(TeamIdSchema, z.object({ leads: PeopleSchema, groups: PeopleSchema }).strict()).default({}),
    viewers: PeopleSchema,
    /** The role of everybody the file does not name, and of a PC that is not signed in to Microsoft 365. */
    default: z.enum(["member", "viewer"]).default("member"),
    /**
     * The functions the Owner turns off for the whole team (FT12): feature ids, as in a project file. An id this
     * version does not know is ignored. No default, so a file without it is written back without it: an older app
     * does not use a file with a field it does not know.
     */
    features: z.object({ disable: z.array(z.string().trim().min(1).max(64)).max(200) }).strict().optional(),
    /** Checked on load: when one fails, the file is not used. */
    tests: z
      .array(
        z
          .object({ who: PersonIdSchema, team: TeamIdSchema.optional(), is: z.enum(PERSON_ROLES) })
          .strict()
          .refine((t) => !t.team || t.is === "lead", { message: 'only a test with "is": "lead" names a team', path: ["team"] }),
      )
      .max(1000)
      .default([]),
  })
  .strict();
export type RolesFile = z.infer<typeof RolesFileSchema>;

/** Why this PC's user has the role. no-file and bad-file: no roles are in force. */
export type RoleWhy = "no-file" | "bad-file" | "signed-out" | "owner" | "lead" | "viewer" | "default";

export interface ResolvedRole {
  role: PersonRole;
  /** The teams this person leads. */
  teams: string[];
  why: RoleWhy;
}

/** team.roles: this PC's user in the team. */
export interface TeamRolesState extends ResolvedRole {
  /** A good roles file is in force. False: everyone is a Member and nothing is limited. */
  inForce: boolean;
  /** The roles file, when there is one. */
  file?: string;
  /** Why a file that is there is not used. */
  note?: string;
  account?: TeamAccount;
  /** The people the roles file names; everybody else has the file's default. */
  people?: RolePerson[];
}

export interface RolePerson {
  /** As written in the file: the username or the Entra object id. */
  who: string;
  role: PersonRole;
  /** The teams this person leads. */
  teams: string[];
}

/** team.setPerson: a Lead names the one team. "member" takes the person out of the file. */
export const SetPersonSchema = z
  .object({ who: PersonIdSchema, role: z.enum(PERSON_ROLES), team: TeamIdSchema.optional() })
  .refine((p) => p.role !== "lead" || !!p.team, { message: "a Lead needs a team", path: ["team"] });
export type SetPerson = z.input<typeof SetPersonSchema>;

/** Everybody the file names, with the role in force, the highest first. */
export function rolePeople(file: RolesFile): RolePerson[] {
  const all = new Set([...file.owners, ...Object.values(file.teams).flatMap((t) => t.leads), ...file.viewers]);
  return [...all]
    .map((who) => {
      const { role, teams } = resolveRole(file, { objectId: who });
      return { who, role, teams };
    })
    .sort((a, b) => PERSON_ROLES.indexOf(a.role) - PERSON_ROLES.indexOf(b.role) || a.who.localeCompare(b.who));
}

/**
 * The file with one person's role changed, or why it cannot be. Tests in the file about that person
 * are dropped (they say the old role); the others still have to pass, and an Owner has to stay.
 */
export function withPerson(file: RolesFile, change: SetPerson): { roles: RolesFile } | { error: string } {
  const p = SetPersonSchema.safeParse(change);
  if (!p.success) return { error: p.error.issues.map((i) => i.message).join("; ") };
  const { who, role, team } = p.data;
  const without = (people: string[]) => people.filter((x) => x !== who);
  const teams = Object.fromEntries(Object.entries(file.teams).map(([id, t]) => [id, { ...t, leads: without(t.leads) }]));
  if (role === "lead") teams[team!] = { groups: [], ...teams[team!], leads: [...(teams[team!]?.leads ?? []), who] };
  const next: RolesFile = {
    ...file,
    owners: [...without(file.owners), ...(role === "owner" ? [who] : [])],
    teams,
    viewers: [...without(file.viewers), ...(role === "viewer" ? [who] : [])],
    tests: file.tests.filter((t) => t.who !== who),
  };
  if (!next.owners.length) return { error: "The team needs an Owner" };
  if (resolveRole(next, { objectId: who }).role !== role) return { error: `Everyone not named in the file is a ${file.default}` };
  return parseRolesFile(JSON.stringify(next));
}

/**
 * The role of an account. [ASSUMPTION] A person named more than once gets the highest role
 * (Owner, Lead, Viewer, then the file's default).
 */
export function resolveRole(file: RolesFile, account: TeamAccount | undefined): ResolvedRole {
  if (!account) return { role: file.default, teams: [], why: "signed-out" };
  const ids = [account.objectId, account.username].flatMap((x) => (x?.trim() ? [x.trim().toLowerCase()] : []));
  const named = (people: readonly string[]) => people.some((p) => ids.includes(p));
  const teams = Object.entries(file.teams).filter(([, t]) => named(t.leads)).map(([id]) => id);
  if (named(file.owners)) return { role: "owner", teams, why: "owner" };
  if (teams.length) return { role: "lead", teams, why: "lead" };
  if (named(file.viewers)) return { role: "viewer", teams, why: "viewer" };
  return { role: file.default, teams, why: "default" };
}

/**
 * The role in one project (RL07): the project's people only narrow the team role. A person in `viewers`
 * only views. A project that names `leads` makes every other team Lead a Member there. [ASSUMPTION] The
 * Owner is not narrowed, so a project file cannot lock the Owner out.
 */
export function narrowByProject(role: PersonRole, people: ProjectPeople | undefined, account: TeamAccount | undefined): PersonRole {
  if (!people || role === "owner") return role;
  const ids = [account?.objectId, account?.username].flatMap((x) => (x?.trim() ? [x.trim().toLowerCase()] : []));
  const named = (list: readonly string[]) => list.some((p) => ids.includes(p));
  if (named(people.viewers)) return "viewer";
  if (role === "lead" && people.leads.length && !named(people.leads)) return "member";
  return role;
}

/** Reads roles.json: the file, or why it is not used (not JSON, an unknown field, a failed test). */
export function parseRolesFile(text: string): { roles: RolesFile } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (err) {
    return { error: `not valid JSON (${err instanceof Error ? err.message : String(err)})` };
  }
  const parsed = RolesFileSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`).join("; ") };
  const failed = parsed.data.tests.flatMap((t) => {
    const r = resolveRole(parsed.data, { objectId: t.who });
    if (r.role === t.is && (!t.team || r.teams.includes(t.team))) return [];
    return [`${t.who} is ${r.role}${r.teams.length ? ` (${r.teams.join(", ")})` : ""}, not ${t.is}${t.team ? ` (${t.team})` : ""}`];
  });
  return failed.length ? { error: `a test in the file failed: ${failed.join("; ")}` } : { roles: parsed.data };
}

/**
 * The matrix of AJ.5: who may do what. [ASSUMPTION] QRL2 is not answered: a Member applies changes on
 * the own PC without a Lead, as today. [ASSUMPTION] A Lead publishes any team item: an item does not
 * say its discipline yet, so "own discipline" cannot be checked.
 */
export const ROLE_MATRIX = {
  read: ["owner", "lead", "member", "viewer"],
  propose: ["owner", "lead", "member"],
  apply: ["owner", "lead", "member"],
  /** Used once a Lead can approve another PC's change set (RL09). */
  approveOthers: ["owner", "lead"],
  installAddin: ["owner", "lead", "member"],
  /** A connector from the allowed list: the MCP catalogue, or an extension the team offers. */
  addListedConnector: ["owner", "lead", "member"],
  addOtherConnector: ["owner", "lead"],
  editOwnSkills: ["owner", "lead", "member"],
  offerToTeam: ["owner", "lead", "member"],
  publish: ["owner", "lead"],
  readOwnMail: ["owner", "lead", "member", "viewer"],
  approveFromPhone: ["owner", "lead", "member"],
  postToTeams: ["owner", "lead", "member"],
  editRoles: ["owner"],
  /** The `people` block of a project file (RL07). */
  editProjectPeople: ["owner", "lead"],
  /** Task cards (FT12). [ASSUMPTION] QFT1 is not answered: a Viewer reads them, a Member works on them, a Lead gives them to people. */
  workCards: ["owner", "lead", "member"],
  assignCards: ["owner", "lead"],
  /** The assistant's sources and zones. */
  changeSources: ["owner", "lead"],
} as const satisfies Record<string, readonly PersonRole[]>;
export type RoleAction = keyof typeof ROLE_MATRIX;

export const roleAllows = (role: PersonRole, action: RoleAction): boolean => (ROLE_MATRIX[action] as readonly PersonRole[]).includes(role);

/** The refusal of an action, in two words: "Lead only", "Owner only", or "Member only" for what a Viewer may not do. */
export function roleRefusal(action: RoleAction): string {
  const may = ROLE_MATRIX[action] as readonly PersonRole[];
  return may.includes("member") ? "Member only" : may.includes("lead") ? "Lead only" : "Owner only";
}

/**
 * The permission cap after the role: a Viewer's PC is read-only, for every agent on it. The other roles
 * change nothing, so the agent with the pencil keeps its person's mode. Never looser than the IT policy.
 */
export function capByRole(policy: PermissionPolicy, role: PersonRole): PermissionPolicy {
  if (roleAllows(role, "propose") || policyMaxMode(policy) === "read-only") return policy;
  return { ...policy, maxMode: "read-only", roleCap: role };
}

/** True when a team item's author is a Lead or the Owner. An item without an account is not. */
export function fromLead(file: RolesFile, by: TeamAuthor): boolean {
  return !!by.account && roleAllows(resolveRole(file, by.account).role, "publish");
}
