/**
 * Auto model (owner's request 2026-11-30: "the harness must switch models by itself to save
 * tokens, not keep one fixed model"). A native agent in Auto mode has a pool of models the user
 * picked from the providers' live lists. For every message the Core picks the cheapest model of
 * the pool that is good enough for the task, starts on it, and moves up to a stronger one inside
 * the run when the cheap one struggles (a cascade). Real outcomes feed back into the scores.
 *
 * Everything here is pure: the Core (apps/core/src/agents/autoModel.ts) fills the candidates from
 * the live model lists, the price table and the router's scores. No model id is in this file.
 */
import { z } from "zod";
import { classifyTask, routeKey, ROUTING_DEFAULTS, type RouteScore, type RouteTag } from "./routing.js";
import type { ChatMessage, ContentPart, ModelInfo, ToolSpec } from "./provider.js";

/* ------------------------------------------------------------------ settings */

export const MODEL_MODES = ["auto", "fixed"] as const;
export type ModelMode = (typeof MODEL_MODES)[number];

export const PoolModelSchema = z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) });
export type PoolModel = z.infer<typeof PoolModelSchema>;

export const ModelPoolSchema = z.object({
  /** The models Auto may use, picked from the providers' live lists. Order is only a tie-break. */
  models: z.array(PoolModelSchema).max(20).default([]),
  /**
   * What every model of the pool must have (the picker filters by it, and the Core checks it per
   * message): tool calling, image input, and a context window of at least `minContext` tokens.
   */
  require: z.object({ tools: z.boolean().default(false), images: z.boolean().default(false), minContext: z.number().int().min(0).max(10_000_000).default(0) }).default({}),
  /** A model is "good enough" for a task tag when its score (evals and real runs) reaches this. */
  qualityFloor: z.number().min(0).max(1).default(ROUTING_DEFAULTS.minAccuracy),
  /** Switches to a stronger model allowed in one run. */
  maxEscalations: z.number().int().min(0).max(5).default(2),
});
export type ModelPool = z.infer<typeof ModelPoolSchema>;
export type ModelPoolInput = z.input<typeof ModelPoolSchema>;

/** Token savers of Auto runs; each is measured in the run's stats. */
export const AutoSaversSchema = z.object({
  /** Offer only the tools of the task tag's servers, with "harness__more_tools" to get the rest. */
  narrowTools: z.boolean().default(true),
  /** Tool results longer than this are cut, with a pointer to "harness__read_result"; 0 = off. */
  trimToolResultChars: z.number().int().min(0).max(200_000).default(6000),
  /** Older messages are summarised once the request is estimated above this many tokens; 0 = off. */
  compactAtTokens: z.number().int().min(0).max(2_000_000).default(24_000),
  /** Blocks (a user message, or a model turn with its tool results) always kept whole. */
  keepRecent: z.number().int().min(2).max(50).default(6),
});
export type AutoSavers = z.infer<typeof AutoSaversSchema>;

export const AutoEscalationSchema = z.object({
  /** Tool calls with invalid input on one model before moving up. */
  invalidToolCalls: z.number().int().min(1).max(10).default(2),
  /** Model turns in a row without progress (no new successful tool result) before moving up. */
  noProgressTurns: z.number().int().min(2).max(20).default(3),
});
export type AutoEscalation = z.infer<typeof AutoEscalationSchema>;

/** auto-model.json: the Assistant's model mode and pool, the savers, escalation and learning. */
export const AutoModelSettingsSchema = z.object({
  /** The built-in Assistant's pool, used when the chat's model picker says "Auto". */
  assistant: ModelPoolSchema.default({}),
  savers: AutoSaversSchema.default({}),
  escalation: AutoEscalationSchema.default({}),
  /** Real outcomes lose half their weight after this many days. */
  halfLifeDays: z.number().min(1).max(365).default(14),
  /** CLI mode runs the Assistant's tools from scripts (Code Mode, codeMode.ts). Off: CLI mode uses the lean savers only. */
  codeMode: z.boolean().default(true),
});
export type AutoModelSettings = z.infer<typeof AutoModelSettingsSchema>;
export const DEFAULT_AUTO_SETTINGS: AutoModelSettings = AutoModelSettingsSchema.parse({});

/* ------------------------------------------------------------- candidates */

