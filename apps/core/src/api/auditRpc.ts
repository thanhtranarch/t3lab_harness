/**
 * The audit log RPCs (BIM-focus plan T10): audit.list and audit.export. Rows come from the stored
 * chat events of every chat in a time range (`buildAuditLog`) plus the `device_audit`,
 * `assistant_audit`, `web_audit` and `a2a_audit` trails. Both methods are for the PC's own UI (DEVICE_NEVER_METHODS, never CLI_METHODS).
 * The query is bounded by a time range and a row limit; rows are oldest first and `truncated` says
 * more were left out.
 */
import { AUDIT_LIST_MAX, AuditRequestSchemas, auditCsv, buildAuditLog, type AuditListRow, type AuditResults, type A2aAuditEntry, type DeviceAuditEntry, type RpcError, type TeamRolesState, type WebAuditEntry, type ProfileVersion, type SkillVersion } from "@t3lab/protocol";
import type { z } from "zod";
import type { Store } from "../bus/store.js";
import type { DeviceStore } from "../remote/devices.js";
import type { AssistantAuditEntry } from "../assistant/store.js";
import type { FeatureAuditEntry } from "../features/store.js";
import { a2aRow, TRAIL_MAX, webRow, withRole } from "./auditSources.js";
import { ReportError, type ReportService } from "../reports/reports.js";
import type { SkillVersions } from "../skills/versions.js";

export const isAuditRpc = (m: string) => m === "audit.list" || m === "audit.export";

export class AuditRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface AuditDeps {
  store: Store;
  devices?: DeviceStore;
  reports?: ReportService;
  /** Applied skill patches and roll backs (LM24). */
  skillVersions?: SkillVersions;
  /** Versions of the Assistant's profile (Improve): saved, applied, undone. */
  profiles?: { list(): ProfileVersion[] };
  /** The project assistant's own trail (BA15): sources read, cards made and changed. */
  assistantAudit?: { auditBetween(since: string, until: string, projectId?: string, limit?: number): AssistantAuditEntry[] };
  /** Feature switches the user changed (FT02). */
  features?: { auditBetween(since: string, until: string, limit?: number): FeatureAuditEntry[] };
  /** Web chat connections (`web_audit`) and calls to published agents (`a2a_audit`), newest first. */
  web?: { audit(limit: number): WebAuditEntry[] };
  a2a?: { auditTrail(limit?: number): A2aAuditEntry[] };
  /** This PC's user and role in the team (RL11). */
  team?: () => TeamRolesState | undefined;
}

/** The event types `buildAuditLog` reads. */
const AUDIT_EVENT_TYPES = [
  "tool.call", "tool.result", "tool.error", "permission.resolved", "permission.mode", "changeset.applied", "changeset.discarded",
  "changeset.previewed", "changeset.refused",
  "consent.requested", "consent.resolved", "agent.delegated", "question.answered",
] as const;

/** Events read per call: a bound on memory, not on rows. */
const EVENT_CAP = 50_000;
const DEFAULT_LIMIT = 1000;

type Filter = z.infer<(typeof AuditRequestSchemas)["audit.list"]>;

const iso = (v: string) => new Date(v).toISOString();

function deviceRow(e: DeviceAuditEntry): AuditListRow {
  const method = typeof e.detail?.method === "string" ? e.detail.method : undefined;
  const decision = typeof e.detail?.decision === "string" ? e.detail.decision : undefined;
  const text = [e.action, method, decision].filter(Boolean).join(" ").slice(0, 200);
  return {
    ts: e.ts,
    conversationId: typeof e.detail?.conversationId === "string" ? e.detail.conversationId : "",
    who: { kind: "device", id: e.deviceId, label: e.deviceName },
    action: "device_action",
    ...(method ? { tool: method } : {}),
    result: decision === "deny" ? "denied" : "ok",
    detail: text,
  };
}

/** An applied skill patch, a copy of a shared skill or a roll back (LM24): one row, by the user. */
function skillRow(v: SkillVersion): AuditListRow {
  const what = v.action === "rollback" ? `restored version ${v.restoredFrom ?? "?"} as version ${v.version}` : v.action === "copy" ? `saved a patch as the copy /${v.slug}, version ${v.version}` : `version ${v.version}`;
  return {
    ts: v.createdAt,
    conversationId: v.conversationId ?? "",
    who: { kind: "user", id: "user", label: v.by || "You" },
    action: v.action === "rollback" ? "skill_rolled_back" : "skill_patched",
    target: v.skillId,
    result: "ok",
    detail: `${what}${v.reason ? `: ${v.reason}` : ""}`.replace(/\s+/g, " ").slice(0, 200),
  };
}

/** A new version of the Assistant's profile. The instructions themselves are not copied. */
function profileRow(v: ProfileVersion): AuditListRow {
  return { ts: v.at, conversationId: "", who: { kind: "user", id: "user", label: "You" }, action: "profile_changed", target: `profile version ${v.version}`, result: "ok", detail: v.source.slice(0, 200) };
}

/** A feature switch the user changed (FT02). */
function featureRow(e: FeatureAuditEntry): AuditListRow {
  const word = (on: boolean) => (on ? "on" : "off");
  return { ts: e.ts, conversationId: "", who: { kind: "user", id: "user", label: "You" }, action: "feature_changed", target: e.featureId, result: "ok", detail: `Feature ${e.featureId}: ${word(e.from)} → ${word(e.to)}` };
}

