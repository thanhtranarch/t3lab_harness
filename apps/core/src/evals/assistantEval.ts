/**
 * The project assistant's eval group (roadmap/ab-bim-assistant.md, card BA26): sorting and card
 * quality, scored without a model. `evals/bim/assistant.json` holds messages of a hotel project with
 * the zone, discipline and "asks for work" a coordinator would give them, and a feedback sample.
 *
 * - Zone and discipline: precision (of the guesses the rules make, the share that is right; an item
 *   left unsorted is not a wrong guess) and recall (of the items that have one, the share found).
 * - Task: does the message ask for work (a request, a question or a deadline), precision and recall.
 * - Useful cards: from the owner's actions, (accepted + in progress + done) / (those + dismissed as
 *   not a task or not mine). Duplicates and wrong zones are sorting faults, not useless cards.
 */
import { readFileSync } from "node:fs";
import { chatMessageKind, indexZones, isInDiscipline, isWithinZone, parseZones, type ZoneIndex } from "@t3lab/assistant-core";
import { classify } from "../assistant/classify.js";
import { HELPER_SORT_SYSTEM, helperSortPrompt, parseHelperSort } from "../assistant/helperSort.js";

export interface AssistantEvalItem {
  id: string;
  source: string;
  title: string;
  excerpt: string;
  zone?: string;
  discipline?: string;
  task: boolean;
  lang: "en" | "vi";
}

export interface AssistantEvalSet {
  group: string;
  title: string;
  version: number;
  today: string;
  zones: unknown;
  items: AssistantEvalItem[];
  feedback: Record<string, number>;
}

export interface AssistantScores {
  items: number;
  zone: { precision: number; recall: number; guessed: number; right: number; expected: number };
  discipline: { precision: number; recall: number; guessed: number; right: number; expected: number };
  task: { precision: number; recall: number };
  usefulShare: number;
  misses: string[];
}

export function loadAssistantEval(file: string): AssistantEvalSet {
  return JSON.parse(readFileSync(file, "utf8")) as AssistantEvalSet;
}

const ratio = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : 1);

/** A zone guess is right when it is the expected zone or inside it; a discipline guess when it is the expected one or under it. */
export function scoreAssistant(set: AssistantEvalSet): AssistantScores {
  const parsed = parseZones(set.zones);
  if (!parsed.ok) throw new Error(`zones: ${parsed.errors.join("; ")}`);
  const zones: ZoneIndex = indexZones(parsed.zones);
  const z = { guessed: 0, right: 0, expected: 0, found: 0 };
  const d = { guessed: 0, right: 0, expected: 0, found: 0 };
  let tp = 0, fp = 0, fn = 0;
  const misses: string[] = [];
  for (const it of set.items) {
    const r = classify({ title: it.title, excerpt: it.excerpt }, { zones });
    const zg = r.zone?.value;
    const dg = r.discipline?.value;
    if (it.zone) z.expected++;
    if (zg) {
      z.guessed++;
      const ok = !!it.zone && (zg === it.zone || isWithinZone(zones, zg, it.zone));
      if (ok) z.right++, z.found++;
      else misses.push(`${it.id}: zone ${zg}, expected ${it.zone ?? "none"}`);
    } else if (it.zone) misses.push(`${it.id}: no zone, expected ${it.zone}`);
    if (it.discipline) d.expected++;
    if (dg) {
      d.guessed++;
      const ok = !!it.discipline && isInDiscipline(dg, it.discipline);
      if (ok) d.right++, d.found++;
      else misses.push(`${it.id}: discipline ${dg}, expected ${it.discipline ?? "none"}`);
    } else if (it.discipline) misses.push(`${it.id}: no discipline, expected ${it.discipline}`);
    const kind = chatMessageKind([it.title, it.excerpt].filter(Boolean).join("\n"), set.today);
    const isTask = kind === "request" || kind === "question" || kind === "deadline";
    if (isTask && it.task) tp++;
    else if (isTask) fp++, misses.push(`${it.id}: made a task, expected none`);
    else if (it.task) fn++, misses.push(`${it.id}: no task, expected one`);
  }
  const f = set.feedback;
  const useful = (f.accepted ?? 0) + (f.in_progress ?? 0) + (f.done ?? 0);
  const useless = (f["dismissed:not_a_task"] ?? 0) + (f["dismissed:not_mine"] ?? 0);
  return {
    items: set.items.length,
    zone: { precision: ratio(z.right, z.guessed), recall: ratio(z.found, z.expected), guessed: z.guessed, right: z.right, expected: z.expected },
    discipline: { precision: ratio(d.right, d.guessed), recall: ratio(d.found, d.expected), guessed: d.guessed, right: d.right, expected: d.expected },
    task: { precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) },
    usefulShare: ratio(useful, useful + useless),
    misses,
  };
}