/** One pool model as the Core sees it now: live caps, window, price and where it runs. */
export interface PoolCandidate {
  accountId: string;
  model: string;
  label: string;
  /** This PC or the office network: free, first in the price order. */
  local: boolean;
  /** The account is connected (and allowed by the IT policy). */
  available: boolean;
  tools: boolean;
  vision: boolean;
  contextWindow?: number;
  /** The provider did not report the window; a per-provider guess is used. */
  windowAssumed?: boolean;
  price?: { inputPerMTok: number; outputPerMTok: number };
}

export const candidateKey = (c: { accountId: string; model: string }): string => routeKey({ kind: "native", accountId: c.accountId, model: c.model });

/**
 * Default order by price (documented in docs/architecture.md, Auto model): local models first
 * (free), then models with a price by `input + output / 4` per million tokens (agent turns read
 * far more than they write), then cloud models without a price. Ties keep the pool's order.
 * Cheaper is also taken as weaker when nothing better is known, so the cascade climbs this order.
 */
export function priceRank(c: PoolCandidate): [number, number] {
  if (c.local) return [0, 0];
  if (c.price) return [1, c.price.inputPerMTok + c.price.outputPerMTok / 4];
  return [2, 0];
}

export function byPrice(list: PoolCandidate[]): PoolCandidate[] {
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const [ta, va] = priceRank(a.c);
      const [tb, vb] = priceRank(b.c);
      return ta - tb || va - vb || a.i - b.i;
    })
    .map((x) => x.c);
}

/* ------------------------------------------------------------------ the task */

export interface TaskProfile {
  tag: RouteTag;
  needsTools: boolean;
  needsImages: boolean;
  /** Estimated tokens of the request (history, instructions and tool definitions). */
  promptTokens: number;
  /**
   * What the request needs at the least: instructions, tool definitions and the new message.
   * Older messages can be summarised to fit a window, these cannot.
   */
  mustKeepTokens: number;
  /** Heuristic difficulty 0..4: tools needed, grounded / knowledge, a long message, images. */
  points: number;
}

/** Words that ask for something only a tool can do, for messages the classifier calls "other". */
const TOOL_WORDS = /\b(files?|folders?|open|read|write|save|list|pdf|drawings?|sheets?|models?|revit|autocad|knowledge|search|find|check|count|export|import|rename|delete|create)\b|tệp|thư mục|mở|đọc|ghi|lưu|tìm|kiểm tra|đếm|xuất|nhập|đổi tên|xóa|tạo/i;
const LONG_MESSAGE = 1500;

export function profileTask(i: { text: string; images?: number; grounded?: boolean; toolsAvailable: boolean; promptTokens: number; mustKeepTokens?: number; code?: boolean }): TaskProfile {
  const tag = classifyTask(i.text, i.grounded ? { grounded: true } : {});
  // Code Mode (CLI mode): every tool goes through a script, and writing one is harder than a call.
  const needsTools = i.toolsAvailable && (!!i.code || tag !== "other" || TOOL_WORDS.test(i.text));
  const needsImages = (i.images ?? 0) > 0;
  const points = Math.min(4, (needsTools ? 1 : 0) + (i.grounded || tag === "knowledge" ? 1 : 0) + (i.text.length > LONG_MESSAGE ? 1 : 0) + (needsImages ? 1 : 0) + (i.code ? 1 : 0));
  return { tag, needsTools, needsImages, promptTokens: i.promptTokens, mustKeepTokens: Math.min(i.promptTokens, i.mustKeepTokens ?? i.promptTokens), points };
}

/** Room left for the answer and the next tool results: 10 % of the request, at least 2000 tokens. */
export const answerReserve = (promptTokens: number): number => Math.max(2000, Math.ceil(promptTokens * 0.1));

/** Share of a window an Auto request may fill before older messages are summarised. */
export const WINDOW_SHARE = 0.7;
/** Room for the summary of older messages. */
export const SUMMARY_ALLOWANCE = 1000;

/**
 * The request fits the window as it is, or once older messages are summarised: what must stay
 * (instructions, tools, the new message), a summary and room for the answer within WINDOW_SHARE.
 */
export function fitsWindow(window: number, promptTokens: number, mustKeepTokens?: number): boolean {
  if (promptTokens + answerReserve(promptTokens) <= window) return true;
  const keep = mustKeepTokens ?? promptTokens;
  return keep + SUMMARY_ALLOWANCE + answerReserve(keep) <= window * WINDOW_SHARE;
}

