/**
 * The web connector's grant store (roadmap/f-web-chats.md F.5.3): OAuth clients made by Dynamic
 * Client Registration, the connections ("grants") the user allowed at the PC, the tokens of each
 * grant and the audit. SQLite only; no HTTP, no clock of its own (every time comes in as `now`).
 *
 * **No token is stored in clear text.** A token row holds the SHA-256 of the token. Tokens are
 * 32 random bytes, so an unsalted SHA-256 cannot be reversed by guessing; the lookup by hash
 * leaks nothing useful through timing (an attacker cannot choose the hash of a guess), and the
 * found row's hash is compared again in constant time.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ToolRisk, WebAuditEntry, WebAuditKind, WebAuditOutcome, WebGrant, WebMode } from "@t3lab/protocol";
import type { Db } from "../db/database.js";

/** Rows kept in `web_audit` (F.5.3). */
export const WEB_AUDIT_MAX_ROWS = 5_000;
/**
 * Tool calls that sent characters out are kept this long whatever the row cap: the daily data
 * limit adds them up (`usageSince`), so other rows must not push them out the same day. A local
 * day is at most 25 hours long.
 */
export const WEB_USAGE_KEEP_MS = 26 * 60 * 60_000;

export type WebTokenKind = "access" | "refresh";

export const sha256Hex = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

/** Constant-time compare of two strings (false when the lengths differ). */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  if (x.length !== y.length) {
    // Still spend the compare, so a length mismatch is not measurably faster.
    timingSafeEqual(x, x);
    return false;
  }
  return timingSafeEqual(x, y);
}

/** A random id or secret: `bytes` random bytes as base64url. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : undefined);

/**
 * `dcr`: a public client made by Dynamic Client Registration (no secret; redirect URIs only from
 * the built-in list). `manual`: a confidential client the user made at the PC for a website
 * without DCR (Gemini's custom apps): a secret shown once, and the redirect URIs the user typed.
 * `cimd`: a public client whose id is its metadata document URL (no secret); the row is written
 * when the user presses Allow, and the redirect URIs are those of the document then.
 */
export type WebClientKind = "dcr" | "manual" | "cimd";

export interface WebClientRecord {
  id: string;
  kind: WebClientKind;
  /** The client's own name from registration (untrusted text), or the name typed at the PC. */
  name?: string;
  redirectUris: string[];
  /** `manual` only: SHA-256 (hex) of the client secret. The secret itself is never stored. */
  secretSha256?: string;
  createdAt: number;
}

export interface WebGrantRecord {
  id: string;
  name: string;
  clientId: string;
  clientName?: string;
  redirectHost: string;
  mode: WebMode;
  scope: string;
  /** The resource (RFC 8707) every token of this grant is bound to: the connector URL. */
  resource: string;
  createdAt: number;
  /** When the first code was exchanged for tokens. */
  activatedAt?: number;
  lastUsedAt?: number;
  revokedAt?: number;
  revokedReason?: string;
}

export interface WebTokenRecord {
  grantId: string;
  kind: WebTokenKind;
  createdAt: number;
  expiresAt: number;
  /** A refresh token that was already rotated. Seeing it again means it was stolen or replayed. */
  usedAt?: number;
}

interface ClientRow {
  id: string;
  kind: string;
  name: string | null;
  redirect_uris_json: string;
  secret_sha256: string | null;
  created_at: string;
}
interface GrantRow {
  id: string;
  name: string;
  client_id: string;
  client_name: string | null;
  redirect_host: string;
  mode: string;
  scope: string;
  resource: string;
  created_at: string;
  activated_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
}
interface TokenRow {
  token_sha256: string;
  grant_id: string;
  kind: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}
interface AuditRow {
  id: number;
  ts: string;
  grant_id: string | null;
  grant_name: string | null;
  kind: string;
  tool: string | null;
  risk: string | null;
  outcome: string;
  duration_ms: number | null;
  chars: number | null;
  address: string;
}

