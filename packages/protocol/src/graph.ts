/**
 * Live agent graph (docs/architecture.md 5.7, screen 7 "Agents – live view"): a pure function of
 * events. Nodes are the actors of a chat's runs (the user, the native agent, external agents,
 * model accounts, tool servers, Revit); edges carry the last message between two actors and a
 * count; delegation, pipeline, parallel runs and group chats are nested groups. The events may come from
 * several chats (a parent chat and its delegates' child chats), in any order of chats.
 *
 * `layoutGraph` places it deterministically: columns by depth (user, the chat's agents, their
 * delegates, …, then models and tools), one row per agent in group order, so every group is a
 * band of rows and nested groups never overlap.
 */
import type { Actor, BusEvent, MessageCreatedPayload, RunStartedPayload } from "./events.js";
import type { AgentDelegatedPayload, QuestionAskedPayload } from "./hub.js";
import type { AgentHandoffPayload, GroupModeratedPayload, GroupStartedPayload, GroupTurnPayload, ParallelChildPayload, ParallelJudgedPayload, ParallelStartedPayload, PipelineStartedPayload, PipelineStepPayload, SubagentsChildPayload, SubagentsStartedPayload } from "./hub2.js";
import type { ModelFallbackPayload } from "./fallback.js";
import type { ModelRequestPayload, ModelResponsePayload } from "./queue.js";
import type { PermissionRequestedPayload, PermissionResolvedPayload, ToolCallPayload, ToolResultPayload } from "./tools.js";

/** Events in one order across chats: time, then the chat's own seq. */
export function orderEvents(events: readonly BusEvent[]): BusEvent[] {
  const seen = new Set<string>();
  const out: BusEvent[] = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.conversationId === b.conversationId ? a.seq - b.seq : a.id < b.id ? -1 : 1));
}