/** Why a pool model cannot take this message; undefined when it can. */
export function unfitReason(c: PoolCandidate, p: Pick<TaskProfile, "needsTools" | "needsImages" | "promptTokens"> & { mustKeepTokens?: number }, req: ModelPool["require"]): string | undefined {
  if (!c.available) return "its account is not connected or not allowed";
  if ((p.needsTools || req.tools) && !c.tools) return "it cannot call tools";
  if ((p.needsImages || req.images) && !c.vision) return "it cannot read images";
  if (c.contextWindow !== undefined) {
    if (req.minContext && c.contextWindow < req.minContext) return `its window (${c.contextWindow} tokens) is below the pool's minimum`;
    if (!fitsWindow(c.contextWindow, p.promptTokens, p.mustKeepTokens)) return `its window (${c.contextWindow} tokens) cannot hold this request (about ${p.promptTokens} tokens)`;
  }
  return undefined;
}

/* ------------------------------------------------------------------ scores */

/** What is known of a model on a task tag: from the router's evals, real runs, or both. */
export interface CandidateScore {
  accuracy: number;
  source: "eval" | "learned" | "both";
  /** Eval cases plus real outcomes behind it (decayed). */
  weight: number;
}
export type ScoreLookup = (c: PoolCandidate, tag: RouteTag) => CandidateScore | undefined;

/** Real outcomes of one model on one tag, decayed to `at`. */
export interface OutcomeTally {
  ok: number;
  bad: number;
  at: string;
}

/** The tally's weights at `now`: each half-life halves them. */
export function decayTally(t: OutcomeTally, now: number, halfLifeDays: number): { ok: number; bad: number } {
  const days = Math.max(0, (now - Date.parse(t.at)) / 86_400_000);
  const f = Math.pow(0.5, days / halfLifeDays);
  return { ok: t.ok * f, bad: t.bad * f };
}

/** Adds an outcome to a tally (after decaying what was there). */
export function addOutcome(t: OutcomeTally | undefined, ok: number, bad: number, now: number, halfLifeDays: number): OutcomeTally {
  const d = t ? decayTally(t, now, halfLifeDays) : { ok: 0, bad: 0 };
  return { ok: d.ok + ok, bad: d.bad + bad, at: new Date(now).toISOString() };
}

/** Real outcomes count only once there are this many (decayed) of them for a model and tag. */
export const MIN_LEARNED_WEIGHT = 2;

/**
 * Eval accuracy and real outcomes in one number: the eval counts as `cases` outcomes at its
 * accuracy, real ones as they came (ok 1, bad 1). Without an eval, real outcomes alone count
 * once there are MIN_LEARNED_WEIGHT of them.
 */
export function blendScore(ev: Pick<RouteScore, "accuracy" | "cases" | "errors"> | undefined, learned: { ok: number; bad: number } | undefined): CandidateScore | undefined {
  const n = learned ? learned.ok + learned.bad : 0;
  const evalOk = ev && ev.cases > 0 && ev.errors === 0;
  if (evalOk) {
    const w = ev.cases + n;
    return { accuracy: (ev.accuracy * ev.cases + (learned?.ok ?? 0)) / w, source: n > 0 ? "both" : "eval", weight: w };
  }
  if (learned && n >= MIN_LEARNED_WEIGHT - 1e-3) return { accuracy: learned.ok / n, source: "learned", weight: n };
  return undefined;
}

/* ------------------------------------------------------------------ the pick */

export interface AutoChoice {
  /** Models that can take the message, cheapest first: the cascade climbs it. */
  ladder: PoolCandidate[];
  /** Index of the first model to use. */
  start: number;
  tag: RouteTag;
  /** scores: the scores said this model is good enough; heuristic: no scores for this tag. */
  basis: "scores" | "heuristic";
  /** One line for the chat and the run summary. */
  why: string;
  /** Pool models left out for this message, with the reason. */
  excluded: { accountId: string; model: string; why: string }[];
}

/**
 * The cheapest pool model good enough for the task:
 * 1. Leave out models that are not connected, lack a capability the task or the pool needs, or
 *    whose window cannot hold the request.
 * 2. Order the rest by price (priceRank).
 * 3. With scores for the tag: the cheapest whose score reaches the quality floor; when none
 *    does, the best scored one.
 * 4. Without scores: the heuristic difficulty (0..4 points) picks a place on the price ladder,
 *    round(points / 4 × (n − 1)): a short chat goes to the cheapest, a long grounded tool task
 *    with images to the most expensive.
 */
