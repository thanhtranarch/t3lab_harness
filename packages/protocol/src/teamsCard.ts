/**
 * Microsoft Teams cards (roadmap T22): an issue report or a run summary as one Adaptive Card,
 * wrapped in the message a Teams "Workflows" webhook accepts. Pure data: nothing here goes over
 * the network (the Core's notify/teams.ts posts it, after the user confirmed).
 *
 * The envelope is the one Microsoft documents for the Workflows trigger "When a Teams webhook
 * request is received" (learn.microsoft.com/connectors/teams, "Microsoft Teams - Webhook", read
 * 2026-12-07): `type` "message", and `attachments` items with `contentType`
 * "application/vnd.microsoft.card.adaptive", `contentUrl` null and the card as `content`.
 * Office 365 connector webhooks were retired in May 2026; only Workflows URLs are used.
 *
 * Limits: Microsoft's page says a message over 28 KB fails, so a card is kept under
 * TEAMS_CARD_MAX_BYTES (24 KB) by dropping issue rows. [ASSUMPTION] Adaptive Card version 1.4
 * renders in Teams channels through Workflows (Microsoft's own samples use 1.0 and 1.2; nothing
 * here needs more than 1.2).
 */
import type { IssueReport, IssueRow, IssueRowStatus } from "./issueReport.js";
import type { RunSummary } from "./runSummary.js";

export const ADAPTIVE_CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";
export const ADAPTIVE_CARD_VERSION = "1.4";
/** Our ceiling for the whole message as UTF-8 JSON; Teams refuses messages over 28 KB. */
export const TEAMS_CARD_MAX_BYTES = 24 * 1024;
/** Element ids listed per issue row at most; the rest are counted ("+12"). */
export const TEAMS_CARD_MAX_IDS = 20;
const TITLE_MAX = 200;
const TEXT_MAX = 300;

export type TeamsCardLanguage = "en" | "vi";

/** One element of an Adaptive Card body (only the kinds the builders use). */
export type AdaptiveElement =
  | { type: "TextBlock"; text: string; wrap?: boolean; weight?: "Bolder"; size?: "Medium" | "Small"; isSubtle?: boolean; spacing?: "None" | "Small" | "Medium"; color?: "Attention" | "Good" }
  | { type: "FactSet"; facts: { title: string; value: string }[]; spacing?: "None" | "Small" | "Medium" }
  | { type: "Container"; items: AdaptiveElement[]; separator?: boolean; spacing?: "None" | "Small" | "Medium" };

export interface AdaptiveCard {
  type: "AdaptiveCard";
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json";
  version: string;
  body: AdaptiveElement[];
  /** Teams: use the channel's full width. */
  msteams?: { width: "Full" };
}

/** The message posted to a Workflows webhook URL. */
export interface TeamsMessage {
  type: "message";
  attachments: { contentType: typeof ADAPTIVE_CARD_CONTENT_TYPE; contentUrl: null; content: AdaptiveCard }[];
}

const TEXT = {
  en: {
    issues: (n: number) => `${n} ${n === 1 ? "issue" : "issues"}`,
    byStatus: "By status",
    byDiscipline: "By discipline",
    noDiscipline: "(none)",
    status: { Open: "Open", Closed: "Closed", Info: "Info" } satisfies Record<IssueRowStatus, string>,
    owner: "Owner",
    due: "Due",
    elements: "Elements",
    more: (n: number) => `and ${n} more`,
    none: "No issues.",
    run: (chat: string) => `Run summary: ${chat}`,
    agent: "Agent",
    runStatus: "Status",
    runStatuses: { running: "Running", finished: "Finished", failed: "Failed", cancelled: "Stopped" } satisfies Record<RunSummary["status"], string>,
    time: "Time",
    tools: "Tool calls",
    toolsValue: (calls: number, failed: number) => (failed ? `${calls} (${failed} failed)` : String(calls)),
    approvals: "Approvals",
    approvalsValue: (a: RunSummary["approvals"]) => `${a.asked} asked, ${a.allowed} allowed, ${a.denied} denied`,
    changes: "Changes",
    changesValue: (applied: number, pending: number) => `${applied} applied, ${pending} pending`,
    warnings: "Revit warnings",
    checks: "Checks",
    checksValue: (failed: number, all: number) => `${failed} of ${all} failed`,
    delegations: "Delegated",
  },
  vi: {
    issues: (n: number) => `${n} vấn đề`,
    byStatus: "Theo trạng thái",
    byDiscipline: "Theo bộ môn",
    noDiscipline: "(chưa có)",
    status: { Open: "Đang mở", Closed: "Đã đóng", Info: "Thông tin" } satisfies Record<IssueRowStatus, string>,
    owner: "Người phụ trách",
    due: "Hạn",
    elements: "Phần tử",
    more: (n: number) => `và ${n} mục khác`,
    none: "Không có vấn đề.",
    run: (chat: string) => `Tóm tắt lượt chạy: ${chat}`,
    agent: "Tác tử",
    runStatus: "Trạng thái",
    runStatuses: { running: "Đang chạy", finished: "Đã xong", failed: "Lỗi", cancelled: "Đã dừng" } satisfies Record<RunSummary["status"], string>,
    time: "Thời gian",
    tools: "Lần gọi công cụ",
    toolsValue: (calls: number, failed: number) => (failed ? `${calls} (${failed} lỗi)` : String(calls)),
    approvals: "Phê duyệt",
    approvalsValue: (a: RunSummary["approvals"]) => `${a.asked} lần hỏi, ${a.allowed} cho phép, ${a.denied} từ chối`,
    changes: "Thay đổi",
    changesValue: (applied: number, pending: number) => `${applied} đã áp dụng, ${pending} đang chờ`,
    warnings: "Cảnh báo Revit",
    checks: "Kiểm tra",
    checksValue: (failed: number, all: number) => `${failed}/${all} không đạt`,
    delegations: "Đã giao việc",
  },
} as const;

