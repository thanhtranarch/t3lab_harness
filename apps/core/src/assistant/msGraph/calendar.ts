/**
 * Outlook calendar → assistant signals (card BA13, AB.4 "Outlook calendar"): the meetings of the next
 * 14 days (GET /me/calendarView, Calendars.Read), each one signal with its date as the due date. A
 * meeting that moves gives a new signal on the same thread. Read-only; untrusted text is data.
 */
import type { SignalDraft } from "../localSources.js";
import type { GraphClient } from "./graph.js";
import { isoUtc, plainText } from "./mail.js";

export const CALENDAR_DAYS = 14;
const MAX_PAGES = 10;

export interface GraphEvent {
  id: string;
  subject?: string | null;
  start?: { dateTime?: string | null } | null;
  end?: { dateTime?: string | null } | null;
  location?: { displayName?: string | null } | null;
  organizer?: { emailAddress?: { name?: string | null; address?: string | null } | null } | null;
  webLink?: string | null;
  onlineMeeting?: { joinUrl?: string | null } | null;
  onlineMeetingUrl?: string | null;
  isCancelled?: boolean | null;
  lastModifiedDateTime?: string | null;
}

/** The meetings from `now` to `now` + 14 days. */
export async function calendarEvents(graph: GraphClient, now: Date, signal?: AbortSignal): Promise<GraphEvent[]> {
  const start = now.toISOString();
  const end = new Date(now.getTime() + CALENDAR_DAYS * 86_400_000).toISOString();
  const q = new URLSearchParams({ startDateTime: start, endDateTime: end, $select: "subject,start,end,location,organizer,webLink,onlineMeeting,onlineMeetingUrl,isCancelled,lastModifiedDateTime", $top: "50" });
  let next: string | undefined = `/me/calendarView?${q.toString()}`;
  const out: GraphEvent[] = [];
  for (let i = 0; next && i < MAX_PAGES; i++) {
    const page: { value?: GraphEvent[]; "@odata.nextLink"?: string } = await graph.get(next, "calendar", { headers: { prefer: 'outlook.timezone="UTC"' }, ...(signal ? { signal } : {}) });
    out.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
  }
  return out;
}

/** One signal per meeting (not cancelled), keyed by the meeting and its start, so a moved meeting is new. */
export function eventSignal(projectId: string, e: GraphEvent, now: Date): SignalDraft | undefined {
  const start = isoUtc(e.start?.dateTime);
  if (!e.id || !start || e.isCancelled) return undefined;
  const subject = plainText(e.subject, 200) || "(no subject)";
  const where = plainText(e.location?.displayName, 120);
  const organizer = plainText(e.organizer?.emailAddress?.name, 100) || plainText(e.organizer?.emailAddress?.address, 200);
  const link = e.webLink && /^https:\/\//i.test(e.webLink) ? e.webLink : undefined;
  const join = [e.onlineMeeting?.joinUrl, e.onlineMeetingUrl].find((u): u is string => !!u && /^https:\/\/\S+$/i.test(u));
  const meeting = { name: subject, ...(organizer ? { organizer } : {}), ...(join ? { join } : {}), ...(link ? { link } : {}) };
  return {
    input: {
      projectId,
      source: "outlook",
      externalId: `event:${e.id}@${start}`,
      threadId: `event:${e.id}`,
      time: isoUtc(e.lastModifiedDateTime) ?? now.toISOString(),
      ...(organizer ? { author: organizer } : {}),
      title: `Meeting: ${subject}`,
      excerpt: [`${start.slice(0, 16).replace("T", " ")} UTC`, where].filter(Boolean).join(" · "),
      ...(link ? { link } : {}),
      kind: "fyi",
    },
    hints: { event: "new", itemTitle: subject, due: { date: start.slice(0, 10), from: "Outlook calendar" }, label: "Outlook calendar", meeting },
  };
}