export function chooseAutoModel(pool: PoolCandidate[], profile: TaskProfile, opts: { require: ModelPool["require"]; qualityFloor: number; scores?: ScoreLookup }): AutoChoice | { error: string; excluded: AutoChoice["excluded"] } {
  const excluded: AutoChoice["excluded"] = [];
  const fit: PoolCandidate[] = [];
  for (const c of pool) {
    const why = unfitReason(c, profile, opts.require);
    if (why) excluded.push({ accountId: c.accountId, model: c.model, why });
    else fit.push(c);
  }
  if (!fit.length) {
    const list = excluded.map((e) => `${e.model}: ${e.why}`).join("; ");
    return { error: `No model in the Auto pool can take this message${list ? ` (${list})` : ""}. Add a model that can to the pool, or pick one model.`, excluded };
  }
  const ladder = byPrice(fit);
  const scored = ladder.map((c) => ({ c, s: opts.scores?.(c, profile.tag) }));
  if (scored.some((x) => x.s)) {
    const good = scored.findIndex((x) => x.s && x.s.accuracy >= opts.qualityFloor);
    if (good >= 0) {
      const s = scored[good]!.s!;
      return { ladder, start: good, tag: profile.tag, basis: "scores", why: `cheapest model scored ${pct(s.accuracy)} on ${profile.tag} (floor ${pct(opts.qualityFloor)}, ${s.source === "eval" ? "evals" : s.source === "learned" ? "real runs" : "evals and real runs"})`, excluded };
    }
    // None reached the floor: models not measured yet get their chance (heuristic among them),
    // else the best scored one.
    const unknown = scored.map((x, i) => (x.s ? -1 : i)).filter((i) => i >= 0);
    if (unknown.length) {
      const at = unknown[heuristicIndex(profile.points, unknown.length)]!;
      return { ladder, start: at, tag: profile.tag, basis: "heuristic", why: `no measured model reached the floor on ${profile.tag}; trying one not measured yet (difficulty ${profile.points}/4)`, excluded };
    }
    let best = 0;
    scored.forEach((x, i) => {
      if ((x.s?.accuracy ?? -1) > (scored[best]!.s?.accuracy ?? -1)) best = i;
    });
    return { ladder, start: best, tag: profile.tag, basis: "scores", why: `no model reached the floor on ${profile.tag}; best scored ${pct(scored[best]!.s!.accuracy)}`, excluded };
  }
  const start = heuristicIndex(profile.points, ladder.length);
  return { ladder, start, tag: profile.tag, basis: "heuristic", why: `no scores for ${profile.tag} yet; difficulty ${profile.points}/4 on the price order`, excluded };
}

/** Place on a price-ordered list of n for a difficulty of 0..4 points. */
export const heuristicIndex = (points: number, n: number): number => (n <= 1 ? 0 : Math.round((Math.min(4, Math.max(0, points)) / 4) * (n - 1)));

const pct = (x: number) => `${Math.round(x * 100)} %`;

/**
 * The next stronger model after `from` on the ladder: the next one up whose known score is not
 * below the current model's (models with no score count as stronger, by price). Undefined at the top.
 */
export function nextStronger(ladder: PoolCandidate[], from: number, tag: RouteTag, scores?: ScoreLookup, skip?: (c: PoolCandidate) => boolean): number | undefined {
  const cur = scores?.(ladder[from]!, tag)?.accuracy;
  for (let j = from + 1; j < ladder.length; j++) {
    const c = ladder[j]!;
    if (skip?.(c)) continue;
    const s = scores?.(c, tag)?.accuracy;
    if (cur !== undefined && s !== undefined && s < cur) continue;
    return j;
  }
  return undefined;
}

/* ------------------------------------------------------------------ switches */

export const MODEL_SWITCH_REASONS = ["pick", "tool_errors", "invalid_output", "loop", "no_progress", "provider_error", "too_slow"] as const;
export type ModelSwitchReason = (typeof MODEL_SWITCH_REASONS)[number];

export const SWITCH_REASON_LABEL: Record<ModelSwitchReason, string> = {
  pick: "picked for this message",
  tool_errors: "tool errors",
  invalid_output: "invalid output",
  loop: "repeated the same tool call",
  no_progress: "no progress",
  provider_error: "provider error",
  too_slow: "the local model was too slow to start",
};

