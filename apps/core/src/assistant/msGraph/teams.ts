/**
 * Teams channels and pinned chats → assistant signals (cards BA14, BA21; roadmap AB.4, AB.4.3).
 * Delegated Graph reads only: ChannelMessage.Read.All for the channels the user picked (an admin
 * grants it once), Chat.Read for the chats the user pinned to a project. A channel or chat that is
 * not on the project's list is never read.
 *
 * Microsoft allows polling a Teams resource once a day (AB.4.3), so each channel and chat is read at
 * most every TEAMS_POLL_MS; the first read takes the last FIRST_READ_DAYS days. A reply carries its
 * root message's id as the thread, so a thread's replies join one cluster.
 *
 * Message text is untrusted: HTML is reduced to plain text, cut short, kept as data, never obeyed.
 */
import type { TeamsChannelInfo, TeamsChatInfo } from "@t3lab/protocol";
import type { SignalDraft } from "../localSources.js";
import type { GraphClient } from "./graph.js";
import { isoUtc, mailKind, plainText } from "./mail.js";

interface Page<T> {
  value?: T[];
  "@odata.nextLink"?: string;
}

export interface GraphChatMessage {
  id: string;
  replyToId?: string | null;
  messageType?: string | null;
  createdDateTime?: string | null;
  lastModifiedDateTime?: string | null;
  deletedDateTime?: string | null;
  subject?: string | null;
  webUrl?: string | null;
  from?: { user?: { displayName?: string | null } | null; application?: { displayName?: string | null } | null } | null;
  body?: { contentType?: string | null; content?: string | null } | null;
  replies?: GraphChatMessage[];
}

/** Pages read per channel or chat per check, at most. */
const MAX_PAGES = 10;

/** HTML of a Teams message as plain text: tags out, the common entities decoded. */
export function htmlText(html: string | null | undefined, max = 500): string {
  const s = (html ?? "")
    .replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, " ")
    .replace(/<attachment\b[^>]*>.*?<\/attachment>/gis, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  return plainText(s, max);
}

async function pages<T>(graph: GraphClient, first: string, purpose: string, signal?: AbortSignal, max = MAX_PAGES): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = first;
  for (let i = 0; next && i < max; i++) {
    const page: Page<T> = await graph.get(next, purpose, signal ? { signal } : {});
    out.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
  }
  return out;
}

/** The channels of every team the signed-in account belongs to (Team.ReadBasic.All, Channel.ReadBasic.All). */
export async function listChannels(graph: GraphClient, signal?: AbortSignal): Promise<TeamsChannelInfo[]> {
  const teams = await pages<{ id: string; displayName?: string }>(graph, "/me/joinedTeams?$select=id,displayName", "teams", signal, 5);
  const out: TeamsChannelInfo[] = [];
  for (const t of teams.slice(0, 100)) {
    const channels = await pages<{ id: string; displayName?: string; membershipType?: string }>(graph, `/teams/${encodeURIComponent(t.id)}/channels?$select=id,displayName,membershipType`, "channels", signal, 3);
    for (const c of channels) {
      out.push({ teamId: t.id, channelId: c.id, team: plainText(t.displayName, 200) || t.id, channel: plainText(c.displayName, 200) || c.id, ...(c.membershipType ? { membership: c.membershipType } : {}) });
    }
  }
  return out;
}

/** The signed-in account's chats (Chat.Read), newest first: a topic, or the other people's names. */
export async function listChats(graph: GraphClient, me: string | undefined, signal?: AbortSignal): Promise<TeamsChatInfo[]> {
  const chats = await pages<{ id: string; topic?: string | null; chatType?: string; members?: { displayName?: string | null; email?: string | null }[] }>(
    graph, "/me/chats?$select=id,topic,chatType&$expand=members&$top=50", "chats", signal, 2,
  );
  const mine = me?.toLowerCase();
  return chats.map((c) => {
    const others = (c.members ?? []).filter((m) => !mine || (m.email ?? "").toLowerCase() !== mine).map((m) => plainText(m.displayName, 80)).filter(Boolean);
    return { id: c.id, name: plainText(c.topic, 200) || others.slice(0, 4).join(", ") || c.id, ...(c.chatType ? { type: c.chatType } : {}) };
  });
}

/** Messages of a channel with their replies (ChannelMessage.Read.All), newest root messages first. */
export async function channelMessages(graph: GraphClient, teamId: string, channelId: string, signal?: AbortSignal): Promise<GraphChatMessage[]> {
  return pages<GraphChatMessage>(graph, `/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages?$top=50&$expand=replies`, "channel messages", signal);
}

/** Messages of a chat changed since `since` (Chat.Read), newest first. */
export async function chatMessages(graph: GraphClient, chatId: string, since: string, signal?: AbortSignal): Promise<GraphChatMessage[]> {
  const filter = encodeURIComponent(`lastModifiedDateTime gt ${since}`);
  return pages<GraphChatMessage>(graph, `/chats/${encodeURIComponent(chatId)}/messages?$top=50&$orderby=lastModifiedDateTime desc&$filter=${filter}`, "chat messages", signal);
}

/** Root messages and their replies as one list; system events and deleted messages left out. */
export function flatten(messages: GraphChatMessage[]): GraphChatMessage[] {
  const out: GraphChatMessage[] = [];
  for (const m of messages) {
    out.push(m);
    for (const r of m.replies ?? []) out.push({ ...r, replyToId: r.replyToId ?? m.id });
  }
  return out.filter((m) => m.id && !m.deletedDateTime && (m.messageType ?? "message") === "message");
}

/** One signal for one message. `where` names the channel or chat; the thread is the root message. */
export function teamsSignal(projectId: string, m: GraphChatMessage, where: { source: "teams-channel" | "teams-chat"; scope: string; label: string }): SignalDraft | undefined {
  const time = isoUtc(m.createdDateTime);
  if (!time) return undefined;
  const text = htmlText(m.body?.content, 500);
  const subject = plainText(m.subject, 200);
  if (!text && !subject) return undefined;
  const author = plainText(m.from?.user?.displayName ?? m.from?.application?.displayName, 100);
  const link = m.webUrl && /^https:\/\//i.test(m.webUrl) ? m.webUrl : undefined;
  const title = subject || text.slice(0, 120);
  return {
    input: {
      projectId,
      source: where.source,
      externalId: `${where.scope}:${m.id}`,
      threadId: `${where.scope}:${m.replyToId ?? m.id}`,
      time,
      ...(author ? { author } : {}),
      title,
      excerpt: text,
      ...(link ? { link } : {}),
      kind: mailKind(subject, text),
    },
    hints: { event: "new", itemTitle: title, label: where.label },
  };
}
