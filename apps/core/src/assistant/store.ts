/**
 * The assistant's store (roadmap/ab-bim-assistant.md AB.5, card BA05): signals, cards, the exact
 * cluster keys of each card, the files a folder scan saw, and the aliases a user's correction taught.
 * SQLite in the Core database, like the other stores; the shapes are @t3lab/assistant-core's.
 *
 * A signal is stored once per (source, external id) (`signalKey`): a source item read again, by the
 * next scan or after a restart, is never stored twice.
 */
import type { Card, Signal } from "@t3lab/assistant-core";
import { fold, isOpen, sourceFamily } from "@t3lab/assistant-core";
import type { IssuePriority, IssueStatus } from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

/**
 * What a source knows about its item beyond the signal itself: kept with the signal on this PC, read
 * by the classifier (issue fields, path) and the card builder (due date, failed checks). Never sent
 * to a model.
 */
export interface SignalHints {
  /** What happened to the source item. */
  event?: "new" | "changed" | "closed" | "answered" | "failed" | "applied";
  /** The item's own title, without the words the source adds ("New issue: …"). */
  itemTitle?: string;
  /** A file path relative to the project folder (forward slashes). */
  path?: string;
  /** Issue fields (issue source). */
  issue?: { discipline?: string; level?: string; priority?: IssuePriority; status?: IssueStatus; labels?: string[]; clash?: boolean };
  /** A due date the source gave, and where it came from ("issue due date"). */
  due?: { date: string; from: string };
  /** The source marks the item critical (a register's critical column, BA25): a rank hint. */
  critical?: boolean;
  /** Failed and errored checks of a scheduled run (check source). */
  failedChecks?: number;
  /** A short name of the source item's home: the schedule's title, the chat's title. */
  label?: string;
  /** The meeting a signal is from (CN11): a calendar event, or the one a dropped transcript matched. `join` is its online join link. */
  meeting?: { name: string; organizer?: string; join?: string; link?: string };
  /** The change set a change-set signal is about. */
  changeSetId?: string;
  /** Phrases that read like an order to an AI or a tool (BA15): shown as a warning; the text stays data. */
  instructionLike?: string[];
}

/** One row of the assistant's audit trail (AB.9): counts and ids, never source text. */
export interface AssistantAuditEntry {
  id: string;
  ts: string;
  projectId: string | null;
  action: "assistant_source_connected" | "assistant_source_read" | "assistant_card_created" | "assistant_card_state" | "assistant_cloud_classify" | "assistant_notify";
  cardId?: string;
  /** Plain words and counts, at most 200 characters. */
  detail: string;
}

export interface StoredSignal {
  signal: Signal;
  hints: SignalHints;
  cardId: string | null;
}

export interface UserAlias {
  id: string;
  projectId: string;
  kind: "zone" | "discipline";
  phrase: string;
  /** A zone id or a discipline id. */
  value: string;
  signalId?: string;
  createdAt: string;
}

export interface FileSeen {
  size: number;
  mtimeMs: number;
}

interface SignalRow {
  body_json: string;
  hints_json: string | null;
  card_id: string | null;
}

const toStored = (r: SignalRow): StoredSignal => ({ signal: JSON.parse(r.body_json) as Signal, hints: r.hints_json ? (JSON.parse(r.hints_json) as SignalHints) : {}, cardId: r.card_id });

