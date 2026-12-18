/**
 * The offline BIM eval set (docs/architecture.md 4.6): `evals/bim/` at the repo root, plain JSON,
 * one file per task group. Each item is one request to one model, with the data in the message
 * (spec passages, a schedule, element rows, a clash report) or the Harness's real tool schemas.
 * Answers are checked by code, never by a model. Nothing runs a tool: a tool call is only scored.
 *
 * This module loads and checks the set, sends an item to a provider account through the inference
 * queue (background priority), scores the reply and builds the results table. The command is
 * `pnpm eval:bim` (apps/core/bench/eval-bim.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { ChatRequest, ContentPart, ModelSlot, ToolSpec } from "@t3lab/protocol";
import type { ProviderRegistry } from "../providers/registry.js";

/** Where a check looks: the text after the last "ANSWER:" (the whole reply when there is none), or the whole reply. */
export type CheckScope = "answer" | "all";

interface Base {
  /** Shown in the results instead of the generated label. */
  label?: string;
}
export type BimCheck = Base &
  (
    | { kind: "contains"; text: string; in?: CheckScope }
    | { kind: "not_contains"; text: string; in?: CheckScope }
    | { kind: "any_of"; texts: string[]; in?: CheckScope }
    | { kind: "regex"; pattern: string; in?: CheckScope }
    | { kind: "not_regex"; pattern: string; in?: CheckScope }
    /** The first number of the answer equals `value` (± tolerance). Decimal comma or point. */
    | { kind: "number"; value: number; tolerance?: number }
    /** The answer, trimmed, equals `text` exactly (case matters: naming rules are upper case). */
    | { kind: "exact"; text: string }
    /** Which of `among` the answer names, as whole tokens, must be exactly `expected`. */
    | { kind: "set"; among: string[]; expected: string[]; in?: CheckScope }
    /**
     * The first tool call: this tool, and arguments that contain `args` (see argsMatch). With `exact`
     * (LM11, tool-call exactness): exactly these arguments, values as given (case matters, arrays as
     * sets), and no other argument except those in `optional`.
     */
    | { kind: "tool_call"; name: string; args?: Record<string, unknown>; exact?: boolean; optional?: string[] }
    | { kind: "no_tool_call" }
  );

export interface BimItem {
  id: string;
  lang: "en" | "vi";
  prompt: string;
  /** The data the question is about: passages, a table, a title block. */
  context?: string;
  /** Tool ids (`revit__elements`) offered with their real schemas. */
  tools?: string[];
  /** A scan sent with the prompt (PNG or JPEG), relative to the set's folder (LM22). */
  image?: string;
  checks: BimCheck[];
  /** A correct reply, for the self-test of the set: it must pass every check. */
  reference: string | { toolCall: { name: string; args: unknown } };
  /** The team whose work the item is shaped on. */
  team?: "ARC" | "CnS" | "MEP" | "Prefab";
  /** Written by an agent and not yet reviewed by the owner. It runs and is scored like any item. */
  draft?: boolean;
}

export interface BimGroup {
  group: string;
  title: string;
  description: string;
  /** The knowledge pack the group tests (roadmap T.10): the run gives a score per pack. */
  pack?: string;
  /** Every item of the group is a draft (see BimItem.draft). */
  draft?: boolean;
  /** The model slot this group checks (roadmap/q-local-model.md Q.4.3, LM22); default "main". */
  slot?: ModelSlot;
  items: BimItem[];
}

/** The slot a group's score counts for. */
export const groupSlot = (g: Pick<BimGroup, "slot">): ModelSlot => g.slot ?? "main";

/** Ids of the items still marked as drafts (the item's or its group's flag). */
export const bimDrafts = (set: BimSet): string[] => set.groups.flatMap((g) => g.items.filter((i) => i.draft || g.draft).map((i) => i.id));

export interface BimSet {
  name: string;
  version: number;
  system: string;
  groups: BimGroup[];
  /** The folder the set was loaded from (item images are read from it). */
  dir?: string;
}

export interface BimReply {
  text: string;
  toolCalls: { name: string; args: unknown }[];
}

