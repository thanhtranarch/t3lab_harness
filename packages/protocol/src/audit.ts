/**
 * Audit log (BIM-focus plan T01): a pure function of stored chat events that says who did what,
 * to what, and with whose approval. Like `summarizeRun`, the Core and the UI can both call it.
 * Tool output is never copied into a row.
 */
import { z } from "zod";
import type { ArtifactEventPayload } from "./artifacts.js";
import { revitDocumentName, type ChangeSet, type ChangeSetEventPayload, type ChangeSetPreviewedPayload, type ChangeSetRefusedPayload } from "./changesets.js";
import { csvCell } from "./csv.js";
import type { ConsentRequestedPayload, ConsentResolvedPayload } from "./fallback.js";
import type { ActorKind, BusEvent } from "./events.js";
import type { AgentDelegatedPayload, QuestionAnsweredPayload, QuestionAskedPayload } from "./hub.js";
import type { MultiPickedPayload } from "./hub2.js";
import type { CdeStatePayload, RulesRunPayload } from "./packs.js";
import { type ScheduleChangedPayload, type ScheduleRunPayload } from "./schedules.js";
import type { PermissionModeChangedPayload } from "./permissions.js";
import type { PersonRole } from "./roles.js";
import type { PermissionResolvedPayload, ToolCallPayload, ToolResultPayload, ToolRisk } from "./tools.js";

export type AuditAction =
  | "tool_call"
  | "tool_failed"
  | "approval_allowed"
  | "approval_denied"
  | "mode_changed"
  | "changeset_applied"
  | "changeset_discarded"
  /** Apply of a host change set was refused and nothing ran (stale_preview, can_apply false, …). */
  | "changeset_refused"
  | "consent_given"
  | "consent_refused"
  | "delegated"
  /** Compare (CX13): the answer kept of a several-agent message, by the user or a judge agent. */
  | "answer_picked"
  | "question_answered"
  /** A paired device's action (the `device_audit` trail), added by the Core, not by `buildAuditLog`. */
  | "device_action"
  | "artifact_created"
  | "artifact_updated"
  | "artifact_deleted"
  | "artifact_exported"
  | "schedule_changed"
  | "schedule_run"
  /** A rule pack ran (rules.run or a rule_pack check): the pack and its version are in the detail. */
  | "rules_run"
  /** A file or change set moved to another CDE state (WIP, Shared, Published, Archived). */
  | "state_changed"
  | "question_asked"
  /** A skill patch the user applied (a new skill version, LM24), added by the Core from the version store. */
  | "skill_patched"
  /** A skill the user rolled back to an earlier version (LM24), added by the Core from the version store. */
  | "skill_rolled_back"
  /** The Assistant's profile got a new version: saved, a proposal applied, or an undo. Added by the Core from the profile history. */
  | "profile_changed"
  /** A feature switch the user turned on or off (Settings → Features), added by the Core from its own trail. */
  | "feature_changed"
  /** The project assistant (roadmap AB.9, BA15): counts and ids only, never source text. */
  | "assistant_source_connected"
  | "assistant_source_read"
  | "assistant_card_created"
  | "assistant_card_state"
  | "assistant_cloud_classify"
  | "assistant_notify"
  /** A web chat connection (the `web_audit` trail): a tool call, or access given, refused, changed or taken back. */
  | "web_call"
  | "web_access"
  /** A remote agent's call to a published agent (the `a2a_audit` trail). */
  | "a2a_call";

export interface AuditWho {
  kind: "user" | "agent" | "system" | "device";
  id: string;
  label?: string;
  /** Durable answers: the device and Windows user that answered (T25). */
  device?: string;
  windowsUser?: string;
}

