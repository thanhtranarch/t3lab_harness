/**
 * The BIM project assistant over the wire (roadmap/ab-bim-assistant.md AB.5–AB.7, cards BA05–BA07):
 * the `assistant.*` RPCs and the `assistant` push.
 *
 * The logic (zones, hints, signals, cards, rank) lives in the pure package `@t3lab/assistant-core`.
 * The types below are the JSON shape of its `Signal`, `TaskCard` and `UpdateCard`, written out here
 * so the protocol stays free of other workspace packages; the Core's tests check that both sides
 * still agree (apps/core/test/assistantContract.test.ts).
 *
 * Like planner.ts, this file must not import api.ts at run time (api.ts spreads the schemas).
 */
import { z } from "zod";

/** Who made a guess: a rule, the local helper model, a cloud model (with consent), or the user. */
export type AssistantGuessBy = "rule" | "local" | "cloud" | "user";

/** A guessed zone id, discipline id or package id, with how sure and why ("matched alias 'tầng 12'"). */
export interface AssistantGuess {
  value: string;
  confidence: number;
  by: AssistantGuessBy;
  reason: string;
}

export const ASSISTANT_CARD_STATES = ["proposed", "accepted", "in_progress", "done", "dismissed"] as const;
export type AssistantCardState = (typeof ASSISTANT_CARD_STATES)[number];
export const ASSISTANT_DISMISS_REASONS = ["not_mine", "wrong_zone", "duplicate", "not_a_task"] as const;
export type AssistantDismissReason = (typeof ASSISTANT_DISMISS_REASONS)[number];
export const ASSISTANT_CARD_ACTIONS = ["accept", "start", "done", "dismiss", "reopen"] as const;
export type AssistantCardAction = (typeof ASSISTANT_CARD_ACTIONS)[number];
export const ASSISTANT_SIGNAL_KINDS = ["request", "decision", "change", "deadline", "question", "fyi"] as const;
export type AssistantSignalKind = (typeof ASSISTANT_SIGNAL_KINDS)[number];

/** `outlook`, `teams-channel`, `folder`, `issue`, `check`, `changeset`, `manual` … or `mcp:<server id>`. */
export type AssistantSignalSource = string;

export interface AssistantSignal {
  id: string;
  projectId: string | null;
  source: AssistantSignalSource;
  externalId: string;
  threadId?: string;
  time: string;
  author?: string;
  title: string;
  /** At most 500 characters; untrusted text from the source, shown as data only. */
  excerpt: string;
  link?: string;
  kind: AssistantSignalKind;
  zoneGuess: AssistantGuess[];
  disciplineGuess: AssistantGuess[];
  packageGuess?: AssistantGuess;
  refs?: { issueId?: string; elementIds?: string[]; filePath?: string };
}

export interface AssistantSummaryLine {
  text: string;
  signalIds: string[];
}

export interface AssistantStep {
  id: string;
  text: string;
  done?: boolean;
  link?: { kind: "skill" | "recipe" | "check" | "file"; id: string };
}

export interface AssistantTimelineLine {
  signalId: string;
  source: AssistantSignalSource;
  kind: AssistantSignalKind;
  author?: string;
  time: string;
  text: string;
}

export interface AssistantResource {
  label: string;
  link: string;
  signalId?: string;
}

export interface AssistantStateChange {
  at: string;
  action: AssistantCardAction;
  from: AssistantCardState;
  to: AssistantCardState;
  reason?: AssistantDismissReason;
  /** Made because of what a source reported (closed there, or new work arrived), not by the person (TK15). */
  by?: "source";
}

/** One "Why here" reason as a code with its values. Dates are `YYYY-MM-DD`; `from` is where the due date came from. */
export type AssistantRankReason =
  | { code: "overdue"; days: number; from?: string }
  | { code: "dueToday"; from?: string }
  | { code: "dueTomorrow" | "dueWeekday" | "dueDate"; date: string; from?: string }
  | { code: "milestone"; name: string; days: number }
  | { code: "blocks"; label: string }
  | { code: "blocksIssue"; title: string; critical: boolean }
  | { code: "dependency"; first: string; order: string[] }
  | { code: "critical" }
  | { code: "outsideZones" }
  | { code: "inZones"; where?: string }
  | { code: "decision"; hours: number; author?: string }
  | { code: "evidence"; label: string }
  | { code: "followUp"; name: string };

interface AssistantCardBase {
  id: string;
  projectId: string | null;
  title: string;
  summary: AssistantSummaryLine[];
  zone?: AssistantGuess;
  discipline?: AssistantGuess;
  package?: AssistantGuess;
  timeline: AssistantTimelineLine[];
  resources: AssistantResource[];
  signalIds: string[];
  /** Instruction-like phrases a source carried (BA15): the card says they are data only. */
  warnings?: string[];
  pinned?: boolean;
  manualOrder?: number;
  rank?: number;
  /** "Why here", the weightiest reason first. */
  rankWhy?: string[];
  /** `rankWhy` as codes, in the same order, so the UI says them in the user's language (BA46). */
  rankCodes?: AssistantRankReason[];
  createdAt: string;
  updatedAt: string;
}