/** Cuts long text for a label, on one line. */
export function shortText(text: string, max = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** group: a group chat; member: one participant's turns in it; moderator: its moderator's runs. */
export type RunGroupKind = "root" | "delegate" | "pipeline" | "step" | "parallel" | "child" | "judge" | "group" | "member" | "moderator";

/** What every run of the events is, and where it sits. */
export interface RunInfoLite {
  runId: string;
  conversationId: string;
  /** Node / participant id of the agent that does the run's work. */
  agentKey: string;
  agentLabel: string;
  /** native: the built-in agent with a model of the user's choice. */
  native: boolean;
  /** The model actor of a native run. */
  model?: Actor;
  /** Key of who asked: the user or the parent run's agent. */
  askerKey: string;
  depth: number;
  groupId: string;
  coordinator?: string;
  /** The run that started this one (delegate, pipeline step, parallel child, judge). */
  parentRunId?: string;
}

export interface GroupLite {
  id: string;
  kind: RunGroupKind;
  label: string;
  parentId?: string;
  /** Index of the event that opened it, for ordering. */
  order: number;
}

export interface RunIndex {
  runs: Map<string, RunInfoLite>;
  groups: Map<string, GroupLite>;
  /** callId → tool server node key and label. */
  calls: Map<string, { key: string; label: string; name: string }>;
}

const USER_KEY = "user";
const letter = (i: number) => String.fromCharCode(65 + i);

/** The node key of a tool server: Revit, the Hub, an MCP server, an external agent's own tools. */
export function serverKey(p: Pick<ToolCallPayload, "server" | "name" | "toolId">): { key: string; label: string; kind: GraphNodeKind } {
  const s = p.server && p.server !== "?" ? p.server : "";
  if (!s) return { key: `tool:${p.name}`, label: p.name, kind: "tool" };
  if (s === "revit") return { key: "server:revit", label: "Revit", kind: "revit" };
  if (s === "hub") return { key: "server:hub", label: "Harness Hub", kind: "tool" };
  if (s === "files") return { key: "server:files", label: "Files", kind: "tool" };
  if (s === "drawings") return { key: "server:drawings", label: "Drawings", kind: "tool" };
  if (s === "knowledge") return { key: "server:knowledge", label: "Knowledge", kind: "knowledge" };
  return { key: `server:${s}`, label: s, kind: "tool" };
}

/** First pass: runs, their groups and their agents. */
export function indexRuns(events: readonly BusEvent[]): RunIndex {
  const runs = new Map<string, RunInfoLite>();
  const groups = new Map<string, GroupLite>([["root", { id: "root", kind: "root", label: "", order: -1 }]]);
  const calls = new Map<string, { key: string; label: string; name: string }>();
  /** childRunId → group id, from the parent's events (they may come after the child's run.started). */
  const childGroup = new Map<string, string>();
  const runOfOrch = new Map<string, string>();
  const evs = events;
  evs.forEach((e, i) => {
    const add = (g: GroupLite) => {
      if (!groups.has(g.id)) groups.set(g.id, g);
    };
    switch (e.type) {
      case "agent.delegated": {
        const p = e.payload as AgentDelegatedPayload;
        const id = `del:${p.delegationId}`;
        add({ id, kind: "delegate", label: `Delegated to ${p.agentLabel}`, parentId: e.runId ? `@${e.runId}` : "root", order: i });
        childGroup.set(p.childRunId, id);
        break;
      }
      case "pipeline.started": {
        const p = e.payload as PipelineStartedPayload;
        add({ id: `pipe:${p.orchestrationId}`, kind: "pipeline", label: `Pipeline: ${shortText(p.name, 40)}`, parentId: e.runId ? `@${e.runId}` : "root", order: i });
        if (e.runId) runOfOrch.set(p.orchestrationId, e.runId);
        break;
      }
      case "parallel.started": {
        const p = e.payload as ParallelStartedPayload;
        add({ id: `par:${p.orchestrationId}`, kind: "parallel", label: "Parallel", parentId: e.runId ? `@${e.runId}` : "root", order: i });
        if (e.runId) runOfOrch.set(p.orchestrationId, e.runId);
        break;
      }
      case "pipeline.step": {
        const p = e.payload as PipelineStepPayload;
        const id = `pipe:${p.orchestrationId}:${p.index}`;
        add({ id, kind: "step", label: `Step ${p.index + 1}`, parentId: `pipe:${p.orchestrationId}`, order: i });
        childGroup.set(p.childRunId, id);
        break;
      }
      case "parallel.child": {
        const p = e.payload as ParallelChildPayload;
        const id = `par:${p.orchestrationId}:${p.index}`;
        add({ id, kind: "child", label: `Answer ${letter(p.index)}`, parentId: `par:${p.orchestrationId}`, order: i });
        childGroup.set(p.childRunId, id);
        break;
      }
      case "subagents.started": {
        const p = e.payload as SubagentsStartedPayload;
        add({ id: `sub:${p.orchestrationId}`, kind: "parallel", label: "Subagents", parentId: e.runId ? `@${e.runId}` : "root", order: i });
        if (e.runId) runOfOrch.set(p.orchestrationId, e.runId);
        break;
      }
      case "subagents.child": {
        const p = e.payload as SubagentsChildPayload;
        const id = `sub:${p.orchestrationId}:${p.index}`;
        add({ id, kind: "child", label: `Subagent ${p.index + 1}`, parentId: `sub:${p.orchestrationId}`, order: i });
        childGroup.set(p.childRunId, id);
        break;
      }
      case "group.started": {
        const p = e.payload as GroupStartedPayload;
        add({ id: `grp:${p.orchestrationId}`, kind: "group", label: "Group chat", parentId: e.runId ? `@${e.runId}` : "root", order: i });
        if (e.runId) runOfOrch.set(p.orchestrationId, e.runId);
        break;
      }
      case "group.turn": {
        const p = e.payload as GroupTurnPayload;
        // One band per participant (all its turns), and one for the moderator's runs.
        const id = `grp:${p.orchestrationId}:${p.agentId}`;
        add({ id, kind: "member", label: p.agentLabel, parentId: `grp:${p.orchestrationId}`, order: i });
        childGroup.set(p.childRunId, id);
        if (p.pick.moderatorRunId) {
          add({ id: `grp:${p.orchestrationId}:mod`, kind: "moderator", label: "Moderator", parentId: `grp:${p.orchestrationId}`, order: i });
          childGroup.set(p.pick.moderatorRunId, `grp:${p.orchestrationId}:mod`);
        }
        break;
      }
      case "group.moderated": {
        // Every moderator run, the one that said DONE too, in the moderator's band.
        const p = e.payload as GroupModeratedPayload;
        add({ id: `grp:${p.orchestrationId}:mod`, kind: "moderator", label: "Moderator", parentId: `grp:${p.orchestrationId}`, order: i });
        childGroup.set(p.childRunId, `grp:${p.orchestrationId}:mod`);
        break;
      }
      case "parallel.judged": {
        const p = e.payload as ParallelJudgedPayload;
        if (!p.judge.childRunId) break;
        const id = `par:${p.orchestrationId}:judge`;
        add({ id, kind: "judge", label: "Judge", parentId: `par:${p.orchestrationId}`, order: i });
        childGroup.set(p.judge.childRunId, id);
        break;
      }
      case "tool.call": {
        const p = e.payload as ToolCallPayload;
        const s = serverKey(p);
        calls.set(p.callId, { key: s.key, label: s.label, name: p.name });
        break;
      }
    }
  });
  // A judge's run starts before parallel.judged arrives: find it by its orchestration in run.started.
  const startedOf = new Map<string, BusEvent>();
  for (const e of evs) if (e.type === "run.started" && e.runId) startedOf.set(e.runId, e);
  const resolve = (runId: string, seen = new Set<string>()): RunInfoLite | undefined => {
    const have = runs.get(runId);
    if (have) return have;
    const e = startedOf.get(runId);
    if (!e || seen.has(runId)) return undefined;
    seen.add(runId);
    const p = e.payload as RunStartedPayload;
    const parent = p.parent ? resolve(p.parent.runId, seen) : undefined;
    let groupId = childGroup.get(runId);
    if (!groupId && (p.orchestration?.kind === "group" || p.orchestration?.kind === "moderator")) {
      // A group chat turn or moderator run whose group.turn has not arrived (or never will: the moderator's last DONE).
      const o = p.orchestration;
      const parentId = `grp:${o.id}`;
      if (!groups.has(parentId)) groups.set(parentId, { id: parentId, kind: "group", label: "Group chat", parentId: parent ? `@${parent.runId}` : "root", order: evs.indexOf(e) });
      groupId = o.kind === "moderator" ? `${parentId}:mod` : `${parentId}:${p.agentId ?? "native"}`;
      if (!groups.has(groupId)) groups.set(groupId, { id: groupId, kind: o.kind === "moderator" ? "moderator" : "member", label: o.kind === "moderator" ? "Moderator" : (e.to?.label ?? p.agentId ?? "Agent"), parentId, order: evs.indexOf(e) });
    }
    if (!groupId && p.orchestration?.kind === "subagent") {
      // A subagent whose subagents.child has not arrived yet.
      const o = p.orchestration;
      const parentId = `sub:${o.id}`;
      if (!groups.has(parentId)) groups.set(parentId, { id: parentId, kind: "parallel", label: "Subagents", parentId: parent ? `@${parent.runId}` : "root", order: evs.indexOf(e) });
      groupId = `${parentId}:${o.index}`;
      if (!groups.has(groupId)) groups.set(groupId, { id: groupId, kind: "child", label: `Subagent ${o.index + 1}`, parentId, order: evs.indexOf(e) });
    }
    if (!groupId && p.orchestration) {
      const o = p.orchestration;
      groupId = o.kind === "pipeline" ? `pipe:${o.id}:${o.index}` : o.kind === "judge" ? `par:${o.id}:judge` : `par:${o.id}:${o.index}`;
      if (!groups.has(groupId)) {
        const parentId = o.kind === "pipeline" ? `pipe:${o.id}` : `par:${o.id}`;
        if (!groups.has(parentId)) groups.set(parentId, { id: parentId, kind: o.kind === "pipeline" ? "pipeline" : "parallel", label: o.kind === "pipeline" ? "Pipeline" : "Parallel", parentId: parent ? `@${parent.runId}` : "root", order: evs.indexOf(e) });
        groups.set(groupId, { id: groupId, kind: o.kind === "pipeline" ? "step" : o.kind === "judge" ? "judge" : "child", label: o.kind === "pipeline" ? `Step ${o.index + 1}` : o.kind === "judge" ? "Judge" : `Answer ${letter(o.index)}`, parentId, order: evs.indexOf(e) });
      }
    }
    if (!groupId && parent) {
      groupId = `del:${runId}`;
      groups.set(groupId, { id: groupId, kind: "delegate", label: `Delegated to ${e.to?.label ?? "agent"}`, parentId: `@${parent.runId}`, order: evs.indexOf(e) });
    }
    groupId ??= "root";
    const native = e.to?.kind === "model";
    const base = native ? "agent:native" : `agent:${e.to?.id ?? p.agentId ?? "agent"}`;
    const label = native ? (groupId === "root" ? "Assistant" : `Assistant (${e.to?.label ?? p.model ?? "model"})`) : (e.to?.label ?? p.agentId ?? "Agent");
    const info: RunInfoLite = {
      runId,
      conversationId: e.conversationId,
      agentKey: groupId === "root" ? base : `${groupId}/${base}`,
      agentLabel: label,
      native,
      ...(native && e.to ? { model: e.to } : {}),
      askerKey: parent ? parent.agentKey : USER_KEY,
      depth: parent ? parent.depth + 1 : 0,
      groupId,
      ...(p.coordinator ? { coordinator: p.coordinator } : {}),
      ...(p.parent ? { parentRunId: p.parent.runId } : {}),
    };
    runs.set(runId, info);
    return info;
  };
  for (const runId of startedOf.keys()) resolve(runId);
  // A judge is often an agent that also answered: say which is which.
  for (const r of runs.values()) if (groups.get(r.groupId)?.kind === "judge") r.agentLabel = `${r.agentLabel} (judge)`;
  for (const r of runs.values()) if (groups.get(r.groupId)?.kind === "moderator") r.agentLabel = `${r.agentLabel} (moderator)`;
  // An external agent's own tools (its ACP tool calls) are named after the agent.
  const agentNames = new Map<string, string>();
  for (const e of startedOf.values()) if (e.to?.kind === "agent") agentNames.set(e.to.id, e.to.label ?? e.to.id);
  for (const c of calls.values()) {
    const id = c.key.startsWith("server:") ? c.key.slice(7) : "";
    if (agentNames.has(id)) c.label = `${agentNames.get(id)} tools`;
  }
  // Groups hang under the group of the run that opened them.
  for (const g of groups.values()) {
    if (g.parentId?.startsWith("@")) g.parentId = runs.get(g.parentId.slice(1))?.groupId ?? "root";
  }
  return { runs, groups, calls };
}

/** The node key of an event's actor, as seen in its run (a native run's model is its agent). */
export function actorKey(idx: RunIndex, e: BusEvent, a: Actor | undefined): string | undefined {
  if (!a) return undefined;
  const run = e.runId ? idx.runs.get(e.runId) : undefined;
  if (a.kind === "user") return USER_KEY;
  if (run && a.kind === "model" && run.native && run.model?.id === a.id) return run.agentKey;
  if (a.kind === "agent") {
    if (run && (`agent:${a.id}` === run.agentKey.split("/").pop() || run.agentKey === `agent:${a.id}`)) return run.agentKey;
    // The parent's agent, for the events of a delegated run that the parent publishes.
    for (const r of idx.runs.values()) if (r.agentKey.split("/").pop() === `agent:${a.id}`) return r.agentKey;
    return `agent:${a.id}`;
  }
  if (a.kind === "system") return a.id === "permissions" ? USER_KEY : `system:${a.id}`;
  return `${a.kind}:${a.id}`;
}

export type GraphNodeKind = "user" | "agent" | "coordinator" | "model" | "tool" | "revit" | "knowledge" | "memory" | "system";
export type GraphNodeStatus = "idle" | "queued" | "thinking" | "waiting_tool" | "waiting_permission" | "waiting_user" | "done" | "error" | "stopped";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  /** A second line: the model of a native agent, the account of a model. */
  detail?: string;
  status: GraphNodeStatus;
  /** 0: the user; 1: the chat's agents; 2: their delegates; models and tools come last. */
  depth: number;
  groupId: string;
  /** Events that touched it. */
  count: number;
  /** Index of the first event that touched it, for a stable order. */
  first: number;
  /** External agent, local model, … for the colour (DESIGN.md data palette). */
  role?: "coordinator" | "external" | "local" | "revit" | "native";
}

