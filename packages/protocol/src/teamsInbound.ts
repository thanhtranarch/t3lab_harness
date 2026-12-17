/**
 * Asking the Harness from a Microsoft Teams channel (roadmap/p-teams.md phase B, cards TM05 and TM06).
 *
 * A team owner adds an **outgoing webhook** to the team (Teams: Manage team → Apps → Create an
 * outgoing webhook). Teams shows a security key once; the user pastes it in Connections → Teams for
 * one project. An @mention of the webhook in a channel of that team then makes Teams POST the
 * message to the callback URL, which is the web connector's public address (the user's own tunnel)
 * plus TEAMS_OUTGOING_PATH. The Core's `/teams/outgoing` (apps/core/src/notify/inbound.ts):
 *
 * 1. checks the HMAC over the raw body before it parses anything, against every saved key (the key
 *    that matches names the project);
 * 2. refuses a message id it saw in the last TEAMS_REPLAY_WINDOW_MS and a timestamp outside it;
 * 3. answers within TEAMS_ACK_MS with a short "working on it" text (Teams gives up after 5 s);
 * 4. runs one **read-only** turn of the Assistant in the project's Teams chat, and posts the answer
 *    as a card through the project's Workflows URL (notify/teams.ts). Nothing is ever written from
 *    here: write tools are not offered, and the chat is marked as a read-only remote caller's.
 *
 * Facts this rests on, from Microsoft Learn "Create outgoing webhooks" (read 2026-12-10, P.2), and
 * NOT checked in a real team yet (TM02 open; TM07 is the owner's real test):
 * - [ASSUMPTION] The header is `Authorization: HMAC <base64>`, the HMAC-SHA256 of the raw request
 *   body (UTF-8 bytes as sent) with the Base64-decoded security key, Base64-encoded.
 * - [ASSUMPTION] The body is a Bot Framework message activity: `type` "message", `id`, `timestamp`
 *   (ISO), `text` with the mention as `<at>Name</at>`, `from.name`, `channelData.teamsTeamId`.
 * - [ASSUMPTION] The synchronous answer `{ "type": "message", "text": "…" }` shows as a reply in the
 *   thread, and Teams waits at most 5 seconds for it.
 * - [ASSUMPTION] Outgoing webhooks work in standard channels; private and shared channels are not
 *   known (TM02).
 */
import { z } from "zod";
import { ADAPTIVE_CARD_CONTENT_TYPE, ADAPTIVE_CARD_VERSION, TEAMS_CARD_MAX_BYTES, cardText, teamsMessageBytes, type AdaptiveElement, type TeamsCardLanguage, type TeamsMessage } from "./teamsCard.js";

/** The path on the web connector's listener (127.0.0.1:47383, behind the user's tunnel). */
export const TEAMS_OUTGOING_PATH = "/teams/outgoing";
/** Teams waits this long for the answer to its POST; the Core answers well before. */
export const TEAMS_ACK_MS = 5_000;
/** A message id seen in this window is a replay; a timestamp further away than this is refused too. */
export const TEAMS_REPLAY_WINDOW_MS = 10 * 60_000;
/** A timestamp may be this far ahead of the PC's clock (clock skew). */
export const TEAMS_CLOCK_SKEW_MS = 5 * 60_000;
/** The largest body read; a Teams message activity is a few KB. */
export const TEAMS_OUTGOING_MAX_BYTES = 256 * 1024;
/** Questions per project per minute, and at once per project (our own limit, apart from the listener's). */
export const TEAMS_INBOUND_PER_MINUTE = 6;
export const TEAMS_INBOUND_AT_ONCE = 1;
/** A turn from Teams is stopped after this long (nobody may be at the PC to answer an approval). */
export const TEAMS_TURN_MAX_MS = 5 * 60_000;
/** The longest question passed on to the agent. */
export const TEAMS_QUESTION_MAX = 2_000;
/** The answer's text on the card is cut here (the card must stay under TEAMS_CARD_MAX_BYTES). */
export const TEAMS_ANSWER_MAX = 12_000;
/** The title of the project's chat that Teams questions run in. */
export const TEAMS_CHAT_TITLE = "Microsoft Teams";

/** Prefix of the keychain name of a project's outgoing-webhook key. */
export const TEAMS_OUT_KEY_PREFIX = "T3_TEAMS_OUT_";
/** The keychain name of a project's outgoing-webhook key: `proj_01J…` → `T3_TEAMS_OUT_01J…` (src-tauri secrets.rs computes the same). */
export const teamsOutgoingKeyRef = (projectId: string): string =>
  `${TEAMS_OUT_KEY_PREFIX}${projectId.replace(/^proj_/, "").toUpperCase().replace(/[^A-Z0-9]/g, "_").slice(0, 64)}`;