/** Who does a task (BA33, BA37, BA38): a note; nothing is sent by itself. */
export interface AssistantAssignee {
  name: string;
  at: string;
  followUp?: string;
  by?: string;
  ack?: "sent" | "accepted" | "declined";
  reason?: string;
  nudgedAt?: string;
}

export interface AssistantTaskCard extends AssistantCardBase {
  kind: "task";
  state: AssistantCardState;
  dismissReason?: AssistantDismissReason;
  owner?: string;
  suggestedFor?: string;
  /** Hidden from Today until then (ISO, BA33). */
  snoozedUntil?: string;
  /** Who does it: a note set by the user, it sends nothing (BA33). `followUp` is a `YYYY-MM-DD` reminder. */
  assignee?: AssistantAssignee;
  due?: { date: string; from: string; signalId?: string };
  /** The person set the title or the due date (also: removed the date): a new scan keeps it (TK12). */
  titleBy?: "user";
  dueBy?: "user";
  steps: AssistantStep[];
  blocks?: { kind: "card" | "meeting" | "issue"; label: string; priority?: "low" | "normal" | "high" | "critical" }[];
  critical?: boolean;
  evidence?: { label: string; failing: boolean }[];
  links: { issueId?: string; conversationId?: string; changeSetId?: string };
  history: AssistantStateChange[];
}

export interface AssistantUpdateCard extends AssistantCardBase {
  kind: "update";
  read: boolean;
}

export type AssistantCard = AssistantTaskCard | AssistantUpdateCard;

/** One zone of the project's zone tree, in tree order (depth first), for Today's sidebar. */
export interface AssistantZone {
  id: string;
  name: string;
  /** 1 for a top zone. */
  depth: number;
  parentId?: string;
}

/** What `assistant.scan` did. */
export interface AssistantScanResult {
  /** Projects whose folder and local sources were read. */
  projects: number;
  /** New signals stored (a source item already seen is not counted). */
  signals: number;
  /** Cards made or changed. */
  cards: number;
  /** Projects whose folder was read for the first time: their files were recorded, no signal made. */
  baselines: number;
}

/**
 * The `assistant` push (UI token only, after assistant.cards): which cards of a project changed.
 * Ids and counts only, never source text; the UI reads the cards again.
 */
export interface AssistantChange {
  projectId: string | null;
  cardIds: string[];
  reason: "signals" | "state" | "correct" | "order";
}

/**
 * The Outlook source of one project (card BA13): which mail folders are read, an optional filter, and
 * whether the calendar's next 14 days are read. Off until the user turns it on; read-only (Graph
 * delegated reads, Mail.Read and Calendars.Read); nothing is ever written back to Outlook.
 */
export interface OutlookSettings {
  enabled: boolean;
  folders: { id: string; name: string }[];
  /** Only mail from these sender domains ("contoso.com"); empty: every sender. */
  senderDomains: string[];
  /** Only mail whose subject holds this tag ("[HOSP-A]"); empty: every subject. */
  subjectTag?: string;
  calendar: boolean;
  /**
   * Teams channels whose messages and replies are read (BA14; delegated ChannelMessage.Read.All,
   * which needs an admin's consent). A channel not on this list is never read.
   */
  channels?: { teamId: string; channelId: string; name: string }[];
  /** Chats the user pinned to this project (BA21, Chat.Read); off unless the user adds one (QBA5). */
  chats?: { id: string; name: string }[];
  /** To Do lists and Planner plans whose open tasks become cards (BA25, Tasks.Read). Read only. */
  taskLists?: { kind: "todo" | "planner"; id: string; name: string }[];
}

export const DEFAULT_OUTLOOK_SETTINGS: OutlookSettings = { enabled: false, folders: [], senderDomains: [], calendar: false, channels: [], chats: [], taskLists: [] };

/** A channel of a team the signed-in account belongs to (GET /me/joinedTeams, /teams/{id}/channels). */
export interface TeamsChannelInfo {
  teamId: string;
  channelId: string;
  team: string;
  channel: string;
  /** standard, private or shared. */
  membership?: string;
}

/** A chat of the signed-in account (GET /me/chats): its topic, or the other people's names. */
export interface TeamsChatInfo {
  id: string;
  name: string;
  /** oneOnOne, group or meeting. */
  type?: string;
}

/** A To Do list of the signed-in account or a Planner plan it is in (BA25). */
export interface TaskListInfo {
  kind: "todo" | "planner";
  id: string;
  name: string;
}

/**
 * A Teams channel or chat is read at most once a day: Microsoft allows polling a Teams resource only
 * once a day (roadmap AB.4.3); faster needs change notifications through a public relay.
 */
