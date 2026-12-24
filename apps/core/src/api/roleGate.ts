/**
 * The role ceiling on RPC calls (roadmap/aj-roles.md AJ.5, RL05): which action of the matrix a method is.
 * Agents are held elsewhere: their tool calls by the permission cap (capByRole), and the CLI token by its
 * allow-list, which has none of these methods. The IT policy is checked by each method as before.
 */
import type { ExtensionInput, Method, RoleAction, TeamSettings } from "@t3lab/protocol";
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

/** A phone's answers that approve something. A Deny is always possible. */
const phoneApproves = (method: Method, q: Record<string, unknown>): boolean =>
  ((method === "permission.respond" || method === "consent.respond") && q.decision !== "deny") || method === "memory.update" || (method === "tables.scan.review" && q.action === "accept");

export interface RoleGateDeps {
  roles: TeamRoles;
  /** The extensions of this PC: changing the keys or tools of one is not adding a connector. */
  extensions: () => readonly ExtensionInput[];
  /** The team settings now: only turning Publish on is refused, so other settings can still be saved. */
  teamRole: () => TeamSettings["role"] | undefined;
}

const sameServer = (a: ExtensionInput, b: ExtensionInput) =>
  a.id === b.id && a.command === b.command && (a.url ?? "") === (b.url ?? "") && (a.cwd ?? "") === (b.cwd ?? "") && JSON.stringify(a.args) === JSON.stringify(b.args);

/** Throws when the role of this PC's user does not allow the call. Does nothing without a roles file in force. */
export function checkRole(d: RoleGateDeps, method: Method, q: Record<string, unknown>, scope: "ui" | "cli" | "device"): void {
  if (!d.roles.inForce) return;
  const action = METHOD_ACTION[method];
  if (action) d.roles.require(action);
  if (scope === "device" && phoneApproves(method, q)) d.roles.require("approveFromPhone");
  if (method === "team.set" && (q.settings as TeamSettings).role === "publish" && d.teamRole() !== "publish") d.roles.require("publish");
  // [ASSUMPTION] "The allowed list" is the MCP catalogue (which the IT policy can narrow) and what the team offers.
  if (method === "extensions.save" || method === "extensions.test") {
    const e = q.extension as ExtensionInput;
    if (!d.extensions().some((x) => sameServer(x, e))) d.roles.require("addOtherConnector");
  }
}
