/**
 * Outlook mail → assistant signals (card BA13, AB.4 "Outlook mail"). Delegated Graph reads only
 * (Mail.Read): the folder list, and the message delta of each folder the user picked, with the
 * deltaLink kept per folder so the next read gets only what changed. One new message → one signal.
 *
 * The subject, sender and body preview are untrusted text from outside: they are cut short, kept as
 * data and shown, never obeyed (AB.9). The full mail stays in Outlook; the card links to it.
 */
import type { OutlookFolder, OutlookSettings } from "@t3lab/protocol";
import type { SignalDraft } from "../localSources.js";
import type { GraphClient } from "./graph.js";

export const MESSAGE_SELECT = "subject,from,receivedDateTime,bodyPreview,webLink,hasAttachments,conversationId";
/** Pages read per folder per check, at most (a very large first read continues at the next check). */
const MAX_PAGES = 20;

export interface GraphMessage {
  id: string;
  subject?: string | null;
  from?: { emailAddress?: { name?: string | null; address?: string | null } | null } | null;
  receivedDateTime?: string | null;
  bodyPreview?: string | null;
  webLink?: string | null;
  hasAttachments?: boolean | null;
  conversationId?: string | null;
  "@removed"?: unknown;
}

interface Page<T> {
  value?: T[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

/** Control characters out, spaces folded: text from a mail is shown as plain data. */
export function plainText(s: string | null | undefined, max = 500): string {
  return (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Graph date-times without a zone are UTC (Prefer: outlook.timezone="UTC"); always an ISO string with Z. */
export function isoUtc(s: string | null | undefined): string | undefined {
  if (!s) return undefined;
  const t = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** The signed-in account's mail folders (top level), for the settings list. */
export async function listMailFolders(graph: GraphClient, signal?: AbortSignal): Promise<OutlookFolder[]> {
  const out: OutlookFolder[] = [];
  let next: string | undefined = "/me/mailFolders?$select=id,displayName,totalItemCount&$top=100";
  for (let i = 0; next && i < 5; i++) {
    const page: Page<{ id: string; displayName?: string; totalItemCount?: number }> = await graph.get(next, "folders", signal ? { signal } : {});
    for (const f of page.value ?? []) out.push({ id: f.id, name: plainText(f.displayName, 200) || f.id, ...(typeof f.totalItemCount === "number" ? { total: f.totalItemCount } : {}) });
    next = page["@odata.nextLink"];
  }
  return out;
}

/**
 * The messages of one folder since `deltaLink` (or, without one, the first read: received since
 * `since`), following nextLinks to the new deltaLink. `deltaLink` is undefined when the page limit
 * stopped the read: the caller keeps the last nextLink to continue.
 */
export async function mailDelta(graph: GraphClient, folderId: string, from: { deltaLink?: string; since?: string }, signal?: AbortSignal): Promise<{ messages: GraphMessage[]; deltaLink?: string; nextLink?: string }> {
  const first = `/me/mailFolders/${encodeURIComponent(folderId)}/messages/delta?$select=${MESSAGE_SELECT}${from.since ? `&$filter=${encodeURIComponent(`receivedDateTime ge ${from.since}`)}` : ""}`;
  let next: string | undefined = from.deltaLink ?? first;
  const messages: GraphMessage[] = [];
  for (let i = 0; next && i < MAX_PAGES; i++) {
    const page: Page<GraphMessage> = await graph.get(next, "mail", { headers: { prefer: "odata.maxpagesize=50" }, ...(signal ? { signal } : {}) });
    messages.push(...(page.value ?? []));
    if (page["@odata.deltaLink"]) return { messages, deltaLink: page["@odata.deltaLink"] };
    next = page["@odata.nextLink"];
  }
  return { messages, ...(next ? { nextLink: next } : {}) };
}

/** The sender domain and subject tag filter of a project; an empty filter takes every message. */
export function mailFilter(s: Pick<OutlookSettings, "senderDomains" | "subjectTag">): (m: GraphMessage) => boolean {
  const domains = s.senderDomains.map((d) => d.toLowerCase().replace(/^@/, ""));
  const tag = s.subjectTag?.trim().toLowerCase();
  return (m) => {
    const addr = (m.from?.emailAddress?.address ?? "").toLowerCase();
    const host = addr.slice(addr.lastIndexOf("@") + 1);
    if (domains.length && !domains.some((d) => host === d || host.endsWith(`.${d}`))) return false;
    if (tag && !(m.subject ?? "").toLowerCase().includes(tag)) return false;
    return true;
  };
}

const QUESTION = /\?|\bRFI\b/i;
const REQUEST = /\b(please|pls|kindly|request|deadline|due|asap|urgent|action required)\b|vui lòng|đề nghị|yêu cầu|nhờ|hạn chót|gấp/i;

/** What a mail most likely is, by plain words only (no model): a question, a request, or for information. */
export function mailKind(subject: string, preview: string): "question" | "request" | "fyi" {
  if (QUESTION.test(subject)) return "question";
  if (REQUEST.test(subject) || REQUEST.test(preview)) return "request";
  return "fyi";
}

/** One signal for one new message. Undefined for a removed item or one without a time. */
export function mailSignal(projectId: string, m: GraphMessage, folderName?: string): SignalDraft | undefined {
  if (m["@removed"] || !m.id) return undefined;
  const time = isoUtc(m.receivedDateTime);
  if (!time) return undefined;
  const subject = plainText(m.subject, 200) || "(no subject)";
  const preview = plainText(m.bodyPreview, 500);
  const sender = plainText(m.from?.emailAddress?.name, 100) || plainText(m.from?.emailAddress?.address, 200);
  const link = m.webLink && /^https:\/\//i.test(m.webLink) ? m.webLink : undefined;
  return {
    input: {
      projectId,
      source: "outlook",
      externalId: m.id,
      ...(m.conversationId ? { threadId: m.conversationId } : {}),
      time,
      ...(sender ? { author: sender } : {}),
      title: subject,
      excerpt: preview,
      ...(link ? { link } : {}),
      kind: mailKind(subject, preview),
    },
    hints: { event: "new", itemTitle: subject, ...(folderName ? { label: folderName } : {}) },
  };
}