export type GraphEdgeKind = "message" | "tool" | "approval" | "delegate" | "model" | "question" | "handoff" | "fallback" | "knowledge";

export interface GraphEdge {
  id: string;
  /** The direction of the first event between the two; `last.back` says the last one went the other way. */
  from: string;
  to: string;
  count: number;
  kinds: GraphEdgeKind[];
  last: { kind: GraphEdgeKind; label: string; ts: string; eventId: string; back: boolean; index: number };
}

export interface GraphGroup {
  id: string;
  kind: RunGroupKind;
  label: string;
  parentId?: string;
  status: "running" | "done" | "error" | "stopped";
}

export interface AgentGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups: GraphGroup[];
  /** Events used, in order. */
  eventCount: number;
}

export interface GraphOptions {
  /** Only these runs (and the runs they started). Default: every run. */
  runIds?: readonly string[];
}

/** The runs given and every run below them (delegates, pipeline steps, parallel children, judges). */
export function runTree(idx: RunIndex, roots: readonly string[]): Set<string> {
  const keep = new Set(roots);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of idx.runs.values()) {
      if (!keep.has(r.runId) && r.parentRunId && keep.has(r.parentRunId)) {
        keep.add(r.runId);
        grew = true;
      }
    }
  }
  return keep;
}