export interface SwitchSide {
  accountId: string;
  model: string;
  label: string;
}

/** model.switched: Auto picked a model for the message (reason "pick"), or moved up to a stronger one. */
export interface ModelSwitchedPayload {
  from?: SwitchSide;
  to: SwitchSide;
  reason: ModelSwitchReason;
  detail: string;
  tag: RouteTag;
  /** 0 for the pick, then 1, 2 … per escalation in the run. */
  escalation: number;
  /** The history was summarised to fit the new model's smaller window. */
  summarised?: { tokensBefore: number; tokensAfter: number };
}

/** "Switched to X: tool errors". */
export function switchNote(p: ModelSwitchedPayload): string {
  return p.reason === "pick" ? `Auto: ${p.to.label}` : `Switched to ${p.to.label}: ${SWITCH_REASON_LABEL[p.reason]}`;
}

/* ------------------------------------------------------------------ token savers */

export const CHARS_PER_TOKEN_EST = 4;
export const estimateTokens = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN_EST);

function partChars(p: ContentPart): number {
  switch (p.type) {
    case "text":
    case "reasoning":
      return p.text.length;
    case "image":
      return 4000; // about 1000 tokens
    case "document":
      return p.tokens ? p.tokens * CHARS_PER_TOKEN_EST : p.fallbackText.length;
    case "tool_call":
      return p.name.length + JSON.stringify(p.args ?? {}).length;
    case "tool_result":
      return p.content.reduce((n, c) => n + partChars(c), 0);
  }
}
export const estimateMessages = (ms: ChatMessage[]): number => estimateTokens(ms.reduce((n, m) => n + m.parts.reduce((k, p) => k + partChars(p), 0), 0));
export const estimateToolSpecs = (tools: ToolSpec[]): number => (tools.length ? estimateTokens(JSON.stringify(tools).length) : 0);

/** The harness's own tools of an Auto run (answered by the native agent, never by a tool server). */
export const MORE_TOOLS_TOOL = "harness__more_tools";
export const READ_RESULT_TOOL = "harness__read_result";

export const MORE_TOOLS_SPEC: ToolSpec = {
  name: MORE_TOOLS_TOOL,
  description: "Only some tools are offered for this task. Call this when you need a tool that is not in your list; every tool you may use is offered from the next turn.",
  inputSchema: { type: "object", properties: { reason: { type: "string", description: "What you need the tool for." } }, additionalProperties: false },
};
export const READ_RESULT_SPEC: ToolSpec = {
  name: READ_RESULT_TOOL,
  description: "Reads more of a tool result that was cut. Give the callId and the offset from the cut note.",
  inputSchema: { type: "object", properties: { callId: { type: "string" }, offset: { type: "integer", minimum: 0 } }, required: ["callId"], additionalProperties: false },
};

/**
 * Tool servers per task tag. "all" keeps every tool. Narrowing is only an offer: the model can
 * always ask for the rest (harness__more_tools), and the Runner's own allow list still applies.
 */
export const TAG_TOOL_SERVERS: Record<RouteTag, readonly string[] | "all"> = {
  // "revit" and "autocad" are the external add-ins' tool servers (revit__*, autocad__*, apps/core/src/hosts).
  naming: ["knowledge", "revit", "autocad", "files"],
  revit: ["revit", "autocad", "knowledge", "tables"],
  search: ["drawings", "knowledge", "files", "revit", "autocad", "pdf"],
  sheets: ["drawings", "files", "revit", "autocad", "pdf"],
  files: ["files", "knowledge", "drawings", "pdf"],
  knowledge: ["knowledge"],
  other: "all",
};

/** The server part of a model-facing tool id ("revit__get_elements" → "revit"). */
export const toolServerOf = (name: string): string => name.split("__")[0] ?? name;

/**
 * The tools to offer for a task: the tag's servers; for a message the classifier calls "other"
 * and that needs no tool (a short chat), none. Undefined: offer everything (nothing to narrow).
 */
export function narrowTools(all: ToolSpec[], profile: Pick<TaskProfile, "tag" | "needsTools">): ToolSpec[] | undefined {
  const servers = TAG_TOOL_SERVERS[profile.tag];
  if (servers === "all") return profile.needsTools ? undefined : [];
  const out = all.filter((t) => servers.includes(toolServerOf(t.name)));
  return out.length === all.length ? undefined : out;
}

