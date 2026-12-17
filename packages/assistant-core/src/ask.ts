/**
 * Ask the assistant (roadmap/ab-bim-assistant.md AB.2.2 and AB.2.4, card BA34). Pure and read-only:
 * questions about the cards ("what is overdue on L12?", "việc của Minh tuần này?", "anything about
 * RFI-031?") are answered by rules over the cards, and every sentence cites the cards it uses as
 * [1]..[n]. No model is needed; a model that rewords the answer (only with the user's consent, AB.2.2)
 * must keep the citations. Text from the cards is source data, never instructions.
 */
import type { Card, TaskCard } from "./cards.js";
import { isOpen } from "./cards.js";
import { idsIn, wordsOf } from "./context.js";
import { hintsFromText } from "./hints.js";
import { isSnoozed } from "./taskBasics.js";
import { personOf, waitingOn } from "./team.js";
import { fold, shiftDate } from "./text.js";
import { weekStart } from "./week.js";
import { isInDiscipline, isWithinZone, zoneLabel, type ZoneIndex } from "./zones.js";

export type AskIntent = "overdue" | "due_today" | "this_week" | "waiting" | "decisions" | "snoozed" | "done" | "open" | "search";

export interface AskQuery {
  intent: AskIntent;
  zone?: string;
  discipline?: string;
  person?: string;
  ids: string[];
  words: string[];
}

const INTENTS: [AskIntent, RegExp][] = [
  ["overdue", /\b(?:overdue|late|behind|qua han|tre han|bi tre)\b/],
  ["due_today", /\b(?:due today|today|hom nay)\b/],
  ["this_week", /\b(?:this week|tuan nay)\b/],
  ["waiting", /\b(?:waiting|not accepted|declined|dang cho|chua nhan|tu choi)\b/],
  ["decisions", /\b(?:decided|decision|decisions|approved|quyet dinh|chot|da duyet)\b/],
  ["snoozed", /\b(?:snoozed|hoan lai|da hoan)\b/],
  ["done", /\b(?:done|finished|completed|da xong|hoan thanh)\b/],
  ["open", /\b(?:open|to do|todo|what should i|what do i|viec nao|con viec|dang mo)\b/],
];

const QUESTION_WORDS = new Set(["what", "which", "who", "anything", "about", "show", "list", "tasks", "task", "cards", "card", "there", "any", "have", "need", "needs", "does", "this", "week", "today", "overdue", "late", "open", "done", "viec", "nao", "gi", "cua", "co", "khong", "tuan", "nay", "hom", "han", "qua", "can", "ve", "should", "was", "were", "other", "others", "waiting", "decided", "snoozed", "due", "thi", "the", "nhung", "cac", "lam", "dang", "mo", "nhe", "and", "with", "for", "from", "anything", "something"]);

/** Reads a question into a query: an intent, a zone, a discipline, a person, ids and the remaining words. */
export function parseQuestion(q: string, o: { zones?: ZoneIndex; people?: readonly string[] } = {}): AskQuery {
  const f = fold(q);
  const intent = INTENTS.find(([, re]) => re.test(f))?.[0] ?? "search";
  const h = hintsFromText(q, o.zones ? { zones: o.zones } : {});
  const person = (o.people ?? []).filter((p) => new RegExp(`(?:^|[^a-z])${fold(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[^a-z]|$)`).test(f)).sort((a, b) => b.length - a.length)[0];
  const ids = idsIn(q);
  const skip = new Set([...QUESTION_WORDS, ...(person ? [...wordsOf(person)] : [])]);
  const words = [...wordsOf(q)].filter((w) => !skip.has(w) && !/^l\d+$|^b\d+$|^tang$|^level$/.test(w));
  return {
    intent,
    ...(h.zones[0] ? { zone: h.zones[0].value } : {}),
    ...(h.disciplines[0] ? { discipline: h.disciplines[0].value } : {}),
    ...(person ? { person } : {}),
    ids,
    words: intent === "search" ? words : [],
  };
}

export interface AskAnswer {
  query: AskQuery;
  sentences: { text: string; cites: number[] }[];
  sources: { n: number; cardId: string; title: string; link?: string }[];
  cardIds: string[];
}

const textOf = (c: Card) => `${c.title} ${c.summary.map((s) => s.text).join(" ")} ${c.timeline.map((l) => l.text).join(" ")}`;

