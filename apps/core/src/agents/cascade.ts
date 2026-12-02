/**
 * One Auto run of the native agent: the model ladder, where the run is on it, the escalation
 * triggers and the token savers, with what each one saved. The native agent asks it what to
 * offer and send, tells it what happened, and switches when it says so.
 */
import {
  ASKS_FOR_JSON, CODE_RUN_TOOL, CODE_SEARCH_TOOL, JUDGE_FORMAT, WINDOW_SHARE, MORE_TOOLS_SPEC, MORE_TOOLS_TOOL, READ_RESULT_SPEC, READ_RESULT_TOOL, TOOLS_LOAD_TOOL, VALIDATION_ERROR,
  compactMessages, estimateMessages, estimateToolSpecs, invalidStructuredOutput, invalidToolInput, narrowTools, nextStronger, trimToolResults,
  type ChatMessage, type ModelSwitchReason, type PoolCandidate, type ToolSpec,
} from "@t3lab/protocol";
import type { AutoPlan, AutoRunReport } from "./autoModel.js";

/** Same input, any key order. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** Tools the native agent answers itself: Auto's and CLI mode's savers, and Code Mode's search and run. */
export const isHarnessTool = (name: string): boolean => name === MORE_TOOLS_TOOL || name === READ_RESULT_TOOL || name === CODE_SEARCH_TOOL || name === CODE_RUN_TOOL || name === TOOLS_LOAD_TOOL;


export class AutoRun {
  level: number;
  escalations = 0;
  readonly escalatedFrom: AutoRunReport["escalatedFrom"] = [];
  /** The model asked for every tool (harness__more_tools). */
  expanded = false;
  /** Models the user refused to send the chat to (consent), or the IT policy does not allow. */
  readonly skip = new Set<string>();
  // Escalation triggers, on the current model.
  private invalidCalls = 0;
  private seen = new Set<string>();
  private looped = false;
  private noProgress = 0;
  private progressed = false;
  private invalidOutput: string | undefined;
  // Saver and cost numbers over the run.
  readonly saved = { tools: 0, trim: 0, compact: 0 };
  tokensIn = 0;
  tokensOut = 0;
  cost: number | undefined = 0;
  costIfStrongest: number | undefined = 0;
  /** Leading blocks the last summary left out; kept while the request fits (stable prefix). */
  private dropBlocks = 0;
  /** Estimated tokens of the last request. */
  lastPromptTokens = 0;

  constructor(
    readonly plan: AutoPlan,
    private readonly o: { uiBlocks: boolean; text: string; costOn: (c: PoolCandidate, tin: number, tout: number) => number | undefined },
  ) {
    this.level = plan.choice.start;
  }

  get current(): PoolCandidate {
    return this.plan.choice.ladder[this.level]!;
  }
  get tag() {
    return this.plan.choice.tag;
  }
  /** The most expensive model of the ladder: what "always the strongest" would have used. */
  get strongest(): PoolCandidate {
    return this.plan.choice.ladder.at(-1)!;
  }

  /** The tools to offer this turn: the tag's tools and the escape, or everything once asked. */
  tools(all: ToolSpec[]): ToolSpec[] {
    // The result reader only once a result was cut (then for the rest of the run: a stable tool list).
    const read = this.cut ? [READ_RESULT_SPEC] : [];
    if (!this.plan.settings.savers.narrowTools || this.expanded || !all.length) return all.length ? [...all, ...read] : [];
    const narrow = narrowTools(all, this.plan.profile);
    if (!narrow) return [...all, ...read];
    const offered = [...narrow, MORE_TOOLS_SPEC, ...read];
    this.saved.tools += Math.max(0, estimateToolSpecs([...all, ...read]) - estimateToolSpecs(offered));
    return offered;
  }

  /** A tool result of the request was cut (harness__read_result is offered from then on). */
  private cut = false;
  /** Something was cut: the result reader belongs in the tool list (Code Mode builds its own list). */
  get wasCut(): boolean {
    return this.cut;
  }

  /** Code Mode: a script that failed (syntax, runtime error, a limit) counts like a tool call with invalid input. */
  afterScript(failed: boolean): void {
    if (failed) this.invalidCalls++;
    else this.progressed = true;
  }