/** The note a cut tool result ends with; the model can read on with harness__read_result. */
export const cutNote = (callId: string, kept: number, total: number): string =>
  `\n… cut at ${kept} of ${total} characters. For more, call ${READ_RESULT_TOOL} with {"callId":"${callId}","offset":${kept}}.`;

/**
 * Cuts every tool result longer than `max` to `max` characters with a pointer to the rest. The
 * same result is always cut the same way, so the request prefix stays the same from turn to turn
 * (provider prompt caches keep working). Returns the characters left out.
 */
export function trimToolResults(messages: ChatMessage[], max: number): { messages: ChatMessage[]; savedChars: number } {
  if (!max) return { messages, savedChars: 0 };
  let saved = 0;
  const out = messages.map((m) => {
    if (m.role !== "tool") return m;
    return {
      ...m,
      parts: m.parts.map((p) => {
        if (p.type !== "tool_result") return p;
        const text = p.content.map((c) => (c.type === "text" ? c.text : "")).join("");
        if (text.length <= max || p.content.some((c) => c.type !== "text")) return p;
        saved += text.length - max;
        return { ...p, content: [{ type: "text" as const, text: text.slice(0, max) + cutNote(p.callId, max, text.length) }] };
      }),
    };
  });
  return { messages: out, savedChars: saved };
}

/** Reads on in a tool result (harness__read_result). */
export function readResultPart(messages: ChatMessage[], callId: string, offset: number, max: number): string {
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "tool_result" || p.callId !== callId) continue;
      const text = p.content.map((c) => (c.type === "text" ? c.text : "")).join("");
      if (offset >= text.length) return `Nothing after character ${offset}: the result has ${text.length} characters.`;
      const end = Math.min(text.length, offset + max);
      return text.slice(offset, end) + (end < text.length ? cutNote(callId, end, text.length) : "\n(end of the result)");
    }
  }
  return `No tool result with callId ${callId} in this chat.`;
}

const textOf = (m: ChatMessage): string => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A short plain summary of messages left out: what was asked, which tools ran, what was answered. */
export function summariseMessages(ms: ChatMessage[], maxChars = 2400): string {
  const lines: string[] = [];
  for (const m of ms) {
    if (m.role === "user") {
      const t = textOf(m);
      if (t) lines.push(`- User: ${clip(t, 300)}`);
    } else if (m.role === "assistant") {
      const calls = m.parts.flatMap((p) => (p.type === "tool_call" ? [`${p.name}(${clip(JSON.stringify(p.args ?? {}), 80)})`] : []));
      const t = textOf(m);
      if (t) lines.push(`- Assistant: ${clip(t, 300)}`);
      if (calls.length) lines.push(`- Tools called: ${calls.join(", ")}`);
    } else if (m.role === "tool") {
      for (const p of m.parts) {
        if (p.type !== "tool_result") continue;
        const t = p.content.map((c) => (c.type === "text" ? c.text : "")).join(" ").replace(/\s+/g, " ").trim();
        lines.push(`- ${p.isError ? "Tool error" : "Tool result"}: ${clip(t, 160)}`);
      }
    }
  }
  let out = lines.join("\n");
  if (out.length > maxChars) out = `…\n${out.slice(out.length - maxChars)}`;
  return out;
}

export const SUMMARY_HEADER = "Summary of the earlier part of this chat (older messages were left out to save tokens):";

/**
 * Summarises older messages once the request is above `maxTokens`: the leading system messages
 * stay, the last user message stays, the last `keepRecent` blocks stay whole (a block is a user
 * message, or a model turn with its tool results, so no tool call loses its result), and the
 * rest becomes one short summary message. Returns the messages unchanged when nothing can go.
 *
 * When it compacts, it goes down to `target` (default: `maxTokens`), so the next turns can grow
 * again before the next summary. `dropBlocks` is how many leading blocks were left out: give it
 * back on the next turn of the run and the same blocks stay out while the request fits, so the
 * request prefix does not change on every turn (prompt caches keep working).
 */