export interface AuditRow {
  ts: string;
  conversationId: string;
  runId?: string;
  who: AuditWho;
  action: AuditAction;
  tool?: string;
  risk?: ToolRisk;
  /**
   * The document or file the event is about, when the payload has one: for a change set the
   * document's file name (never its folder), for a tool call the path its arguments name.
   */
  target?: string;
  result: "ok" | "error" | "denied";
  /** Short plain text, at most 200 characters. Never tool output. */
  detail?: string;
  /** The team role of who acted, as the roles file says now; absent without a roles file (RL11). */
  role?: PersonRole | "agent";
}

export interface AuditOptions {
  /** Keep read-class tool calls (left out by default: they change nothing). */
  includeReads?: boolean;
}

const DETAIL_MAX = 200;

/** The artifacts tool that writes an artifact to a file (roadmap/e-artifacts.md 4.4, task A17). */
const ARTIFACT_EXPORT_TOOL = "artifacts__export";

const ARTIFACT_ACTIONS = {
  "artifact.created": "artifact_created",
  "artifact.updated": "artifact_updated",
  "artifact.deleted": "artifact_deleted",
} as const satisfies Record<string, AuditAction>;

const clip = (s: string, max = DETAIL_MAX): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
};

/** user and system stay as they are; every other actor (agent, model, tool …) is the agent side. */
const whoOf = (e: BusEvent): AuditWho => {
  const kind: ActorKind = e.from.kind;
  const out: AuditWho = { kind: kind === "user" || kind === "system" ? kind : "agent", id: e.from.id };
  if (e.from.label) out.label = e.from.label;
  // A person's event (T25): "name (device)" when a paired device acted, else the Windows user.
  // Events stored before `via` existed have none and keep the plain label.
  const via = kind === "user" ? e.meta?.via : undefined;
  if (via?.device?.name) out.label = `${via.device.name} (device)`;
  else if (via?.osUser) out.label = via.osUser;
  return out;
};

/** The document name of a host change set (its file name, else its title), or a copy's path. */
const setTarget = (cs: Pick<ChangeSet, "document" | "copy">): string | undefined =>
  cs.document ? clip(revitDocumentName(cs.document)) || undefined : cs.copy?.path;