export class AssistantStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Runs `fn` in one transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T {
    if (this.inTx) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.inTx = true;
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    } finally {
      this.inTx = false;
    }
  }
  private inTx = false;

  // ------------------------------------------------------------------ Signals

  /** Stores a signal. False when the same source item (source, external id) is already stored: nothing changes. */
  insertSignal(signal: Signal, hints: SignalHints = {}): boolean {
    const r = this.db
      .prepare("INSERT OR IGNORE INTO assistant_signal (id, project_id, source, external_id, card_id, time, body_json, hints_json, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)")
      .run(signal.id, signal.projectId, signal.source, signal.externalId, signal.time, JSON.stringify(signal), Object.keys(hints).length ? JSON.stringify(hints) : null, this.now().toISOString());
    return Number(r.changes) > 0;
  }

  hasSignal(source: string, externalId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM assistant_signal WHERE source = ? AND external_id = ?").get(source, externalId);
  }

  getSignal(id: string): StoredSignal | null {
    const r = this.db.prepare("SELECT body_json, hints_json, card_id FROM assistant_signal WHERE id = ?").get(id) as SignalRow | undefined;
    return r ? toStored(r) : null;
  }

  /** The signals a card cites, oldest first. */
  signalsOfCard(cardId: string): StoredSignal[] {
    return (this.db.prepare("SELECT body_json, hints_json, card_id FROM assistant_signal WHERE card_id = ? ORDER BY time, id").all(cardId) as unknown as SignalRow[]).map(toStored);
  }

  setSignalCard(signalId: string, cardId: string): void {
    this.db.prepare("UPDATE assistant_signal SET card_id = ? WHERE id = ?").run(cardId, signalId);
  }

  /** Writes a signal again (new guesses after a correction taught an alias). */
  updateSignal(signal: Signal): void {
    this.db.prepare("UPDATE assistant_signal SET body_json = ? WHERE id = ?").run(JSON.stringify(signal), signal.id);
  }

  countSignals(projectId?: string | null): number {
    const r = (projectId === undefined
      ? this.db.prepare("SELECT COUNT(*) AS n FROM assistant_signal").get()
      : projectId === null
        ? this.db.prepare("SELECT COUNT(*) AS n FROM assistant_signal WHERE project_id IS NULL").get()
        : this.db.prepare("SELECT COUNT(*) AS n FROM assistant_signal WHERE project_id = ?").get(projectId)) as { n: number };
    return Number(r.n);
  }

  /** Model changes of a project since a time (BA41): change sets, ACC and Revizto items, and model files in the folder. */
  countModelChanges(projectId: string, since: string): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM assistant_signal WHERE project_id = ? AND time >= ? AND (source IN ('changeset', 'acc', 'revizto') OR (source = 'folder' AND (lower(body_json) LIKE '%.rvt%' OR lower(body_json) LIKE '%.ifc%')))")
      .get(projectId, since) as { n: number };
    return Number(r.n);
  }

  // ------------------------------------------------------------------ Cards

  saveCard(card: Card): void {
    this.db
      .prepare(
        `INSERT INTO assistant_card (id, project_id, kind, open, body_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, open = excluded.open, body_json = excluded.body_json, updated_at = excluded.updated_at`,
      )
      .run(card.id, card.projectId, card.kind, isOpen(card) ? 1 : 0, JSON.stringify(card), card.createdAt, card.updatedAt);
  }

  getCard(id: string): Card | null {
    const r = this.db.prepare("SELECT body_json FROM assistant_card WHERE id = ?").get(id) as { body_json: string } | undefined;
    return r ? (JSON.parse(r.body_json) as Card) : null;
  }

  /** Cards of a project (null: of no project), open ones only unless `closed`. */
  cards(projectId: string | null, opts: { closed?: boolean } = {}): Card[] {
    const where = [projectId === null ? "project_id IS NULL" : "project_id = ?"];
    if (!opts.closed) where.push("open = 1");
    const sql = `SELECT body_json FROM assistant_card WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, id`;
    const rows = (projectId === null ? this.db.prepare(sql).all() : this.db.prepare(sql).all(projectId)) as { body_json: string }[];
    return rows.map((r) => JSON.parse(r.body_json) as Card);
  }

  /** People the sources of a project named (authors), the most recent first (BA33: names to assign). */
  authors(projectId: string, limit = 50): string[] {
    const rows = this.db.prepare("SELECT body_json FROM assistant_signal WHERE project_id = ? ORDER BY time DESC LIMIT 500").all(projectId) as { body_json: string }[];
    const out: string[] = [];
    for (const r of rows) {
      const a = (JSON.parse(r.body_json) as { author?: string }).author;
      if (a && !out.includes(a)) out.push(a);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Outlook meetings of a project that start after `since` (their signals, BA13), for the calendar strip (BA33). */
  meetings(projectId: string, since: string): { id: string; title: string; start: string; link?: string }[] {
    const rows = this.db.prepare("SELECT id, body_json, hints_json FROM assistant_signal WHERE project_id = ? AND source = 'outlook' AND external_id LIKE 'event:%'").all(projectId) as { id: string; body_json: string; hints_json: string | null }[];
    const out: { id: string; title: string; start: string; link?: string }[] = [];
    for (const r of rows) {
      const body = JSON.parse(r.body_json) as { externalId: string; title: string; link?: string };
      // The start is the part after the last "@" of the external id (calendar.ts eventSignal).
      const start = body.externalId.slice(body.externalId.lastIndexOf("@") + 1);
      if (!/^\d{4}-\d{2}-\d{2}T/.test(start) || start < since) continue;
      const hints = r.hints_json ? (JSON.parse(r.hints_json) as SignalHints) : {};
      out.push({ id: r.id, title: hints.itemTitle ?? body.title.replace(/^Meeting: /, ""), start, ...(body.link ? { link: body.link } : {}) });
    }
    return out;
  }

  /** Open cards of every project, the most recently changed first. */
  openCards(limit = 500): Card[] {
    return (this.db.prepare("SELECT body_json FROM assistant_card WHERE open = 1 ORDER BY updated_at DESC, id LIMIT ?").all(limit) as { body_json: string }[]).map((r) => JSON.parse(r.body_json) as Card);
  }

  /** Cards of a project changed on or after `since` (ISO), any state: the fuzzy cluster's candidates. */
  cardsSince(projectId: string | null, since: string): Card[] {
    const sql = `SELECT body_json FROM assistant_card WHERE ${projectId === null ? "project_id IS NULL" : "project_id = ?"} AND updated_at >= ? ORDER BY updated_at DESC, id`;
    const rows = (projectId === null ? this.db.prepare(sql).all(since) : this.db.prepare(sql).all(projectId, since)) as { body_json: string }[];
    return rows.map((r) => JSON.parse(r.body_json) as Card);
  }

  addCardKeys(cardId: string, keys: readonly string[]): void {
    const st = this.db.prepare("INSERT OR IGNORE INTO assistant_card_key (key, card_id) VALUES (?, ?)");
    for (const k of keys) st.run(k, cardId);
  }

  /** Cards that hold any of `keys`, the most recently changed first. */
  cardIdsByKeys(keys: readonly string[]): string[] {
    if (!keys.length) return [];
    const marks = keys.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT DISTINCT k.card_id AS id, c.updated_at AS at FROM assistant_card_key k JOIN assistant_card c ON c.id = k.card_id WHERE k.key IN (${marks}) ORDER BY c.updated_at DESC, k.card_id`)
      .all(...keys) as { id: string }[];
    return rows.map((r) => r.id);
  }

  // ------------------------------------------------------------------ Folder scan state

  /** When the project's folder was last read, and which folder it was. */
  scanInfo(projectId: string): { root: string; scannedAt: string } | null {
    const r = this.db.prepare("SELECT root, scanned_at FROM assistant_scan WHERE project_id = ?").get(projectId) as { root: string; scanned_at: string } | undefined;
    return r ? { root: r.root, scannedAt: r.scanned_at } : null;
  }

  setScanned(projectId: string, root: string, at: string): void {
    this.db.prepare("INSERT INTO assistant_scan (project_id, root, scanned_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET root = excluded.root, scanned_at = excluded.scanned_at").run(projectId, root, at);
  }

  filesSeen(projectId: string): Map<string, FileSeen> {
    const rows = this.db.prepare("SELECT path, size, mtime_ms FROM assistant_file WHERE project_id = ?").all(projectId) as { path: string; size: number; mtime_ms: number }[];
    return new Map(rows.map((r) => [r.path, { size: Number(r.size), mtimeMs: Number(r.mtime_ms) }]));
  }

  /** Records what a scan saw: `seen` is written, `gone` removed. */
  recordFiles(projectId: string, seen: ReadonlyMap<string, FileSeen>, gone: readonly string[]): void {
    this.tx(() => {
      const up = this.db.prepare("INSERT INTO assistant_file (project_id, path, size, mtime_ms) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms");
      for (const [path, f] of seen) up.run(projectId, path, f.size, f.mtimeMs);
      const del = this.db.prepare("DELETE FROM assistant_file WHERE project_id = ? AND path = ?");
      for (const path of gone) del.run(projectId, path);
    });
  }

  /** Forgets what the scans of a project saw: the next scan records the folder again without signals. */
  resetFiles(projectId: string): void {
    this.tx(() => {
      this.db.prepare("DELETE FROM assistant_file WHERE project_id = ?").run(projectId);
      this.db.prepare("DELETE FROM assistant_scan WHERE project_id = ?").run(projectId);
    });
  }

  // ------------------------------------------------------------------ Settings and audit (BA15)

  /** A setting of the assistant on this PC (JSON), or undefined when never set. */
  setting<T>(key: string): T | undefined {
    const r = this.db.prepare("SELECT value_json FROM assistant_setting WHERE key = ?").get(key) as { value_json: string } | undefined;
    return r ? (JSON.parse(r.value_json) as T) : undefined;
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare("INSERT INTO assistant_setting (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
      .run(key, JSON.stringify(value), this.now().toISOString());
  }

  /** Adds an audit row. The detail is cut to 200 characters; callers put counts and ids in it, never source text. */
  audit(action: AssistantAuditEntry["action"], projectId: string | null, detail: string, cardId?: string): void {
    this.db
      .prepare("INSERT INTO assistant_audit (id, ts, project_id, action, card_id, detail) VALUES (?, ?, ?, ?, ?, ?)")
      .run(`aud_${ulid()}`, this.now().toISOString(), projectId, action, cardId ?? null, detail.replace(/\s+/g, " ").slice(0, 200));
  }

  /** Audit rows between two ISO times (inclusive), oldest first; one project only when given. */
  auditBetween(since: string, until: string, projectId?: string, limit = 1000): AssistantAuditEntry[] {
    const rows = (projectId
      ? this.db.prepare("SELECT * FROM assistant_audit WHERE ts >= ? AND ts <= ? AND project_id = ? ORDER BY ts, id LIMIT ?").all(since, until, projectId, limit)
      : this.db.prepare("SELECT * FROM assistant_audit WHERE ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?").all(since, until, limit)) as { id: string; ts: string; project_id: string | null; action: AssistantAuditEntry["action"]; card_id: string | null; detail: string }[];
    return rows.map((r) => ({ id: r.id, ts: r.ts, projectId: r.project_id, action: r.action, detail: r.detail, ...(r.card_id ? { cardId: r.card_id } : {}) }));
  }

  /** Signals of a project per source family: how many and the newest one's stored time. */
  sourceStats(projectId: string): { family: string; signals: number; lastRead: string }[] {
    const rows = this.db.prepare("SELECT source, COUNT(*) AS n, MAX(created_at) AS last FROM assistant_signal WHERE project_id = ? GROUP BY source").all(projectId) as { source: string; n: number; last: string }[];
    const by = new Map<string, { family: string; signals: number; lastRead: string }>();
    for (const r of rows) {
      const f = sourceFamily(r.source);
      const cur = by.get(f) ?? { family: f, signals: 0, lastRead: "" };
      cur.signals += Number(r.n);
      if (r.last > cur.lastRead) cur.lastRead = r.last;
      by.set(f, cur);
    }
    return [...by.values()].sort((a, b) => (a.family < b.family ? -1 : 1));
  }

  /** The stored signals of a project whose source is in `family` (see sourceFamily). */
  /** The newest signals of a project (BA39, BA42): for the context finder and who to ask. */
  recentSignals(projectId: string, limit = 500): StoredSignal[] {
    const rows = this.db.prepare("SELECT body_json, hints_json, card_id FROM assistant_signal WHERE project_id = ? ORDER BY time DESC LIMIT ?").all(projectId, limit) as unknown as SignalRow[];
    return rows.map(toStored);
  }

  signalsOfFamily(projectId: string, family: string): StoredSignal[] {
    const rows = this.db.prepare("SELECT body_json, hints_json, card_id, source FROM assistant_signal WHERE project_id = ?").all(projectId) as unknown as (SignalRow & { source: string })[];
    return rows.filter((r) => sourceFamily(r.source) === family).map(toStored);
  }

  deleteSignals(ids: readonly string[]): void {
    const del = this.db.prepare("DELETE FROM assistant_signal WHERE id = ?");
    for (const id of ids) del.run(id);
  }

  deleteCard(id: string): void {
    this.db.prepare("DELETE FROM assistant_card WHERE id = ?").run(id);
  }

  /** Signals stored before `before` (ISO) whose excerpt is not empty, of the given sources. */
  signalsToExpire(before: string, keep: (source: string) => boolean): StoredSignal[] {
    const rows = this.db.prepare("SELECT body_json, hints_json, card_id, source FROM assistant_signal WHERE created_at < ? AND body_json NOT LIKE '%\"excerpt\":\"\"%'").all(before) as unknown as (SignalRow & { source: string })[];
    return rows.filter((r) => !keep(r.source)).map(toStored);
  }

  // ------------------------------------------------------------------ Aliases a correction taught

  /** Adds an alias; the same words (folded) of the same kind in a project point at the newest value. */
  addAlias(input: { projectId: string; kind: UserAlias["kind"]; phrase: string; value: string; signalId?: string }): UserAlias {
    const a: UserAlias = { id: `alias_${ulid()}`, projectId: input.projectId, kind: input.kind, phrase: input.phrase.trim(), value: input.value, createdAt: this.now().toISOString(), ...(input.signalId ? { signalId: input.signalId } : {}) };
    this.db
      .prepare(
        `INSERT INTO assistant_alias (id, project_id, kind, phrase, folded, value, signal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, kind, folded) DO UPDATE SET phrase = excluded.phrase, value = excluded.value, signal_id = excluded.signal_id, created_at = excluded.created_at`,
      )
      .run(a.id, a.projectId, a.kind, a.phrase, fold(a.phrase), a.value, a.signalId ?? null, a.createdAt);
    return this.aliases(input.projectId).find((x) => x.kind === a.kind && fold(x.phrase) === fold(a.phrase)) ?? a;
  }

  aliases(projectId: string): UserAlias[] {
    const rows = this.db.prepare("SELECT id, project_id, kind, phrase, value, signal_id, created_at FROM assistant_alias WHERE project_id = ? ORDER BY created_at, id").all(projectId) as {
      id: string;
      project_id: string;
      kind: UserAlias["kind"];
      phrase: string;
      value: string;
      signal_id: string | null;
      created_at: string;
    }[];
    return rows.map((r) => ({ id: r.id, projectId: r.project_id, kind: r.kind, phrase: r.phrase, value: r.value, createdAt: r.created_at, ...(r.signal_id ? { signalId: r.signal_id } : {}) }));
  }
}