export const TEAMS_POLL_MS = 24 * 3_600_000;

/** A mail folder of the signed-in account (GET /me/mailFolders). */
export interface OutlookFolder {
  id: string;
  name: string;
  total?: number;
}

export interface OutlookState {
  settings: OutlookSettings;
  /** Signed in to Microsoft 365 on this PC. */
  signedIn: boolean;
  /** The scopes the settings need that Microsoft has not granted yet (sign in again to add them). */
  missingScopes: string[];
  lastSync?: string;
  lastError?: string;
}

/** The zones block of the project file as JSON (assistant-core `ZonesBlock`; AB.3). */
export interface AssistantZoneNode {
  id: string;
  name: string;
  level?: string;
  aliases?: string[];
  scopeBox?: string;
  children?: AssistantZoneNode[];
}

export interface AssistantZonesBlock {
  tree: AssistantZoneNode[];
  disciplines: string[];
  packages: { id: string; name: string; aliases?: string[] }[];
  milestones: { id: string; name: string; date: string; zones: string[] }[];
}

/** "Propose zones" (BA10): a tree for the user to edit, with why each part is proposed. Nothing is saved. */
export interface AssistantZoneProposal {
  zones: AssistantZonesBlock;
  notes: { id: string; reason: string }[];
  added: string[];
  addedDisciplines: string[];
  read: { revit: boolean; folder: boolean; tools: string[] };
  revitNote?: string;
}

/** The zone map (BA11): levels × disciplines, open cards plus open issues per cell. */
export interface AssistantZoneMap {
  rows: { zoneId: string; label: string; group?: string }[];
  columns: string[];
  cells: { zoneId: string; discipline: string; cards: number; issues: number; total: number; dueSoon: boolean; level: 0 | 1 | 2 }[][];
  total: number;
}

/**
 * The assistant's settings on this PC (AB.9, AB.11 BA15): the user's own switch (the IT policy's
 * `assistant: "off"` wins), how long mail and chat excerpts are kept (QBA8 default 90 days), and
 * whether source text may go to a cloud model (off by default): a helper slot on a cloud provider
 * sorts unsorted cards only when this is on and the policy's `assistantCloud` allows it (BA16).
 */
export interface AssistantSettings {
  enabled: boolean;
  retentionDays: number;
  cloud: boolean;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = { enabled: true, retentionDays: 90, cloud: false };

/** What the assistant reads for a project, per source family, and what it holds from each. */
export interface AssistantSourceRow {
  /** `folder`, `issue`, `check`, `changeset`, `outlook`, `teams`, `zalo`, `whatsapp`, `manual`, `mcp` … */
  family: string;
  signals: number;
  lastRead?: string;
  /** Allowed by the IT policy (`assistantSources`). */
  allowed: boolean;
  /** Allowed, but switched off (`assistant.source.<family>`): not read; what was read is kept. */
  off?: boolean;
}

/** A card that waits for a click, for the Inbox (BA15): a decision or question on a proposed task. */
export interface AssistantInboxItem {
  card: AssistantTaskCard;
  projectId: string | null;
  /** Why it waits: "decision", "question", "assigned". */
  why: "decision" | "question" | "assigned";
}

const ProjectIdSchema = z.string().min(1).max(100);
const ZoneNodeSchema: z.ZodType<AssistantZoneNode> = z.lazy(() =>
  z.object({
    id: z.string().max(64),
    name: z.string().max(100),
    level: z.string().max(40).optional(),
    aliases: z.array(z.string().max(60)).max(20).optional(),
    scopeBox: z.string().max(100).optional(),
    children: z.array(ZoneNodeSchema).max(1000).optional(),
  }),
);
const ZonesBlockSchema = z.object({
  tree: z.array(ZoneNodeSchema).max(1000),
  disciplines: z.array(z.string().max(24)).max(50),
  packages: z.array(z.object({ id: z.string().max(64), name: z.string().max(100), aliases: z.array(z.string().max(60)).max(20).optional() })).max(100),
  milestones: z.array(z.object({ id: z.string().max(64), name: z.string().max(100), date: z.string().max(10), zones: z.array(z.string().max(64)).max(1000) })).max(200),
});
const OutlookSettingsSchema = z.object({
  enabled: z.boolean(),
  folders: z.array(z.object({ id: z.string().min(1).max(500), name: z.string().max(200) })).max(20),
  senderDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "a domain such as contoso.com")).max(50),
  subjectTag: z.string().trim().max(100).optional(),
  calendar: z.boolean(),
  channels: z.array(z.object({ teamId: z.string().min(1).max(200), channelId: z.string().min(1).max(300), name: z.string().max(300) })).max(20).default([]),
  chats: z.array(z.object({ id: z.string().min(1).max(300), name: z.string().max(300) })).max(20).default([]),
  taskLists: z.array(z.object({ kind: z.enum(["todo", "planner"]), id: z.string().min(1).max(300), name: z.string().max(300) })).max(20).default([]),
});
const CardIdSchema = z.string().min(1).max(100);
export const ASSISTANT_SNOOZE_PRESETS = ["later_today", "tomorrow", "next_week"] as const;
export type AssistantSnoozePreset = (typeof ASSISTANT_SNOOZE_PRESETS)[number];
/** Where quick-add text came from: typed or dictated here, or shared / pasted from Zalo or WhatsApp (official routes only, AB.4.1). */
export const ASSISTANT_ADD_SOURCES = ["manual", "zalo-shared", "whatsapp-shared"] as const;
export type AssistantAddSource = (typeof ASSISTANT_ADD_SOURCES)[number];