export interface HelperSortScores {
  /** Items with an expected zone or discipline that the rules leave without it. */
  rulesUnsorted: number;
  /** Of those, still without it after the helper. */
  helperUnsorted: number;
  /** Items expected: the share left unsorted, rules only and rules + helper. */
  expected: number;
  rulesUnsortedShare: number;
  helperUnsortedShare: number;
  /** Of the helper's guesses, the share that is right. */
  helperPrecision: number;
  misses: string[];
}

/**
 * BA16: the rules first, then the helper on what they left unsorted, as the assistant runs it. The
 * helper's answer is checked like the service checks it (a zone of the list, a listed discipline).
 * `ask` is the model: a fake in tests, a local server in `pnpm eval:assistant -- --helper-url`.
 */
export async function scoreHelperSort(set: AssistantEvalSet, ask: (system: string, user: string) => Promise<string>): Promise<HelperSortScores> {
  const parsed = parseZones(set.zones);
  if (!parsed.ok) throw new Error(`zones: ${parsed.errors.join("; ")}`);
  const zones: ZoneIndex = indexZones(parsed.zones);
  let expected = 0, rulesUnsorted = 0, helperUnsorted = 0, guessed = 0, right = 0;
  const misses: string[] = [];
  for (const it of set.items) {
    const r = classify({ title: it.title, excerpt: it.excerpt }, { zones });
    const need = { zone: !!it.zone && !r.zone, discipline: !!it.discipline && !r.discipline };
    const wants = (it.zone ? 1 : 0) + (it.discipline ? 1 : 0);
    expected += wants;
    const left = (need.zone ? 1 : 0) + (need.discipline ? 1 : 0);
    rulesUnsorted += left;
    if (!left) continue;
    let got: { zone?: string; discipline?: string } = {};
    try {
      got = parseHelperSort(await ask(HELPER_SORT_SYSTEM, helperSortPrompt(zones, [it.title, it.excerpt].filter(Boolean).join("\n"), need)), zones);
    } catch (err) {
      misses.push(`${it.id}: the helper failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (need.zone) {
      if (got.zone) {
        guessed++;
        if (got.zone === it.zone || isWithinZone(zones, got.zone, it.zone!)) right++;
        else misses.push(`${it.id}: helper zone ${got.zone}, expected ${it.zone}`), helperUnsorted++;
      } else helperUnsorted++;
    }
    if (need.discipline) {
      if (got.discipline) {
        guessed++;
        if (isInDiscipline(got.discipline, it.discipline!)) right++;
        else misses.push(`${it.id}: helper discipline ${got.discipline}, expected ${it.discipline}`), helperUnsorted++;
      } else helperUnsorted++;
    }
  }
  return { rulesUnsorted, helperUnsorted, expected, rulesUnsortedShare: ratio(rulesUnsorted, expected), helperUnsortedShare: ratio(helperUnsorted, expected), helperPrecision: ratio(right, guessed), misses };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The RESULTS.md block of the assistant group. */
export function assistantResultsBlock(set: AssistantEvalSet, s: AssistantScores): string {
  return [
    `Set version ${set.version}, ${s.items} items, rules only (no model).`,
    "",
    "| Measure | Score |",
    "|---|---|",
    `| Zone precision | ${pct(s.zone.precision)} (${s.zone.right} of ${s.zone.guessed} guesses) |`,
    `| Zone recall | ${pct(s.zone.recall)} (${s.zone.right} of ${s.zone.expected} items with a zone) |`,
    `| Discipline precision | ${pct(s.discipline.precision)} (${s.discipline.right} of ${s.discipline.guessed} guesses) |`,
    `| Discipline recall | ${pct(s.discipline.recall)} (${s.discipline.right} of ${s.discipline.expected}) |`,
    `| Asks for work: precision | ${pct(s.task.precision)} |`,
    `| Asks for work: recall | ${pct(s.task.recall)} |`,
    `| Useful cards (owner feedback sample) | ${pct(s.usefulShare)} |`,
  ].join("\n");
}

export const ASSISTANT_START = "<!-- assistant:start -->";
export const ASSISTANT_END = "<!-- assistant:end -->";

/** RESULTS.md with the assistant block replaced (or added at the end). */
export function withAssistantBlock(md: string, block: string): string {
  const a = md.indexOf(ASSISTANT_START);
  const b = md.indexOf(ASSISTANT_END);
  const body = `${ASSISTANT_START}\n${block}\n${ASSISTANT_END}`;
  if (a >= 0 && b > a) return md.slice(0, a) + body + md.slice(b + ASSISTANT_END.length);
  return `${md.trimEnd()}\n\n## Project assistant: sorting and card quality\n\nThe rules of the project assistant on \`assistant.json\` (card BA26), written by \`pnpm eval:assistant\`. Do not edit it by hand.\n\n${body}\n`;
}
