/**
 * The Activity view's other sources (roadmap/aj-roles.md, RL11): the `web_audit` and `a2a_audit`
 * trails as audit rows, and the person and role of each row. Both tables are capped, so they are
 * read whole and filtered here.
 */
import type { A2aAuditEntry, AuditListRow, TeamRolesState, WebAuditEntry } from "@t3lab/protocol";

/** More than both tables keep. */
export const TRAIL_MAX = 5000;

/** A row's detail is short plain text (AuditRow.detail). */
const short = (s: string) => s.slice(0, 200);

/** What a web chat connection did that belongs in "who did what". Listings, sign-in refreshes and refused requests do not. */
const WEB_ACCESS = new Set<WebAuditEntry["kind"]>(["oauth.allowed", "oauth.denied", "revoked", "mode"]);
/** A2A calls that change something (or were refused); card and task polling count as reads. */
const A2A_ACTS = new Set(["SendMessage", "SendStreamingMessage", "CancelTask", "refused"]);

export function webRow(e: WebAuditEntry, includeReads: boolean): AuditListRow | undefined {
  const call = e.kind === "tools/call";
  if (!call && !WEB_ACCESS.has(e.kind)) return undefined;
  if (call && e.risk === "read" && !includeReads) return undefined;
  const denied = e.outcome === "denied" || e.outcome.startsWith("http ");
  return {
    ts: e.ts,
    conversationId: "",
    who: { kind: "agent", id: e.grantId ?? "web", label: e.grantName ?? "Web chat" },
    action: call ? "web_call" : "web_access",
    ...(call && e.tool ? { tool: e.tool } : {}),
    ...(e.risk ? { risk: e.risk } : {}),
    result: denied ? "denied" : e.outcome === "error" ? "error" : "ok",
    detail: short(call ? e.outcome : `${e.kind.replace("oauth.", "")}${e.tool ? ` ${e.tool}` : ""}`),
  };
}

export function a2aRow(e: A2aAuditEntry, includeReads: boolean): AuditListRow | undefined {
  if (!includeReads && !A2A_ACTS.has(e.method)) return undefined;
  const denied = e.method === "refused" || /reject|denied|^http /i.test(e.outcome);
  return {
    ts: e.ts,
    conversationId: "",
    who: { kind: "agent", id: e.keyId ?? "a2a", label: e.keyName ?? e.address },
    action: "a2a_call",
    tool: e.method,
    ...(e.agentId ? { target: e.agentId } : {}),
    result: denied ? "denied" : /fail|error/i.test(e.outcome) ? "error" : "ok",
    detail: short(e.outcome),
  };
}

/**
 * The person and role of a row, only while a roles file is in force. A user's or phone's row has this
 * PC's role (a phone is the same person as the PC, AJ.7); everything else that acts is an Agent. The
 * role is today's: the trails do not keep the role an action was done under.
 */
export function withRole(r: AuditListRow, team: TeamRolesState | undefined): AuditListRow {
  // A user row with no name of its own gets the signed-in account.
  const name = team?.account?.username;
  const out = name && r.who.kind === "user" && (!r.who.label || r.who.label === "You") ? { ...r, who: { ...r.who, label: name } } : r;
  if (!team?.inForce || out.who.kind === "system") return out;
  return { ...out, role: out.who.kind === "agent" ? "agent" : team.role };
}