export interface BimItemResult {
  id: string;
  group: string;
  lang: "en" | "vi";
  /** Share of checks passed, 0..1; 0 on an error. */
  score: number;
  checks: { label: string; ok: boolean }[];
  /** Time to the first token of any kind (text, reasoning or a tool call). */
  ttftMs?: number;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Output tokens per second after the first token (only when the server reports usage). */
  tokensPerSec?: number;
  error?: string;
  /** The reply, cut to 1500 characters, and the first tool call. */
  answer: string;
  toolCall?: { name: string; args: unknown };
}

export interface BimGroupSummary {
  group: string;
  title: string;
  items: number;
  passed: number;
  /** Mean item score, 0..1. */
  score: number;
}

/** The score of the groups that test one knowledge pack (BK19). */
export interface BimPackSummary {
  pack: string;
  groups: string[];
  items: number;
  passed: number;
  /** Mean item score, 0..1. */
  score: number;
}

export interface BimSlotSummary {
  slot: ModelSlot;
  items: number;
  passed: number;
  /** Mean item score of the slot's groups, 0..1. */
  score: number;
}

export interface BimRunSummary {
  items: number;
  passed: number;
  score: number;
  errors: number;
  medianTtftMs?: number;
  medianTokensPerSec?: number;
  medianDurationMs: number;
  groups: BimGroupSummary[];
  /** One line per knowledge pack the run's groups test (left out when none does). */
  packs?: BimPackSummary[];
  /** A score per model slot (LM22): which slot this model is good enough for. Older run files have none. */
  slots?: BimSlotSummary[];
}

/** One run of the set against one model, as written to evals/bim/results/. */
export interface BimRunFile {
  set: { name: string; version: number };
  account: { id: string; kind: string; label: string; where?: string };
  model: string;
  /** Free text from --note, for example "RTX 4070 12 GB" or "office server, 2 users". */
  note?: string;
  machine: { os: string; cpu: string; cores: number; ramGb: number };
  startedAt: string;
  finishedAt: string;
  /** Only part of the set was run (--group / --item / --limit). */
  partial: boolean;
  summary: BimRunSummary;
  results: BimItemResult[];
}

// ---------------------------------------------------------------- loading and self-check

export function loadBimSet(dir: string): BimSet {
  const head = JSON.parse(readFileSync(join(dir, "set.json"), "utf8")) as { name: string; version: number; system: string; files: string[] };
  const groups = head.files.map((f) => {
    const g = JSON.parse(readFileSync(join(dir, f), "utf8")) as BimGroup;
    return { ...g, items: g.items.map((i) => ({ ...i, lang: i.lang ?? "en" })) };
  });
  return { name: head.name, version: head.version, system: head.system, groups, dir };
}

/** Problems in the set: duplicate ids, bad regexes, unknown tools, and references that fail their own checks. */
export function validateBimSet(set: BimSet, toolIds?: Set<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const g of set.groups) {
    if (!g.items.length) problems.push(`${g.group}: no items`);
    if (g.pack !== undefined && !/^[a-z0-9][a-z0-9-]{0,59}$/.test(g.pack)) problems.push(`${g.group}: bad pack id ${g.pack}`);
    for (const it of g.items) {
      const at = `${g.group}/${it.id}`;
      if (seen.has(it.id)) problems.push(`${at}: duplicate id`);
      seen.add(it.id);
      if (!it.checks.length) problems.push(`${at}: no checks`);
      for (const c of it.checks) {
        if ((c.kind === "regex" || c.kind === "not_regex") && !safeRegex(c.pattern)) problems.push(`${at}: bad regex ${c.pattern}`);
        if (c.kind === "set") {
          for (const e of c.expected) if (!c.among.includes(e)) problems.push(`${at}: expected ${e} is not among the candidates`);
          if (!c.expected.length) problems.push(`${at}: empty expected set`);
        }
        if (c.kind === "tool_call" && !(it.tools ?? []).includes(c.name)) problems.push(`${at}: ${c.name} is not offered`);
      }
      for (const t of it.tools ?? []) if (toolIds && !toolIds.has(t)) problems.push(`${at}: unknown tool ${t}`);
      if (it.image !== undefined) {
        if (!IMAGE_TYPES[extname(it.image).toLowerCase()]) problems.push(`${at}: the image must be PNG or JPEG`);
        else if (set.dir && !existsSync(join(set.dir, it.image))) problems.push(`${at}: image ${it.image} not found`);
      }
      const ref = typeof it.reference === "string" ? { text: it.reference, toolCalls: [] } : { text: "", toolCalls: [it.reference.toolCall] };
      const failed = runBimChecks(it.checks, ref).filter((c) => !c.ok);
      if (failed.length) problems.push(`${at}: the reference fails ${failed.map((c) => c.label).join("; ")}`);
      const empty = runBimChecks(it.checks, { text: "", toolCalls: [] });
      if (empty.every((c) => c.ok)) problems.push(`${at}: an empty reply passes every check`);
    }
  }
  return problems;
}

