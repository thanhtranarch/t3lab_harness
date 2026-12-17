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
}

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
  pinned?: boolean;
  manualOrder?: number;
  rank?: number;
  /** "Why here", the weightiest reason first. */
  rankWhy?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AssistantTaskCard extends AssistantCardBase {
  kind: "task";
  state: AssistantCardState;
  dismissReason?: AssistantDismissReason;
  owner?: string;
  suggestedFor?: string;
  due?: { date: string; from: string; signalId?: string };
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
}

export const DEFAULT_OUTLOOK_SETTINGS: OutlookSettings = { enabled: false, folders: [], senderDomains: [], calendar: false };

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

const ProjectIdSchema = z.string().min(1).max(100);
const OutlookSettingsSchema = z.object({
  enabled: z.boolean(),
  folders: z.array(z.object({ id: z.string().min(1).max(500), name: z.string().max(200) })).max(20),
  senderDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "a domain such as contoso.com")).max(50),
  subjectTag: z.string().trim().max(100).optional(),
  calendar: z.boolean(),
});
const CardIdSchema = z.string().min(1).max(100);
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
    z.object({ id: CardIdSchema, action: z.enum(ASSISTANT_CARD_ACTIONS), reason: z.enum(ASSISTANT_DISMISS_REASONS).optional() }),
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
  /** Reads the project folder and the local sources now (one project, or every project with a folder). */
  "assistant.scan": z.object({ projectId: ProjectIdSchema.optional() }),
  /** The mail folders of the signed-in Microsoft account (one Graph read, on the user's click). */
  "assistant.outlook.folders": z.object({}),
  /** A project's Outlook source settings and its last sync. Makes no call. */
  "assistant.outlook.get": z.object({ projectId: ProjectIdSchema }),
  /** Saves a project's Outlook source settings. The assistant's timer reads Outlook only while they are on. */
  "assistant.outlook.set": z.object({ projectId: ProjectIdSchema, settings: OutlookSettingsSchema }),
} as const;

export interface AssistantResults {
  /** `zones`: the project's zone tree (from the project file), when it has one. */
  "assistant.cards": { cards: AssistantCard[]; unsorted: number; zones?: AssistantZone[] };
  "assistant.card": { card: AssistantCard; signals: AssistantSignal[] } | null;
  "assistant.setState": AssistantCard;
  /** `alias`: the words learned; `suggestion`: words the user may confirm (send them as `alias`); `resorted`: other cards the alias sorted. */
  "assistant.correct": { card: AssistantCard; alias?: { phrase: string; zoneId?: string; discipline?: string }; suggestion?: string; resorted: number };
  "assistant.order": AssistantCard;
  "assistant.scan": AssistantScanResult;
  "assistant.outlook.folders": OutlookFolder[];
  "assistant.outlook.get": OutlookState;
  "assistant.outlook.set": OutlookState;
}
