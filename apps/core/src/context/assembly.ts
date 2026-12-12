/**
 * Context assembly (docs/architecture.md 7.3) in one place: which blocks go to the
 * model, in which order, and about how many tokens each takes.
 *
 * Order: harness instructions, project instructions, memories, summary of older
 * turns, then the conversation (messages, tool calls and tool results).
 *
 * Token counts are an estimate: about 4 characters per token and 1000 tokens per
 * image. Real counts differ per provider and language; the estimate is only used
 * for the meter and to decide when to summarise.
 */
import { ATTACHMENT_TAG, attachmentModelText, type BusEvent, type ChatMessage, type ContextBlock, type Memory, type MessageAttachment, type MessageCreatedPayload, type ToolResultPayload, type ToolSpec } from "@t3lab/protocol";
import { limitToolResults } from "../agents/native.js";
import { closeOpenToolCalls } from "../orchestrator/runner.js";

export const CHARS_PER_TOKEN = 4;
export const IMAGE_TOKENS = 1000;

export function estimateText(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function estimateMessage(m: ChatMessage): number {
  let n = 0;
  for (const p of m.parts) {
    if (p.type === "text" || p.type === "reasoning") n += estimateText(p.text);
    else if (p.type === "image") n += IMAGE_TOKENS;
    else if (p.type === "document") n += p.tokens ?? estimateText(p.fallbackText);
    else if (p.type === "tool_call") n += estimateText(p.name + JSON.stringify(p.args ?? {}));
    else if (p.type === "tool_result") n += estimateMessage({ role: "tool", parts: p.content });
  }
  return n;
}

export function estimateTools(tools: ToolSpec[]): number {
  return tools.length ? estimateText(JSON.stringify(tools)) : 0;
}

/** One stored event as a model message, or nothing for other event types. */
export function eventToMessage(e: BusEvent): ChatMessage | undefined {
  if (e.type === "message.created") {
    const p = e.payload as MessageCreatedPayload;
    const parts: ChatMessage["parts"] = [];
    for (const r of p.reasoning ?? []) parts.push({ type: "reasoning", text: r.text, opaque: r.opaque });
    // Images first, each followed by its label, then the question (what Claude and GPT read best).
    (p.images ?? []).forEach((img, i) => {
      parts.push({ type: "image", mediaType: img.mediaType, data: img.data });
      if (img.label) parts.push({ type: "text", text: `[Image ${i + 1}: ${img.label}]` });
    });
    // Attached files and documents come before the question too, each as one tagged text block (step 17).
    // A PDF kept for native input is a document part; its text block is the fallback.
    for (const a of p.attachments ?? []) {
      const text = attachmentModelText(a);
      if (a.native) parts.push({ type: "document", mediaType: "application/pdf", data: "", name: a.name, pages: a.native.pages, blob: a.native.blob, fallbackText: text, tokens: a.native.tokens });
      else parts.push({ type: "text", text });
    }
    if (p.text) parts.push({ type: "text", text: p.text });
    for (const c of p.toolCalls ?? []) parts.push({ type: "tool_call", id: c.id, name: c.name, args: c.args });
    return { role: p.role, parts };
  }
  if (e.type === "tool.result" || e.type === "tool.error") {
    // A call a Code Mode script made: its result went to the script, not to the model.
    if (e.parentId) return undefined;
    const p = e.payload as ToolResultPayload;
    // Images the tool returned (export_image) follow its text, in the same result.
    const images = (p.images ?? []).map((img) => ({ type: "image" as const, mediaType: img.mediaType, data: img.data }));
    return { role: "tool", parts: [{ type: "tool_result", callId: p.callId, content: [{ type: "text", text: p.text }, ...images], isError: p.isError }] };
  }
  return undefined;
}

/** A user message and everything that followed it, until the next user message. */
export interface Turn {
  fromSeq: number;
  toSeq: number;
  messages: ChatMessage[];
  /** What the user attached to the turn's message (files, documents, text), as stored in message.created. */
  attachments?: MessageAttachment[];
}

export const HISTORY_EVENT_TYPES = ["message.created", "tool.result", "tool.error"] as const;

/** Groups the conversation events after `afterSeq` into turns. Summaries cut only between turns, so tool calls keep their results. */
export function turnsFromEvents(events: BusEvent[], afterSeq = 0): Turn[] {
  const turns: Turn[] = [];
  for (const e of events) {
    if (e.seq <= afterSeq) continue;
    const m = eventToMessage(e);
    if (!m) continue;
    const last = turns.at(-1);
    const att = e.type === "message.created" ? (e.payload as MessageCreatedPayload).attachments : undefined;
    if (!last || m.role === "user") turns.push({ fromSeq: e.seq, toSeq: e.seq, messages: [m], ...(att?.length ? { attachments: att } : {}) });
    else {
      last.toSeq = e.seq;
      last.messages.push(m);
    }
  }
  return turns;
}

const memoryLines = (memories: Memory[]) => memories.map((m) => `- (${m.projectId ? m.kind : `global ${m.kind}`}) ${m.body}`).join("\n");

export const memoriesText = (memories: Memory[]): string => `Memories the user saved. Use them when they apply:\n${memoryLines(memories)}`;

/**
 * What the harness adds next to the chat, in the user role (never system): a summary can carry
 * text from tool results (a Revit parameter, a PDF), and system rank must not be given to it.
 */
export const CONTEXT_NOTE = "Context note from T3Lab Harness (not written by the user).";

export const summaryText = (summary: string): string =>
  `${CONTEXT_NOTE} Summary of earlier messages in this chat (they were summarised to fit the model's context):\n${summary}`;

export const rankedMemoriesText = (memories: Memory[]): string =>
  `${CONTEXT_NOTE} Memories the user saved that may apply to the next message. Use them when they apply:\n${memoryLines(memories)}`;

/** Model steps (a model turn with its tool results) at the end of the chat whose tool results are never cut to fit the window. */
export const KEEP_WHOLE_STEPS = 2;

/** The note a tool result cut to fit the window ends with. The same result is always cut the same way. */
export const fitCutNote = (kept: number, total: number): string =>
  `\n… cut at ${kept} of ${total} characters to fit the model's context window. Call the tool again if you need the rest.`;

/** The note an image of an older tool result is replaced with. */
export const oldToolImageNote = (mediaType: string, keepSteps: number): string =>
  `[An image (${mediaType}) of this tool result was left out: only the last ${keepSteps} steps keep their images. Call the tool again to see it.]`;

/** Index of the first message of the last `keepSteps` model steps (a model turn with tool calls); messages.length when none. */
function recentStepsFrom(messages: ChatMessage[], keepSteps: number): number {
  let steps = 0;
  let from = messages.length;
  for (let i = messages.length - 1; i >= 0 && steps < keepSteps; i--) {
    if (messages[i]!.role === "assistant" && messages[i]!.parts.some((p) => p.type === "tool_call")) {
      steps++;
      from = i;
    }
  }
  return from;
}

/**
 * Images in tool results older than the last `keepSteps` model steps become a short note: each
 * image costs about IMAGE_TOKENS on every request, and the model has read it already.
 */
export function dropOldToolImages(messages: ChatMessage[], keepSteps = KEEP_WHOLE_STEPS): ChatMessage[] {
  const from = recentStepsFrom(messages, keepSteps);
  return messages.map((m, i) => {
    if (i >= from || m.role !== "tool" || !m.parts.some((p) => p.type === "tool_result" && p.content.some((c) => c.type === "image"))) return m;
    return {
      ...m,
      parts: m.parts.map((p) =>
        p.type !== "tool_result" ? p : { ...p, content: p.content.map((c) => (c.type === "image" ? { type: "text" as const, text: oldToolImageNote(c.mediaType, keepSteps) } : c)) },
      ),
    };
  });
}

/**
 * Cuts the tool results older than the last `keepSteps` model steps to `max` characters: in a
 * long tool loop of one turn, nothing older can be summarised (summaries cut between turns), so
 * this keeps the request inside the window. The recent steps stay whole.
 */
export function cutOldToolResults(messages: ChatMessage[], max: number, keepSteps = KEEP_WHOLE_STEPS): ChatMessage[] {
  const from = recentStepsFrom(messages, keepSteps);
  return messages.map((m, i) => {
    if (i >= from || m.role !== "tool") return m;
    return {
      ...m,
      parts: m.parts.map((p) => {
        if (p.type !== "tool_result" || p.content.some((c) => c.type !== "text")) return p;
        const text = p.content.map((c) => (c.type === "text" ? c.text : "")).join("");
        return text.length <= max ? p : { ...p, content: [{ type: "text" as const, text: text.slice(0, max) + fitCutNote(max, text.length) }] };
      }),
    };
  });
}

export interface AssemblyInput {
  harness?: string;
  project?: string;
  /** The skills the model may load with skills.use: one line each (Claude-style progressive disclosure). */
  skills?: string;
  /** Memories that are the same for every message (pinned, or all of them when all fit): in the stable prefix. */
  memories: Memory[];
  /** Memories picked for the newest message (relevance): a context note before it, so they do not change the cached prefix. */
  rankedMemories?: Memory[];
  /** Active memories left out this time (over top-k or the memory budget, 7.3). */
  memoriesLeft?: number;
  /** The summary of older turns: a context note (user role) at the start of the history. */
  summary?: string;
  turns: Turn[];
  /** Tool results older than the last KEEP_WHOLE_STEPS steps are cut to this many characters (to fit the window). */
  oldToolResultChars?: number;
  /** Tool definitions sent with the request; counted, not part of the messages. */
  tools?: ToolSpec[];
  /** Tools on demand (toolLoading.ts): the index instructions, and how many tools are loaded and indexed. Counted with the tools. */
  toolIndex?: ToolIndexInfo;
  /** Tool results longer than this are cut (agent profile). */
  toolResultChars?: number;
  /** Attachments in the composer, not sent yet: counted in their own block, not in the messages. */
  pending?: MessageAttachment[];
  /** The model reads PDFs natively. false: PDF parts become their text layer. */
  nativePdf?: boolean;
  /** What is open in the design app now (hosts/liveContext.ts): a context note just before the newest message. */
  live?: string;
}

/** PDF parts as their text layer, for a model that does not read PDFs. */
export function documentsAsText(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => (m.parts.some((p) => p.type === "document") ? { ...m, parts: m.parts.map((p) => (p.type === "document" ? { type: "text" as const, text: p.fallbackText } : p)) } : m));
}

