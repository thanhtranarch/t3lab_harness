/**
 * Reply draft (roadmap/al-tasks-assistant-switches.md AL.4.3, card BA48). Pure, no model.
 *
 * A card whose newest line is a question or a request gets a short answer to start from, put together
 * from the card's own lines: what was asked, what was decided, the due date and what is still missing.
 * Every sentence cites the signals it rests on, and nothing is promised for the person. It is a text to
 * copy: nothing is sent here.
 */
import type { Card, TimelineLine } from "./cards.js";
import { clampText } from "./signals.js";
import { missingInfo } from "./whoToAsk.js";

export interface ReplySentence {
  text: string;
  /** The card's signals the sentence rests on (at least one). */
  signalIds: string[];
}

export interface ReplyDraft {
  /** Who asked, as the source names them. */
  to?: string;
  sentences: ReplySentence[];
  /** The sentences as one message. */
  text: string;
}

/** Decisions quoted at most. */
const MAX_DECISIONS = 2;

const newestFirst = (lines: readonly TimelineLine[]) => [...lines].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));

/**
 * The line to answer: the card's newest one, when it is a question or a request. A Harness issue is a
 * record, not a message from someone, so its lines are passed over.
 */
export function lineToAnswer(card: Pick<Card, "timeline">): TimelineLine | undefined {
  const line = newestFirst(card.timeline.filter((l) => l.source !== "issue"))[0];
  return line && (line.kind === "question" || line.kind === "request") ? line : undefined;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-12-18` → "18 Dec 2026" or "18/12/2026". */
function dayText(date: string, lang: "en" | "vi"): string {
  const [y, m, d] = date.split("-");
  return lang === "vi" ? `${d}/${m}/${y}` : `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** The draft, or undefined when the card has no line to answer. `dayOf` gives the local date of an ISO time. */
export function replyDraft(card: Card, lang: "en" | "vi", dayOf: (iso: string) => string = (iso) => iso.slice(0, 10)): ReplyDraft | undefined {
  const line = lineToAnswer(card);
  if (!line) return undefined;
  const vi = lang === "vi";
  const day = (iso: string) => dayText(dayOf(iso), lang);
  const quote = (text: string) => `"${clampText(text, 160)}"`;
  const to = line.author?.trim();
  const question = line.kind === "question";
  const sentences: ReplySentence[] = [];
  const add = (text: string, signalId: string) => sentences.push({ text, signalIds: [signalId] });

  const hi = vi ? (to ? `Chào ${to}, ` : "Chào bạn, ") : to ? `Hi ${to}, ` : "Hi, ";
  add(`${hi}${vi ? `về ${question ? "câu hỏi" : "yêu cầu"} ngày` : `about your ${question ? "question" : "request"} of`} ${day(line.time)}: ${quote(line.text)}.`, line.signalId);

  for (const d of newestFirst(card.timeline.filter((l) => l.kind === "decision")).slice(0, MAX_DECISIONS)) {
    const who = d.author ? `${d.author}, ${day(d.time)}` : day(d.time);
    add(vi ? `Đã chốt: ${quote(d.text)} (${who}).` : `Decided: ${quote(d.text)} (${who}).`, d.signalId);
  }
  // A date the person set by hand has no source to cite, so it stays out.
  if (card.kind === "task" && card.due?.signalId) add(vi ? `Hạn đang ghi là ${dayText(card.due.date, lang)}.` : `The due date noted is ${dayText(card.due.date, lang)}.`, card.due.signalId);

  const needs = missingInfo(card).needs.map((n) => n[lang]).join(", ");
  if (needs) add(vi ? `Bạn cho mình xin thêm: ${needs}?` : `Could you confirm: ${needs}?`, line.signalId);

  return { ...(to ? { to } : {}), sentences, text: sentences.map((s) => s.text).join(" ") };
}