const toClient = (r: ClientRow): WebClientRecord => ({
  id: r.id,
  kind: r.kind === "manual" ? "manual" : r.kind === "cimd" ? "cimd" : "dcr",
  name: r.name ?? undefined,
  redirectUris: JSON.parse(r.redirect_uris_json) as string[],
  secretSha256: r.secret_sha256 ?? undefined,
  createdAt: Date.parse(r.created_at),
});

const toGrant = (r: GrantRow): WebGrantRecord => ({
  id: r.id,
  name: r.name,
  clientId: r.client_id,
  clientName: r.client_name ?? undefined,
  redirectHost: r.redirect_host,
  mode: r.mode === "ask" ? "ask" : "read-only",
  scope: r.scope,
  resource: r.resource,
  createdAt: Date.parse(r.created_at),
  activatedAt: ms(r.activated_at),
  lastUsedAt: ms(r.last_used_at),
  revokedAt: ms(r.revoked_at),
  revokedReason: r.revoked_reason ?? undefined,
});

export interface WebAuditInput {
  grantId?: string;
  grantName?: string;
  kind: WebAuditKind;
  tool?: string;
  risk?: ToolRisk;
  outcome: WebAuditOutcome;
  durationMs?: number;
  chars?: number;
  /** The caller's address as the tunnel gives it. */
  address?: string;
}

export class WebGrantStore {
  constructor(private readonly db: Db) {}

  // ---------- Clients ----------

  addClient(c: WebClientRecord): void {
    this.db
      .prepare("INSERT INTO web_client (id, kind, name, redirect_uris_json, secret_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(c.id, c.kind, c.name ?? null, JSON.stringify(c.redirectUris), c.secretSha256 ?? null, iso(c.createdAt));
  }

  /**
   * Adds a client, or updates the name and redirect URIs of the one with this id (its grants
   * stay: no delete-and-insert).
   */
  upsertClient(c: WebClientRecord): void {
    this.db
      .prepare(
        `INSERT INTO web_client (id, kind, name, redirect_uris_json, secret_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, redirect_uris_json = excluded.redirect_uris_json`,
      )
      .run(c.id, c.kind, c.name ?? null, JSON.stringify(c.redirectUris), c.secretSha256 ?? null, iso(c.createdAt));
  }

  client(id: string): WebClientRecord | undefined {
    const r = this.db.prepare("SELECT * FROM web_client WHERE id = ?").get(id) as ClientRow | undefined;
    return r && toClient(r);
  }

  clientCount(kind: WebClientKind): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM web_client WHERE kind = ?").get(kind) as { n: number }).n;
  }

  clients(): WebClientRecord[] {
    return (this.db.prepare("SELECT * FROM web_client ORDER BY created_at, id").all() as unknown as ClientRow[]).map(toClient);
  }

  /**
   * DCR and CIMD clients (or only `kinds`) created before `before`, oldest first (clients made at
   * the PC are never cleaned up), leaving out `keep` (clients with a sign-in still waiting).
   * `never`: only clients that never had a grant (sign-in never finished); otherwise every client
   * with no live grant (never allowed, or every grant revoked).
   */
  idleClients(before: number, opts: { keep?: ReadonlySet<string>; never?: boolean; kinds?: readonly ("dcr" | "cimd")[] } = {}): string[] {
    const cond = opts.never
      ? "NOT EXISTS (SELECT 1 FROM web_grant g WHERE g.client_id = c.id)"
      : "NOT EXISTS (SELECT 1 FROM web_grant g WHERE g.client_id = c.id AND g.revoked_at IS NULL)";
    const kinds = (opts.kinds ?? ["dcr", "cimd"]).filter((k) => k === "dcr" || k === "cimd");
    if (!kinds.length) return [];
    const rows = this.db
      .prepare(`SELECT c.id FROM web_client c WHERE c.kind IN (${kinds.map(() => "?").join(", ")}) AND c.created_at < ? AND ${cond} ORDER BY c.created_at, c.id`)
      .all(...kinds, iso(before)) as { id: string }[];
    return rows.map((r) => r.id).filter((id) => !opts.keep?.has(id));
  }