/** Why a key was refused. */
export type TeamsKeyRefusal = "policy" | "bad_key";

/**
 * A pasted security key: Base64 (standard alphabet, padding optional, spaces around it dropped)
 * that decodes to 16–128 bytes. [ASSUMPTION] Teams shows a Base64 key of 32 bytes or more.
 */
export function checkOutgoingKey(raw: string): { ok: true; key: string } | { ok: false; reason: "bad_key" } {
  const key = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key)) return { ok: false, reason: "bad_key" };
  const unpadded = key.replace(/=+$/, "");
  if (unpadded.length % 4 === 1) return { ok: false, reason: "bad_key" };
  const bytes = Math.floor((unpadded.length * 3) / 4);
  if (bytes < 16 || bytes > 128) return { ok: false, reason: "bad_key" };
  return { ok: true, key };
}

/** The parts of a Teams message activity the Core reads. Everything else is ignored. */
export const TeamsActivitySchema = z.object({
  type: z.string(),
  id: z.string().min(1).max(200),
  timestamp: z.string().max(64).optional(),
  text: z.string().max(100_000).optional(),
  from: z.object({ name: z.string().max(200).optional(), aadObjectId: z.string().max(100).optional() }).passthrough().optional(),
  channelData: z.object({ teamsTeamId: z.string().max(300).optional(), teamsChannelId: z.string().max(300).optional() }).passthrough().optional(),
}).passthrough();
export type TeamsActivity = z.infer<typeof TeamsActivitySchema>;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/**
 * The question in an activity's text: the `<at>…</at>` mentions and every other HTML tag dropped,
 * entities decoded, white space collapsed, capped at TEAMS_QUESTION_MAX.
 */