const STATUS_DONE = new Set<GraphNodeStatus>(["done", "error", "stopped"]);

function edgeLabelOf(e: BusEvent, idx: RunIndex): { kind: GraphEdgeKind; label: string } | undefined {
  switch (e.type) {
    case "message.created": {
      const p = e.payload as MessageCreatedPayload;
      if (!p.text && p.toolCalls?.length) return undefined;
      return { kind: "message", label: shortText(p.text || "(no text)") };
    }
    case "tool.call": {
      const p = e.payload as ToolCallPayload;
      return { kind: p.server === "hub" ? "delegate" : "tool", label: shortText(p.name, 40) };
    }
    case "tool.result":
    case "tool.error": {
      const p = e.payload as ToolResultPayload;
      return { kind: "tool", label: `${p.isError ? "error: " : ""}${shortText(p.text.split("\n")[0] ?? "", 40)}` };
    }
    case "permission.requested": {
      const p = e.payload as PermissionRequestedPayload;
      return { kind: "approval", label: `Allow ${shortText(p.name, 40)}?` };
    }
    case "permission.resolved": {
      const p = e.payload as PermissionResolvedPayload;
      return { kind: "approval", label: p.decision === "deny" ? "Denied" : p.decision === "allow_conversation" ? "Allowed for this chat" : "Allowed once" };
    }
    case "agent.delegated":
      return { kind: "delegate", label: shortText((e.payload as AgentDelegatedPayload).task, 40) };
    case "agent.returned":
      return { kind: "delegate", label: "returned" };
    case "question.asked":
      return { kind: "question", label: shortText((e.payload as QuestionAskedPayload).question, 40) };
    case "question.answered":
      return { kind: "question", label: "answered" };
    case "model.request":
      return { kind: "model", label: "request" };
    case "model.response": {
      const p = e.payload as ModelResponsePayload;
      return { kind: "model", label: `${p.inputTokens} in, ${p.outputTokens} out` };
    }
    case "model.fallback": {
      const p = e.payload as ModelFallbackPayload;
      return { kind: "fallback", label: `fallback: ${p.reason.replace("_", " ")}` };
    }
    case "agent.handoff":
      return { kind: "handoff", label: "handoff" };
    case "knowledge.query":
    case "knowledge.result":
      return { kind: "knowledge", label: e.type === "knowledge.query" ? "query" : "result" };
    default:
      void idx;
      return undefined;
  }
}

