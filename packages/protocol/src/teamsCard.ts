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
import { z } from "zod";
import { ReportSourceSchema, type IssueReport, type IssueRow, type IssueRowStatus } from "./issueReport.js";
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

/** A button that opens a link (the only action the cards use; nothing here approves or changes anything). */
export interface AdaptiveAction {
  type: "Action.OpenUrl";
  title: string;
  url: string;
}

export interface AdaptiveCard {
  type: "AdaptiveCard";
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json";
  version: string;
  body: AdaptiveElement[];
  actions?: AdaptiveAction[];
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

const wrapCard = (body: AdaptiveElement[], actions: AdaptiveAction[] = []): TeamsMessage => ({
  type: "message",
  attachments: [{
    contentType: ADAPTIVE_CARD_CONTENT_TYPE,
    contentUrl: null,
    content: { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: ADAPTIVE_CARD_VERSION, msteams: { width: "Full" }, body, ...(actions.length ? { actions } : {}) },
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
    { type: "TextBlock", text: [cardText(opts.projectName, 120), L.issues(rows.length), report.createdAt.slice(0, 10)].filter(Boolean).join(", "), isSubtle: true, spacing: "None", wrap: true },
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
    ].filter(Boolean).join("; ");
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

/** The short card of the Test button. */
export function teamsTestCard(projectName: string, lang: TeamsCardLanguage = "en"): TeamsMessage {
  const name = cardText(projectName, 120);
  return wrapCard([
    { type: "TextBlock", text: "T3Lab Harness", weight: "Bolder", size: "Medium" },
    { type: "TextBlock", wrap: true, text: lang === "vi" ? `Kênh này đã được kết nối với dự án ${name}. Báo cáo chỉ được gửi khi có người bấm Đăng lên Teams.` : `This channel is connected to the project ${name}. Reports are posted only when someone presses Post to Teams.` },
  ]);
}

/* ── Webhook settings and posts (roadmap T23): the Core's notify.teams.* RPCs ── */

/**
 * Hosts a Workflows webhook URL may be on (https only, port 443).
 * - `.environment.api.powerplatform.com`: where Power Automate moved HTTP and Teams webhook
 *   triggers in 2025 (`https://<env>.<nn>.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/…`).
 *   [ASSUMPTION] Named in Microsoft Q&A answers and the admin center notice about the move, not on
 *   the Teams "Create an Incoming Webhook" page itself.
 * - `.logic.azure.com`: the host in Microsoft's example for the "When a Teams webhook request is
 *   received" trigger (learn.microsoft.com/connectors/teams), and Azure Logic Apps HTTP triggers.
 *   Power Automate stopped serving its old logic.azure.com URLs on 2025-11-30.
 */
export const TEAMS_WEBHOOK_HOST_SUFFIXES = [".environment.api.powerplatform.com", ".logic.azure.com"] as const;
/** Office 365 connector webhooks: retired by Microsoft in May 2026, refused with their own reason. */
export const TEAMS_RETIRED_HOST_SUFFIXES = [".webhook.office.com", "outlook.office.com", "outlook.office365.com"] as const;

/** A post waits at most this long for Teams. */
export const TEAMS_POST_TIMEOUT_MS = 15_000;
/** Microsoft: more than four requests a second are throttled. We send at most one a second per URL. */
export const TEAMS_MIN_INTERVAL_MS = 1_000;
/**
 * At most this many posts per URL in TEAMS_WINDOW_MS. [ASSUMPTION] The Workflows template posts
 * with the Teams connector's "Post card in a chat or channel" (Flow bot) action, which Microsoft
 * limits to 25 calls per connection in 300 seconds; we stay at 20.
 */
export const TEAMS_MAX_POSTS_PER_WINDOW = 20;
export const TEAMS_WINDOW_MS = 300_000;

/** Prefix of the keychain name of a project's webhook URL. */
export const TEAMS_WEBHOOK_KEY_PREFIX = "T3_TEAMS_HOOK_";
/** The keychain name of a project's webhook URL: `proj_01J…` → `T3_TEAMS_HOOK_01J…`. */
export const teamsWebhookKeyRef = (projectId: string): string =>
  `${TEAMS_WEBHOOK_KEY_PREFIX}${projectId.replace(/^proj_/, "").toUpperCase().replace(/[^A-Z0-9]/g, "_").slice(0, 64)}`;

/** Why a post or a URL was refused; the UI shows a text for each. */
export type TeamsRefusal =
  | "policy" // the IT policy's teamsPosts is "off"
  | "no_url" // no webhook URL is set for the project
  | "bad_url" // not a URL
  | "not_https"
  | "host_not_allowed" // not a Workflows host
  | "retired_connector" // an Office 365 connector URL (retired May 2026)
  | "too_large" // the message is over the size limit even with no rows
  | "rate_limited" // our own limit, or Teams answered 429
  | "timeout"
  | "network"
  | "http_error"; // Teams answered with another error status

export type TeamsUrlCheck = { ok: true; host: string } | { ok: false; reason: Extract<TeamsRefusal, "bad_url" | "not_https" | "host_not_allowed" | "retired_connector"> };

const hostIs = (host: string, suffix: string) => (suffix.startsWith(".") ? host.endsWith(suffix) && host.length > suffix.length : host === suffix || host.endsWith(`.${suffix}`));

/** Checks a pasted webhook URL: https, port 443, no user name, on a Workflows host. */
export function checkTeamsWebhookUrl(raw: string): TeamsUrlCheck {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "bad_url" };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "not_https" };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (TEAMS_RETIRED_HOST_SUFFIXES.some((s) => hostIs(host, s))) return { ok: false, reason: "retired_connector" };
  if (u.username || u.password || (u.port && u.port !== "443") || !TEAMS_WEBHOOK_HOST_SUFFIXES.some((s) => hostIs(host, s))) return { ok: false, reason: "host_not_allowed" };
  return { ok: true, host };
}

/** What a post is about: an issue report source (report.export) or one run. */
export const TeamsPostSourceSchema = z.union([ReportSourceSchema, z.object({ kind: z.literal("run"), runId: z.string().min(1).max(100) })]);
export type TeamsPostSource = z.infer<typeof TeamsPostSourceSchema>;

const projectIdSchema = z.string().min(1).max(100);
const maxRowsSchema = z.number().int().min(1).max(50).optional();
/** The card's language; the UI sends its own, else the Core uses the UI language setting. */
const langSchema = z.enum(["en", "vi"]).optional();

/** The notify.teams.* RPCs. All are the person at the desktop's (USER_ONLY); no device or CLI may call them. */
export const NotifyRequestSchemas = {
  /** Which projects have a webhook URL (the host only, never the URL), and where URLs are kept. */
  "notify.teams.status": z.object({}),
  /** Sets a project's webhook URL (checked first), or clears it with null. The desktop app also keeps it in the keychain. */
  "notify.teams.set": z.object({ projectId: projectIdSchema, url: z.string().max(4000).nullable() }),
  /** The card that would be posted, as text and its size. Sends nothing. */
  "notify.teams.preview": z.object({ projectId: projectIdSchema, source: TeamsPostSourceSchema, maxRows: maxRowsSchema, lang: langSchema }),
  /** Posts a short test card. Needs confirm: true from the user's click. */
  /** The project's own switches for posts without a click (approval cards). Needs a webhook URL. */
  "notify.teams.options": z.object({ projectId: projectIdSchema, approvalCards: z.boolean() }),
  "notify.teams.test": z.object({ projectId: projectIdSchema, lang: langSchema, confirm: z.literal(true) }),
  /** Posts the card of a report or run. Needs confirm: true from the user's click in the confirm dialog. */
  "notify.teams.post": z.object({ projectId: projectIdSchema, source: TeamsPostSourceSchema, maxRows: maxRowsSchema, lang: langSchema, confirm: z.literal(true) }),
};

export interface TeamsWebhookEntry {
  projectId: string;
  /** The URL's host, for "set" in the UI and Settings → Network calls. */
  host: string;
  setAt: string;
  /** Post an "approval waiting" card to the channel when an approval of this project waits (TM04). Off when left out. */
  approvalCards?: boolean;
}

export interface TeamsStatus {
  webhooks: TeamsWebhookEntry[];
  /** "keychain": the desktop app keeps URLs in the OS keychain; "memory": until the Core stops. */
  persistence: "keychain" | "memory";
  /** The IT policy allows posts. */
  allowed: boolean;
  hosts: readonly string[];
}

export type TeamsResult = { ok: true; host: string; status: number; bytes: number } | { ok: false; reason: TeamsRefusal; status?: number; retryAfterMs?: number };

export interface NotifyResults {
  "notify.teams.status": TeamsStatus;
  "notify.teams.set": { ok: true; entry: TeamsWebhookEntry | null; keyRef: string } | { ok: false; reason: TeamsRefusal };
  "notify.teams.preview": { text: string; bytes: number; rows: number; host?: string };
  "notify.teams.options": { ok: true; entry: TeamsWebhookEntry } | { ok: false; reason: TeamsRefusal };
  "notify.teams.test": TeamsResult;
  "notify.teams.post": TeamsResult;
}

/* ── Cards sent without a click (roadmap TM03, TM04): a scheduled run's result, an approval waiting ── */

/** The app's own link scheme; the Shell hands such a link to the UI (see apps/desktop/src/core/promptLink.ts for `new`). */
export const APP_LINK_SCHEME = "t3lab:";

/** `t3lab://approvals?conversation=…&request=…`: opens the chat where the approval waits. It approves nothing. */
export function approvalDeepLink(conversationId: string, requestId: string): string {
  return `${APP_LINK_SCHEME}//approvals?conversation=${encodeURIComponent(conversationId)}&request=${encodeURIComponent(requestId)}`;
}

/** `t3lab://schedules?schedule=…`: opens the schedule's page. */
export function scheduleDeepLink(scheduleId: string): string {
  return `${APP_LINK_SCHEME}//schedules?schedule=${encodeURIComponent(scheduleId)}`;
}

const AUTO = {
  en: {
    scheduleRun: (title: string) => `Scheduled check: ${title}`,
    states: { done: "Finished", failed: "Failed", cancelled: "Stopped", skipped: "Skipped", running: "Running" } as Record<string, string>,
    checksNone: "No checks run",
    questions: "Questions for you",
    tokens: "Tokens",
    open: "Open in Harness",
    approval: "Approval waiting",
    approvalText: (tool: string) => `An agent wants to run ${tool} and waits for an answer in Harness.`,
    tool: "Tool",
    risk: "Risk",
    chat: "Chat",
    pair: "Open on the phone",
    note: "Approve or deny in Harness only; this card cannot approve.",
  },
  vi: {
    scheduleRun: (title: string) => `Kiểm tra theo lịch: ${title}`,
    states: { done: "Đã xong", failed: "Lỗi", cancelled: "Đã dừng", skipped: "Bỏ qua", running: "Đang chạy" } as Record<string, string>,
    checksNone: "Không chạy kiểm tra",
    questions: "Câu hỏi cho bạn",
    tokens: "Token",
    open: "Mở trong Harness",
    approval: "Có phê duyệt đang chờ",
    approvalText: (tool: string) => `Một tác tử muốn chạy ${tool} và đang chờ câu trả lời trong Harness.`,
    tool: "Công cụ",
    risk: "Mức rủi ro",
    chat: "Cuộc trò chuyện",
    pair: "Mở trên điện thoại",
    note: "Chỉ phê duyệt hoặc từ chối trong Harness; thẻ này không phê duyệt được.",
  },
} as const;

export interface ScheduleRunCardInput {
  title: string;
  state: string;
  projectName?: string;
  /** When the run ended (ISO). */
  endedAt?: string;
  checks?: { passed: number; failed: number; errors: number };
  questions: number;
  tokens?: number;
  deepLink?: string;
  lang?: TeamsCardLanguage;
}

/** The result of a scheduled run as a card: state, check counts, open questions, a link to open the app. */
export function scheduleRunCard(i: ScheduleRunCardInput): TeamsMessage {
  const L = AUTO[i.lang ?? "en"];
  const facts: { title: string; value: string }[] = [{ title: i.lang === "vi" ? "Trạng thái" : "Status", value: L.states[i.state] ?? cardText(i.state, 40) }];
  facts.push({
    title: i.lang === "vi" ? "Kiểm tra" : "Checks",
    value: i.checks ? (i.lang === "vi" ? `${i.checks.passed} đạt, ${i.checks.failed} không đạt, ${i.checks.errors} lỗi` : `${i.checks.passed} passed, ${i.checks.failed} failed, ${i.checks.errors} errors`) : L.checksNone,
  });
  if (i.questions) facts.push({ title: L.questions, value: String(i.questions) });
  if (i.tokens) facts.push({ title: L.tokens, value: String(i.tokens) });
  const body: AdaptiveElement[] = [
    { type: "TextBlock", text: L.scheduleRun(cardText(i.title, TITLE_MAX)), weight: "Bolder", size: "Medium", wrap: true, ...(i.state === "failed" ? { color: "Attention" as const } : {}) },
    { type: "TextBlock", text: [cardText(i.projectName, 120), (i.endedAt ?? "").slice(0, 16).replace("T", " ")].filter(Boolean).join(", "), isSubtle: true, spacing: "None", wrap: true },
    { type: "FactSet", facts },
  ];
  return wrapCard(body, i.deepLink ? [{ type: "Action.OpenUrl", title: L.open, url: i.deepLink }] : []);
}

export interface ApprovalCardInput {
  /** The tool's name as people read it; arguments are never shown (they may hold paths and text). */
  toolName: string;
  server?: string;
  risk?: string;
  chatTitle?: string;
  projectName?: string;
  /** From approvalDeepLink. */
  deepLink: string;
  /** The phone link: the paired web app's address (never with a pairing code). */
  pairUrl?: string;
  lang?: TeamsCardLanguage;
}

/** "An approval is waiting": what asks, where to answer. Two links, no approve or deny button (QP4: approvals stay in Harness). */
export function approvalWaitingCard(i: ApprovalCardInput): TeamsMessage {
  const L = AUTO[i.lang ?? "en"];
  const tool = cardText(i.toolName, 120);
  const facts = [
    { title: L.tool, value: cardText(i.server ? `${i.server} / ${i.toolName}` : i.toolName, 160) },
    ...(i.risk ? [{ title: L.risk, value: cardText(i.risk, 40) }] : []),
    ...(i.chatTitle ? [{ title: L.chat, value: cardText(i.chatTitle, 120) }] : []),
  ];
  const body: AdaptiveElement[] = [
    { type: "TextBlock", text: L.approval, weight: "Bolder", size: "Medium", wrap: true, color: "Attention" },
    ...(i.projectName ? [{ type: "TextBlock" as const, text: cardText(i.projectName, 120), isSubtle: true, spacing: "None" as const, wrap: true }] : []),
    { type: "TextBlock", text: L.approvalText(tool), wrap: true },
    { type: "FactSet", facts },
    { type: "TextBlock", text: L.note, isSubtle: true, wrap: true, size: "Small" },
  ];
  const actions: AdaptiveAction[] = [{ type: "Action.OpenUrl", title: L.open, url: i.deepLink }];
  if (i.pairUrl) actions.push({ type: "Action.OpenUrl", title: L.pair, url: i.pairUrl });
  return wrapCard(body, actions);
}
