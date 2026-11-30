/**
 * Sequence diagram of a run (docs/architecture.md 5.7, screen 8): a pure function
 * events[] → participants, messages, notes and par blocks.
 *
 * - participants: distinct actors in order of first appearance (the user first);
 * - user and agent messages, tool calls, model requests, handoffs → solid arrows; their answers and
 *   results → dashed arrows;
 * - permission requests → a note over the user and the agent; fallbacks, guard stops → notes;
 * - the children of a parallel run → one `par` block, one branch per child; a group chat → notes
 *   for its start, each moderator pick and its end, its turns in the main flow;
 * - text is cut to about 60 characters; each arrow keeps its event id for "click to see the event".
 *
 * `toMermaid` writes it as Mermaid `sequenceDiagram` text, with every label escaped.
 */
import type { BusEvent, MessageCreatedPayload, RunFailedPayload } from "./events.js";
import type { QuestionAnsweredPayload, QuestionAskedPayload } from "./hub.js";
import type { AgentHandoffPayload, GroupFinishedPayload, GroupSaidPayload, GroupStartedPayload, GroupTurnPayload, ParallelJudgedPayload, ParallelStartedPayload, PipelineStartedPayload } from "./hub2.js";
import type { ModelFallbackPayload } from "./fallback.js";
import type { ModelRequestPayload, ModelResponsePayload } from "./queue.js";
import type { PermissionRequestedPayload, PermissionResolvedPayload, ToolCallPayload, ToolResultPayload } from "./tools.js";
import { actorKey, indexRuns, orderEvents, runTree, shortText, type RunIndex } from "./graph.js";

export interface SeqParticipant {
  id: string;
  /** A short, safe id for Mermaid: U, A1, M1, T1 … */
  alias: string;
  label: string;
  /** actor: the user (a stick figure in Mermaid). */
  shape: "actor" | "participant";
  kind: "user" | "agent" | "model" | "tool" | "other";
}

export type SeqItem =
  | { kind: "message"; from: string; to: string; text: string; full: string; dashed: boolean; eventId: string; index: number; type: string }
  | { kind: "note"; over: string[]; text: string; full: string; eventId: string; index: number; type: string }
  | { kind: "par"; id: string; label: string; branches: { label: string; items: SeqItem[] }[]; index: number };

export interface SequenceModel {
  participants: SeqParticipant[];
  items: SeqItem[];
  /** Arrows and notes, counting those inside par blocks. */
  count: number;
}

export interface SequenceOptions {
  /** Only these runs and the runs they started. */
  runIds?: readonly string[];
  /** Leave out model.request / model.response arrows (screen 8 filter). */
  hideModel?: boolean;
  /** Leave out tool calls and results (screen 8 filter). */
  hideTools?: boolean;
  /** Characters per label (default 60). */
  maxChars?: number;
}

