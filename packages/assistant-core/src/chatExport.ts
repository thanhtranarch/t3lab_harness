/**
 * WhatsApp "Export chat" import (roadmap/ab-bim-assistant.md AB.4.2 W1, card BA40). The user exports
 * a chat with WhatsApp's own menu and drops the .txt here: no unofficial client, nothing logs in as
 * the user. Lines are parsed into messages; only messages that ask for work, ask a question, record a
 * decision or name a date become signals. The text stays data (BA15).
 */
import { fold } from "./text.js";
import { dueFromText } from "./taskBasics.js";
import type { SignalKind } from "./signals.js";

export interface ChatMessage {
  /** Local date-time as written in the export, `YYYY-MM-DDTHH:MM`. */
  at: string;
  author: string;
  text: string;
  /** File names WhatsApp listed for media ("IMG-2026…jpg"); the media itself is not read. */
  attachments: string[];
}

export interface ChatParse {
  messages: ChatMessage[];
  /** How the dates were read: day first (Vietnam, Europe) or month first (US). */
  order: "dmy" | "mdy";
  /** Lines that were not part of any message (headers, notices). */
  skipped: number;
}

/**
 * One message line, Android or iPhone style:
 *   `17/12/2026, 09:41 - Lan: text`        `12/17/26, 9:41 AM - Lan: text`
 *   `[17/12/2026, 09:41:05] Lan: text`     `[17.12.26, 09:41:05] Lan: text`
 */
const LINE = /^\u200e?\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?|SA|CH|sa|ch)?\]?\s*(?:-\s+)?([^:]{1,80}?):\s?(.*)$/;
/** System notices that have no author ("Messages and calls are end-to-end encrypted"). */
const NOTICE = /^\u200e?\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}:\d{2}/;
const MEDIA = /<(?:attached|đính kèm):\s*([^>]+)>|^([\w.-]+\.(?:jpe?g|png|webp|heic|pdf|docx?|xlsx?|dwg|rvt|mp4|opus|m4a))\s*\((?:file attached|tệp đính kèm)\)/i;
const OMITTED = /^\u200e?<?(?:media omitted|image omitted|video omitted|audio omitted|document omitted|sticker omitted|gif omitted|đã bỏ qua tệp phương tiện|hình ảnh bị bỏ qua)>?$/i;

const pad = (n: number) => String(n).padStart(2, "0");

/** Reads an exported chat. Dates are day first unless a line proves month first (a second number over 12). */
export function parseWhatsAppExport(text: string): ChatParse {
  const lines = text.replace(/\r\n?/g, "\n").replace(/[\u202f\u00a0]/g, " ").split("\n");
  let dayFirst = 0;
  let monthFirst = 0;
  for (const l of lines) {
    const m = LINE.exec(l);
    if (!m) continue;
    if (Number(m[1]) > 12) dayFirst++;
    if (Number(m[2]) > 12) monthFirst++;
  }
  const order: "dmy" | "mdy" = monthFirst > dayFirst ? "mdy" : "dmy";
  const messages: ChatMessage[] = [];
  let skipped = 0;
  for (const raw of lines) {
    const l = raw.replace(/\u200e/g, "");
    const m = LINE.exec(l);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      const day = order === "dmy" ? a : b;
      const month = order === "dmy" ? b : a;
      const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      let h = Number(m[4]);
      const ap = m[7]?.toLowerCase().replace(/[.\s]/g, "");
      if (ap === "pm" || ap === "ch") h = h % 12 + 12;
      else if (ap === "am" || ap === "sa") h = h % 12;
      const at = `${y}-${pad(month)}-${pad(day)}T${pad(h)}:${m[5]}`;
      const msg: ChatMessage = { at, author: m[8]!.trim(), text: "", attachments: [] };
      addBody(msg, m[9] ?? "");
      messages.push(msg);
    } else if (NOTICE.test(l)) skipped++;
    else if (messages.length && l.trim()) addBody(messages[messages.length - 1]!, l);
    else if (l.trim()) skipped++;
  }
  return { messages, order, skipped };
}

function addBody(msg: ChatMessage, line: string): void {
  const t = line.trim();
  if (!t) return;
  const media = MEDIA.exec(t);
  if (media) {
    msg.attachments.push((media[1] ?? media[2] ?? "").trim());
    const rest = t.replace(MEDIA, "").trim();
    if (rest) msg.text = msg.text ? `${msg.text}\n${rest}` : rest;
    return;
  }
  if (OMITTED.test(t)) return;
  msg.text = msg.text ? `${msg.text}\n${t}` : t;
}

const WORK = /\b(?:please|pls|can you|could you|need(?:s|ed)? to|must|check|send|update|revise|fix|resubmit|issue|coordinate|confirm|nho|giup|can phai|can gui|kiem tra|gui|sua|cap nhat|chinh|bo sung|xac nhan|phoi hop|lam lai)\b/;
const DECISION = /\b(?:decided|approved|agreed|go with|chot|da duyet|thong nhat|quyet dinh)\b/;

/** What a chat message is for the assistant; undefined: small talk, not a signal. */
export function chatMessageKind(text: string, today: string): SignalKind | undefined {
  const f = fold(text);
  if (!f.trim()) return undefined;
  if (DECISION.test(f)) return "decision";
  if (/\?\s*$/.test(text.trim())) return "question";
  if (WORK.test(f)) return "request";
  if (dueFromText(text, today)) return "deadline";
  return undefined;
}

/** A short stable id of a message (author, time and text): the same export dropped twice adds nothing new. */
export function messageKey(m: Pick<ChatMessage, "at" | "author" | "text">): string {
  // FNV-1a, two 32-bit lanes: enough to tell messages of one project apart; not a security hash.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  const s = `${m.at}\u0000${m.author}\u0000${m.text}`;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