export function teamsQuestion(text: string | undefined): string {
  if (!text) return "";
  const plain = text
    .replace(/<at\b[^>]*>[\s\S]*?<\/at>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  return plain.length > TEAMS_QUESTION_MAX ? `${plain.slice(0, TEAMS_QUESTION_MAX - 1)}…` : plain;
}

/** What the synchronous answer to Teams says, by case. */
export type TeamsAckKind = "working" | "busy" | "empty" | "no_url" | "rate_limited" | "off";

const ACK: Record<TeamsCardLanguage, Record<TeamsAckKind, string>> = {
  en: {
    working: "Working on it. The answer is posted in this channel when it is ready (read-only: nothing is changed).",
    busy: "Harness is still answering the last question for this project. Ask again in a minute.",
    empty: "Ask a question after the mention, for example: how many doors on level 2 have no fire rating?",
    no_url: "This project has no Workflows URL in Harness, so the answer cannot be posted here. Set one in Connections → Teams.",
    rate_limited: "Too many questions in a short time. Ask again in a minute.",
    off: "Questions from Teams are turned off for this project in Harness.",
  },
  vi: {
    working: "Đang xử lý. Câu trả lời sẽ được đăng vào kênh này khi xong (chỉ đọc: không thay đổi gì).",
    busy: "Harness vẫn đang trả lời câu hỏi trước của dự án này. Hãy hỏi lại sau một phút.",
    empty: "Hãy viết câu hỏi sau phần nhắc tên, ví dụ: tầng 2 có bao nhiêu cửa chưa có cấp chống cháy?",
    no_url: "Dự án này chưa có URL Workflows trong Harness nên không đăng được câu trả lời vào đây. Hãy đặt URL trong Kết nối → Teams.",
    rate_limited: "Quá nhiều câu hỏi trong thời gian ngắn. Hãy hỏi lại sau một phút.",
    off: "Câu hỏi từ Teams đang tắt cho dự án này trong Harness.",
  },
};

/** The synchronous answer to Teams' POST: a plain text message (shown as a reply in the thread). */
export function teamsAck(kind: TeamsAckKind, lang: TeamsCardLanguage = "en"): { type: "message"; text: string } {
  return { type: "message", text: ACK[lang][kind] };
}

const ANSWER = {
  en: {
    title: "Answer from T3Lab Harness",
    failed: "Harness could not answer",
    asked: (who: string) => (who ? `${who} asked:` : "Question:"),
    model: "Model",
    data: "Data used",
    noTools: "No tools (the model's own text)",
    note: "Read-only: nothing was changed. Paths are shortened to file names.",
    cut: "… (cut: open the Microsoft Teams chat of the project in Harness for the full answer)",
  },
  vi: {
    title: "Câu trả lời từ T3Lab Harness",
    failed: "Harness không trả lời được",
    asked: (who: string) => (who ? `${who} hỏi:` : "Câu hỏi:"),
    model: "Mô hình",
    data: "Dữ liệu đã dùng",
    noTools: "Không dùng công cụ (chỉ văn bản của mô hình)",
    note: "Chỉ đọc: không thay đổi gì. Đường dẫn được rút gọn thành tên tệp.",
    cut: "… (đã cắt: mở cuộc trò chuyện Microsoft Teams của dự án trong Harness để xem đủ)",
  },
} as const;

export interface TeamsAnswerCardInput {
  question: string;
  /** The display name of the person who asked (from the activity), if any. */
  askedBy?: string;
  /** The answer; with `failed` set, why there is none. */
  answer: string;
  failed?: boolean;
  /** The model that answered, as people read it (no account id). */
  model?: string;
  /** The tools the turn called, by name (read tools only). */
  tools?: string[];
  projectName?: string;
  lang?: TeamsCardLanguage;
}

/**
 * The answer as a card: the question, the answer (absolute paths shortened to their file name),
 * which model and which tools gave it, and the read-only note. Kept under TEAMS_CARD_MAX_BYTES by
 * cutting the answer.
 */
export function teamsAnswerCard(i: TeamsAnswerCardInput): TeamsMessage {
  const L = ANSWER[i.lang ?? "en"];
  const tools = [...new Set(i.tools ?? [])];
  const build = (max: number): TeamsMessage => {
    const full = cardText(i.answer, Number.MAX_SAFE_INTEGER);
    const answer = full.length > max ? `${full.slice(0, max)}${L.cut}` : full;
    const facts = [
      ...(i.model ? [{ title: L.model, value: cardText(i.model, 120) }] : []),
      { title: L.data, value: tools.length ? cardText(tools.join(", "), 400) : L.noTools },
    ];
    const body: AdaptiveElement[] = [
      { type: "TextBlock", text: i.failed ? L.failed : L.title, weight: "Bolder", size: "Medium", wrap: true, ...(i.failed ? { color: "Attention" as const } : {}) },
      ...(i.projectName ? [{ type: "TextBlock" as const, text: cardText(i.projectName, 120), isSubtle: true, spacing: "None" as const, wrap: true }] : []),
      { type: "TextBlock", text: `${L.asked(cardText(i.askedBy, 80))} ${cardText(i.question, 500)}`, isSubtle: true, wrap: true },
      { type: "TextBlock", text: answer || "…", wrap: true },
      { type: "FactSet", facts },
      { type: "TextBlock", text: L.note, isSubtle: true, wrap: true, size: "Small" },
    ];
    return {
      type: "message",
      attachments: [{ contentType: ADAPTIVE_CARD_CONTENT_TYPE, contentUrl: null, content: { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: ADAPTIVE_CARD_VERSION, msteams: { width: "Full" }, body } }],
    };
  };
  let max = TEAMS_ANSWER_MAX;
  let card = build(max);
  while (teamsMessageBytes(card) > TEAMS_CARD_MAX_BYTES && max > 200) {
    max = Math.floor(max / 2);
    card = build(max);
  }
  return card;
}

/* ── The outgoing-webhook key per project (TM06): notify.teams.setOutgoing ── */

export interface TeamsOutgoingEntry {
  projectId: string;
  setAt: string;
}

/** What Connections → Teams shows about questions from Teams. */
export interface TeamsInboundStatus {
  /** Projects with a saved key (never the key). */
  outgoing: TeamsOutgoingEntry[];
  /** The IT policy allows questions from Teams (teamsInbound and teamsPosts are not "off"). */
  allowed: boolean;
  /** The callback URL to give Teams: the web connector's public address + TEAMS_OUTGOING_PATH; undefined while none is saved. */
  callbackUrl?: string;
  /** The web connector's listener is open (its switch is on and the policy allows it). */
  listening: boolean;
}

export const TeamsInboundRequestSchemas = {
  /** Which projects take questions from Teams, the callback URL, and whether the listener is open. */
  "notify.teams.inbound": z.object({}),
  /** Saves (after the check) or, with null, removes a project's outgoing-webhook key. The Core keeps it in the OS keychain through the Shell. */
  "notify.teams.setOutgoing": z.object({ projectId: z.string().min(1).max(100), key: z.string().max(1000).nullable() }),
};

export interface TeamsInboundResults {
  "notify.teams.inbound": TeamsInboundStatus;
  "notify.teams.setOutgoing": { ok: true; entry: TeamsOutgoingEntry | null } | { ok: false; reason: TeamsKeyRefusal };
}