/** The brief's settings (BA17, BA44): its time and days, quiet hours, the digest day, phone push (off by default). */
export interface AssistantBriefSettings {
  time: string;
  days: number[];
  quietStart: string;
  quietEnd: string;
  digestDay: number;
  push: boolean;
}
export interface AssistantBrief {
  date: string;
  counts: { needsYou: number; dueToday: number; overdue: number; decisions: number; followUps: number; snoozed: number };
  top: { id: string; projectId: string | null; title: string; why: string }[];
}
export interface AssistantDigestRow {
  zoneId: string | null;
  label: string;
  open: number;
  overdue: number;
  done: number;
  added: number;
}
/** One person's lane in the team view (BA37): workload only, never a score. */
export interface AssistantTeamLane {
  person: string;
  open: number;
  inProgress: number;
  needsReply: number;
  overdue: number;
  next?: { id: string; title: string; due: string };
  cardIds: string[];
}
/** A task I gave that waits on someone (BA37), with a nudge draft the user may copy. */
export interface AssistantWaitingItem {
  cardId: string;
  title: string;
  person: string;
  why: "not_accepted" | "declined" | "overdue" | "follow_up";
  reason?: string;
  due?: string;
  nudgedAt?: string;
  draft: string;
}
/** "@name task by date" read into a task preview (BA38). Nothing is created until Assign. */
export interface AssistantAssignPreview {
  assignee: string;
  known: boolean;
  title: string;
  due?: string;
  zone?: string;
  zoneLabel?: string;
  discipline?: string;
  package?: string;
  refs: string[];
  /** The message for Teams, mail or Zalo, for the user to send (a draft). */
  draft: string;
}
export interface AssistantPlanItem {
  id: string;
  title: string;
  why: string;
}
/** Monday plan (BA41): numbers from task events. */
export interface AssistantWeekPlan {
  weekStart: string;
  counts: { open: number; dueThisWeek: number; waitingOn: number; modelChanges: number };
  mustFinish: AssistantPlanItem[];
  waiting: Omit<AssistantWaitingItem, "draft">[];
  days: (AssistantCalendarDay & { load: number })[];
  order: AssistantPlanItem[];
}
/** Friday wrap (BA41): every report sentence cites tasks [n]. */
export interface AssistantWeekWrap {
  weekStart: string;
  counts: { planned: number; doneOfPlanned: number; done: number; moved: number; newTasks: number; newRfis: number };
  doneByDay: { date: string; count: number }[];
  doneByPerson: { person: string; count: number }[];
  moves: (AssistantPlanItem & { reason: "snoozed" | "declined" | "waiting_reply" | "blocked" | "no_reason" })[];
  newBySource: { source: string; count: number }[];
  report: { sentences: { text: string; cites: number[] }[]; sources: { n: number; id: string; title: string }[] };
}
export interface AssistantWeekSettings {
  plan: { day: number; time: string; on: boolean };
  wrap: { day: number; time: string; on: boolean };
}
/** A register in Excel or CSV and its column map (BA25). */
export interface AssistantRegisterMap {
  file: string;
  sheet?: string;
  columns: { id?: string; title?: string; due?: string; critical?: string; zone?: string; owner?: string; status?: string };
}
/** The task sources of a project (BA22, BA24, BA25). */
export interface AssistantTaskSources {
  mcp: { serverId: string; label: string; family: string | null; listTool: string | null; note?: string; on: boolean }[];
  acc: { projectId: string; folderId: string; hubId?: string; label: string }[];
  accSignedIn: boolean;
  register: AssistantRegisterMap | null;
}
/** One item the context finder found for a task (BA39): a link with why it was picked. */
export interface AssistantContextItem {
  kind: "folder" | "file" | "rfi" | "thread" | "model" | "link";
  ref: string;
  title: string;
  text?: string;
  zone?: string;
  discipline?: string;
  time?: string;
  score: number;
  why: string[];
}
/** What a task still needs and who may know (BA42). */
export interface AssistantWhoToAsk {
  missing: { kind: string; openQuestions: number; needs: { id: string; label: string }[] };
  people: { name: string; external: boolean; score: number; why: string; draft: string }[];
}
/** A reply draft (BA48): every sentence cites the card's signals it rests on. Text to copy; nothing is sent. */
export interface AssistantReplyDraft {
  to?: string;
  sentences: { text: string; signalIds: string[] }[];
  text: string;
}
/** A product mention, its spec clauses and approved vendors' products (BA43). Never a price. */
export interface AssistantSpecMatch {
  mention: { product: string; values: string[] };
  clauses: { section: string; clause: string; title: string; text: string; ref: string }[];
  products: { vendor: string; model: string; datasheet?: string; fits: string[]; check: string[] }[];
  draft: string;
}
/** What a Web Push carries (BA20): counts only, never project text. */
export interface AssistantPushPayload {
  kind: "brief" | "card";
  counts: { needsYou: number; dueToday: number; overdue: number };
  lang: "en" | "vi";
}
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const ASSISTANT_PHONE_ACTIONS = ["accept", "start", "done", "dismiss", "later_today", "tomorrow", "next_week"] as const;