/** One assistant action (BA15): by the user when a card changed state, by the assistant otherwise. Counts only, no message text. */
function assistantRow(e: AssistantAuditEntry): AuditListRow {
  const byUser = e.action === "assistant_card_state";
  return {
    ts: e.ts,
    conversationId: "",
    who: byUser ? { kind: "user", id: "user", label: "You" } : { kind: "agent", id: "assistant", label: "Project assistant" },
    action: e.action,
    ...(e.cardId ? { target: e.cardId } : {}),
    result: "ok",
    detail: e.detail.replace(/\s+/g, " ").slice(0, 200),
  };
}

/** The rows of a filter, oldest first, cut to its limit. */
export function auditRows(d: AuditDeps, q: Filter): { rows: AuditListRow[]; truncated: boolean } {
  const since = iso(q.since);
  const until = iso(q.until ?? new Date().toISOString());
  if (until < since) throw new AuditRpcError("bad_request", "The end of the range is before its start");
  const limit = q.limit ?? DEFAULT_LIMIT;
  const events = d.store.eventsBetween(AUDIT_EVENT_TYPES, since, until, q.projectId, EVENT_CAP);
  let truncated = events.length >= EVENT_CAP;
  const all: AuditListRow[] = buildAuditLog(events, { includeReads: q.includeReads === true });
  // Device actions belong to no project: left out when one project is asked for.
  if (d.devices && !q.projectId) {
    const trail = d.devices.auditBetween(since, until, limit + 1);
    if (trail.length > limit) truncated = true;
    all.push(...trail.map(deviceRow));
    all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  }
  if (d.skillVersions) {
    const versions = d.skillVersions.between(since, until, q.projectId, limit + 1);
    if (versions.length > limit) truncated = true;
    if (versions.length) {
      all.push(...versions.map(skillRow));
      all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    }
  }
  if (d.profiles && !q.projectId) {
    const versions = d.profiles.list().filter((v) => v.at >= since && v.at <= until);
    if (versions.length) {
      all.push(...versions.map(profileRow));
      all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    }
  }
  if (d.features && !q.projectId) {
    const trail = d.features.auditBetween(since, until, limit + 1);
    if (trail.length > limit) truncated = true;
    if (trail.length) {
      all.push(...trail.map(featureRow));
      all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    }
  }
  if (d.assistantAudit) {
    const trail = d.assistantAudit.auditBetween(since, until, q.projectId, limit + 1);
    if (trail.length > limit) truncated = true;
    if (trail.length) {
      all.push(...trail.map(assistantRow));
      all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    }
  }
  // Web chats and remote agents belong to no project either.
  if (!q.projectId) {
    const reads = q.includeReads === true;
    const trail = [
      ...(d.web?.audit(TRAIL_MAX) ?? []).filter((e) => e.ts >= since && e.ts <= until).map((e) => webRow(e, reads)),
      ...(d.a2a?.auditTrail(TRAIL_MAX) ?? []).filter((e) => e.ts >= since && e.ts <= until).map((e) => a2aRow(e, reads)),
    ].filter((r): r is AuditListRow => !!r);
    if (trail.length) {
      all.push(...trail);
      all.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    }
  }
  if (all.length > limit) truncated = true;
  const team = d.team?.();
  const rows = all.slice(0, limit).map((r) => withRole(r, team));
  const projects = new Map<string, string | undefined>();
  const chats = new Map<string, { title?: string; project?: string }>();
  for (const r of rows) {
    if (!r.conversationId) continue;
    let c = chats.get(r.conversationId);
    if (!c) {
      const conv = d.store.getConversation(r.conversationId);
      c = {};
      if (conv) {
        c.title = conv.title;
        if (conv.projectId) {
          if (!projects.has(conv.projectId)) projects.set(conv.projectId, d.store.getProject(conv.projectId)?.name);
          const name = projects.get(conv.projectId);
          if (name) c.project = name;
        }
      }
      chats.set(r.conversationId, c);
    }
    if (c.title !== undefined) r.chatTitle = c.title;
    if (c.project) r.projectName = c.project;
  }
  return { rows, truncated };
}

const day = (t: string) => t.slice(0, 10);

export function auditRpc(d: AuditDeps, method: string, raw: Record<string, unknown>): AuditResults["audit.list"] | AuditResults["audit.export"] {
  const schema = (AuditRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new AuditRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AuditRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const q = parsed.data as Filter;
  if (method === "audit.list") return auditRows(d, q);
  if (!d.reports) throw new AuditRpcError("internal", "Exports are not available");
  const until = iso(q.until ?? new Date().toISOString());
  const { rows } = auditRows(d, { ...q, limit: q.limit ?? AUDIT_LIST_MAX });
  try {
    const file = d.reports.saveFile(`audit-${day(iso(q.since))}-${day(until)}.csv`, Buffer.from(auditCsv(rows), "utf8"));
    return { file, rows: rows.length };
  } catch (err) {
    if (err instanceof ReportError) throw new AuditRpcError(err.code, err.message);
    throw err;
  }
}