  /** Replaces a client's redirect URIs (a Gemini client is locked to the URI of its first Allow). */
  setClientRedirectUris(id: string, redirectUris: readonly string[]): void {
    this.db.prepare("UPDATE web_client SET redirect_uris_json = ? WHERE id = ?").run(JSON.stringify(redirectUris), id);
  }

  /** Deletes a client; its (revoked) grants and their tokens go with it. */
  deleteClient(id: string): void {
    this.db.prepare("DELETE FROM web_client WHERE id = ?").run(id);
  }

  // ---------- Grants ----------

  addGrant(g: WebGrantRecord): void {
    this.db
      .prepare(
        `INSERT INTO web_grant (id, name, client_id, client_name, redirect_host, mode, scope, resource, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(g.id, g.name, g.clientId, g.clientName ?? null, g.redirectHost, g.mode, g.scope, g.resource, iso(g.createdAt));
  }

  grant(id: string): WebGrantRecord | undefined {
    const r = this.db.prepare("SELECT * FROM web_grant WHERE id = ?").get(id) as GrantRow | undefined;
    return r && toGrant(r);
  }

  grants(): WebGrantRecord[] {
    return (this.db.prepare("SELECT * FROM web_grant ORDER BY created_at, id").all() as unknown as GrantRow[]).map(toGrant);
  }

  grantCount(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM web_grant").get() as { n: number }).n;
  }

  /** Sets a live grant's mode. False when it is unknown or revoked. */
  setGrantMode(id: string, mode: WebMode): boolean {
    return Number(this.db.prepare("UPDATE web_grant SET mode = ? WHERE id = ? AND revoked_at IS NULL").run(mode, id).changes) > 0;
  }

  markActivated(id: string, now: number): void {
    this.db.prepare("UPDATE web_grant SET activated_at = COALESCE(activated_at, ?), last_used_at = ? WHERE id = ?").run(iso(now), iso(now), id);
  }

  touchGrant(id: string, now: number): void {
    this.db.prepare("UPDATE web_grant SET last_used_at = ? WHERE id = ?").run(iso(now), id);
  }

  /** Revokes a grant and deletes all its tokens at once. False when it was already revoked or unknown. */
  revokeGrant(id: string, now: number, reason: string): boolean {
    const r = this.db.prepare("UPDATE web_grant SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL").run(iso(now), reason, id);
    this.db.prepare("DELETE FROM web_token WHERE grant_id = ?").run(id);
    return Number(r.changes) > 0;
  }

  /** Live grants not used (or, never used, not created) since `before`. */
  idleGrants(before: number): string[] {
    const rows = this.db
      .prepare("SELECT id FROM web_grant WHERE revoked_at IS NULL AND COALESCE(last_used_at, created_at) < ?")
      .all(iso(before)) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Grants whose code was never exchanged, created before `before`: the website never finished. */
  unfinishedGrants(before: number): string[] {
    const rows = this.db
      .prepare("SELECT id FROM web_grant WHERE activated_at IS NULL AND created_at < ?")
      .all(iso(before)) as { id: string }[];
    return rows.map((r) => r.id);
  }

  deleteGrant(id: string): void {
    this.db.prepare("DELETE FROM web_grant WHERE id = ?").run(id);
  }

  // ---------- Tokens ----------

  addToken(token: string, t: WebTokenRecord): void {
    this.db
      .prepare("INSERT INTO web_token (token_sha256, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(sha256Hex(token), t.grantId, t.kind, iso(t.createdAt), iso(t.expiresAt));
  }

  /** The token's row, found by its SHA-256 (the stored hash is compared again in constant time). */
  token(token: string): WebTokenRecord | undefined {
    const h = sha256Hex(token);
    const r = this.db.prepare("SELECT * FROM web_token WHERE token_sha256 = ?").get(h) as TokenRow | undefined;
    if (!r || !constantTimeEqual(r.token_sha256, h)) return undefined;
    return {
      grantId: r.grant_id,
      kind: r.kind === "refresh" ? "refresh" : "access",
      createdAt: Date.parse(r.created_at),
      expiresAt: Date.parse(r.expires_at),
      usedAt: ms(r.used_at),
    };
  }

  /**
   * Marks a refresh token as rotated. False when another request rotated it first (so two
   * concurrent refreshes with one token cannot both succeed).
   */
  markUsed(token: string, now: number): boolean {
    const r = this.db.prepare("UPDATE web_token SET used_at = ? WHERE token_sha256 = ? AND used_at IS NULL").run(iso(now), sha256Hex(token));
    return Number(r.changes) > 0;
  }

  deleteToken(token: string): void {
    this.db.prepare("DELETE FROM web_token WHERE token_sha256 = ?").run(sha256Hex(token));
  }

  /** Deletes tokens that expired before `now`. Rotated refresh tokens stay until they expire, for reuse detection. */
  deleteExpiredTokens(now: number): number {
    return Number(this.db.prepare("DELETE FROM web_token WHERE expires_at <= ?").run(iso(now)).changes);
  }

  /** Runs `fn` in one SQLite transaction. */
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // ---------- Audit ----------

  audit(e: WebAuditInput, now: number): void {
    this.db
      .prepare(
        "INSERT INTO web_audit (ts, grant_id, grant_name, kind, tool, risk, outcome, duration_ms, chars, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(iso(now), e.grantId ?? null, e.grantName ?? null, e.kind, e.tool ?? null, e.risk ?? null, e.outcome, e.durationMs ?? null, e.chars ?? null, (e.address ?? "").slice(0, 100));
    this.db
      .prepare("DELETE FROM web_audit WHERE id <= (SELECT MAX(id) FROM web_audit) - ? AND NOT (kind = 'tools/call' AND COALESCE(chars, 0) > 0 AND ts >= ?)")
      .run(WEB_AUDIT_MAX_ROWS, iso(now - WEB_USAGE_KEEP_MS));
  }

  auditRows(limit: number): WebAuditEntry[] {
    const rows = this.db.prepare("SELECT * FROM web_audit ORDER BY id DESC LIMIT ?").all(Math.max(1, Math.min(limit, WEB_AUDIT_MAX_ROWS))) as unknown as AuditRow[];
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      grantId: r.grant_id ?? undefined,
      grantName: r.grant_name ?? undefined,
      kind: r.kind as WebAuditKind,
      tool: r.tool ?? undefined,
      risk: (r.risk ?? undefined) as ToolRisk | undefined,
      outcome: r.outcome as WebAuditOutcome,
      durationMs: r.duration_ms ?? undefined,
      chars: r.chars ?? undefined,
      address: r.address,
    }));
  }

  /** Tool calls and characters sent out by a grant since `since` (the start of the day). */
  usageSince(grantId: string, since: number): { calls: number; chars: number } {
    const r = this.db
      .prepare("SELECT COUNT(*) AS calls, COALESCE(SUM(chars), 0) AS chars FROM web_audit WHERE grant_id = ? AND kind = 'tools/call' AND ts >= ?")
      .get(grantId, iso(since)) as { calls: number; chars: number };
    return { calls: r.calls, chars: r.chars };
  }

  /** A grant as the UI sees it (never a token). */
  view(g: WebGrantRecord, dayStart: number): WebGrant {
    const u = this.usageSince(g.id, dayStart);
    return {
      id: g.id,
      name: g.name,
      clientId: g.clientId,
      clientName: g.clientName,
      redirectHost: g.redirectHost,
      mode: g.mode,
      createdAt: iso(g.createdAt),
      lastUsedAt: g.lastUsedAt === undefined ? undefined : iso(g.lastUsedAt),
      revokedAt: g.revokedAt === undefined ? undefined : iso(g.revokedAt),
      callsToday: u.calls,
      charsToday: u.chars,
    };
  }
}