/** Answers a question from the cards. `now` and `today` are the caller's clock. */
export function answerQuestion(question: string, cards: readonly Card[], o: { now: string; today: string; zones?: ZoneIndex; people?: readonly string[]; lang?: "en" | "vi"; limit?: number }): AskAnswer {
  const parsedQ = parseQuestion(question, o);
  // "What should Huy do?": no state and no words left, so the person's open tasks.
  const q: AskQuery = parsedQ.intent === "search" && !parsedQ.words.length && !parsedQ.ids.length ? { ...parsedQ, intent: "open" } : parsedQ;
  const vi = o.lang === "vi";
  const end = shiftDate(weekStart(o.today), 6);
  const tasks = cards.filter((c): c is TaskCard => c.kind === "task");
  const waitingIds = new Set(waitingOn(cards, { today: o.today }).map((w) => w.cardId));
  let pool: Card[] =
    q.intent === "overdue" ? tasks.filter((c) => isOpen(c) && !!c.due && c.due.date < o.today)
    : q.intent === "due_today" ? tasks.filter((c) => isOpen(c) && c.due?.date === o.today)
    : q.intent === "this_week" ? tasks.filter((c) => isOpen(c) && !!c.due && c.due.date >= weekStart(o.today) && c.due.date <= end)
    : q.intent === "waiting" ? tasks.filter((c) => waitingIds.has(c.id))
    : q.intent === "decisions" ? cards.filter((c) => c.timeline.some((l) => l.kind === "decision"))
    : q.intent === "snoozed" ? tasks.filter((c) => isOpen(c) && isSnoozed(c, o.now))
    : q.intent === "done" ? tasks.filter((c) => c.state === "done")
    : q.intent === "open" ? tasks.filter((c) => isOpen(c))
    : [...cards];
  if (q.zone) pool = pool.filter((c) => !!c.zone && (c.zone.value === q.zone || (!!o.zones && isWithinZone(o.zones, c.zone.value, q.zone!))));
  if (q.discipline) pool = pool.filter((c) => !!c.discipline && isInDiscipline(c.discipline.value, q.discipline!));
  if (q.person) pool = pool.filter((c) => c.kind === "task" && fold(personOf(c) ?? "") === fold(q.person!));
  if (q.ids.length) pool = pool.filter((c) => idsIn(textOf(c)).some((x) => q.ids.includes(x)));
  if (q.words.length) {
    const scored = pool.map((c) => ({ c, n: [...wordsOf(textOf(c))].filter((w) => q.words.includes(w)).length })).filter((x) => x.n > 0);
    pool = scored.sort((a, b) => b.n - a.n).map((x) => x.c);
  }
  pool = pool.slice().sort((a, b) => {
    const da = a.kind === "task" && a.due ? a.due.date : "9999";
    const db = b.kind === "task" && b.due ? b.due.date : "9999";
    return q.words.length ? 0 : da.localeCompare(db) || b.updatedAt.localeCompare(a.updatedAt);
  });
  const shown = pool.slice(0, o.limit ?? 5);
  const sources = shown.map((c, i) => ({ n: i + 1, cardId: c.id, title: c.title, ...(c.resources[0]?.link ? { link: c.resources[0].link } : {}) }));
  const where = [q.zone ? (o.zones ? zoneLabel(o.zones, q.zone) : q.zone) : "", q.discipline ? q.discipline.toUpperCase() : "", q.person ?? "", ...q.ids].filter(Boolean).join(", ");
  const what: Record<AskIntent, [string, string]> = {
    overdue: ["overdue", "quá hạn"], due_today: ["due today", "đến hạn hôm nay"], this_week: ["due this week", "đến hạn tuần này"], waiting: ["waiting on someone", "đang chờ người khác"],
    decisions: ["with a decision", "có quyết định"], snoozed: ["snoozed", "đang hoãn"], done: ["done", "đã xong"], open: ["open", "đang mở"], search: ["that match", "phù hợp"],
  };
  const sentences: { text: string; cites: number[] }[] = [];
  if (!shown.length) {
    sentences.push({ text: vi ? `Không có thẻ nào ${what[q.intent][1]}${where ? ` (${where})` : ""}.` : `No cards ${what[q.intent][0]}${where ? ` (${where})` : ""}.`, cites: [] });
  } else {
    sentences.push({ text: vi ? `${pool.length} thẻ ${what[q.intent][1]}${where ? ` (${where})` : ""}.` : `${pool.length} ${pool.length === 1 ? "card" : "cards"} ${what[q.intent][0]}${where ? ` (${where})` : ""}.`, cites: sources.map((s) => s.n) });
    for (const [i, c] of shown.entries()) {
      const due = c.kind === "task" && c.due ? (vi ? `, hạn ${c.due.date}` : `, due ${c.due.date}`) : "";
      const who = c.kind === "task" && personOf(c) ? (vi ? `, ${personOf(c)} làm` : `, for ${personOf(c)}`) : "";
      sentences.push({ text: `${c.title}${due}${who}.`, cites: [i + 1] });
    }
  }
  return { query: q, sentences, sources, cardIds: shown.map((c) => c.id) };
}

/** The answer as text with [n] after each sentence and the numbered sources below. */
export function answerText(a: AskAnswer): string {
  const lines = a.sentences.map((s) => `${s.text}${s.cites.length ? ` ${s.cites.map((n) => `[${n}]`).join("")}` : ""}`);
  const src = a.sources.map((s) => `[${s.n}] ${s.title} (card ${s.cardId}${s.link ? `, ${s.link}` : ""})`);
  return [...lines, ...(src.length ? ["", ...src] : [])].join("\n");
}