  /** Cut long tool results; summarise older messages past the threshold or the model's window. */
  prepare(messages: ChatMessage[], c: PoolCandidate = this.current, count = true): { messages: ChatMessage[]; summarised?: { tokensBefore: number; tokensAfter: number } } {
    const s = this.plan.settings.savers;
    const trimmed = trimToolResults(messages, s.trimToolResultChars);
    if (count) this.saved.trim += Math.ceil(trimmed.savedChars / 4);
    if (count && trimmed.savedChars > 0) this.cut = true;
    const byWindow = c.contextWindow ? Math.floor(c.contextWindow * WINDOW_SHARE) : 0;
    const max = [s.compactAtTokens, byWindow].filter((x) => x > 0);
    const limit = max.length ? Math.min(...max) : 0;
    const r = compactMessages(trimmed.messages, { maxTokens: limit, keepRecent: s.keepRecent, target: Math.floor(limit * 0.6), dropBlocks: this.dropBlocks });
    if (count) {
      this.dropBlocks = r.dropBlocks;
      this.saved.compact += Math.max(0, r.tokensBefore - r.tokensAfter);
      this.lastPromptTokens = r.tokensAfter;
    }
    return { messages: r.messages, ...(r.tokensAfter < r.tokensBefore ? { summarised: { tokensBefore: r.tokensBefore, tokensAfter: r.tokensAfter } } : {}) };
  }

  /** Tokens of one model turn, and its cost on the current model and on the strongest. */
  usage(tin: number, tout: number): void {
    this.tokensIn += tin;
    this.tokensOut += tout;
    const a = this.o.costOn(this.current, tin, tout);
    const b = this.o.costOn(this.strongest, tin, tout);
    this.cost = a === undefined || this.cost === undefined ? undefined : this.cost + a;
    this.costIfStrongest = b === undefined || this.costIfStrongest === undefined ? undefined : this.costIfStrongest + b;
  }

  /** After a tool call ran: invalid input, a repeat, or progress. */
  afterCall(call: { name: string; args: unknown }, spec: ToolSpec | undefined, r: { text: string; isError: boolean }): void {
    if (isHarnessTool(call.name)) return;
    if (invalidToolInput(spec, call.args) || (r.isError && VALIDATION_ERROR.test(r.text))) this.invalidCalls++;
    const sig = `${call.name} ${stableJson(call.args)}`;
    if (this.seen.has(sig)) this.looped = true;
    else if (!r.isError) this.progressed = true;
    this.seen.add(sig);
  }

  /** After an answer without tool calls: was a required format missed? */
  afterAnswer(text: string): void {
    this.invalidOutput = invalidStructuredOutput(text, {
      uiBlocks: this.o.uiBlocks,
      json: ASKS_FOR_JSON.test(this.o.text),
      ...(this.o.text.includes(JUDGE_FORMAT) ? { judge: (t: string) => /CHOICE:\s*(MERGE|[A-Z])\b/i.test(t) } : {}),
    });
  }

  get badOutput(): string | undefined {
    return this.invalidOutput;
  }

  /** At the end of a turn with tool calls: the reason to move up, if any. */
  endTurn(): { reason: ModelSwitchReason; detail: string } | undefined {
    if (this.progressed) this.noProgress = 0;
    else this.noProgress++;
    this.progressed = false;
    const e = this.plan.settings.escalation;
    if (this.invalidCalls >= e.invalidToolCalls) return { reason: "tool_errors", detail: `${this.invalidCalls} tool calls with invalid input` };
    if (this.looped) return { reason: "loop", detail: "the same tool call with the same input again" };
    if (this.noProgress >= e.noProgressTurns) return { reason: "no_progress", detail: `${this.noProgress} model turns without a new tool result` };
    return undefined;
  }

  /** The next stronger model, or undefined at the top, at the cap, or when none is allowed. */
  next(): number | undefined {
    if (this.escalations >= this.plan.pool.maxEscalations) return undefined;
    return nextStronger(this.plan.choice.ladder, this.level, this.tag, this.plan.scores, (c) => this.skip.has(`${c.accountId}|${c.model}`));
  }

  /** Moves to the model at `to`; the triggers start again for it. */
  moveTo(to: number, reason: ModelSwitchReason): void {
    const from = this.current;
    this.escalatedFrom.push({ accountId: from.accountId, model: from.model, reason });
    this.level = to;
    this.escalations++;
    this.invalidCalls = 0;
    this.seen = new Set();
    this.looped = false;
    this.noProgress = 0;
    this.invalidOutput = undefined;
  }

  report(runId: string, ok: boolean): AutoRunReport {
    const c = this.current;
    return {
      runId, auto: true, tag: this.tag, accountId: c.accountId, model: c.model, escalatedFrom: this.escalatedFrom, ok,
      tokensIn: this.tokensIn, tokensOut: this.tokensOut,
      ...(this.cost !== undefined && this.costIfStrongest !== undefined ? { cost: this.cost, costIfStrongest: this.costIfStrongest } : {}),
      saved: { ...this.saved },
    };
  }
}

export const estimateRequest = (messages: ChatMessage[], tools: ToolSpec[]): number => estimateMessages(messages) + estimateToolSpecs(tools);