/** A Windows path (C:\…, C:/…), a UNC path (\\server\…) or an absolute POSIX path of two or more parts. */
const ABS_PATH = /(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\)[^\s"'<>|*?]*|(?<![\w.:/])\/(?:[^\s/"'<>|]+\/)+[^\s/"'<>|]*/g;
const baseName = (p: string): string => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";

/**
 * Text that is safe to leave the PC: absolute paths become their last part (file name), control
 * characters are dropped, and the length is capped.
 */
export function cardText(s: string | undefined, max = TEXT_MAX): string {
  if (!s) return "";
  // eslint-disable-next-line no-control-regex
  const flat = s.replace(ABS_PATH, (m) => baseName(m)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** The message's size as Teams receives it (UTF-8 JSON). */
export const teamsMessageBytes = (m: TeamsMessage): number => utf8Bytes(JSON.stringify(m));

const wrapCard = (body: AdaptiveElement[]): TeamsMessage => ({
  type: "message",
  attachments: [{
    contentType: ADAPTIVE_CARD_CONTENT_TYPE,
    contentUrl: null,
    content: { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: ADAPTIVE_CARD_VERSION, msteams: { width: "Full" }, body },
  }],
});

/** Revit ElementIds and IFC GUIDs of a row, at most TEAMS_CARD_MAX_IDS, then "+N". */
function rowIds(r: IssueRow): string {
  const ids = [r.elementId !== undefined ? String(r.elementId) : r.ifcGuid, ...(r.more ?? []).map((m) => (m.elementId !== undefined ? String(m.elementId) : m.ifcGuid))].filter((x): x is string => !!x);
  if (!ids.length) return "";
  const shown = ids.slice(0, TEAMS_CARD_MAX_IDS).join(", ");
  return ids.length > TEAMS_CARD_MAX_IDS ? `${shown} +${ids.length - TEAMS_CARD_MAX_IDS}` : shown;
}

const countBy = <T>(xs: readonly T[], key: (x: T) => string): [string, number][] => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m];
};

export interface IssueCardOptions {
  /** The card's heading (e.g. "Project issues"); the report's title when left out. */
  title?: string;
  /** Issues listed at most; the rest are counted ("and 20 more"). Default 10. */
  maxRows?: number;
  /** The project's name, shown under the title. */
  projectName?: string;
  /** A discipline profile id as people read it ("arc" → "ARC Architecture"); the id when left out. */
  disciplineLabel?: (id: string) => string;
  lang?: TeamsCardLanguage;
  /** Message size ceiling (tests); default TEAMS_CARD_MAX_BYTES. */
  maxBytes?: number;
}

/**
 * An issue report as a Teams card: the title, the counts by status and by discipline, the first
 * `maxRows` issues (title, owner, due day, element ids) and "and N more". Rows are dropped from the
 * end until the message fits in `maxBytes`.
 */