const safeRegex = (p: string) => {
  try {
    new RegExp(p, "iu");
    return true;
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- scoring

const norm = (s: string) => s.normalize("NFC").toLowerCase();

/** The text after the last "ANSWER:" (Markdown bold and code marks removed), or the whole reply. */
export function answerScope(text: string): string {
  const re = /\*{0,2}\s*(?:ANSWER|TRẢ LỜI|ĐÁP ÁN)\s*\*{0,2}\s*[:：]\s*\*{0,2}/giu;
  let last = -1;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m.index + m[0].length;
  const s = last >= 0 ? text.slice(last) : text;
  return s.replace(/[*`]/g, "").trim();
}

const hasAnswerLine = (text: string) => /(?:ANSWER|TRẢ LỜI|ĐÁP ÁN)\s*\*{0,2}\s*[:：]/iu.test(text);

/** Numbers in a text: "1,234.5", "45,6" (decimal comma), "1.234.567", "-89". */
export function parseNumbers(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/-?\d+(?:[.,]\d+)*/g)) {
    let t = m[0];
    const commas = (t.match(/,/g) ?? []).length;
    const dots = (t.match(/\./g) ?? []).length;
    if (commas && dots) t = t.indexOf(",") < t.indexOf(".") ? t.replace(/,/g, "") : t.replace(/\./g, "").replace(",", ".");
    else if (commas === 1 && !/,\d{3}$/.test(t)) t = t.replace(",", ".");
    else if (commas) t = t.replace(/,/g, "");
    else if (dots > 1) t = t.replace(/\./g, "");
    const n = Number(t);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `token` appears in `text` on its own, not as part of a longer id, mark or GUID. */
export const hasToken = (text: string, token: string) => new RegExp(`(?<![A-Za-z0-9_$-])${escapeRe(token)}(?![A-Za-z0-9_$-])`, "u").test(text);

const clean = (s: string) => s.replace(/^["'“”\s]+|["'“”.。\s]+$/g, "");

/** Exactly equal values: objects with the same keys, arrays as sets of the same length, strings with case. */
function sameValue(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    const left = [...actual];
    return expected.every((e) => {
      const i = left.findIndex((a) => sameValue(e, a));
      return i >= 0 && left.splice(i, 1).length === 1;
    });
  }
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
    const a = actual as Record<string, unknown>;
    const e = expected as Record<string, unknown>;
    return Object.keys(a).length === Object.keys(e).length && Object.keys(e).every((k) => k in a && sameValue(e[k], a[k]));
  }
  return expected === actual;
}

/** Tool-call exactness (LM11): the expected arguments and no others, except the optional ones (any value). */
export function argsExact(expected: Record<string, unknown>, actual: unknown, optional: readonly string[] = []): boolean {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
  const a = actual as Record<string, unknown>;
  for (const k of Object.keys(a)) if (!(k in expected) && !optional.includes(k)) return false;
  return Object.keys(expected).every((k) => k in a && sameValue(expected[k], a[k]));
}

/**
 * Whether a tool call's arguments contain the expected ones: objects by subset, arrays as sets of
 * the same length, strings without case, numbers also when sent as text, `{ "$contains": "x" }`
 * for a string that contains x.
 */
export function argsMatch(expected: unknown, actual: unknown): boolean {
  if (expected === undefined) return true;
  if (expected && typeof expected === "object" && !Array.isArray(expected) && "$contains" in expected) {
    return typeof actual === "string" && norm(actual).includes(norm(String((expected as { $contains: unknown }).$contains)));
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    const left = [...actual];
    return expected.every((e) => {
      const i = left.findIndex((a) => argsMatch(e, a));
      if (i < 0) return false;
      left.splice(i, 1);
      return true;
    });
  }
  if (expected && typeof expected === "object") {
    const a = actual === undefined || actual === null ? {} : actual;
    if (typeof a !== "object" || Array.isArray(a)) return false;
    return Object.entries(expected).every(([k, v]) => argsMatch(v, (a as Record<string, unknown>)[k]));
  }
  if (typeof expected === "number") return actual !== null && actual !== "" && Number(actual) === expected;
  if (typeof expected === "string") return typeof actual === "string" && norm(actual.trim()) === norm(expected.trim());
  return actual === expected;
}

export function checkLabel(c: BimCheck): string {
  if (c.label) return c.label;
  switch (c.kind) {
    case "contains":
      return `mentions "${c.text}"`;
    case "not_contains":
      return `does not mention "${c.text}"`;
    case "any_of":
      return `mentions one of ${c.texts.map((t) => `"${t}"`).join(", ")}`;
    case "regex":
      return `matches /${c.pattern}/`;
    case "not_regex":
      return `does not match /${c.pattern}/`;
    case "number":
      return `answer is ${c.value}${c.tolerance ? ` ± ${c.tolerance}` : ""}`;
    case "exact":
      return `answer is exactly ${c.text}`;
    case "set":
      return `names exactly ${c.expected.join(", ")}`;
    case "tool_call":
      return `calls ${c.name}${c.args && Object.keys(c.args).length ? ` with ${JSON.stringify(c.args)}` : ""}`;
    case "no_tool_call":
      return "calls no tool";
  }
}

export function runBimChecks(checks: BimCheck[], reply: BimReply): { label: string; ok: boolean }[] {
  const all = reply.text;
  const answer = answerScope(all);
  const scope = (c: { in?: CheckScope }) => (c.in === "all" ? all : answer);
  const first = reply.toolCalls[0];
  return checks.map((c) => {
    let ok: boolean;
    switch (c.kind) {
      case "contains":
        ok = norm(scope(c)).includes(norm(c.text));
        break;
      case "not_contains":
        ok = !norm(scope(c)).includes(norm(c.text));
        break;
      case "any_of":
        ok = c.texts.some((t) => norm(scope(c)).includes(norm(t)));
        break;
      case "regex":
        ok = new RegExp(c.pattern, "iu").test(scope(c));
        break;
      case "not_regex":
        ok = !new RegExp(c.pattern, "iu").test(scope(c));
        break;
      case "number": {
        // With an ANSWER line: its first number. Without one: the last number of the reply.
        const nums = parseNumbers(hasAnswerLine(all) ? answer : all);
        const n = hasAnswerLine(all) ? nums[0] : nums.at(-1);
        ok = n !== undefined && Math.abs(n - c.value) <= (c.tolerance ?? 0) + 1e-9;
        break;
      }
      case "exact": {
        const lines = answer.split(/\r?\n/).map(clean).filter(Boolean);
        ok = (hasAnswerLine(all) ? lines[0] : lines.at(-1)) === c.text;
        break;
      }
      case "set": {
        const s = scope(c);
        const named = new Set(c.among.filter((t) => hasToken(s, t)));
        ok = named.size === c.expected.length && c.expected.every((e) => named.has(e));
        break;
      }
      case "tool_call":
        ok = !!first && first.name === c.name && (c.exact ? argsExact(c.args ?? {}, first.args, c.optional ?? []) : argsMatch(c.args ?? {}, first.args));
        break;
      case "no_tool_call":
        ok = !first;
        break;
    }
    return { label: checkLabel(c), ok };
  });
}

// ---------------------------------------------------------------- running

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };

/** The image part of an item with a scan, read from the set's folder. */
function imagePart(set: BimSet, item: BimItem): ContentPart[] {
  if (!item.image) return [];
  if (!set.dir) throw new Error(`${item.id}: the set has no folder to read ${item.image} from`);
  const mediaType = IMAGE_TYPES[extname(item.image).toLowerCase()];
  if (!mediaType) throw new Error(`${item.id}: the image must be PNG or JPEG`);
  return [{ type: "image", mediaType, data: readFileSync(join(set.dir, item.image)).toString("base64") }];
}

/** The request for one item: the set's instructions, the scan (if any), the data and the question, and the item's tools. */
export function buildRequest(set: BimSet, item: BimItem, model: string, specs: ToolSpec[]): ChatRequest {
  const text = item.context ? `${item.context}\n\n${item.prompt}` : item.prompt;
  const tools = (item.tools ?? []).map((id) => {
    const s = specs.find((x) => x.name === id);
    if (!s) throw new Error(`${item.id}: unknown tool ${id}`);
    return s;
  });
  return {
    model,
    messages: [
      { role: "system", parts: [{ type: "text", text: set.system }] },
      { role: "user", parts: [...imagePart(set, item), { type: "text", text }] },
    ],
    ...(tools.length ? { tools, toolChoice: "auto" as const } : {}),
    maxOutputTokens: 2048,
  };
}

/** Sends one item to the account (background priority in its queue) and scores the reply. */
export async function runBimItem(
  providers: ProviderRegistry,
  accountId: string,
  model: string,
  set: BimSet,
  group: BimGroup,
  item: BimItem,
  specs: ToolSpec[],
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<BimItemResult> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 300_000);
  const onAbort = () => ac.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  const req = { ...buildRequest(set, item, model, specs), signal: ac.signal };
  let text = "";
  const calls = new Map<string, { name: string; args: unknown }>();
  let error: string | undefined;
  let firstAt: number | undefined;
  let usage: { inputTokens: number; outputTokens: number } | undefined;
  // The clock starts when the request leaves the queue, so waiting for a busy server is not counted.
  let t0 = Date.now();
  try {
    for await (const ev of providers.chat(accountId, req, { priority: "background", onRequest: () => (t0 = Date.now()) })) {
      if (firstAt === undefined && (ev.type === "text_delta" || ev.type === "reasoning_delta" || ev.type === "tool_call_start")) firstAt = Date.now();
      if (ev.type === "text_delta") text += ev.text;
      else if (ev.type === "tool_call_start") calls.set(ev.id, { name: ev.name, args: {} });
      else if (ev.type === "tool_call_end") calls.set(ev.id, { name: calls.get(ev.id)?.name ?? "", args: ev.args });
      else if (ev.type === "usage") usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
      else if (ev.type === "error") error = ev.message;
    }
  } catch (err) {
    error = ac.signal.aborted ? (opts.signal?.aborted ? "Cancelled" : "Timed out") : err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
  const end = Date.now();
  const toolCalls = [...calls.values()];
  const checks = runBimChecks(item.checks, { text, toolCalls });
  const gen = firstAt !== undefined ? (end - firstAt) / 1000 : 0;
  return {
    id: item.id,
    group: group.group,
    lang: item.lang,
    score: error ? 0 : round(checks.filter((c) => c.ok).length / Math.max(1, checks.length), 3),
    checks,
    ...(firstAt !== undefined ? { ttftMs: firstAt - t0 } : {}),
    durationMs: end - t0,
    ...(usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : {}),
    ...(usage && gen > 0.05 ? { tokensPerSec: round(usage.outputTokens / gen, 1) } : {}),
    ...(error ? { error } : {}),
    answer: text.slice(0, 1500),
    ...(toolCalls[0] ? { toolCall: toolCalls[0] } : {}),
  };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function summarizeBim(set: BimSet, results: BimItemResult[]): BimRunSummary {
  const groups = set.groups
    .map((g) => {
      const rs = results.filter((r) => r.group === g.group);
      return { group: g.group, title: g.title, items: rs.length, passed: rs.filter((r) => r.score === 1).length, score: rs.length ? round(rs.reduce((s, r) => s + r.score, 0) / rs.length, 3) : 0 };
    })
    .filter((g) => g.items > 0);
  const packs = packScores(set, results);
  const slotOf = new Map(set.groups.map((g) => [g.group, groupSlot(g)]));
  const slots = [...new Set(set.groups.map((g) => groupSlot(g)))]
    .map((slot) => {
      const rs = results.filter((r) => slotOf.get(r.group) === slot);
      return { slot, items: rs.length, passed: rs.filter((r) => r.score === 1).length, score: rs.length ? round(rs.reduce((s, r) => s + r.score, 0) / rs.length, 3) : 0 };
    })
    .filter((s) => s.items > 0);
  const ttft = median(results.flatMap((r) => (r.ttftMs !== undefined ? [r.ttftMs] : [])));
  const tps = median(results.flatMap((r) => (r.tokensPerSec !== undefined ? [r.tokensPerSec] : [])));
  return {
    items: results.length,
    passed: results.filter((r) => r.score === 1).length,
    score: results.length ? round(results.reduce((s, r) => s + r.score, 0) / results.length, 3) : 0,
    errors: results.filter((r) => r.error).length,
    ...(ttft !== undefined ? { medianTtftMs: Math.round(ttft) } : {}),
    ...(tps !== undefined ? { medianTokensPerSec: round(tps, 1) } : {}),
    medianDurationMs: Math.round(median(results.map((r) => r.durationMs)) ?? 0),
    groups,
    ...(packs.length ? { packs } : {}),
    slots,
  };
}

/** The score per knowledge pack: the items of every group that names the pack, in the set's order. */
export function packScores(set: BimSet, results: BimItemResult[]): BimPackSummary[] {
  const out: BimPackSummary[] = [];
  for (const g of set.groups) {
    if (!g.pack) continue;
    const rs = results.filter((r) => r.group === g.group);
    if (!rs.length) continue;
    let p = out.find((x) => x.pack === g.pack);
    if (!p) out.push((p = { pack: g.pack, groups: [], items: 0, passed: 0, score: 0 }));
    p.groups.push(g.group);
    p.score = (p.score * p.items + rs.reduce((s, r) => s + r.score, 0)) / (p.items + rs.length);
    p.items += rs.length;
    p.passed += rs.filter((r) => r.score === 1).length;
  }
  return out.map((p) => ({ ...p, score: round(p.score, 3) }));
}

/** What the run says about a pack beside its score: its version and review state, and a warning when its sources are stale or not confirmed. */
export interface BimPackState {
  version?: string;
  review?: string;
  stale?: boolean;
  dueOn?: string;
  unconfirmed?: string[];
}

/** The per-pack lines of a run: score, pack version and review, and a stale-source warning. */
export function packLines(packs: BimPackSummary[], state: (pack: string) => BimPackState | undefined): string[] {
  return packs.flatMap((p) => {
    const s = state(p.pack);
    const head = `  ${p.pack.padEnd(16)} ${String(Math.round(p.score * 100)).padStart(3)} %  ${p.passed}/${p.items}  (${p.groups.join(", ")})${s ? `  ${s.version ?? "?"}, ${s.review ?? "draft"}` : "  not installed"}`;
    const warn: string[] = [];
    if (s?.stale) warn.push(`    WARNING: the pack's sources are due a new check${s.dueOn ? ` (since ${s.dueOn})` : ""}: answers may cite out-of-date facts.`);
    if (s?.unconfirmed?.length) warn.push(`    Note: not confirmed: ${s.unconfirmed.join("; ")}.`);
    return [head, ...warn];
  });
}

const pct = (v: number) => `${Math.round(v * 100)} %`;

/** The Markdown table of evals/bim/RESULTS.md: one row per run, one column per task group. */
export function resultsTable(set: BimSet, runs: BimRunFile[]): string {
  const groups = set.groups.map((g) => g.group);
  const head = ["Model", "Account", "Where", "Machine", "Date", "All", "Per slot", ...set.groups.map((g) => g.title), "First token (median)", "Tokens/s (median)", "Errors"];
  const lines = [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`];
  const sorted = [...runs].sort((a, b) => b.summary.score - a.summary.score || a.model.localeCompare(b.model));
  for (const r of sorted) {
    const by = new Map(r.summary.groups.map((g) => [g.group, g]));
    const machine = [r.note, `${r.machine.cpu} (${r.machine.cores} threads), ${r.machine.ramGb} GB RAM`].filter(Boolean).join("; ");
    const cells = [
      `\`${r.model}\``,
      r.account.label,
      r.account.where ?? "",
      machine.replace(/\|/g, "/"),
      r.finishedAt.slice(0, 10),
      `${pct(r.summary.score)} (${r.summary.passed}/${r.summary.items})${r.partial ? " partial" : ""}`,
      r.summary.slots?.length ? r.summary.slots.map((s) => `${s.slot} ${pct(s.score)}`).join(", ") : "–",
      ...groups.map((g) => {
        const s = by.get(g);
        return s ? `${pct(s.score)} (${s.passed}/${s.items})` : "–";
      }),
      r.summary.medianTtftMs !== undefined ? `${(r.summary.medianTtftMs / 1000).toFixed(1)} s` : "–",
      r.summary.medianTokensPerSec !== undefined ? String(r.summary.medianTokensPerSec) : "–",
      String(r.summary.errors),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- baseline compare

/** One group of a compare: mean item score now and before, over the items both runs have, in points (0..100). */
export interface BimGroupDelta {
  group: string;
  title: string;
  items: number;
  now: number;
  before: number;
  /** now − before, in points. Negative is worse. */
  change: number;
}

export type BimCompare =
  | { ok: false; reason: string }
  | {
      ok: true;
      groups: BimGroupDelta[];
      /** Item ids that scored 100 % before and less now (an error counts as a fail). */
      newFails: string[];
      /** Item ids that were below 100 % before and score 100 % now. */
      newPasses: string[];
      /** Groups whose score dropped by more than `maxDrop` points. */
      dropped: string[];
      /** Items in only one of the two runs: not compared. */
      onlyNow: number;
      onlyBefore: number;
    };

/**
 * Compares a run with a baseline run of the same set version and the same model. Only items both
 * runs have are compared, so a partial run (--group, --item, --limit) is compared fairly. A group
 * drops when its score fell by more than `maxDrop` points (default 5).
 */
export function compareBimRuns(now: BimRunFile, before: BimRunFile, opts: { maxDrop?: number } = {}): BimCompare {
  const maxDrop = opts.maxDrop ?? 5;
  if (now.set.name !== before.set.name || now.set.version !== before.set.version) {
    return { ok: false, reason: `different set versions: now ${now.set.name} v${now.set.version}, baseline ${before.set.name} v${before.set.version}` };
  }
  if (now.model !== before.model) return { ok: false, reason: `different models: now ${now.model}, baseline ${before.model}` };
  const beforeById = new Map(before.results.map((r) => [r.id, r]));
  const nowIds = new Set(now.results.map((r) => r.id));
  const pairs = now.results.flatMap((r) => {
    const b = beforeById.get(r.id);
    return b ? [{ now: r, before: b }] : [];
  });
  const titles = new Map([...before.summary.groups, ...now.summary.groups].map((g) => [g.group, g.title]));
  const order: string[] = [];
  for (const p of pairs) if (!order.includes(p.now.group)) order.push(p.now.group);
  const groups = order.map((group) => {
    const ps = pairs.filter((p) => p.now.group === group);
    const mean = (xs: number[]) => round((xs.reduce((s, x) => s + x, 0) / xs.length) * 100, 1);
    const n = mean(ps.map((p) => p.now.score));
    const b = mean(ps.map((p) => p.before.score));
    return { group, title: titles.get(group) ?? group, items: ps.length, now: n, before: b, change: round(n - b, 1) };
  });
  return {
    ok: true,
    groups,
    newFails: pairs.filter((p) => p.before.score === 1 && p.now.score < 1).map((p) => p.now.id),
    newPasses: pairs.filter((p) => p.before.score < 1 && p.now.score === 1).map((p) => p.now.id),
    dropped: groups.filter((g) => -g.change > maxDrop + 1e-9).map((g) => g.group),
    onlyNow: now.results.length - pairs.length,
    onlyBefore: before.results.filter((r) => !nowIds.has(r.id)).length,
  };
}

/** The lines `pnpm eval:bim --baseline` prints: one per group "now / before / change", then the new fails. */
export function compareLines(c: BimCompare, maxDrop = 5): string[] {
  if (!c.ok) return [`Not compared: ${c.reason}.`];
  const sign = (v: number) => (v > 0 ? `+${v}` : String(v));
  const lines = [`Compared with the baseline (${c.groups.reduce((s, g) => s + g.items, 0)} items in both runs): now / before / change`];
  for (const g of c.groups) lines.push(`  ${g.title.padEnd(28)} ${String(g.now).padStart(5)} / ${String(g.before).padStart(5)} / ${sign(g.change).padStart(6)} points${c.dropped.includes(g.group) ? `  DROPPED more than ${maxDrop}` : ""}`);
  if (c.onlyNow || c.onlyBefore) lines.push(`  Not compared: ${c.onlyNow} item(s) only in this run, ${c.onlyBefore} only in the baseline.`);
  lines.push(c.newFails.length ? `Passed before, fail now: ${c.newFails.join(", ")}` : "No item that passed before fails now.");
  if (c.newPasses.length) lines.push(`Fail before, pass now: ${c.newPasses.join(", ")}`);
  return lines;
}