/** One entry of the calendar strip (BA33). */
export interface AssistantCalendarItem {
  kind: "meeting" | "milestone" | "due";
  title: string;
  start?: string;
  link?: string;
  cardIds: string[];
}
export interface AssistantCalendarDay {
  date: string;
  items: AssistantCalendarItem[];
}
/** Zone ids follow the zones block of the project file (assistant-core ZONE_ID_RE). */
const ZoneIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const DisciplineIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/);

export const AssistantRequestSchemas = {
  /** Cards of one project in Today's order (rank with "Why here"); `projectId: null` gives the cards of no project ("Unsorted"). Closed cards (done, dismissed, read) only with `closed`. */
  "assistant.cards": z.object({ projectId: ProjectIdSchema.nullable(), closed: z.boolean().optional() }),
  /** One card with the signals it cites. */
  "assistant.card": z.object({ id: CardIdSchema }),
  /** Accept, Start, Done, Dismiss (with a reason) or Reopen a task card; `read` marks an update read or unread. */
  "assistant.setState": z.union([
    z.object({ id: CardIdSchema, action: z.enum(ASSISTANT_CARD_ACTIONS), reason: z.enum(ASSISTANT_DISMISS_REASONS).optional(), resolveIssue: z.boolean().optional() }),
    z.object({ id: CardIdSchema, read: z.boolean() }),
  ]),
  /**
   * The user corrects a card's zone and/or discipline. With `alias` (words found in one of the card's
   * signals), the words become a rule for this project, so the next signal with them is sorted the
   * same way (AB.5 step 4). Without it the Core proposes one from the signals when it can.
   */
  "assistant.correct": z
    .object({ id: CardIdSchema, zoneId: ZoneIdSchema.nullable().optional(), discipline: DisciplineIdSchema.nullable().optional(), alias: z.string().trim().min(2).max(60).optional() })
    .refine((q) => q.zoneId !== undefined || q.discipline !== undefined, { message: "Give zoneId or discipline" }),
  /** Pins a card or sets its place by hand (a manual order wins over the rank); `manualOrder: null` drops it. */
  "assistant.order": z.object({ id: CardIdSchema, pinned: z.boolean().optional(), manualOrder: z.number().int().min(0).max(1_000_000).nullable().optional() }),
  /** The person edits a task card (TK12): its title, its due date (null removes it) or one step's tick. Kept by later scans. */
  "assistant.edit": z
    .object({
      id: CardIdSchema,
      title: z.string().trim().min(1).max(80).optional(),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      step: z.object({ id: z.string().min(1).max(100), done: z.boolean() }).optional(),
    })
    .refine((q) => q.title !== undefined || q.due !== undefined || q.step !== undefined, { message: "Give title, due or step" }),
  /** The person's own line on a task's timeline (TK14), stored on this PC as a `manual` signal. Sends nothing. */
  "assistant.note": z.object({ id: CardIdSchema, text: z.string().trim().min(1).max(200) }),
  /** Reads the project folder and the local sources now (one project, or every project with a folder). */
  "assistant.scan": z.object({ projectId: ProjectIdSchema.optional() }),
  /** The mail folders of the signed-in Microsoft account (one Graph read, on the user's click). */
  "assistant.outlook.folders": z.object({}),
  "assistant.outlook.channels": z.object({}),
  "assistant.outlook.chats": z.object({}),
  "assistant.outlook.taskLists": z.object({}),
  /** A project's Outlook source settings and its last sync. Makes no call. */
  "assistant.outlook.get": z.object({ projectId: ProjectIdSchema }),
  /** Saves a project's Outlook source settings. The assistant's timer reads Outlook only while they are on. */
  "assistant.outlook.set": z.object({ projectId: ProjectIdSchema, settings: OutlookSettingsSchema }),
  /** The zones block of the project file (empty when there is none). Makes no call. */
  "assistant.zones.get": z.object({ projectId: ProjectIdSchema }),
  /** Reads Revit levels, scope boxes and worksets (read tools found at run time) and the folder, and proposes a tree. Saves nothing (BA10). */
  "assistant.zones.propose": z.object({ projectId: ProjectIdSchema }),
  /** Saves the zones block the user edited into the project file (only from the user's Save, BA10). */
  "assistant.zones.save": z.object({ projectId: ProjectIdSchema, zones: ZonesBlockSchema }),
  /** The zone map: levels × disciplines, open cards and issues per cell (BA11). */
  "assistant.zoneMap": z.object({ projectId: ProjectIdSchema }),
  /** The assistant's settings on this PC (BA15). */
  "assistant.settings.get": z.object({}),
  "assistant.settings.set": z.object({ enabled: z.boolean().optional(), retentionDays: z.number().int().min(7).max(3650).optional(), cloud: z.boolean().optional() }),
  /** What the assistant holds per source family for a project (counts and the last read; no text). */
  "assistant.sources": z.object({ projectId: ProjectIdSchema }),
  /** "Delete what was read" of one source family for a project: its signals go; cards left with none go too. */
  "assistant.sources.forget": z.object({ projectId: ProjectIdSchema, family: z.string().regex(/^[a-z][a-z-]{1,30}$/) }),
  /** Cards that wait for a click (a decision, a question, an assignment), every project: shown in the Inbox. */
  "assistant.inbox": z.object({}),
  /** Snoozes a task card ("later today", "tomorrow", "next week", or a time); `until: null` wakes it (BA33). */
  "assistant.snooze": z.union([
    z.object({ id: CardIdSchema, preset: z.enum(ASSISTANT_SNOOZE_PRESETS) }),
    z.object({ id: CardIdSchema, until: z.string().datetime().nullable() }),
  ]),
  /** Notes who does a task, with an optional follow-up date; `name: null` clears it. Sends nothing (BA33). */
  "assistant.assign": z.object({ id: CardIdSchema, name: z.string().trim().min(1).max(100).nullable(), followUp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
  /** Names to offer when assigning: earlier assignees and people the sources named (BA33). */
  "assistant.people": z.object({ projectId: ProjectIdSchema }),
  /** Quick add: typed, dictated or pasted text becomes a card. `source` says where the text was copied from (BA33, BA18). */
  "assistant.add": z.object({ projectId: ProjectIdSchema, text: z.string().trim().min(1).max(10_000), source: z.enum(ASSISTANT_ADD_SOURCES).optional() }),
  /** A chat exported with WhatsApp's own "Export chat" (.txt): its work messages become cards (BA40). Re-importing adds only new messages. */
  "assistant.import": z.object({ projectId: ProjectIdSchema, source: z.literal("whatsapp-shared"), name: z.string().max(200), text: z.string().min(1).max(5_000_000) }),
  /** A dropped meeting transcript, `.vtt` or `.docx`, as base64; `modified` is the file's time (CN11). */
  "assistant.transcript": z.object({ projectId: ProjectIdSchema, name: z.string().min(1).max(200), data: z.string().min(1).max(14_000_000), modified: z.string().datetime().optional() }),
  /** Task sources of a project (BA22, BA24, BA25): MCP servers, watched Docs folders, a register. */
  "assistant.taskSources.get": z.object({ projectId: ProjectIdSchema }),
  "assistant.taskSources.set": z.object({
    projectId: ProjectIdSchema,
    mcp: z.object({ serverId: z.string().min(1).max(100), on: z.boolean() }).optional(),
    accAdd: z.string().url().max(2_000).optional(),
    accRemove: z.string().min(1).max(500).optional(),
    register: z.object({
      file: z.string().min(1).max(500).regex(/\.(?:xlsx|csv)$/i),
      sheet: z.string().max(100).optional(),
      columns: z.object({ id: z.string().max(100).optional(), title: z.string().max(100).optional(), due: z.string().max(100).optional(), critical: z.string().max(100).optional(), zone: z.string().max(100).optional(), owner: z.string().max(100).optional(), status: z.string().max(100).optional() }),
    }).nullable().optional(),
  }),
  /** Reads the project's task sources now. Read-only towards them. */
  "assistant.taskSources.read": z.object({ projectId: ProjectIdSchema }),
  /** A question about the project's cards, answered by rules with citations [1]..[n] (BA34). Read-only. */
  "assistant.ask": z.object({ projectId: ProjectIdSchema, question: z.string().trim().min(1).max(500), lang: z.enum(["en", "vi"]).optional() }),
  /** The context finder of a task (BA39): read-only, links only. */
  "assistant.context": z.object({ id: CardIdSchema }),
  /** Pin an item, remove it, or reset the task's context lists. */
  "assistant.contextEdit": z.object({ id: CardIdSchema, ref: z.string().min(1).max(2_000), action: z.enum(["pin", "remove", "reset"]) }),
  /** What a task still needs and who to ask, with question drafts (BA42). Sends nothing. */
  "assistant.whoToAsk": z.object({ id: CardIdSchema, lang: z.enum(["en", "vi"]).optional() }),
  /** The answer a person gave, written into the task with its source (BA42). */
  "assistant.answer": z.object({ id: CardIdSchema, text: z.string().trim().min(1).max(500), person: z.string().trim().min(1).max(100) }),
  /** Spec clauses and approved vendors for what a task mentions (BA43). No prices. */
  "assistant.specs": z.object({ id: CardIdSchema, lang: z.enum(["en", "vi"]).optional() }),
  /** A reply to the card's newest line, when that is a question or a request, built by rules from the card's cited lines (BA48). Sends nothing. */
  "assistant.replyDraft": z.object({ id: CardIdSchema, lang: z.enum(["en", "vi"]).optional() }),
  /** Files a Harness issue from an open task card and links it (`links.issueId`, BA48). */
  "assistant.makeIssue": z.object({ id: CardIdSchema }),
  /** Turns an update into a proposed task with the same lines (BA48). */
  "assistant.makeTask": z.object({ id: CardIdSchema }),
  /** Attach links to a task (BA39, BA43): the card's own list only. */
  "assistant.attach": z.object({ id: CardIdSchema, items: z.array(z.object({ label: z.string().trim().min(1).max(200), link: z.string().min(1).max(2_000) })).min(1).max(20) }),
  /** Team view (BA37): one lane per person and "Waiting on", filtered by zone and discipline. Workload only. */
  "assistant.team": z.object({ projectId: ProjectIdSchema, zone: z.string().max(64).optional(), discipline: z.string().max(24).optional(), lang: z.enum(["en", "vi"]).optional() }),
  /** A nudge (BA37): an in-app reminder on the card; the returned draft is for the user to send. */
  "assistant.nudge": z.object({ id: CardIdSchema, lang: z.enum(["en", "vi"]).optional() }),
  /** Records the assignee's answer (BA38): accepted, or declined with a reason. */
  "assistant.ack": z.object({ id: CardIdSchema, ack: z.enum(["accepted", "declined"]), reason: z.string().trim().max(300).optional() }),
  /** "@Minh re-route the duct at L12 by Fri" → a task preview (BA38). Creates nothing. */
  "assistant.assignPreview": z.object({ projectId: ProjectIdSchema, text: z.string().trim().min(1).max(2_000), lang: z.enum(["en", "vi"]).optional() }),
  /** Assign: creates the previewed task, assigned and waiting for the person's answer (BA38). Sends nothing. */
  "assistant.assignCreate": z.object({ projectId: ProjectIdSchema, text: z.string().trim().min(1).max(2_000) }),
  /** Monday plan and Friday wrap of a project's week, and their times (BA41). */
  "assistant.week": z.object({ projectId: ProjectIdSchema, lang: z.enum(["en", "vi"]).optional() }),
  "assistant.week.set": z.object({ plan: z.object({ day: z.number().int().min(0).max(6), time: HHMM, on: z.boolean() }).optional(), wrap: z.object({ day: z.number().int().min(0).max(6), time: HHMM, on: z.boolean() }).optional() }),
  /** The brief's settings, today's brief so far and how many phones get pushes (BA17). */
  "assistant.brief.get": z.object({}),
  "assistant.brief.set": z.object({ time: HHMM.optional(), days: z.array(z.number().int().min(0).max(6)).max(7).optional(), quietStart: HHMM.optional(), quietEnd: HHMM.optional(), digestDay: z.number().int().min(0).max(6).optional(), push: z.boolean().optional() }),
  /** The weekly zone digest of a project: open, overdue, done and new per zone (BA17). */
  "assistant.digest": z.object({ projectId: ProjectIdSchema }),
  /** The phone's Today tab: the brief and the open task cards of every project (device scope read, BA17, BA36). */
  "assistant.phone.today": z.object({}),
  /** One tap on the phone: accept, start, done, dismiss (not a task) or snooze (device scope approve). */
  "assistant.phone.act": z.object({ id: CardIdSchema, action: z.enum(ASSISTANT_PHONE_ACTIONS) }),
  /** Quick add and the share target on the phone (device scope send, BA18). */
  "assistant.phone.add": z.object({ projectId: ProjectIdSchema, text: z.string().trim().min(1).max(10_000), source: z.enum(ASSISTANT_ADD_SOURCES).optional() }),
  /** The PC's VAPID public key for the phone's push subscription (BA20). */
  "assistant.push.key": z.object({}),
  /** The phone's push subscription (https push services only). Pushes carry counts only. */
  "assistant.push.subscribe": z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), lang: z.enum(["en", "vi"]) }),
  "assistant.push.unsubscribe": z.object({}),
  /** Meetings, milestones and due cards of the next days (14 by default), with the cards each needs (BA33). */
  "assistant.calendar": z.object({ projectId: ProjectIdSchema, days: z.number().int().min(1).max(31).optional() }),
} as const;