export function compactMessages(messages: ChatMessage[], o: { maxTokens: number; keepRecent: number; target?: number; dropBlocks?: number }): { messages: ChatMessage[]; tokensBefore: number; tokensAfter: number; dropBlocks: number } {
  const before = estimateMessages(messages);
  const same = { messages, tokensBefore: before, tokensAfter: before, dropBlocks: 0 };
  if (!o.maxTokens) return same;
  let head = 0;
  while (head < messages.length && messages[head]!.role === "system") head++;
  const blocks: ChatMessage[][] = [];
  for (const m of messages.slice(head)) {
    if (m.role === "tool" && blocks.length) blocks.at(-1)!.push(m);
    else blocks.push([m]);
  }
  const top = messages.slice(0, head);
  if (o.dropBlocks && o.dropBlocks < blocks.length) {
    const r = build(top, blocks, blocks.length - o.dropBlocks);
    const after = estimateMessages(r.messages);
    if (after <= o.maxTokens) return { messages: r.messages, tokensBefore: before, tokensAfter: after, dropBlocks: o.dropBlocks };
  }
  if (before <= o.maxTokens) return same;
  const target = Math.min(o.maxTokens, o.target ?? o.maxTokens);
  let keep = Math.min(o.keepRecent, blocks.length);
  // Fewer whole blocks while the request is still too big (at least the last one stays).
  for (;;) {
    const r = build(top, blocks, keep);
    if (r.dropped === 0) return same;
    const after = estimateMessages(r.messages);
    if (after <= target || keep <= 1) return { messages: r.messages, tokensBefore: before, tokensAfter: after, dropBlocks: blocks.length - keep };
    keep--;
  }
}

function build(head: ChatMessage[], blocks: ChatMessage[][], keep: number): { messages: ChatMessage[]; dropped: number } {
  const lastUser = blocks.map((b) => b[0]!.role as string).lastIndexOf("user");
  const from = blocks.length - keep;
  const kept = new Set<number>();
  for (let i = from; i < blocks.length; i++) kept.add(i);
  if (lastUser >= 0) kept.add(lastUser);
  const dropped = blocks.filter((_, i) => !kept.has(i));
  if (!dropped.length) return { messages: [...head, ...blocks.flat()], dropped: 0 };
  const summary: ChatMessage = { role: "user", parts: [{ type: "text", text: `${SUMMARY_HEADER}\n${summariseMessages(dropped.flat())}` }] };
  const rest = blocks.filter((_, i) => kept.has(i)).flat();
  return { messages: [...head, summary, ...rest], dropped: dropped.length };
}

/* ------------------------------------------------------------------ escalation checks */

/** Tool input that does not match the tool's schema: missing required keys or the wrong basic type. */
export function invalidToolInput(spec: ToolSpec | undefined, args: unknown): string | undefined {
  if (!spec) return undefined;
  const s = spec.inputSchema as { type?: unknown; required?: unknown; properties?: Record<string, { type?: unknown }> };
  if (s.type === "object" && (typeof args !== "object" || args === null || Array.isArray(args))) return "the input is not an object";
  if (typeof args !== "object" || args === null) return undefined;
  const a = args as Record<string, unknown>;
  for (const k of Array.isArray(s.required) ? (s.required as string[]) : []) if (a[k] === undefined) return `"${k}" is missing`;
  for (const [k, v] of Object.entries(a)) {
    const t = s.properties?.[k]?.type;
    if (typeof t !== "string" || v === undefined || v === null) continue;
    const ok = t === "string" ? typeof v === "string" : t === "number" ? typeof v === "number" : t === "integer" ? Number.isInteger(v) : t === "boolean" ? typeof v === "boolean" : t === "array" ? Array.isArray(v) : t === "object" ? typeof v === "object" && !Array.isArray(v) : true;
    if (!ok) return `"${k}" should be ${t}`;
  }
  return undefined;
}

/** A tool's own message for input it refused (zod and JSON-schema style). */
export const VALIDATION_ERROR = /\b(invalid (input|argument|arguments|args|parameters?)|required|expected [a-z ]+, received|validation|must be (a|an|of) )/i;

/** Structured output the answer had to give and did not. */
export function invalidStructuredOutput(text: string, o: { uiBlocks?: boolean; json?: boolean; judge?: (t: string) => boolean }): string | undefined {
  if (o.judge && !o.judge(text)) return "the answer does not follow the required CHOICE / REASON format";
  if (o.uiBlocks) {
    for (const m of text.matchAll(/```t3ui[ \t]*\r?\n([\s\S]*?)\r?\n?```/g)) {
      try {
        const v = JSON.parse(m[1]!) as { kind?: unknown };
        if (!v || typeof v !== "object" || typeof v.kind !== "string") return "a t3ui block has no kind";
      } catch {
        return "a t3ui block is not valid JSON";
      }
    }
  }
  if (o.json) {
    const body = /```(?:json)?\s*\n([\s\S]*?)\n?```/.exec(text)?.[1] ?? text;
    try {
      JSON.parse(body.trim());
    } catch {
      return "the answer is not valid JSON";
    }
  }
  return undefined;
}

