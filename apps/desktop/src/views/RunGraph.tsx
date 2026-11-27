/**
 * Agents – live view (screen 7): the graph of a chat's runs, drawn as SVG from buildGraph and
 * layoutGraph (packages/protocol). Columns by depth, groups for delegation, pipeline and parallel
 * runs, the last message on each edge. A table under it holds the same data (DESIGN.md).
 */
import { GRAPH_SIZES, layoutGraph, type AgentGraph, type GraphNode, type GraphNodeStatus, type LaidEdge } from "@t3lab/protocol";
import { useMemo } from "react";

export const NODE_STATUS: Record<GraphNodeStatus, [string, string]> = {
  idle: ["var(--t3-data-neutral)", "Idle"],
  queued: ["var(--t3-data-neutral)", "Waiting in queue"],
  thinking: ["var(--t3-running)", "Working"],
  waiting_tool: ["var(--t3-running)", "Running a tool"],
  waiting_permission: ["var(--t3-warn)", "Needs approval"],
  waiting_user: ["var(--t3-warn)", "Waiting for you"],
  done: ["var(--t3-ok)", "Done"],
  error: ["var(--t3-error)", "Failed"],
  stopped: ["var(--t3-data-neutral)", "Stopped"],
};

const ROLE_COLOR: Record<NonNullable<GraphNode["role"]>, string> = {
  coordinator: "var(--t3-agent-coordinator)",
  external: "var(--t3-agent-external)",
  local: "var(--t3-agent-local)",
  revit: "var(--t3-agent-revit)",
  native: "var(--t3-agent-coordinator)",
};

const KIND_LABEL: Record<GraphNode["kind"], string> = { user: "User", agent: "Agent", coordinator: "Coordinator", model: "Model", tool: "Tools", revit: "Revit", knowledge: "Knowledge", memory: "Memory", system: "System" };

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The SVG of one graph. `lit` is the edge of the latest event, which is drawn in the running colour. */
export function GraphSvg({ graph, onSelect, selected }: { graph: AgentGraph; onSelect?: (eventId: string) => void; selected?: string }) {
  const lay = useMemo(() => layoutGraph(graph), [graph]);
  const latest = lay.edges.reduce<LaidEdge | undefined>((m, e) => (!m || e.last.index > m.last.index ? e : m), undefined);
  const S = GRAPH_SIZES;
  return (
    <svg className="graph-svg" width={lay.width} height={lay.height} viewBox={`0 0 ${lay.width} ${lay.height}`} role="img" aria-label={`Agent graph: ${graph.nodes.length} actors, ${graph.edges.length} links`}>
      <defs>
        <marker id="g-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--t3-line-strong)" />
        </marker>
        <marker id="g-arrow-lit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--t3-running)" />
        </marker>
      </defs>
      {lay.groups.map((g) => (
        <g key={g.id} className={`graph-group graph-group--${g.kind}`}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={4} />
          <text x={g.x + 8} y={g.y + 14} className="graph-group-label">{g.label.toUpperCase()}</text>
          {g.status === "running" && <circle cx={g.x + g.w - 10} cy={g.y + 10} r={3} fill="var(--t3-running)" />}
        </g>
      ))}
      {lay.edges.map((e) => {
        const lit = e === latest;
        const sel = selected === e.last.eventId;
        // The arrow points the way the last message went.
        const fromRight = (lay.nodes.find((n) => n.id === e.from)?.x ?? 0) <= (lay.nodes.find((n) => n.id === e.to)?.x ?? 0);
        const towardEnd = fromRight !== e.last.back;
        return (
          <g key={e.id} className={`graph-edge${lit ? " graph-edge--lit" : ""}${sel ? " graph-edge--sel" : ""}`} onClick={() => onSelect?.(e.last.eventId)} role="button" tabIndex={0}
            onKeyDown={(k) => (k.key === "Enter" || k.key === " ") && onSelect?.(e.last.eventId)} aria-label={`${e.count} events between ${e.from} and ${e.to}. Last: ${e.last.label}`}>
            <path d={e.path} className="graph-edge-hit" />
            <path d={e.path} className="graph-edge-line" {...(towardEnd ? { markerEnd: `url(#${lit ? "g-arrow-lit" : "g-arrow"})` } : { markerStart: `url(#${lit ? "g-arrow-lit" : "g-arrow"})` })} />
            {/* The last message on the newest and the selected link; every link shows its count. */}
            <g className="graph-edge-count">
              <rect x={e.lx - 10} y={e.ly - 7} width={20} height={14} rx={7} />
              <text x={e.lx} y={e.ly + 4} textAnchor="middle">{e.count}</text>
            </g>
          </g>
        );
      })}
      {lay.nodes.map((n) => {
        const [color, label] = NODE_STATUS[n.status];
        const active = n.status === "thinking" || n.status === "waiting_tool" || n.status === "waiting_permission" || n.status === "waiting_user";
        return (
          <g key={n.id} className={`graph-node graph-node--${n.kind}${active ? " graph-node--active" : ""}`} transform={`translate(${n.x},${n.y})`}>
            <title>{`${n.label}${n.detail ? ` (${n.detail})` : ""}: ${label}, ${n.count} events`}</title>
            <rect width={S.nodeW} height={S.nodeH} rx={4} />
            {n.role && <rect x={0} y={0} width={4} height={S.nodeH} fill={ROLE_COLOR[n.role]} className="graph-node-role" />}
            <circle cx={14} cy={S.nodeH / 2} r={4} fill={n.kind === "user" || n.kind === "model" || n.kind === "tool" || n.kind === "revit" || n.kind === "knowledge" ? "none" : color} stroke={color} strokeWidth={1.4} />
            <text x={26} y={18} className="graph-node-label">{cut(n.label, 20)}</text>
            <text x={26} y={33} className="graph-node-meta">{n.detail ? cut(n.detail, 16) : KIND_LABEL[n.kind]}{n.kind === "agent" || n.kind === "coordinator" ? `, ${label.toLowerCase()}` : ""}</text>
          </g>
        );
      })}
      {/* On top of the nodes: the last message of the newest and the selected link. */}
      {lay.edges.filter((e) => e === latest || e.last.eventId === selected).map((e) => (
        <text key={`l-${e.id}`} x={e.lx} y={e.ly - 12} textAnchor="middle" className="graph-edge-label">{cut(e.last.label, 34)}</text>
      ))}
    </svg>
  );
}

/** The same data as a table: one row per link, newest first. */
export function GraphTable({ graph, onSelect }: { graph: AgentGraph; onSelect?: (eventId: string) => void }) {
  const name = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const rows = [...graph.edges].sort((a, b) => b.last.index - a.last.index);
  return (
    <table className="t3-table graph-table">
      <thead>
        <tr><th>Between</th><th>Last message</th><th className="n">Events</th></tr>
      </thead>
      <tbody>
        {rows.map((e) => (
          <tr key={e.id} onClick={() => onSelect?.(e.last.eventId)} className="clickable">
            <td>{e.last.back ? `${name.get(e.to)} to ${name.get(e.from)}` : `${name.get(e.from)} to ${name.get(e.to)}`}</td>
            <td className="t3-muted">{e.last.label}</td>
            <td className="n t3-data">{e.count}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={3} className="t3-muted">No messages yet. Send a message to see the agents work.</td></tr>}
      </tbody>
    </table>
  );
}