/** The tool index of a request whose tools load on demand. */
export interface ToolIndexInfo {
  text: string;
  loaded: number;
  indexed: number;
}

export interface Assembled {
  messages: ChatMessage[];
  blocks: ContextBlock[];
  tokens: number;
}

const sys = (text: string): ChatMessage => ({ role: "system", parts: [{ type: "text", text }] });
const note = (text: string): ChatMessage => ({ role: "user", parts: [{ type: "text", text }] });

export function assemble(input: AssemblyInput): Assembled {
  const messages: ChatMessage[] = [];
  const blocks: ContextBlock[] = [];
  const fixed = (kind: ContextBlock["kind"], label: string, text: string | undefined) => {
    if (!text?.trim()) return;
    const m = sys(text);
    messages.push(m);
    blocks.push({ kind, label, tokens: estimateMessage(m) });
  };
  fixed("harness", "Harness instructions", input.harness);
  fixed("project", "Project instructions", input.project);
  fixed("skills", "Skills", input.skills);
  // The tool index: stable for a chat (every tool of the run), so it stays in the cached prefix.
  const index = input.toolIndex?.text.trim() ? sys(input.toolIndex.text) : undefined;
  if (index) messages.push(index);
  // Memories the same for every message stay in the stable prefix (cached); the ones ranked for
  // this message go with it as a context note (7.3), so a new message does not break the cache.
  const stable = input.memories.length ? sys(memoriesText(input.memories)) : undefined;
  if (stable) messages.push(stable);
  const ranked = input.rankedMemories ?? [];
  const rankedNote = ranked.length ? note(rankedMemoriesText(ranked)) : undefined;
  const allMemories = [...input.memories, ...ranked];
  if (allMemories.length) {
    blocks.push({
      kind: "memories", label: input.memoriesLeft ? `Memories (pinned and most relevant; ${input.memoriesLeft} not sent)` : "Memories",
      tokens: (stable ? estimateMessage(stable) : 0) + (rankedNote ? estimateMessage(rankedNote) : 0), count: allMemories.length,
      items: allMemories.map((x) => ({ id: x.id, text: x.body, tokens: estimateText(x.body) })),
    });
  }
  // The summary of older turns: user role, first in the history (it changes only at a compaction).
  const summaryNote = input.summary?.trim() ? note(summaryText(input.summary)) : undefined;
  if (summaryNote) {
    messages.push(summaryNote);
    blocks.push({ kind: "summary", label: "Summary of earlier messages", tokens: estimateMessage(summaryNote) });
  }

  let history = closeOpenToolCalls(input.turns.flatMap((t) => t.messages));
  if (!input.nativePdf) history = documentsAsText(history);
  history = dropOldToolImages(history);
  if (input.toolResultChars) history = limitToolResults(history, input.toolResultChars);
  if (input.oldToolResultChars) history = cutOldToolResults(history, input.oldToolResultChars);
  const chat = history.filter((m) => m.role !== "tool");
  const results = history.filter((m) => m.role === "tool");
  // The design app line changes with every message, so it goes with the newest one too (the
  // older history stays the same, and so does the cached prefix).
  const liveNote = input.live?.trim() ? note(input.live.trim()) : undefined;
  const beforeLast = [rankedNote, liveNote].filter((m): m is ChatMessage => !!m);
  if (beforeLast.length) {
    const lastUser = history.map((m) => m.role as string).lastIndexOf("user");
    if (lastUser >= 0) messages.push(...history.slice(0, lastUser), ...beforeLast, ...history.slice(lastUser));
    else messages.push(...history, ...beforeLast);
  } else messages.push(...history);
  if (liveNote) blocks.push({ kind: "live", label: "Open design app", tokens: estimateMessage(liveNote) });
  const tools = input.tools ?? [];
  if (tools.length || index) {
    const ti = input.toolIndex;
    blocks.push({
      kind: "tools", label: "Tool definitions", tokens: estimateTools(tools) + (index ? estimateMessage(index) : 0), count: tools.length,
      ...(ti ? { loaded: ti.loaded, indexed: ti.indexed } : {}),
    });
  }
  // Attachments are part of their user message; the inspector shows them as their own block.
  const sent = input.turns.flatMap((t) => t.attachments ?? []);
  const one = (a: MessageAttachment) => (a.native && input.nativePdf ? a.native.tokens : estimateText(attachmentModelText(a)));
  const attTokens = (list: MessageAttachment[]) => list.reduce((n, a) => n + one(a), 0);
  const items = (list: MessageAttachment[], prefix: string) => list.map((a, i) => ({ id: `${prefix}${i}`, text: a.native && input.nativePdf ? `${a.name} (PDF)` : a.name, tokens: one(a) }));
  const sentTokens = attTokens(sent);
  blocks.push({ kind: "history", label: "Conversation", tokens: chat.reduce((n, m) => n + estimateMessage(m), 0) - sentTokens, count: chat.length });
  if (sent.length) blocks.push({ kind: "attachments", label: "Attachments", tokens: sentTokens, count: sent.length, items: items(sent, "sent") });
  const pending = input.pending ?? [];
  if (pending.length) blocks.push({ kind: "attachments", label: "Attachments, not sent yet", tokens: attTokens(pending), count: pending.length, items: items(pending, "draft"), pending: true });
  if (results.length) blocks.push({ kind: "toolResults", label: "Tool results", tokens: results.reduce((n, m) => n + estimateMessage(m), 0), count: results.length });
  return { messages, blocks, tokens: blocks.reduce((n, b) => n + b.tokens, 0) };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** The plain text of a message, without attachment blocks (summaries keep the question, not the file). */
const textOf = (m: ChatMessage) => m.parts.flatMap((p) => (p.type === "text" && !p.text.startsWith(ATTACHMENT_TAG) ? [p.text] : [])).join(" ").replace(/\s+/g, " ").trim();

/** Longest summary kept; the oldest lines go first. */
export const MAX_SUMMARY_CHARS = 6000;

/** A summary made without a model: the start of each question and answer, and the tools used. Same input, same output. */
export function extractSummary(previous: string | undefined, turns: Turn[]): string {
  const lines: string[] = previous ? [previous] : [];
  for (const t of turns) {
    const user = t.messages.find((m) => m.role === "user");
    const answer = [...t.messages].reverse().find((m) => m.role === "assistant" && textOf(m));
    const tools = [...new Set(t.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool_call" ? [p.name] : []))))];
    lines.push(`- User: ${clip(user ? textOf(user) : "", 160)}`);
    if (answer) lines.push(`  Assistant: ${clip(textOf(answer), 160)}`);
    if (tools.length) lines.push(`  Tools used: ${tools.join(", ")}`);
  }
  const out = lines.join("\n");
  return out.length > MAX_SUMMARY_CHARS ? `…${out.slice(out.length - MAX_SUMMARY_CHARS + 1)}` : out;
}

/** The turns as plain text for the model that writes the summary. Long tool results are cut. */
export function transcript(turns: Turn[], maxChars: number): string {
  const lines: string[] = [];
  for (const t of turns) {
    for (const m of t.messages) {
      if (m.role === "tool") {
        for (const p of m.parts) if (p.type === "tool_result") lines.push(`Tool result${p.isError ? " (error)" : ""}: ${clip(textOf({ role: "tool", parts: p.content }), 1000)}`);
      } else {
        const text = textOf(m);
        const calls = m.parts.flatMap((p) => (p.type === "tool_call" ? [`${p.name} ${clip(JSON.stringify(p.args ?? {}), 200)}`] : []));
        if (text) lines.push(`${m.role === "user" ? "User" : "Assistant"}: ${text}`);
        for (const c of calls) lines.push(`Assistant called ${c}`);
      }
    }
  }
  const out = lines.join("\n");
  return out.length > maxChars ? `…${out.slice(out.length - maxChars + 1)}` : out;
}