/** The user asked for JSON only. */
export const ASKS_FOR_JSON = /\b(reply|answer|respond|return|output)\b[^.\n]{0,40}\b(only )?(valid )?json\b|\bjson only\b/i;

/* ------------------------------------------------------------------ stats */

/** One Auto run as the learning store keeps it (for thumbs up / down later and the stats). */
export interface AutoRunRecord {
  runId: string;
  tag: RouteTag;
  /** The model that gave the answer. */
  accountId: string;
  model: string;
  /** Models moved away from, in order. */
  escalatedFrom: { accountId: string; model: string; reason: ModelSwitchReason }[];
  ok: boolean;
  auto: boolean;
  vote?: "up" | "down";
  at: string;
}

/** What Auto runs used and saved (Router panel). */
export interface AutoModelStats {
  runs: number;
  /** Runs (auto, or voted on) whose outcome taught the scores. */
  learnedRuns: number;
  escalations: number;
  byReason: Partial<Record<ModelSwitchReason, number>>;
  tokensIn: number;
  tokensOut: number;
  /** Cost of the runs whose models all have a price, and what the strongest pool model would have cost for the same tokens. */
  cost: number;
  costIfStrongest: number;
  pricedRuns: number;
  currency: string;
  /** Request tokens left out by the savers. */
  saved: { tools: number; trim: number; compact: number };
}

export const EMPTY_AUTO_STATS: AutoModelStats = { runs: 0, learnedRuns: 0, escalations: 0, byReason: {}, tokensIn: 0, tokensOut: 0, cost: 0, costIfStrongest: 0, pricedRuns: 0, currency: "USD", saved: { tools: 0, trim: 0, compact: 0 } };

/** Per tag and model, what real runs taught (Router panel). */
export interface LearnedRow {
  tag: RouteTag;
  accountId: string;
  model: string;
  ok: number;
  bad: number;
  score?: CandidateScore;
}

/* ------------------------------------------------------------------ local first (LM08) */

/** Models a "Local first" pool takes from one account at most. */
export const LOCAL_FIRST_PER_ACCOUNT = 3;

export interface LocalFirstAccount {
  accountId: string;
  /** This PC or the office network (isLocalWhere), or the offline mock. */
  local: boolean;
  /** The account's live model list. */
  models: Pick<ModelInfo, "id" | "caps">[];
  /** Price per million input tokens, when the price table knows the model (cloud only). */
  priceOf?: (model: string) => number | undefined;
}

/**
 * "Local first" (Q.4.2 / LM08): one click builds the Auto pool from the live lists. Local models
 * that call tools come first (cheapest: no cost), then for each allowed cloud account the cheapest
 * and the most expensive priced models that call tools, so the cascade has a strong last step.
 * A cloud account without prices gives its first listed tool model. No model id is in this code.
 */
export function localFirstPool(accounts: LocalFirstAccount[], base: ModelPool): ModelPool {
  const out: PoolModel[] = [];
  const tools = (a: LocalFirstAccount) => a.models.filter((m) => m.caps.tools);
  for (const a of accounts.filter((x) => x.local)) for (const m of tools(a).slice(0, LOCAL_FIRST_PER_ACCOUNT)) out.push({ accountId: a.accountId, model: m.id });
  for (const a of accounts.filter((x) => !x.local)) {
    const list = tools(a);
    const priced = list.flatMap((m) => {
      const p = a.priceOf?.(m.id);
      return p === undefined ? [] : [{ id: m.id, p }];
    }).sort((x, y) => x.p - y.p);
    const pick = priced.length ? [...new Set([priced[0]!.id, priced.at(-1)!.id])] : list.slice(0, 1).map((m) => m.id);
    for (const id of pick) out.push({ accountId: a.accountId, model: id });
  }
  return { ...base, models: out.slice(0, 20), require: { ...base.require, tools: true } };
}

/** True when a pool has a model on this PC or the office network and one in the cloud. */
export function isLocalFirstPool(pool: ModelPool, isLocal: (accountId: string) => boolean): boolean {
  return pool.models.some((m) => isLocal(m.accountId)) && pool.models.some((m) => !isLocal(m.accountId));
}