/** Builds the graph of a chat's runs (and their delegates' runs) from their events. */
export function buildGraph(input: readonly BusEvent[], opts: GraphOptions = {}): AgentGraph {
  const events = orderEvents(input);
  const idx = indexRuns(events);
  const keep = opts.runIds ? runTree(idx, opts.runIds) : undefined;
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const groupStatus = new Map<string, GraphGroup["status"]>();
  const openCalls = new Map<string, number>();
  const openAsks = new Map<string, number>();
  let used = 0;

  const node = (key: string, i: number, make: () => Omit<GraphNode, "id" | "count" | "first" | "status">): GraphNode => {
    let n = nodes.get(key);
    if (!n) nodes.set(key, (n = { id: key, count: 0, first: i, status: "idle", ...make() }));
    n.count++;
    return n;
  };
  const runNode = (r: RunInfoLite, i: number) =>
    node(r.agentKey, i, () => ({
      kind: r.coordinator ? "coordinator" : "agent",
      label: r.agentLabel,
      ...(r.native && r.model?.label && r.groupId === "root" ? { detail: r.model.label } : {}),
      depth: r.depth + 1,
      groupId: r.groupId,
      role: r.coordinator ? "coordinator" : r.native ? "native" : "external",
    }));
  const otherNode = (key: string, i: number, a: Actor | undefined, e: BusEvent): GraphNode => {
    if (key === USER_KEY) return node(key, i, () => ({ kind: "user", label: "You", depth: 0, groupId: "root" }));
    const run = [...idx.runs.values()].find((r) => r.agentKey === key);
    if (run) return runNode(run, i);
    if (key.startsWith("server:") || key.startsWith("tool:")) {
      const call = [...idx.calls.values()].find((c) => c.key === key);
      const kind: GraphNodeKind = key === "server:revit" ? "revit" : key === "server:knowledge" ? "knowledge" : "tool";
      return node(key, i, () => ({ kind, label: call?.label ?? a?.label ?? key.replace(/^\w+:/, ""), depth: 99, groupId: "root", ...(kind === "revit" ? { role: "revit" as const } : {}) }));
    }
    if (key.startsWith("model:")) {
      const p = e.payload as Partial<ModelRequestPayload>;
      return node(key, i, () => ({ kind: "model", label: a?.label ?? key.slice(6), ...(p.accountId ? { detail: p.accountId } : {}), depth: 99, groupId: "root" }));
    }
    const kind = (a?.kind === "knowledge" || a?.kind === "memory" || a?.kind === "agent" ? (a.kind === "agent" ? "agent" : a.kind) : "system") as GraphNodeKind;
    return node(key, i, () => ({ kind, label: a?.label ?? key, depth: kind === "agent" ? 1 : 99, groupId: "root", ...(kind === "agent" ? { role: "external" as const } : {}) }));
  };
  const link = (fromKey: string, toKey: string, i: number, e: BusEvent, l: { kind: GraphEdgeKind; label: string }) => {
    if (fromKey === toKey) return;
    const [a, b] = fromKey < toKey ? [fromKey, toKey] : [toKey, fromKey];
    const id = `${a}~${b}`;
    let ed = edges.get(id);
    if (!ed) edges.set(id, (ed = { id, from: fromKey, to: toKey, count: 0, kinds: [], last: { ...l, ts: e.ts, eventId: e.id, back: false, index: i } }));
    ed.count++;
    if (!ed.kinds.includes(l.kind)) ed.kinds.push(l.kind);
    ed.last = { ...l, ts: e.ts, eventId: e.id, back: ed.from !== fromKey, index: i };
  };
  const setStatus = (key: string, s: GraphNodeStatus) => {
    const n = nodes.get(key);
    if (n) n.status = s;
  };

  events.forEach((e, i) => {
    const run = e.runId ? idx.runs.get(e.runId) : undefined;
    if (keep && (!e.runId || !keep.has(e.runId))) return;
    if (e.type === "message.delta" || e.type === "reasoning.delta") return;
    used++;
    if (run) runNode(run, i);
    switch (e.type) {
      case "run.started": {
        if (!run) break;
        otherNode(run.askerKey, i, undefined, e);
        setStatus(run.agentKey, "thinking");
        if (run.groupId !== "root") groupStatus.set(run.groupId, "running");
        return;
      }
      case "run.finished":
      case "run.failed":
      case "run.cancelled": {
        if (!run) break;
        const s: GraphNodeStatus = e.type === "run.finished" ? "done" : e.type === "run.failed" ? "error" : "stopped";
        setStatus(run.agentKey, s);
        if (run.groupId !== "root") groupStatus.set(run.groupId, s === "done" ? "done" : s === "error" ? "error" : "stopped");
        return;
      }
      case "model.queued":
        if (run) setStatus(run.agentKey, "queued");
        return;
    }
    const lab = edgeLabelOf(e, idx);
    if (!lab) return;
    let fromKey: string | undefined;
    let toKey: string | undefined;
    switch (e.type) {
      case "message.created": {
        const p = e.payload as MessageCreatedPayload;
        if (!run) return;
        if (p.role === "user") {
          fromKey = actorKey(idx, e, e.from) ?? run.askerKey;
          toKey = run.agentKey;
        } else {
          fromKey = run.agentKey;
          toKey = run.askerKey;
        }
        break;
      }
      case "tool.call": {
        const p = e.payload as ToolCallPayload;
        fromKey = run?.agentKey ?? actorKey(idx, e, e.from);
        toKey = idx.calls.get(p.callId)?.key;
        if (!fromKey || !toKey) return;
        openCalls.set(p.callId, i);
        if (run) setStatus(run.agentKey, "waiting_tool");
        if (fromKey && !nodes.has(fromKey)) otherNode(fromKey, i, e.from, e);
        break;
      }
      case "tool.result":
      case "tool.error": {
        const p = e.payload as ToolResultPayload;
        fromKey = idx.calls.get(p.callId)?.key;
        toKey = run?.agentKey ?? actorKey(idx, e, e.to);
        openCalls.delete(p.callId);
        if (run && !STATUS_DONE.has(nodes.get(run.agentKey)?.status ?? "idle")) setStatus(run.agentKey, "thinking");
        break;
      }
      case "permission.requested": {
        const p = e.payload as PermissionRequestedPayload;
        fromKey = run?.agentKey;
        toKey = USER_KEY;
        openAsks.set(p.requestId, i);
        if (run) setStatus(run.agentKey, "waiting_permission");
        break;
      }
      case "permission.resolved": {
        const p = e.payload as PermissionResolvedPayload;
        fromKey = USER_KEY;
        toKey = run?.agentKey;
        openAsks.delete(p.requestId);
        if (run) setStatus(run.agentKey, "waiting_tool");
        break;
      }
      case "question.asked":
        fromKey = run?.agentKey;
        toKey = USER_KEY;
        if (run) setStatus(run.agentKey, "waiting_user");
        break;
      case "question.answered":
        fromKey = USER_KEY;
        toKey = run?.agentKey;
        if (run) setStatus(run.agentKey, "thinking");
        break;
      case "agent.delegated": {
        const p = e.payload as AgentDelegatedPayload;
        const child = idx.runs.get(p.childRunId);
        fromKey = run?.agentKey;
        toKey = child?.agentKey;
        if (child) runNode(child, i);
        break;
      }
      case "agent.returned": {
        const p = e.payload as { childRunId: string };
        fromKey = idx.runs.get(p.childRunId)?.agentKey;
        toKey = run?.agentKey;
        break;
      }
      case "model.request":
      case "model.response": {
        const p = e.payload as ModelRequestPayload;
        const key = `model:${p.accountId}:${p.model}`;
        const a: Actor = { kind: "model", id: `${p.accountId}:${p.model}`, label: p.model };
        otherNode(key, i, a, e);
        fromKey = e.type === "model.request" ? run?.agentKey : key;
        toKey = e.type === "model.request" ? key : run?.agentKey;
        break;
      }
      case "model.fallback": {
        const p = e.payload as ModelFallbackPayload;
        const key = `model:${p.to.accountId}:${p.to.model}`;
        otherNode(key, i, { kind: "model", id: `${p.to.accountId}:${p.to.model}`, label: p.to.model }, { ...e, payload: { accountId: p.to.accountId } });
        fromKey = run?.agentKey;
        toKey = key;
        break;
      }
      case "agent.handoff": {
        const p = e.payload as AgentHandoffPayload;
        const fromRun = run;
        fromKey = fromRun?.agentKey ?? (p.fromAgentId ? `agent:${p.fromAgentId === "native" ? "native" : p.fromAgentId}` : USER_KEY);
        toKey = p.toAgentId === "native" ? "agent:native" : `agent:${p.toAgentId}`;
        if (!nodes.has(toKey)) otherNode(toKey, i, { kind: "agent", id: p.toAgentId, label: p.toLabel }, e);
        break;
      }
      default:
        fromKey = actorKey(idx, e, e.from);
        toKey = actorKey(idx, e, e.to) ?? run?.agentKey;
    }
    if (!fromKey || !toKey) return;
    if (!nodes.has(fromKey)) otherNode(fromKey, i, e.from, e);
    if (!nodes.has(toKey)) otherNode(toKey, i, e.to, e);
    link(fromKey, toKey, i, e, lab);
  });

  const groups: GraphGroup[] = [...idx.groups.values()]
    .filter((g) => g.id !== "root" && [...nodes.values()].some((n) => inGroup(idx, n.groupId, g.id)))
    .sort((a, b) => a.order - b.order)
    .map((g) => ({ id: g.id, kind: g.kind, label: g.label, ...(g.parentId && g.parentId !== "root" ? { parentId: g.parentId } : {}), status: groupStatus.get(g.id) ?? childStatus(idx, g.id, groupStatus) }));
  return { nodes: [...nodes.values()].sort((a, b) => a.first - b.first), edges: [...edges.values()].sort((a, b) => a.last.index - b.last.index), groups, eventCount: used };
}

