/**
 * Agent router (docs/review-opencode-harnessrouter.md P1, roadmap v2 "router agent").
 *
 * The same BIM task can be done by several targets: a native profile (account + model, local
 * or cloud) or an external agent (Claude Code, Codex, any ACP agent). The Core measures them
 * on the BIM eval cases, per task tag, and proposes the cheapest target that is as accurate
 * as the best one. The user accepts the table; `chat.send` with `agentId: "auto"` then picks
 * a target by a cheap rule classifier (no model call).
 */

/** What can answer a routed message. */
export type RouteTarget =
  | { kind: "native"; accountId: string; model: string; label?: string; local?: boolean }
  | { kind: "agent"; agentId: string; label?: string };

/** Task tags the router knows, in the order the classifier tries them. Eval case tags use the same names. */
export const ROUTE_TAGS = ["naming", "revit", "search", "sheets", "files", "knowledge", "other"] as const;
export type RouteTag = (typeof ROUTE_TAGS)[number];

/** Per tag, what a target scored on the eval cases with that tag. */
export interface RouteScore {
  target: RouteTarget;
  tag: string;
  /** Mean score 0..1. */
  accuracy: number;
  cases: number;
  avgMs: number;
  /** Input + output tokens per case; 0 when the target does not report them. */
  tokensPerCase: number;
  /** Cost per case in the price table's currency, when the target has a price (P1 + prices). */
  costPerCase?: number;
  errors: number;
}

export interface RoutingTable {
  /** The chosen target per tag. */
  routes: Partial<Record<RouteTag, RouteTarget>>;
  /** Used for tags without a route and for "other". */
  fallback?: RouteTarget;
  updatedAt?: string;
}

export interface RoutingEval {
  id: string;
  status: "running" | "done" | "failed" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  targets: RouteTarget[];
  done: number;
  total: number;
  scores: RouteScore[];
  /** What proposeRoutes made of the scores; applied only by routing.apply. */
  proposal?: RoutingTable;
}

/** What chat.send did with `agentId: "auto"`. */
export interface RouteDecision {
  tag: RouteTag;
  target: RouteTarget;
  /** "table" when the routing table chose, "fallback" otherwise. */
  source: "table" | "fallback";
}

export const AUTO_AGENT_ID = "auto";

export const routeKey = (t: RouteTarget): string => (t.kind === "native" ? `native:${t.accountId}:${t.model}` : `agent:${t.agentId}`);

export const routeLabel = (t: RouteTarget): string => t.label ?? (t.kind === "native" ? `${t.model} (${t.accountId})` : t.agentId);

const RULES: { tag: RouteTag; re: RegExp }[] = [
  { tag: "naming", re: /\b(naming|name rule|naming rule|naming convention|rename)\b|đặt tên|quy tắc (đặt )?tên|quy ước tên/i },
  { tag: "revit", re: /\b(revit|levels?|grids?|parameters?|famil(y|ies)|schedules?|elements?|walls?|views?|worksets?)\b|tham số|cao độ|lưới trục|họ (đối tượng|family)|bảng thống kê/i },
  { tag: "search", re: /\b(where is|which sheet|find|locate|search|tag)\b|\b[A-Z]{1,3}-\d{2,4}\b.*\b(door|window|room)\b|\b(door|window|room)\b.*\b[A-Z]{1,3}-\d{2,4}\b|tìm|ở đâu|nằm ở/i },
  { tag: "sheets", re: /\b(sheets?|drawing set|title block|revision|sheet number)\b|bản vẽ|tờ số|khung tên|phiên bản bản vẽ/i },
  { tag: "files", re: /\b(spec|specification|clause|code requirement|minimum|maximum|thickness|height|width)\b|chỉ dẫn kỹ thuật|tiêu chuẩn|quy chuẩn|tối thiểu|tối đa|chiều (cao|rộng|dày)/i },
];

/** The task tag of a message, by keyword rules (English and Vietnamese). Grounded messages are knowledge tasks. */
export function classifyTask(text: string, opts: { grounded?: boolean } = {}): RouteTag {
  if (opts.grounded) return "knowledge";
  for (const r of RULES) if (r.re.test(text)) return r.tag;
  return "other";
}

export interface ProposeOptions {
  /** A target must reach this accuracy for a tag to be chosen. */
  minAccuracy?: number;
  /** A target within this much of the best accuracy counts as "as good". */
  tolerance?: number;
}

export const ROUTING_DEFAULTS = { minAccuracy: 0.8, tolerance: 0.05 } as const;

/**
 * Cost rank: local models are free; then targets with a price, by money; then targets with
 * measured tokens but no price, by tokens; targets that report nothing come last.
 */
function costRank(s: RouteScore): [number, number] {
  if (s.target.kind === "native" && s.target.local) return [0, 0];
  if (s.costPerCase !== undefined) return [1, s.costPerCase];
  return s.tokensPerCase > 0 ? [2, s.tokensPerCase] : [3, 0];
}
const byCost = (a: RouteScore, b: RouteScore) => {
  const [ta, va] = costRank(a);
  const [tb, vb] = costRank(b);
  return ta - tb || va - vb;
};

/**
 * Per tag: among targets with no errors whose accuracy is at least minAccuracy and within
 * `tolerance` of the best, the cheapest, then the fastest. Tags where nobody is good enough get
 * no route. The fallback is the target with the best mean accuracy over its error-free tags, if that reaches minAccuracy.
 */
export function proposeRoutes(scores: RouteScore[], opts: ProposeOptions = {}): RoutingTable {
  const min = opts.minAccuracy ?? ROUTING_DEFAULTS.minAccuracy;
  const tol = opts.tolerance ?? ROUTING_DEFAULTS.tolerance;
  const routes: RoutingTable["routes"] = {};
  for (const tag of new Set(scores.map((s) => s.tag))) {
    if (!(ROUTE_TAGS as readonly string[]).includes(tag)) continue;
    const rows = scores.filter((s) => s.tag === tag && s.cases > 0 && s.errors === 0);
    const best = Math.max(0, ...rows.map((s) => s.accuracy));
    const ok = rows.filter((s) => s.accuracy >= min && s.accuracy >= best - tol);
    ok.sort((a, b) => byCost(a, b) || a.avgMs - b.avgMs || b.accuracy - a.accuracy);
    if (ok[0]) routes[tag as RouteTag] = ok[0].target;
  }
  const byTarget = new Map<string, { t: RouteTarget; sum: number; n: number }>();
  for (const s of scores) {
    if (s.errors > 0) continue;
    const k = routeKey(s.target);
    const e = byTarget.get(k) ?? { t: s.target, sum: 0, n: 0 };
    e.sum += s.accuracy * s.cases;
    e.n += s.cases;
    byTarget.set(k, e);
  }
  // A weak target is no fallback: without one the chat's own model answers.
  const fallback = [...byTarget.values()].filter((e) => e.n > 0 && e.sum / e.n >= min).sort((a, b) => b.sum / b.n - a.sum / a.n)[0]?.t;
  return { routes, ...(fallback ? { fallback } : {}) };
}

/** The target for a message: the tag's route, else the fallback; undefined when the table is empty. */
export function chooseRoute(table: RoutingTable, text: string, opts: { grounded?: boolean } = {}): RouteDecision | undefined {
  const tag = classifyTask(text, opts);
  const hit = table.routes[tag];
  if (hit) return { tag, target: hit, source: "table" };
  return table.fallback ? { tag, target: table.fallback, source: "fallback" } : undefined;
}
