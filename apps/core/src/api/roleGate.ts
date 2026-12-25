/**
 * The role ceiling on RPC calls (roadmap/aj-roles.md AJ.5, RL05): which action of the matrix a method is.
 * Agents are held elsewhere: their tool calls by the permission cap (capByRole), and the CLI token by its
 * allow-list, which has none of these methods. The IT policy is checked by each method as before.
 */
import { ProjectPeopleSchema, featureOfMethod, type ExtensionInput, type Method, type ProjectFile, type ProjectPeople, type RoleAction, type TeamSettings } from "@t3lab/protocol";
import type { TeamRoles } from "../team/roles.js";

const METHOD_ACTION: Partial<Record<Method, RoleAction>> = {
  "batch.start": "propose",
  "changeset.apply": "apply", "changeset.applyToCopy": "apply", "changeset.undo": "apply", "batch.apply": "apply",
  "hostAddins.install": "installAddin", "hostAddins.uninstall": "installAddin",
  "mcpCatalog.install": "addListedConnector", "mcpCatalog.connect": "addListedConnector", "team.addExtension": "addListedConnector",
  "skills.save": "editOwnSkills", "skills.delete": "editOwnSkills", "skills.rollback": "editOwnSkills", "checks.set": "editOwnSkills", "packs.create": "editOwnSkills",
  "packs.publish": "publish",
  "notify.teams.post": "postToTeams", "notify.teams.test": "postToTeams",
};

/**
 * The assistant's calls that change something (FT12); the others only read, or keep a setting of this PC.
 * `assistant.assignPreview` writes nothing: it is here so the refusal comes before the form is filled in.
 * "Delete what was read" (`assistant.sources.forget`) stays free: it is the person's own data.
 */
const CARD_ACTION: Partial<Record<Method, RoleAction>> = {
  "assistant.setState": "workCards", "assistant.snooze": "workCards", "assistant.order": "workCards", "assistant.correct": "workCards", "assistant.edit": "workCards", "assistant.note": "workCards",
  "assistant.add": "workCards", "assistant.import": "workCards", "assistant.transcript": "workCards", "assistant.ack": "workCards",
  "assistant.contextEdit": "workCards", "assistant.answer": "workCards", "assistant.attach": "workCards", "assistant.makeIssue": "workCards", "assistant.makeTask": "workCards",
  "assistant.phone.act": "workCards", "assistant.phone.add": "workCards",
  "assistant.assign": "assignCards", "assistant.assignPreview": "assignCards", "assistant.assignCreate": "assignCards", "assistant.nudge": "assignCards",
  "assistant.outlook.set": "changeSources", "assistant.taskSources.set": "changeSources", "assistant.zones.save": "changeSources",
};

/** What stays free in a listed call: marking an update read, and turning the reading of the own mail off. [ASSUMPTION] */
const onlyReads = (method: Method, q: Record<string, unknown>): boolean =>
  (method === "assistant.setState" && q.action === undefined) || (method === "assistant.outlook.set" && (q.settings as { enabled?: boolean } | undefined)?.enabled === false);

/** A phone's answers that approve something. A Deny is always possible. */
const phoneApproves = (method: Method, q: Record<string, unknown>): boolean =>
  ((method === "permission.respond" || method === "consent.respond") && q.decision !== "deny") || method === "memory.update" || (method === "tables.scan.review" && q.action === "accept");

export interface RoleGateDeps {
  roles: TeamRoles;
  /** The extensions of this PC: changing the keys or tools of one is not adding a connector. */
  extensions: () => readonly ExtensionInput[];
  /** The team settings now: only turning Publish on is refused, so other settings can still be saved. */
  teamRole: () => TeamSettings["role"] | undefined;
  /** The project of a change set, so the project's people narrow the role (RL07). */
  projectOfChangeSet?: (changeSetId: string) => string | null | undefined;
  /** The project of a task card, for the same reason. */
  projectOfCard?: (cardId: string) => string | null | undefined;
  /** The `people` block now in a project's file. */
  projectPeople?: (projectId: string) => ProjectPeople | undefined;
}

const NOBODY: ProjectPeople = { leads: [], viewers: [], applyNeeds: "self" };

const samePeople = (a: ProjectPeople, b: ProjectPeople) =>
  a.applyNeeds === b.applyNeeds && [...a.leads].sort().join("\n") === [...b.leads].sort().join("\n") && [...a.viewers].sort().join("\n") === [...b.viewers].sort().join("\n");

const sameServer = (a: ExtensionInput, b: ExtensionInput) =>
  a.id === b.id && a.command === b.command && (a.url ?? "") === (b.url ?? "") && (a.cwd ?? "") === (b.cwd ?? "") && JSON.stringify(a.args) === JSON.stringify(b.args);

/** Throws when the role of this PC's user does not allow the call. Does nothing without a roles file in force. */
export function checkRole(d: RoleGateDeps, method: Method, q: Record<string, unknown>, scope: "ui" | "cli" | "device"): void {
  if (!d.roles.inForce) return;
  const action = METHOD_ACTION[method];
  if (action) d.roles.require(action, typeof q.changeSetId === "string" ? d.projectOfChangeSet?.(q.changeSetId) : undefined);
  const card = CARD_ACTION[method];
  if (card && !onlyReads(method, q)) d.roles.require(card, typeof q.projectId === "string" ? q.projectId : typeof q.id === "string" ? d.projectOfCard?.(q.id) : undefined);
  // These two turn on in their own settings too, and the feature gate leaves that page open.
  const feature = featureOfMethod(method);
  if ((method === "desktop.set" && q.mode !== "off") || (feature === "webConnector" && method !== "webConnector.status")) d.roles.requireFeature(feature!);
  // A write without a `people` block keeps the file's own, so only a different block is a change of people.
  if (method === "projectFile.write") {
    const raw = (q.file as ProjectFile | undefined)?.people;
    const projectId = q.projectId as string;
    // Compared as the file would store it (lower case, defaults filled in); a block that does not parse is refused by the write itself.
    const next = raw === undefined ? undefined : ProjectPeopleSchema.safeParse(raw);
    if (next?.success && !samePeople(next.data, d.projectPeople?.(projectId) ?? NOBODY)) d.roles.require("editProjectPeople", projectId);
  }
  if (scope === "device" && phoneApproves(method, q)) d.roles.require("approveFromPhone");
  if (method === "team.set" && (q.settings as TeamSettings).role === "publish" && d.teamRole() !== "publish") d.roles.require("publish");
  // [ASSUMPTION] "The allowed list" is the MCP catalogue (which the IT policy can narrow) and what the team offers.
  if (method === "extensions.save" || method === "extensions.test") {
    const e = q.extension as ExtensionInput;
    if (!d.extensions().some((x) => sameServer(x, e))) d.roles.require("addOtherConnector");
  }
}