export interface AssistantResults {
  /** `zones`: the project's zone tree (from the project file), when it has one. */
  "assistant.cards": { cards: AssistantCard[]; unsorted: number; zones?: AssistantZone[] };
  "assistant.card": { card: AssistantCard; signals: AssistantSignal[] } | null;
  "assistant.setState": AssistantCard;
  /** `alias`: the words learned; `suggestion`: words the user may confirm (send them as `alias`); `resorted`: other cards the alias sorted. */
  "assistant.correct": { card: AssistantCard; alias?: { phrase: string; zoneId?: string; discipline?: string }; suggestion?: string; resorted: number };
  "assistant.order": AssistantCard;
  "assistant.edit": AssistantCard;
  "assistant.note": AssistantCard;
  "assistant.scan": AssistantScanResult;
  "assistant.outlook.folders": OutlookFolder[];
  "assistant.outlook.channels": TeamsChannelInfo[];
  "assistant.outlook.chats": TeamsChatInfo[];
  "assistant.outlook.taskLists": TaskListInfo[];
  "assistant.outlook.get": OutlookState;
  "assistant.outlook.set": OutlookState;
  "assistant.zones.get": { zones: AssistantZonesBlock; status: "no_folder" | "none" | "ok" | "error" };
  "assistant.zones.propose": AssistantZoneProposal;
  "assistant.zones.save": { zones: AssistantZonesBlock; warnings: string[] };
  "assistant.snooze": AssistantCard;
  "assistant.assign": AssistantCard;
  "assistant.people": string[];
  "assistant.add": { cardIds: string[]; signals: number };
  /** `messages`: read from the file; `kept`: work messages; `signals`: new ones stored; `skipped`: lines that were no message. */
  "assistant.import": { messages: number; kept: number; signals: number; cardIds: string[]; skipped: number };
  /** `utterances`: read from the file; `kept`: about work; `meeting`: the calendar meeting the file's name matched. */
  "assistant.transcript": { utterances: number; kept: number; signals: number; cardIds: string[]; meeting?: string };
  "assistant.calendar": AssistantCalendarDay[];
  "assistant.brief.get": { settings: AssistantBriefSettings; brief: AssistantBrief; last?: AssistantBrief; phones: number; policyPushOff: boolean };
  "assistant.brief.set": AssistantBriefSettings;
  "assistant.taskSources.get": AssistantTaskSources;
  "assistant.taskSources.set": AssistantTaskSources;
  "assistant.taskSources.read": { signals: number; cardIds: string[]; notes: string[] };
  "assistant.ask": { sentences: { text: string; cites: number[] }[]; sources: { n: number; cardId: string; title: string; link?: string }[]; cardIds: string[]; text: string };
  "assistant.context": { items: AssistantContextItem[]; pinned: string[]; removed: string[] };
  "assistant.contextEdit": { items: AssistantContextItem[]; pinned: string[]; removed: string[] };
  "assistant.whoToAsk": AssistantWhoToAsk;
  "assistant.answer": AssistantCard;
  "assistant.specs": { matches: AssistantSpecMatch[] };
  "assistant.replyDraft": AssistantReplyDraft;
  "assistant.makeIssue": AssistantCard;
  "assistant.makeTask": AssistantCard;
  "assistant.attach": AssistantCard;
  "assistant.team": { lanes: AssistantTeamLane[]; waiting: AssistantWaitingItem[] };
  "assistant.nudge": { card: AssistantCard; draft: string };
  "assistant.ack": AssistantCard;
  "assistant.assignPreview": AssistantAssignPreview | null;
  "assistant.assignCreate": AssistantCard;
  "assistant.week": { plan: AssistantWeekPlan; wrap: AssistantWeekWrap; planText: string; wrapText: string; settings: AssistantWeekSettings };
  "assistant.week.set": AssistantWeekSettings;
  "assistant.digest": AssistantDigestRow[];
  "assistant.phone.today": { brief: AssistantBrief; cards: AssistantCard[]; projects: { id: string; name: string }[] };
  "assistant.phone.act": AssistantCard;
  "assistant.phone.add": { cardIds: string[]; signals: number };
  "assistant.push.key": { publicKey: string; allowed: boolean };
  "assistant.push.subscribe": { ok: true };
  "assistant.push.unsubscribe": { ok: true };
  "assistant.zoneMap": AssistantZoneMap | null;
  /** `policyOff`: the IT policy turned the assistant off (the user's switch cannot turn it on). */
  "assistant.settings.get": AssistantSettings & { policyOff: boolean; policyCloudOff: boolean };
  "assistant.settings.set": AssistantSettings & { policyOff: boolean; policyCloudOff: boolean };
  "assistant.sources": AssistantSourceRow[];
  "assistant.sources.forget": { signals: number; cards: number };
  "assistant.inbox": AssistantInboxItem[];
}
