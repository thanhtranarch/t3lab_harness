/**
 * The Teams RPCs (notify.teams.*, roadmap T23): a project's webhook URL (set, cleared, never read
 * back), a preview of the card, a test post and the post of an issue report or a run summary.
 * All of them are the person at the desktop's (USER_ONLY_METHODS, never a device or the CLI);
 * the posts also need confirm: true, which the UI sends from its confirm dialog.
 */
import {
  NotifyRequestSchemas,
  TeamsInboundRequestSchemas,
  type TeamsInboundResults,
  issueReportCard,
  runSummaryCard,
  summarizeRun,
  teamsMessageBytes,
  teamsMessageText,
  teamsTestCard,
  type NotifyResults,
  type RpcError,
  type TeamsCardLanguage,
  type TeamsMessage,
  type TeamsPostSource,
} from "@t3lab/protocol";
import type { z } from "zod";
import type { Store } from "../bus/store.js";
import type { TeamsNotifier } from "../notify/teams.js";
import { ReportError, type ReportService } from "../reports/reports.js";

export const isNotifyRpc = (m: string) => m.startsWith("notify.");

export interface NotifyService {
  teams: TeamsNotifier;
  store: Store;
  reports?: ReportService;
  /** The card language when the UI sends none (the UI language setting). */
  lang: () => TeamsCardLanguage;
  /** Questions from Teams (TM05, TM06): the policy, and the callback URL of the web connector. */
  inbound?: { allowed: () => boolean; callback: () => { callbackUrl?: string; listening: boolean } };
}

export class NotifyRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

const SCHEMAS = { ...NotifyRequestSchemas, ...TeamsInboundRequestSchemas };
type P<M extends keyof typeof SCHEMAS> = z.infer<(typeof SCHEMAS)[M]>;

function projectName(s: NotifyService, projectId: string): string {
  const p = s.store.getProject(projectId);
  if (!p) throw new NotifyRpcError("not_found", "Project not found");
  return p.name;
}

/** The message for a source, built from the store as report.export and the run summary do. */
export function buildTeamsMessage(s: NotifyService, projectId: string, source: TeamsPostSource, o: { maxRows?: number; lang: TeamsCardLanguage }): TeamsMessage {
  const name = projectName(s, projectId);
  if (source.kind === "run") {
    const summary = summarizeRun(s.store.runEvents(source.runId), { runId: source.runId });
    if (!summary) throw new NotifyRpcError("not_found", "Run not found");
    const chat = s.store.getConversation(summary.conversationId);
    if (chat?.projectId && chat.projectId !== projectId) throw new NotifyRpcError("bad_request", "This run belongs to another project.");
    return runSummaryCard(summary, { chatTitle: chat?.title ?? "", lang: o.lang });
  }
  if (!s.reports) throw new NotifyRpcError("internal", "Reports are not available");
  try {
    return issueReportCard(s.reports.build(source), { projectName: name, lang: o.lang, ...(o.maxRows ? { maxRows: o.maxRows } : {}) });
  } catch (err) {
    if (err instanceof ReportError) throw new NotifyRpcError(err.code, err.message);
    throw err;
  }
}

const shownRows = (m: TeamsMessage): number => m.attachments[0]?.content.body.filter((e) => e.type === "Container").length ?? 0;

export async function notifyRpc(d: { notify?: NotifyService }, method: string, raw: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const s = d.notify;
  if (!s) throw new NotifyRpcError("internal", "Teams posts are not available in this setup");
  const schema = (SCHEMAS as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new NotifyRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new NotifyRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const p = parsed.data as Record<string, unknown>;
  switch (method) {
    case "notify.teams.status":
      return s.teams.status() satisfies NotifyResults["notify.teams.status"];
    case "notify.teams.set": {
      const q = p as P<"notify.teams.set">;
      projectName(s, q.projectId);
      return s.teams.set(q.projectId, q.url) satisfies NotifyResults["notify.teams.set"];
    }
    case "notify.teams.options": {
      const q = p as P<"notify.teams.options">;
      projectName(s, q.projectId);
      return s.teams.setOptions(q.projectId, { approvalCards: q.approvalCards }) satisfies NotifyResults["notify.teams.options"];
    }
    case "notify.teams.inbound": {
      const cb = s.inbound?.callback() ?? { listening: false };
      return { outgoing: s.teams.outgoing(), allowed: s.inbound?.allowed() ?? false, listening: cb.listening, ...(cb.callbackUrl ? { callbackUrl: cb.callbackUrl } : {}) } satisfies TeamsInboundResults["notify.teams.inbound"];
    }
    case "notify.teams.setOutgoing": {
      const q = p as P<"notify.teams.setOutgoing">;
      projectName(s, q.projectId);
      if (q.key !== null && !(s.inbound?.allowed() ?? false)) return { ok: false, reason: "policy" } satisfies TeamsInboundResults["notify.teams.setOutgoing"];
      return s.teams.setOutgoingKey(q.projectId, q.key) satisfies TeamsInboundResults["notify.teams.setOutgoing"];
    }
    case "notify.teams.preview": {
      const q = p as P<"notify.teams.preview">;
      const m = buildTeamsMessage(s, q.projectId, q.source, { lang: q.lang ?? s.lang(), ...(q.maxRows ? { maxRows: q.maxRows } : {}) });
      const host = s.teams.entry(q.projectId)?.host;
      return { text: teamsMessageText(m), bytes: teamsMessageBytes(m), rows: shownRows(m), ...(host ? { host } : {}) } satisfies NotifyResults["notify.teams.preview"];
    }
    case "notify.teams.test": {
      const q = p as P<"notify.teams.test">;
      return (await s.teams.post(q.projectId, teamsTestCard(projectName(s, q.projectId), q.lang ?? s.lang()), signal)) satisfies NotifyResults["notify.teams.test"];
    }
    case "notify.teams.post": {
      const q = p as P<"notify.teams.post">;
      const m = buildTeamsMessage(s, q.projectId, q.source, { lang: q.lang ?? s.lang(), ...(q.maxRows ? { maxRows: q.maxRows } : {}) });
      return (await s.teams.post(q.projectId, m, signal)) satisfies NotifyResults["notify.teams.post"];
    }
    default:
      throw new NotifyRpcError("unknown_method", `Unknown method: ${method}`);
  }
}
