import type { BusEvent, EventType } from "@t3lab/protocol";

/**
 * A long chat made of stored events, for tests and the demo (roadmap/w-chat-ux.md, CX01): by default
 * 500 turns of a user message and an answer, 4 tool rows per turn = 2,000 tool rows. Deterministic:
 * the same options give the same events. Fold it with `foldEvents` from `thread.ts`.
 */
export interface LongChatOptions {
  turns?: number;
  toolsPerTurn?: number;
  conversationId?: string;
}

const AGENT = { kind: "model" as const, id: "mock:mock-echo", label: "mock-echo" };
const USER = { kind: "user" as const, id: "user" };
const TOOLS = ["revit__get_elements", "files__read", "drawings__find_text", "revit__get_parameters"] as const;
const BASE_MS = Date.parse("2026-12-01T08:00:00.000Z");

/** Events per turn: user message, run start, assistant message, tool.call + tool.result per tool, run end. */
export const eventsPerTurn = (toolsPerTurn: number): number => 4 + 2 * toolsPerTurn;

export function longChatEvents({ turns = 500, toolsPerTurn = 4, conversationId = "long" }: LongChatOptions = {}): BusEvent[] {
  const out: BusEvent[] = [];
  let seq = 0;
  const push = (type: EventType, payload: unknown, from: BusEvent["from"], runId?: string) => {
    seq += 1;
    out.push({ id: `e${String(seq).padStart(7, "0")}`, seq, ts: new Date(BASE_MS + seq * 400).toISOString(), conversationId, type, payload, from, ...(runId ? { runId } : {}) });
  };
  for (let t = 0; t < turns; t++) {
    const runId = `run${t}`;
    const callIds = Array.from({ length: toolsPerTurn }, (_, k) => `c${t}.${k}`);
    push("message.created", { messageId: `u${t}`, role: "user", text: `Turn ${t + 1}: check doors on level ${(t % 12) + 1} and list the ones without a fire rating.` }, USER);
    push("run.started", { accountId: "mock", model: "mock-echo" }, AGENT, runId);
    push("message.created", {
      messageId: `a${t}`, role: "assistant", model: "mock-echo",
      text: `Level ${(t % 12) + 1} has 14 doors. Two have no fire rating: D-${100 + (t % 40)} and D-${140 + (t % 40)}.\n\n- D-${100 + (t % 40)}: EI30 expected\n- D-${140 + (t % 40)}: EI60 expected\n\nSee the table in the schedule for the rest.`,
      toolCalls: callIds.map((id, k) => ({ id, name: TOOLS[k % TOOLS.length], args: { level: `L${(t % 12) + 1}` } })),
    }, AGENT, runId);
    callIds.forEach((callId, k) => {
      const toolId = TOOLS[k % TOOLS.length]!;
      push("tool.call", { callId, toolId, server: toolId.split("__")[0], name: toolId.split("__")[1], args: { level: `L${(t % 12) + 1}`, path: `Specs/part-${k}.md`, query: "fire rating" }, risk: "read" }, AGENT, runId);
      push("tool.result", { callId, toolId, text: `{"count":${14 + k},"items":[${Array.from({ length: 6 }, (_, i) => `{"id":${1000 * k + i},"mark":"D-${100 + i}"}`).join(",")}]}`, isError: false, durationMs: 40 + k }, AGENT, runId);
    });
    push("run.finished", { finishReason: "stop", inputTokens: 900, outputTokens: 120 }, AGENT, runId);
  }
  return out;
}