/** A group with no run of its own (pipeline, parallel) is running while any part runs, else the worst of its parts. */
function childStatus(idx: RunIndex, id: string, st: Map<string, GraphGroup["status"]>): GraphGroup["status"] {
  const kids = [...idx.groups.values()].filter((g) => g.parentId === id).map((g) => st.get(g.id) ?? childStatus(idx, g.id, st));
  if (!kids.length || kids.includes("running")) return "running";
  return kids.includes("error") ? "error" : kids.includes("stopped") ? "stopped" : "done";
}

/** groupId is `ancestor` or sits inside it. */
export function inGroup(idx: { groups: Map<string, GroupLite> }, groupId: string, ancestor: string): boolean {
  for (let g: string | undefined = groupId; g; g = idx.groups.get(g)?.parentId) if (g === ancestor) return true;
  return false;
}

/* ── Layout ─────────────────────────────────────────────────────────────── */

export interface LaidNode extends GraphNode {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LaidGroup extends GraphGroup {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0 for a top group, 1 inside it, … */
  level: number;
}
export interface LaidEdge extends GraphEdge {
  /** SVG path from the source's side to the target's side. */
  path: string;
  /** Where the label and count go: along the curve, away from the busier end, where edges fan out. */
  lx: number;
  ly: number;
}
export interface GraphLayout {
  nodes: LaidNode[];
  edges: LaidEdge[];
  groups: LaidGroup[];
  width: number;
  height: number;
}

export const GRAPH_SIZES = { nodeW: 168, nodeH: 44, colGap: 132, rowGap: 18, groupHead: 22, groupPad: 10, margin: 16 } as const;

/**
 * Columns by depth: the user, then the chat's agents, their delegates and so on, then the models
 * and tools. Agents get one row each in group order (depth-first, by first appearance), so each
 * group is a band of rows; a group's box encloses its rows across the columns it uses.
 */
export function layoutGraph(g: AgentGraph): GraphLayout {
  const S = GRAPH_SIZES;
  const groupsById = new Map(g.groups.map((x) => [x.id, x]));
  const parentOf = (id: string) => groupsById.get(id)?.parentId ?? (id === "root" ? undefined : "root");
  const agents = g.nodes.filter((n) => n.depth >= 1 && n.depth < 99);
  const others = g.nodes.filter((n) => n.depth >= 99);
  const user = g.nodes.find((n) => n.depth === 0);
  const maxDepth = Math.max(1, ...agents.map((n) => n.depth));
  const colX = (d: number) => S.margin + d * (S.nodeW + S.colGap);
  const level = (id: string) => {
    let n = 0;
    for (let p = parentOf(id); p && p !== "root"; p = parentOf(p)) n++;
    return n;
  };
  const maxLevel = Math.max(0, ...g.groups.map((x) => level(x.id) + 1));

  // Depth-first order of agents and groups, by first appearance.
  type Item = { kind: "node"; n: GraphNode; first: number } | { kind: "group"; id: string; first: number };
  const firstOfGroup = (id: string): number => Math.min(...agents.filter((n) => n.groupId === id || isUnder(n.groupId, id)).map((n) => n.first), Infinity);
  const isUnder = (gid: string, anc: string): boolean => {
    for (let p: string | undefined = gid; p; p = parentOf(p)) if (p === anc) return true;
    return false;
  };
  const laidNodes: LaidNode[] = [];
  const groupBox = new Map<string, { y0: number; y1: number; d0: number; d1: number }>();
  let y = S.margin + maxLevel * S.groupPad;
  const visit = (gid: string) => {
    const items: Item[] = [
      ...agents.filter((n) => n.groupId === gid).map((n) => ({ kind: "node" as const, n, first: n.first })),
      ...g.groups.filter((x) => (x.parentId ?? "root") === gid).map((x) => ({ kind: "group" as const, id: x.id, first: firstOfGroup(x.id) })),
    ].sort((a, b) => a.first - b.first);
    for (const it of items) {
      if (it.kind === "node") {
        laidNodes.push({ ...it.n, x: colX(it.n.depth), y, w: S.nodeW, h: S.nodeH });
        y += S.nodeH + S.rowGap;
      } else {
        const lv = level(it.id);
        const pad = S.groupPad * (maxLevel - lv);
        const y0 = y;
        y += S.groupHead + pad;
        const before = laidNodes.length;
        visit(it.id);
        if (laidNodes.length === before) y += S.nodeH; // an empty group still shows
        y += pad;
        const mine = laidNodes.slice(before);
        const ds = mine.map((n) => n.depth);
        groupBox.set(it.id, { y0, y1: y - S.rowGap / 2, d0: ds.length ? Math.min(...ds) : 1, d1: ds.length ? Math.max(...ds) : 1 });
        y += S.rowGap;
      }
    }
  };
  visit("root");
  const agentsBottom = y;
  const otherX = colX(maxDepth + 1);
  let oy = S.margin;
  for (const n of others.sort((a, b) => a.first - b.first)) {
    laidNodes.push({ ...n, x: otherX, y: oy, w: S.nodeW, h: S.nodeH });
    oy += S.nodeH + S.rowGap;
  }
  if (user) {
    const top = laidNodes.filter((n) => n.depth === 1);
    const uy = top.length ? top[0]!.y : S.margin;
    laidNodes.push({ ...user, x: colX(0), y: uy, w: S.nodeW, h: S.nodeH });
  }
  const groups: LaidGroup[] = g.groups.flatMap((x) => {
    const b = groupBox.get(x.id);
    if (!b) return [];
    const lv = level(x.id);
    const pad = S.groupPad * (maxLevel - lv);
    const x0 = colX(b.d0) - pad - 6;
    const x1 = colX(b.d1) + S.nodeW + pad + 6;
    return [{ ...x, x: x0, y: b.y0, w: x1 - x0, h: b.y1 - b.y0, level: lv }];
  });
  const byId = new Map(laidNodes.map((n) => [n.id, n]));
  const degree = new Map<string, number>();
  for (const e of g.edges) for (const k of [e.from, e.to]) degree.set(k, (degree.get(k) ?? 0) + 1);
  const at = (t: number, p0: number, p1: number, p2: number, p3: number) => (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3;
  const edges: LaidEdge[] = g.edges.flatMap((e) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return [];
    const forward = a.x <= b.x;
    const [l, r] = forward ? [a, b] : [b, a];
    let x1 = l.x + l.w;
    let x2 = r.x;
    const y1 = l.y + l.h / 2;
    const y2 = r.y + r.h / 2;
    if (l.x === r.x) {
      // Same column: a loop out to the right.
      x1 = l.x + l.w;
      x2 = r.x + r.w;
      const bend = x1 + 40;
      return [{ ...e, path: `M${x1},${y1} C${bend},${y1} ${bend},${y2} ${x2},${y2}`, lx: bend - 4, ly: (y1 + y2) / 2 }];
    }
    const mx = (x1 + x2) / 2;
    // Edges meet at a busy node: put the label nearer the quiet end, where they are apart.
    const t = (degree.get(l.id) ?? 0) > (degree.get(r.id) ?? 0) ? 0.78 : (degree.get(l.id) ?? 0) < (degree.get(r.id) ?? 0) ? 0.22 : 0.5;
    return [{ ...e, path: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, lx: Math.round(at(t, x1, mx, mx, x2)), ly: Math.round(at(t, y1, y1, y2, y2)) }];
  });
  const width = otherX + S.nodeW + S.margin + (others.length ? 0 : -(S.nodeW + S.colGap));
  const height = Math.max(agentsBottom, oy) + S.margin;
  return { nodes: laidNodes, edges, groups, width: Math.max(width, colX(maxDepth) + S.nodeW + S.margin), height };
}