const argLine = (args: unknown): string => {
  if (args && typeof args === "object") {
    const a = args as Record<string, unknown>;
    const parts = Object.entries(a).slice(0, 3).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`);
    return parts.join(", ");
  }
  return args === undefined ? "" : JSON.stringify(args);
};

const DECISION: Record<string, string> = { allow_once: "Allow once", allow_conversation: "Allow for this chat", deny: "Deny" };

export function buildSequence(input: readonly BusEvent[], opts: SequenceOptions = {}): SequenceModel {
  const max = opts.maxChars ?? 60;
  const events = orderEvents(input);
  const idx: RunIndex = indexRuns(events);
  const keep = opts.runIds ? runTree(idx, opts.runIds) : undefined;
  const parts = new Map<string, SeqParticipant>();
  const counters = { A: 0, M: 0, T: 0, X: 0 };
  const labelOf = new Map<string, string>();
  for (const r of idx.runs.values()) labelOf.set(r.agentKey, r.agentLabel);
  for (const c of idx.calls.values()) labelOf.set(c.key, c.label);
  const part = (key: string, fallback?: string): string => {
    if (parts.has(key)) return key;
    if (key === "user") parts.set(key, { id: key, alias: "U", label: "You", shape: "actor", kind: "user" });
    else {
      const kind: SeqParticipant["kind"] = key.startsWith("agent:") || key.includes("/agent:") ? "agent" : key.startsWith("model:") ? "model" : key.startsWith("server:") || key.startsWith("tool:") ? "tool" : "other";
      const c = kind === "agent" ? "A" : kind === "model" ? "M" : kind === "tool" ? "T" : "X";
      counters[c]++;
      parts.set(key, { id: key, alias: `${c}${counters[c]}`, label: labelOf.get(key) ?? fallback ?? key.replace(/^\w+:/, ""), shape: "participant", kind });
    }
    return key;
  };
  const root: SeqItem[] = [];
  /** Branch item lists of parallel children, by group id `par:<id>:<index>`. */
  const branches = new Map<string, SeqItem[]>();
  let count = 0;

  /** Where an event's arrows go: the branch of the nearest parallel child above its run, else the main flow. */
  const target = (runId: string | undefined): SeqItem[] => {
    const run = runId ? idx.runs.get(runId) : undefined;
    for (let g: string | undefined = run?.groupId; g && g !== "root"; g = idx.groups.get(g)?.parentId) {
      const gr = idx.groups.get(g);
      if (gr?.kind === "child") return branches.get(g) ?? root;
    }
    return root;
  };

  events.forEach((e, i) => {
    if (keep && (!e.runId || !keep.has(e.runId))) return;
    const run = e.runId ? idx.runs.get(e.runId) : undefined;
    const list = target(e.runId);
    const msg = (from: string | undefined, to: string | undefined, full: string, dashed: boolean, fromLabel?: string, toLabel?: string) => {
      if (!from || !to) return;
      part(from, fromLabel);
      part(to, toLabel);
      list.push({ kind: "message", from, to, text: shortText(full, max), full, dashed, eventId: e.id, index: i, type: e.type });
      count++;
    };
    const note = (over: (string | undefined)[], full: string) => {
      const o = over.filter((x): x is string => !!x);
      if (!o.length) return;
      o.forEach((k) => part(k));
      list.push({ kind: "note", over: [...new Set(o)], text: shortText(full, max), full, eventId: e.id, index: i, type: e.type });
      count++;
    };
    switch (e.type) {
      case "message.created": {
        const p = e.payload as MessageCreatedPayload;
        if (!run) return;
        if (p.role === "user") msg(actorKey(idx, e, e.from) ?? run.askerKey, run.agentKey, p.text || "(no text)", false);
        else if (p.text) msg(run.agentKey, run.askerKey, p.text, true);
        return;
      }
      case "tool.call": {
        if (opts.hideTools) return;
        const p = e.payload as ToolCallPayload;
        const to = idx.calls.get(p.callId)?.key;
        const a = argLine(p.args);
        msg(run?.agentKey ?? actorKey(idx, e, e.from), to, `${p.name}(${a})`, false, e.from.label);
        return;
      }
      case "tool.result":
      case "tool.error": {
        if (opts.hideTools) return;
        const p = e.payload as ToolResultPayload;
        msg(idx.calls.get(p.callId)?.key, run?.agentKey ?? actorKey(idx, e, e.to), `${p.isError ? "Error: " : ""}${p.text.split("\n").find((l) => l.trim()) ?? "Done"}`, true);
        return;
      }
      case "permission.requested": {
        const p = e.payload as PermissionRequestedPayload;
        note(["user", run?.agentKey], `Approval: allow ${p.server && p.server !== "?" ? `${p.server} ` : ""}${p.name}?`);
        return;
      }
      case "permission.resolved": {
        const p = e.payload as PermissionResolvedPayload;
        msg("user", run?.agentKey, DECISION[p.decision] ?? p.decision, true);
        return;
      }
      case "question.asked":
        msg(run?.agentKey, "user", `Question: ${(e.payload as QuestionAskedPayload).question}`, false);
        return;
      case "question.answered": {
        const p = e.payload as QuestionAnsweredPayload;
        msg("user", run?.agentKey, p.status === "answered" ? (p.answer ?? "answered") : p.status === "timeout" ? "(no answer in time)" : "(cancelled)", true);
        return;
      }
      case "model.request":
      case "model.response": {
        if (opts.hideModel) return;
        const p = e.payload as ModelRequestPayload & Partial<ModelResponsePayload>;
        const key = `model:${p.accountId}:${p.model}`;
        if (e.type === "model.request") msg(run?.agentKey, key, `request${p.queuedMs ? ` (waited ${Math.round(p.queuedMs / 100) / 10} s)` : ""}`, false, undefined, p.model);
        else msg(key, run?.agentKey, `${p.inputTokens ?? 0} in, ${p.outputTokens ?? 0} out${p.finishReason && p.finishReason !== "stop" ? `, ${p.finishReason}` : ""}`, true, p.model);
        return;
      }
      case "model.fallback": {
        const p = e.payload as ModelFallbackPayload;
        note([run?.agentKey], `Fallback: ${p.from.label} to ${p.to.label} (${p.reason.replace("_", " ")})`);
        return;
      }
      case "consent.requested":
        note(["user", run?.agentKey], "Consent: send this chat to a cloud account?");
        return;
      case "agent.handoff": {
        const p = e.payload as AgentHandoffPayload;
        const to = p.toAgentId === "native" ? "agent:native" : `agent:${p.toAgentId}`;
        const from = p.fromAgentId ? (p.fromAgentId === "native" ? "agent:native" : `agent:${p.fromAgentId}`) : (run?.agentKey ?? "user");
        msg(from, to,`handoff${p.note ? `: ${p.note}` : ""}`, false, undefined, p.toLabel);
        return;
      }
      case "pipeline.started": {
        const p = e.payload as PipelineStartedPayload;
        note([run?.agentKey], `Pipeline "${p.name}", ${p.steps.length} steps`);
        return;
      }
      case "group.started": {
        const p = e.payload as GroupStartedPayload;
        note([run?.agentKey], `Group chat, ${p.agents.length} agents, moderator: ${p.moderator.label}, at most ${p.maxTurns} turns`);
        return;
      }
      case "group.turn": {
        const p = e.payload as GroupTurnPayload;
        if (p.status !== "running") return;
        note([run?.agentKey], `Turn ${p.index + 1}: ${p.agentLabel}${p.pick.by === "fallback" ? ` (round-robin: ${p.pick.note ?? "the moderator's answer was not usable"})` : p.pick.by === "moderator" ? " (picked by the moderator)" : ""}`);
        return;
      }
      case "group.said": {
        // The user writes to the running group chat: a message to the group's run.
        msg("user", run?.agentKey, (e.payload as GroupSaidPayload).text, false);
        return;
      }
      case "group.finished": {
        const p = e.payload as GroupFinishedPayload;
        const why = { done: "the moderator said DONE", max_turns: "no turns left", guard: "a guard stopped it", failed: "a turn failed", cancelled: "stopped" }[p.reason];
        note([run?.agentKey], `Group chat ended after ${p.turns} turn${p.turns === 1 ? "" : "s"}: ${why}`);
        return;
      }
      case "parallel.started": {
        const p = e.payload as ParallelStartedPayload;
        const item: SeqItem = { kind: "par", id: p.orchestrationId, label: "Parallel", index: i, branches: p.agents.map((a, k) => ({ label: `Answer ${String.fromCharCode(65 + k)}: ${a.label}`, items: [] })) };
        item.branches.forEach((b, k) => branches.set(`par:${p.orchestrationId}:${k}`, b.items));
        list.push(item);
        return;
      }
      case "parallel.judged": {
        const p = e.payload as ParallelJudgedPayload;
        note([run?.agentKey], p.choice === null ? `Judge: no choice. ${p.reason}` : `Judge chose ${String.fromCharCode(65 + p.choice)}${p.merged ? " (merged)" : ""}. ${p.reason}`);
        return;
      }
      case "run.failed":
        note([run?.agentKey], `Failed: ${(e.payload as RunFailedPayload).message}`);
        return;
      case "run.cancelled":
        note([run?.agentKey], "Stopped");
        return;
      case "knowledge.query":
      case "knowledge.result":
        msg(actorKey(idx, e, e.from) ?? run?.agentKey, actorKey(idx, e, e.to) ?? run?.agentKey, e.type === "knowledge.query" ? "knowledge query" : "knowledge result", e.type === "knowledge.result");
        return;
    }
  });
  // Participants in order of first appearance, the user first.
  const order = [...parts.values()].sort((a, b) => (a.kind === "user" ? -1 : b.kind === "user" ? 1 : 0));
  return { participants: order, items: root, count };
}

/**
 * Text for a Mermaid label or message. Mermaid reads `;` as the end of a statement, `#…;` as an
 * entity and `%%` as a comment, and puts message text into HTML, so each of `# ; % & < >`
 * becomes a numeric entity (`#59;`), and line breaks become spaces.
 */
export function mermaidText(s: string): string {
  let out = "";
  for (const ch of s.replace(/[\r\n\t]+/g, " ")) {
    if ("#;%&<>".includes(ch)) out += `#${ch.codePointAt(0)};`;
    else out += ch;
  }
  out = out.trim();
  // A label that is only a keyword would end a block.
  return /^(end|and|else|opt|loop|par|alt|rect|critical|break|note)$/i.test(out) ? `${out}#32;` : out || "#32;";
}

/** Mermaid `sequenceDiagram` text of the model. */
export function toMermaid(m: SequenceModel, opts: { autonumber?: boolean } = {}): string {
  const alias = new Map(m.participants.map((p) => [p.id, p.alias]));
  const lines = ["sequenceDiagram"];
  if (opts.autonumber !== false) lines.push("  autonumber");
  for (const p of m.participants) lines.push(`  ${p.shape} ${p.alias} as ${mermaidText(p.label)}`);
  const first = m.participants[0]?.alias ?? "U";
  const emit = (items: SeqItem[], ind: string) => {
    for (const it of items) {
      if (it.kind === "message") lines.push(`${ind}${alias.get(it.from)}${it.dashed ? "-->>" : "->>"}${alias.get(it.to)}: ${mermaidText(it.text)}`);
      else if (it.kind === "note") lines.push(`${ind}Note over ${it.over.map((o) => alias.get(o)).join(",")}: ${mermaidText(it.text)}`);
      else {
        it.branches.forEach((b, k) => {
          lines.push(`${ind}${k === 0 ? "par" : "and"} ${mermaidText(b.label)}`);
          if (b.items.length) emit(b.items, `${ind}  `);
          else lines.push(`${ind}  Note over ${first}: (nothing yet)`);
        });
        if (!it.branches.length) lines.push(`${ind}par ${mermaidText(it.label)}`, `${ind}  Note over ${first}: (no children)`);
        lines.push(`${ind}end`);
      }
    }
  };
  emit(m.items, "  ");
  return `${lines.join("\n")}\n`;
}
