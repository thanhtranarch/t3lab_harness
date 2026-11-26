import type {
  Actor,
  ChatMessage,
  MessageCreatedPayload,
  PermissionRequestedPayload,
  PermissionResolvedPayload,
  ReasoningLevel,
  RunFailedPayload,
  RunFinishedPayload,
  RunStartedPayload,
  ToolCallPayload,
  ToolResultPayload,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { ToolHost } from "../tools/host.js";
import type { PermissionEngine } from "../tools/permissions.js";

export interface SendInput {
  conversationId: string;
  accountId: string;
  model: string;
  text: string;
  reasoning?: ReasoningLevel;
}

export interface RunnerOptions {
  /** Model turns per run before stopping, so a tool loop cannot run forever. */
  maxSteps?: number;
}

const USER: Actor = { kind: "user", id: "user", label: "You" };

/**
 * Every tool call must be followed by its result, or providers reject the history.
 * A run stopped mid-way can leave calls without results; give those an error result.
 */
export function closeOpenToolCalls(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    out.push(m);
    if (m.role !== "assistant") continue;
    const callIds = m.parts.flatMap((p) => (p.type === "tool_call" ? [p.id] : []));
    if (!callIds.length) continue;
    const answered = new Set<string>();
    for (let j = i + 1; j < messages.length && messages[j]!.role === "tool"; j++) {
      for (const p of messages[j]!.parts) if (p.type === "tool_result") answered.add(p.callId);
    }
    const missing = callIds.filter((id) => !answered.has(id));
    if (missing.length) {
      out.push({ role: "tool", parts: missing.map((id) => ({ type: "tool_result" as const, callId: id, content: [{ type: "text" as const, text: "This tool call did not run because the run was stopped." }], isError: true })) });
    }
  }
  return out;
}
const SYSTEM: Actor = { kind: "system", id: "permissions", label: "Permissions" };

/**
 * Runs one user request: model turn -> tool calls (with permission checks) ->
 * results back to the model -> ... until the model stops (section 4.2: adapters
 * stream tool calls, the Orchestrator runs them).
 */