export function issueReportCard(report: IssueReport, opts: IssueCardOptions = {}): TeamsMessage {
  const L = TEXT[opts.lang ?? "en"];
  const maxBytes = opts.maxBytes ?? TEAMS_CARD_MAX_BYTES;
  const rows = report.issues;
  const head: AdaptiveElement[] = [
    { type: "TextBlock", text: cardText(opts.title ?? report.title, TITLE_MAX), weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: [cardText(opts.projectName, 120), L.issues(rows.length), report.createdAt.slice(0, 10)].filter(Boolean).join(" · "), isSubtle: true, spacing: "None", wrap: true },
  ];
  if (rows.length) {
    head.push({ type: "TextBlock", text: L.byStatus, weight: "Bolder", size: "Small", spacing: "Medium" });
    head.push({ type: "FactSet", spacing: "None", facts: countBy(rows, (r) => r.status).map(([k, n]) => ({ title: L.status[k as IssueRowStatus] ?? cardText(k, 40), value: String(n) })) });
    const disc = countBy(rows, (r) => r.discipline ?? "");
    if (disc.some(([k]) => k)) {
      head.push({ type: "TextBlock", text: L.byDiscipline, weight: "Bolder", size: "Small", spacing: "Medium" });
      head.push({ type: "FactSet", spacing: "None", facts: disc.slice(0, 30).map(([k, n]) => ({ title: k ? cardText(opts.disciplineLabel?.(k) ?? k, 60) : L.noDiscipline, value: String(n) })) });
    }
  } else {
    head.push({ type: "TextBlock", text: L.none, isSubtle: true, wrap: true });
  }
  const rowEl = (r: IssueRow, n: number): AdaptiveElement => {
    const meta = [
      L.status[r.status],
      r.assignee ? `${L.owner}: ${cardText(r.assignee, 120)}` : "",
      r.dueDate ? `${L.due}: ${r.dueDate}` : "",
      r.discipline ? cardText(opts.disciplineLabel?.(r.discipline) ?? r.discipline, 60) : "",
      rowIds(r) ? `${L.elements}: ${rowIds(r)}` : "",
    ].filter(Boolean).join(" · ");
    return {
      type: "Container", separator: true, spacing: "Small",
      items: [
        { type: "TextBlock", text: `${n}. ${cardText(r.title, TITLE_MAX)}`, wrap: true, weight: "Bolder" },
        { type: "TextBlock", text: meta, wrap: true, isSubtle: true, spacing: "None" },
      ],
    };
  };
  const build = (shown: number): TeamsMessage => {
    const body = [...head, ...rows.slice(0, shown).map((r, i) => rowEl(r, i + 1))];
    if (rows.length > shown) body.push({ type: "TextBlock", text: L.more(rows.length - shown), isSubtle: true, spacing: "Small", wrap: true });
    return wrapCard(body);
  };
  const want = Math.max(0, Math.min(opts.maxRows ?? 10, rows.length));
  const full = build(want);
  if (teamsMessageBytes(full) <= maxBytes) return full;
  // The most rows that fit: size grows with the row count, so search for it.
  let lo = 0;
  let hi = want - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (teamsMessageBytes(build(mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return build(lo);
}

export interface RunCardOptions {
  /** The chat's title, in the card's heading. */
  chatTitle: string;
  lang?: TeamsCardLanguage;
}

const duration = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** A run summary as a Teams card: agent, status, time, tool calls, approvals, changes and checks. */
export function runSummaryCard(summary: RunSummary, opts: RunCardOptions): TeamsMessage {
  const L = TEXT[opts.lang ?? "en"];
  const facts: { title: string; value: string }[] = [
    { title: L.agent, value: cardText(summary.actor.label, 80) },
    { title: L.runStatus, value: L.runStatuses[summary.status] },
    { title: L.time, value: duration(summary.wallMs) },
    { title: L.tools, value: L.toolsValue(summary.tools.calls, summary.tools.failed) },
  ];
  if (summary.approvals.asked) facts.push({ title: L.approvals, value: L.approvalsValue(summary.approvals) });
  if (summary.changes) facts.push({ title: L.changes, value: L.changesValue(summary.changes.applied, summary.changes.pending) });
  const warn = summary.checks.find((c) => c.kind === "revit_warnings");
  if (warn?.kind === "revit_warnings") facts.push({ title: L.warnings, value: `${warn.before} → ${warn.after}` });
  const checks = summary.checks.filter((c) => c.kind === "changeset");
  if (checks.length) facts.push({ title: L.checks, value: L.checksValue(checks.filter((c) => c.kind === "changeset" && c.result.status !== "passed").length, checks.length) });
  if (summary.delegations.length) facts.push({ title: L.delegations, value: summary.delegations.slice(0, 10).map((d) => cardText(d.label, 60)).join(", ") });
  const body: AdaptiveElement[] = [
    { type: "TextBlock", text: L.run(cardText(opts.chatTitle, TITLE_MAX)), weight: "Bolder", size: "Medium", wrap: true },
    { type: "TextBlock", text: summary.startedAt.slice(0, 16).replace("T", " "), isSubtle: true, spacing: "None" },
    { type: "FactSet", facts },
  ];
  if (summary.status === "failed" && summary.endMessage) body.push({ type: "TextBlock", text: cardText(summary.endMessage), wrap: true, color: "Attention" });
  return wrapCard(body);
}

/** The card's text, line by line, as the confirm dialog shows it before the post. */
export function teamsMessageText(m: TeamsMessage): string {
  const lines: string[] = [];
  const walk = (els: readonly AdaptiveElement[]) => {
    for (const e of els) {
      if (e.type === "TextBlock") lines.push(e.text);
      else if (e.type === "FactSet") for (const f of e.facts) lines.push(`${f.title}: ${f.value}`);
      else walk(e.items);
    }
  };
  for (const a of m.attachments) walk(a.content.body);
  return lines.join("\n");
}