/** A name a host chose (undo name), short and on one line, without quote marks that would end it. */
const hostText = (s: string, max = 80): string => clip(s.replace(/['"\u2018\u2019\u201c\u201d]/g, ""), max);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Distinct objects (elements) in a host set's rows. */
function objectCount(cs: ChangeSet): number {
  const ids = new Set<string>();
  for (const i of cs.items) ids.add(i.kind === "host" ? `o:${i.objectId}` : i.kind === "revit" ? `e:${i.elementId}` : i.kind === "autocad" || i.kind === "issue" ? `a:${i.id}` : `f:${i.path}`);
  return ids.size;
}

/**
 * The detail of an applied host change set made from a preview (K.4.5): "<host> change set,
 * N objects, tool <name>, <fidelity>, verify <outcome>, undo '<undo name>'". Never the token or
 * the arguments.
 */
function appliedPreviewDetail(cs: ChangeSet): string {
  const p = cs.preview!;
  const parts = [`${cs.target} change set`, plural(objectCount(cs), "object"), `tool ${p.tool}`, p.fidelity ?? "executed", `verify ${p.verify?.outcome ?? "not_checked"}`];
  const failed = cs.items.filter((i) => i.status === "failed").length;
  if (failed) parts.push(`${failed} failed`);
  if (cs.autoApplied) parts.push("applied by the chat's mode");
  const undo = p.undoName ?? cs.undoName;
  if (undo) parts.push(`undo '${hostText(undo)}'`);
  return parts.join(", ");
}

/** The file path or document a tool call names in its arguments, if it has one. */
function argTarget(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const a = args as Record<string, unknown>;
  for (const k of ["path", "filePath", "file", "documentPath", "document", "documentTitle", "doc"]) {
    const v = a[k];
    if (typeof v === "string" && v.trim()) return clip(v);
  }
  return undefined;
}

/** "<choice label>: <note>" for a durable answer, else the free text of an ask_user answer. */
function answerDetail(p: QuestionAnsweredPayload): string | undefined {
  const main = p.choiceLabel ?? p.answer;
  const text = [main, p.note].filter((x): x is string => !!x && !!x.trim()).join(": ");
  return text ? clip(text) : undefined;
}

function scheduleRunDetail(p: ScheduleRunPayload): string {
  const due = p.dueLocal ?? p.dueAt;
  if (p.phase === "started") return `started, due ${due}`;
  if (p.phase === "skipped") return `skipped: ${p.skipReason ?? "unknown"}`;
  const parts: string[] = [];
  if (p.checks) parts.push(`${p.checks.failed} check${p.checks.failed === 1 ? "" : "s"} failed`);
  if (p.questions !== undefined) parts.push(`${p.questions} question${p.questions === 1 ? "" : "s"}`);
  if (p.tokens !== undefined) parts.push(p.tokens >= 1000 ? `${Math.round(p.tokens / 1000)} k tokens` : `${p.tokens} tokens`);
  return `${p.state ?? "done"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

/** "MH-pack 1.2.0 (project): 12 rules, 9 passed, 2 failed, 1 warned; issues 2 new, 1 updated". */
function rulesRunDetail(p: RulesRunPayload): string {
  const parts = [`${p.rules} rules`, `${p.passed} passed`, `${p.failed} failed`];
  if (p.warned) parts.push(`${p.warned} warned`);
  if (p.errors) parts.push(`${p.errors} errors`);
  if (p.skipped) parts.push(`${p.skipped} skipped`);
  const issues = p.issues && (p.issues.created || p.issues.updated || p.issues.resolved) ? `; issues ${[p.issues.created && `${p.issues.created} new`, p.issues.updated && `${p.issues.updated} updated`, p.issues.resolved && `${p.issues.resolved} resolved`].filter(Boolean).join(", ")}` : "";
  return `${p.pack} ${p.packVersion}${p.layer ? ` (${p.layer})` : ""} by ${p.trigger}: ${parts.join(", ")}${p.overridden ? `, ${p.overridden} overridden` : ""}${issues}`;
}

function row(e: BusEvent, r: Omit<AuditRow, "ts" | "conversationId" | "runId" | "who">): AuditRow {
  const out: AuditRow = { ts: e.ts, conversationId: e.conversationId, who: whoOf(e), ...r };
  if (e.runId) out.runId = e.runId;
  // Drop undefined keys so rows compare and serialize cleanly.
  for (const k of Object.keys(out) as (keyof AuditRow)[]) if (out[k] === undefined) delete out[k];
  return out;
}

/** The artifact id a call names in its arguments, if any. */
function artifactIdOf(args: unknown): string | undefined {
  const id = args && typeof args === "object" ? (args as Record<string, unknown>).id : undefined;
  return typeof id === "string" && id ? id : undefined;
}

/** Audit rows for the events of one or more chats, in time order. */
export function buildAuditLog(events: BusEvent[], opts: AuditOptions = {}): AuditRow[] {
  const calls = new Map<string, ToolCallPayload>();
  /** The same calls by their tool.call event id (what an artifact event's causedBy names). */
  const callEvents = new Map<string, ToolCallPayload>();
  const results = new Map<string, ToolResultPayload>();
  const denied = new Set<string>();
  const consents = new Map<string, ConsentRequestedPayload>();
  /** tool.call events an artifact event names as its cause: the artifact row says it better. */
  const artifactCalls = new Set<string>();
  const previews = new Map<string, ChangeSetPreviewedPayload>();
  for (const e of events) {
    if (e.type in ARTIFACT_ACTIONS && e.causedBy) artifactCalls.add(e.causedBy);
    if (e.type === "tool.call") {
      const p = e.payload as ToolCallPayload;
      calls.set(p.callId, p);
      callEvents.set(e.id, p);
    } else if (e.type === "tool.result" || e.type === "tool.error") {
      const p = e.payload as ToolResultPayload;
      if (!results.has(p.callId)) results.set(p.callId, p);
    } else if (e.type === "permission.resolved") {
      const p = e.payload as PermissionResolvedPayload;
      if (p.decision === "deny") denied.add(p.callId);
    } else if (e.type === "consent.requested") {
      const p = e.payload as ConsentRequestedPayload;
      consents.set(p.consentId, p);
    } else if (e.type === "changeset.previewed") {
      const p = e.payload as ChangeSetPreviewedPayload;
      if (p.callId && !previews.has(p.callId)) previews.set(p.callId, p);
    }
  }

  const rows: { row: AuditRow; i: number }[] = [];
  const add = (r: AuditRow, i: number) => rows.push({ row: r, i });

  events.forEach((e, i) => {
    switch (e.type) {
      case "tool.call": {
        const p = e.payload as ToolCallPayload;
        if (p.risk === "read" && !opts.includeReads) break;
        // An artifact create or update that made a version: its artifact row stands for it.
        if (artifactCalls.has(e.id)) break;
        const res = results.get(p.callId);
        const wasDenied = denied.has(p.callId);
        const failed = !wasDenied && !!res?.isError;
        // An export that ran (A17): one artifact_exported row with the file it wrote.
        if (p.toolId === ARTIFACT_EXPORT_TOOL && res && !failed && !wasDenied) {
          const parts = [artifactIdOf(p.args), p.staged ? "staged in a change set" : undefined].filter(Boolean);
          add(row(e, { action: "artifact_exported", tool: p.name, risk: p.risk, target: argTarget(p.args), result: "ok", detail: parts.length ? clip(parts.join("; ")) : undefined }), i);
          break;
        }
        const parts: string[] = [];
        if (p.permission?.reason) parts.push(p.permission.reason);
        if (p.staged) parts.push("staged in a change set");
        // A host preview the staged call made: the host, the size, how it was previewed.
        const pv = p.staged ? previews.get(p.callId) : undefined;
        if (pv) parts.push(`${pv.target} preview, ${plural(pv.objects, "object")}, ${pv.fidelity}${pv.canApply ? "" : ", can_apply false"}`);
        if (failed && res) parts.push(`failed after ${res.durationMs} ms`);
        if (p.clientRequestId) parts.push(`request ${p.clientRequestId}`);
        add(
          row(e, {
            action: failed ? "tool_failed" : "tool_call",
            tool: p.name,
            risk: p.risk,
            target: (pv?.document ? clip(revitDocumentName(pv.document)) : undefined) || argTarget(p.args),
            result: wasDenied ? "denied" : failed ? "error" : "ok",
            detail: parts.length ? clip(parts.join("; ")) : undefined,
          }),
          i,
        );
        break;
      }
      case "permission.resolved": {
        const p = e.payload as PermissionResolvedPayload;
        const call = calls.get(p.callId);
        const deny = p.decision === "deny";
        add(
          row(e, {
            action: deny ? "approval_denied" : "approval_allowed",
            tool: call?.name,
            risk: call?.risk,
            target: call ? argTarget(call.args) : undefined,
            result: deny ? "denied" : "ok",
            detail: deny ? undefined : p.decision.replace(/_/g, " "),
          }),
          i,
        );
        break;
      }
      case "permission.mode": {
        const p = e.payload as PermissionModeChangedPayload;
        add(row(e, { action: "mode_changed", result: "ok", detail: clip(`${p.previous} -> ${p.mode}${p.reason ? `: ${p.reason}` : ""}`) }), i);
        break;
      }
      case "changeset.applied":
      case "changeset.discarded": {
        const cs = (e.payload as ChangeSetEventPayload).changeSet;
        const applied = e.type === "changeset.applied";
        const target = setTarget(cs);
        if (applied && cs.preview && cs.target !== "files") {
          // A host set applied by its preview token. A read-back that found values that did not land is an error.
          const partial = cs.preview.verify?.outcome === "partial";
          add(row(e, { action: "changeset_applied", tool: cs.preview.tool, target, result: partial ? "error" : "ok", detail: clip(appliedPreviewDetail(cs)) }), i);
          break;
        }
        const parts = [`${cs.target} change set`, `${cs.items.length} item${cs.items.length === 1 ? "" : "s"}`];
        if (applied && cs.state === "applied-to-copy") parts.push("applied to a copy");
        add(row(e, { action: applied ? "changeset_applied" : "changeset_discarded", target, result: "ok", detail: clip(parts.join(", ")) }), i);
        break;
      }
      case "changeset.refused": {
        const p = e.payload as ChangeSetRefusedPayload;
        const why = p.code === "cannot_apply" ? "can_apply false" : p.reason ? `${p.code}: ${p.reason}` : p.code;
        const parts = [why, `${p.target} change set`];
        if (p.local) parts.push("not sent");
        add(
          row(e, {
            action: "changeset_refused",
            tool: p.tool,
            target: p.document ? clip(revitDocumentName(p.document)) || undefined : undefined,
            result: "error",
            detail: clip(parts.join(", ")),
          }),
          i,
        );
        break;
      }
      case "consent.resolved": {
        const p = e.payload as ConsentResolvedPayload;
        const refused = p.decision === "deny";
        const req = consents.get(p.consentId);
        const parts: string[] = [];
        if (req) parts.push(`${req.from.label} to ${req.to.label}`);
        if (!refused) parts.push(p.decision === "allow_project" ? "for the project" : "for this chat");
        if (p.byMode) parts.push("by Auto mode");
        if (p.byDevice) parts.push(`on device ${p.byDevice}`);
        add(row(e, { action: refused ? "consent_refused" : "consent_given", result: refused ? "denied" : "ok", detail: parts.length ? clip(parts.join(", ")) : undefined }), i);
        break;
      }
      case "multi.picked": {
        const p = e.payload as MultiPickedPayload;
        const by = p.by === "judge" && p.judge ? `the judge ${p.judge.label}` : "the user";
        const what = p.choice === null ? "kept all answers" : `kept answer ${p.choice + 1}`;
        const gone = p.discarded.reduce((n, d) => n + d.changeSetIds.length, 0);
        add(row(e, { action: "answer_picked", result: "ok", detail: clip(`${by} ${what}${gone ? `, discarded ${gone} change set${gone === 1 ? "" : "s"}` : ""}`) }), i);
        break;
      }
      case "agent.delegated": {
        const p = e.payload as AgentDelegatedPayload;
        add(row(e, { action: "delegated", result: "ok", detail: clip(`to ${p.agentLabel}: ${p.task}`) }), i);
        break;
      }
      case "artifact.created":
      case "artifact.updated":
      case "artifact.deleted": {
        const p = e.payload as ArtifactEventPayload;
        const call = e.causedBy ? callEvents.get(e.causedBy) : undefined;
        add(
          row(e, {
            action: ARTIFACT_ACTIONS[e.type],
            tool: call?.name,
            risk: call?.risk,
            target: clip(p.title),
            result: "ok",
            detail: clip(`${p.artifactId} v${p.version}, ${p.type}, ${p.bytes} bytes`),
          }),
          i,
        );
        break;
      }
      case "question.answered": {
        const p = e.payload as QuestionAnsweredPayload;
        // A timed-out or cancelled question was not answered by anyone: no row.
        if (p.status !== "answered") break;
        const r = row(e, { action: "question_answered", target: p.document ? clip(p.document) : undefined, result: "ok", detail: answerDetail(p) });
        if (p.who) {
          r.who = { kind: "user", id: p.who.id };
          if (p.who.label) r.who.label = p.who.label;
          if (p.who.device) r.who.device = p.who.device;
          if (p.who.windowsUser) r.who.windowsUser = p.who.windowsUser;
        }
        add(r, i);
        break;
      }
      case "question.asked": {
        const p = e.payload as QuestionAskedPayload;
        // Only durable questions are audited; a blocking ask_user question is not (as before).
        if (!p.durable) break;
        add(row(e, { action: "question_asked", target: p.document ? clip(p.document) : undefined, result: "ok", detail: clip(p.question) }), i);
        break;
      }
      case "schedule.changed": {
        const p = e.payload as ScheduleChangedPayload;
        add(row(e, { action: "schedule_changed", target: p.projectId, result: "ok", detail: clip(`${p.change}: ${p.title}${p.when ? `, ${p.when}` : ""}`) }), i);
        break;
      }
      case "schedule.run": {
        const p = e.payload as ScheduleRunPayload;
        const skipped = p.phase === "skipped";
        add(row(e, { action: "schedule_run", target: p.target ? clip(p.target) : undefined, result: skipped ? "error" : "ok", detail: clip(scheduleRunDetail(p)) }), i);
        break;
      }
      case "rules.run": {
        const p = e.payload as RulesRunPayload;
        add(row(e, { action: "rules_run", target: p.target ? clip(p.target) : undefined, result: p.errors > 0 && p.errors === p.rules ? "error" : "ok", detail: clip(rulesRunDetail(p)) }), i);
        break;
      }
      case "cde.state": {
        const p = e.payload as CdeStatePayload;
        add(row(e, { action: "state_changed", target: clip(p.document), result: "ok", detail: clip(`${p.from ? `${p.from} -> ` : ""}${p.to}${p.revision ? `, revision ${p.revision}` : ""}${p.reason ? `: ${p.reason}` : ""}`) }), i);
        break;
      }
      default:
        break;
    }
  });

  // Time order; events at the same instant keep their stored order.
  rows.sort((a, b) => (a.row.ts < b.row.ts ? -1 : a.row.ts > b.row.ts ? 1 : a.i - b.i));
  return rows.map((r) => r.row);
}

export const AUDIT_CSV_COLUMNS = ["Time", "Chat", "Run", "Who kind", "Who", "Action", "Tool", "Risk", "Target", "Result", "Detail", "Role"] as const;

/** The audit rows as CSV (UTF-8 with a BOM so Excel reads Vietnamese text, CRLF lines). */
export function auditCsv(rows: AuditRow[]): string {
  const lines = [AUDIT_CSV_COLUMNS.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push([r.ts, r.conversationId, r.runId ?? "", r.who.kind, r.who.label ?? r.who.id, r.action, r.tool ?? "", r.risk ?? "", r.target ?? "", r.result, r.detail ?? "", r.role ?? ""].map(csvCell).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** Most rows one audit.list / audit.export call returns. */
export const AUDIT_LIST_MAX = 5000;

const IsoTime = z.string().min(1).refine((v) => !Number.isNaN(Date.parse(v)), "Not a date and time");

const AuditFilterSchema = z.object({
  since: IsoTime,
  until: IsoTime.optional(),
  projectId: z.string().min(1).optional(),
  /** Keep read-class tool calls (left out by default). */
  includeReads: z.boolean().optional(),
  limit: z.number().int().min(1).max(AUDIT_LIST_MAX).optional(),
});
export type AuditFilter = z.infer<typeof AuditFilterSchema>;

/** audit.list and audit.export: the PC's own UI only (DEVICE_NEVER_METHODS), never the CLI. */
export const AuditRequestSchemas = {
  /** Audit rows of every chat (and the device trail) for a time range, oldest first. */
  "audit.list": AuditFilterSchema,
  /** The same rows as `audit-<from>-<to>.csv` in the report export folder. */
  "audit.export": AuditFilterSchema,
};

/** An audit row with the title of its chat and the name of its project. */
export interface AuditListRow extends AuditRow {
  chatTitle?: string;
  projectName?: string;
}

export interface AuditResults {
  "audit.list": { rows: AuditListRow[]; truncated: boolean };
  "audit.export": { file: string; rows: number };
}