export class Runner {
  private readonly active = new Map<string, AbortController>();
  private readonly maxSteps: number;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly providers: ProviderRegistry,
    private readonly tools?: ToolHost,
    private readonly permissions?: PermissionEngine,
    opts: RunnerOptions = {},
  ) {
    this.maxSteps = opts.maxSteps ?? 16;
  }

  /** Rebuilds the model history from stored events: messages, tool calls and tool results, in order. */
  history(conversationId: string): ChatMessage[] {
    const out: ChatMessage[] = [];
    const conv = this.store.getConversation(conversationId);
    const project = conv?.projectId ? this.store.getProject(conv.projectId) : undefined;
    if (project?.instructions.trim()) out.push({ role: "system", parts: [{ type: "text", text: project.instructions }] });

    for (const e of this.store.events(conversationId, 0, ["message.created", "tool.result", "tool.error"])) {
      if (e.type === "message.created") {
        const p = e.payload as MessageCreatedPayload;
        const parts: ChatMessage["parts"] = [];
        for (const r of p.reasoning ?? []) parts.push({ type: "reasoning", text: r.text, opaque: r.opaque });
        if (p.text) parts.push({ type: "text", text: p.text });
        for (const c of p.toolCalls ?? []) parts.push({ type: "tool_call", id: c.id, name: c.name, args: c.args });
        out.push({ role: p.role, parts });
      } else {
        const p = e.payload as ToolResultPayload;
        out.push({ role: "tool", parts: [{ type: "tool_result", callId: p.callId, content: [{ type: "text", text: p.text }], isError: p.isError }] });
      }
    }
    return closeOpenToolCalls(out);
  }

  /** Starts a run and returns at once; progress arrives as bus events. */
  send(input: SendInput): { runId: string; messageId: string; done: Promise<void> } {
    const adapter = this.providers.get(input.accountId);
    if (!adapter) throw new Error(`Unknown provider account: ${input.accountId}`);
    const conv = this.store.getConversation(input.conversationId);
    if (!conv) throw new Error(`Unknown conversation: ${input.conversationId}`);

    const runId = `run_${ulid()}`;
    const firstMessageId = `msg_${ulid()}`;
    const model: Actor = { kind: "model", id: `${input.accountId}:${input.model}`, label: input.model };
    const base = { conversationId: input.conversationId, runId };
    const project = conv.projectId ? this.store.getProject(conv.projectId) : undefined;

    // The first message names the conversation, like Claude.ai does.
    if (conv.title === "New chat") this.store.renameConversation(conv.id, input.text.slice(0, 60).replace(/\s+/g, " ").trim());

    this.bus.publish<MessageCreatedPayload>({ ...base, type: "message.created", from: USER, payload: { messageId: `msg_${ulid()}`, role: "user", text: input.text } });
    const started = this.bus.publish<RunStartedPayload>({ ...base, type: "run.started", from: USER, to: model, payload: { accountId: input.accountId, model: input.model } });

    const ac = new AbortController();
    this.active.set(runId, ac);
    const t0 = Date.now();

    const done = (async () => {
      let usage = { inputTokens: 0, outputTokens: 0 };
      let finishReason = "stop";
      let failed: RunFailedPayload | undefined;
      const specs = this.tools?.specs() ?? [];

      try {
        for (let step = 0; step < this.maxSteps && !ac.signal.aborted; step++) {
          const messageId = step === 0 ? firstMessageId : `msg_${ulid()}`;
          let text = "";
          const reasoning: NonNullable<MessageCreatedPayload["reasoning"]> = [];
          const names = new Map<string, string>();
          const calls: NonNullable<MessageCreatedPayload["toolCalls"]> = [];
          const stepStart = Date.now();

          const stream = adapter.chat({
            model: input.model,
            messages: this.history(input.conversationId),
            signal: ac.signal,
            ...(specs.length ? { tools: specs, toolChoice: "auto" as const } : {}),
            ...(input.reasoning ? { reasoning: input.reasoning } : {}),
          });
          for await (const ev of stream) {
            if (ev.type === "text_delta") {
              text += ev.text;
              this.bus.publish({ ...base, type: "message.delta", from: model, payload: { messageId, text: ev.text } });
            } else if (ev.type === "reasoning_delta") {
              this.bus.publish({ ...base, type: "reasoning.delta", from: model, payload: { messageId, text: ev.text } });
            } else if (ev.type === "reasoning_block") {
              reasoning.push({ text: ev.text, opaque: ev.opaque });
            } else if (ev.type === "tool_call_start") {
              names.set(ev.id, ev.name);
            } else if (ev.type === "tool_call_end") {
              calls.push({ id: ev.id, name: names.get(ev.id) ?? "", args: ev.args });
            } else if (ev.type === "usage") {
              usage = { inputTokens: ev.inputTokens, outputTokens: usage.outputTokens + ev.outputTokens };
            } else if (ev.type === "finish") {
              finishReason = ev.reason;
            } else if (ev.type === "error") {
              failed = { code: ev.code, message: ev.message, retryable: ev.retryable };
            }
          }

          if (text || reasoning.length || calls.length) {
            this.bus.publish<MessageCreatedPayload>({
              ...base, type: "message.created", from: model, causedBy: started.id,
              payload: { messageId, role: "assistant", text, model: input.model, accountId: input.accountId, ...(reasoning.length ? { reasoning } : {}), ...(calls.length ? { toolCalls: calls } : {}) },
              meta: { tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, durationMs: Date.now() - stepStart },
            });
          }
          if (failed || ac.signal.aborted || calls.length === 0) break;

          // Run every tool call of this turn, then give all results back in one go.
          for (const call of calls) await this.runTool(base, model, input.conversationId, project?.rootFolder ?? null, call, ac.signal);
          if (step === this.maxSteps - 1) {
            failed = { code: "max_steps", message: `Stopped after ${this.maxSteps} model turns. Ask again to continue.`, retryable: true };
          }
        }
      } catch (err) {
        failed = { code: "internal", message: err instanceof Error ? err.message : String(err), retryable: false };
      } finally {
        this.active.delete(runId);
      }

      if (ac.signal.aborted) {
        this.bus.publish({ ...base, type: "run.cancelled", from: USER, causedBy: started.id, payload: {} });
      } else if (failed) {
        this.bus.publish<RunFailedPayload>({ ...base, type: "run.failed", from: model, causedBy: started.id, payload: failed });
      } else {
        this.bus.publish<RunFinishedPayload>({ ...base, type: "run.finished", from: model, causedBy: started.id, payload: { finishReason, ...usage }, meta: { durationMs: Date.now() - t0 } });
      }
    })();

    return { runId, messageId: firstMessageId, done };
  }

  private async runTool(
    base: { conversationId: string; runId: string },
    model: Actor,
    conversationId: string,
    rootFolder: string | null,
    call: { id: string; name: string; args: unknown },
    signal: AbortSignal,
  ): Promise<void> {
    const tool = this.tools?.find(call.name);
    const toolActor: Actor = { kind: "tool", id: call.name, label: tool?.title ?? tool?.name ?? call.name };
    const t0 = Date.now();
    const result = (text: string, isError: boolean, causedBy: string) =>
      this.bus.publish<ToolResultPayload>({ ...base, type: isError ? "tool.error" : "tool.result", from: toolActor, to: model, causedBy, payload: { callId: call.id, toolId: call.name, text, isError, durationMs: Date.now() - t0 } });

    if (!tool || !this.tools) {
      const ev = this.bus.publish<ToolCallPayload>({ ...base, type: "tool.call", from: model, to: toolActor, payload: { callId: call.id, toolId: call.name, server: "?", name: call.name, args: call.args, risk: "write" } });
      result(`Unknown tool: ${call.name}`, true, ev.id);
      return;
    }

    const callEv = this.bus.publish<ToolCallPayload>({
      ...base, type: "tool.call", from: model, to: toolActor,
      payload: { callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk },
    });

    if (this.permissions?.needsAsk(conversationId, tool) ?? tool.risk !== "read") {
      if (!this.permissions) {
        result("This tool changes data and no one is available to approve it.", true, callEv.id);
        return;
      }
      const { requestId, decision } = this.permissions.ask(conversationId, tool.id, signal);
      this.bus.publish<PermissionRequestedPayload>({
        ...base, type: "permission.requested", from: SYSTEM, to: USER, causedBy: callEv.id,
        payload: { requestId, callId: call.id, toolId: tool.id, server: tool.server, name: tool.name, args: call.args, risk: tool.risk },
      });
      const d = await decision;
      this.bus.publish<PermissionResolvedPayload>({ ...base, type: "permission.resolved", from: USER, causedBy: callEv.id, payload: { requestId, callId: call.id, decision: d } });
      if (d === "deny") {
        result("The user did not allow this tool call. Do not try it again; ask the user what to do instead.", true, callEv.id);
        return;
      }
    }

    const out = await this.tools.call(tool.id, call.args, { conversationId, rootFolder, signal });
    result(out.text, out.isError, callEv.id);
  }

  cancel(runId: string): boolean {
    const ac = this.active.get(runId);
    if (!ac) return false;
    ac.abort();
    return true;
  }
}
