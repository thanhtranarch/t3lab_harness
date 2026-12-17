import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  DEFAULT_DEVICE_SCOPES,
  DEVICE_IDLE_EXPIRY_MS,
  DEVICE_SCOPES,
  DEVICE_TICKET_TTL_MS,
  PAIRING_ALPHABET,
  PAIRING_TTL_MS,
  normalizePairingCode,
  type Device,
  type DeviceAuditAction,
  type DeviceAuditEntry,
  type DeviceRoute,
  type DeviceScope,
  type PairingCode,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Constant-time compare of two hex digests of the same length. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class PairingError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 429, message: string) {
    super(message);
  }
}

interface Row {
  id: string;
  name: string;
  token_sha256: string;
  scopes_json: string;
  created_at: string;
  last_seen_at: string;
  last_route: string | null;
}

/** Failed pairing attempts allowed per address, and in total, per window. */
export const PAIR_LIMITS = { perAddress: 5, total: 20, windowMs: 10 * 60_000 } as const;

export interface DeviceStoreOptions {
  now?: () => number;
  /** Called when a device is revoked, expires or its scopes change: its sockets must close. */
  onCut?: (deviceId: string) => void;
}

/**
 * Paired devices (9.7). The token is random (32 bytes) and given to the device once; the
 * table keeps only its SHA-256. Pairing codes and WebSocket tickets live in memory only.
 */
export class DeviceStore {
  private pairing: { codeHash: string; expiresAt: number } | undefined;
  private readonly tickets = new Map<string, { deviceId: string; expiresAt: number }>();
  private readonly failures: { at: number; address: string }[] = [];
  private readonly now: () => number;
  onCut: ((deviceId: string) => void) | undefined;

  constructor(private readonly db: Db, o: DeviceStoreOptions = {}) {
    this.now = o.now ?? Date.now;
    this.onCut = o.onCut;
  }

  /** A new code; the previous one stops working. Shown on the PC only. */
  startPairing(): PairingCode {
    let code = "";
    for (let i = 0; i < 8; i++) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
    const expiresAt = this.now() + PAIRING_TTL_MS;
    this.pairing = { codeHash: sha256(code), expiresAt };
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  cancelPairing(): void {
    this.pairing = undefined;
  }

  /** The active code's expiry, if there is one (the code itself is not kept). */
  pairingExpiry(): number | undefined {
    if (this.pairing && this.pairing.expiresAt <= this.now()) this.pairing = undefined;
    return this.pairing?.expiresAt;
  }

  private recentFailures(address?: string): number {
    const since = this.now() - PAIR_LIMITS.windowMs;
    while (this.failures.length && this.failures[0]!.at < since) this.failures.shift();
    return address === undefined ? this.failures.length : this.failures.filter((f) => f.address === address).length;
  }

  /**
   * Exchanges a pairing code for a device token. Single use, 10 minutes. Too many wrong codes
   * from one address, or in total, are refused for a while; the total limit also ends the code.
   */
  pair(code: string, name: string, address: string, route?: DeviceRoute): { device: Device; token: string } {
    if (this.recentFailures(address) >= PAIR_LIMITS.perAddress || this.recentFailures() >= PAIR_LIMITS.total) {
      throw new PairingError(429, "Too many wrong codes. Wait ten minutes, then make a new code on the PC.");
    }
    const p = this.pairing;
    const given = sha256(normalizePairingCode(code));
    if (!p || p.expiresAt <= this.now() || !sameHex(given, p.codeHash)) {
      this.failures.push({ at: this.now(), address });
      if (this.recentFailures() >= PAIR_LIMITS.total) this.pairing = undefined;
      if (p && p.expiresAt <= this.now()) this.pairing = undefined;
      throw new PairingError(401, "This code is wrong or has expired. Make a new code on the PC.");
    }
    this.pairing = undefined; // single use
    return this.issue(name, route);
  }

  /**
   * A device the person at the PC allowed after the phone proved the PC's Microsoft account (BA45,
   * microsoft/pairing.ts). The token is made exactly as for a pairing code; the audit says how.
   */
  pairApproved(name: string, route: DeviceRoute | undefined, detail: { via: "microsoft"; username?: string }): { device: Device; token: string } {
    return this.issue(name, route, detail);
  }

  /** Makes the device row and its token (given to the device once; only its SHA-256 is kept). */
  private issue(name: string, route?: DeviceRoute, detail: Record<string, unknown> = {}): { device: Device; token: string } {
    const clean = name.trim().slice(0, 60) || "Phone";
    const token = `t3d_${randomBytes(32).toString("base64url")}`;
    const ts = new Date(this.now()).toISOString();
    const id = `dev_${ulid()}`;
    this.db
      .prepare("INSERT INTO device (id, name, token_sha256, scopes_json, created_at, last_seen_at, last_route) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, clean, sha256(token), JSON.stringify(DEFAULT_DEVICE_SCOPES), ts, ts, route ?? null);
    const device = this.get(id)!;
    this.audit(device, "device.paired", { scopes: device.scopes, ...(route ? { route } : {}), ...detail });
    return { device, token };
  }

  private toDevice(r: Row): Device {
    const scopes = (JSON.parse(r.scopes_json) as string[]).filter((s): s is DeviceScope => (DEVICE_SCOPES as readonly string[]).includes(s));
    return {
      id: r.id,
      name: r.name,
      scopes,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: new Date(Date.parse(r.last_seen_at) + DEVICE_IDLE_EXPIRY_MS).toISOString(),
      ...(r.last_route ? { lastRoute: r.last_route as DeviceRoute } : {}),
    };
  }

  get(id: string): Device | undefined {
    const r = this.db.prepare("SELECT * FROM device WHERE id = ?").get(id) as Row | undefined;
    return r ? this.toDevice(r) : undefined;
  }

  /** Devices still paired. Tokens unused for 30 days are removed here and on use. */
  list(): Device[] {
    this.expire();
    return (this.db.prepare("SELECT * FROM device ORDER BY created_at").all() as unknown as Row[]).map((r) => this.toDevice(r));
  }

  private expire(): void {
    const cutoff = new Date(this.now() - DEVICE_IDLE_EXPIRY_MS).toISOString();
    for (const r of this.db.prepare("SELECT * FROM device WHERE last_seen_at < ?").all(cutoff) as unknown as Row[]) {
      this.remove(this.toDevice(r), "device.expired");
    }
  }

  /** The device that holds this token, or undefined (unknown, revoked or expired). Marks it seen. */
  authenticate(token: string, route?: DeviceRoute): Device | undefined {
    if (!token.startsWith("t3d_")) return undefined;
    this.expire();
    const r = this.db.prepare("SELECT * FROM device WHERE token_sha256 = ?").get(sha256(token)) as Row | undefined;
    if (!r) return undefined;
    this.db.prepare("UPDATE device SET last_seen_at = ?, last_route = COALESCE(?, last_route) WHERE id = ?").run(new Date(this.now()).toISOString(), route ?? null, r.id);
    return this.get(r.id);
  }

  /** A short-lived, single-use ticket for the WebSocket URL, so the long-lived token never goes into a URL. */
  issueTicket(deviceId: string): string {
    const ticket = randomBytes(24).toString("base64url");
    const now = this.now();
    for (const [k, t] of this.tickets) if (t.expiresAt <= now) this.tickets.delete(k);
    this.tickets.set(sha256(ticket), { deviceId, expiresAt: now + DEVICE_TICKET_TTL_MS });
    return ticket;
  }

  redeemTicket(ticket: string): Device | undefined {
    const key = sha256(ticket);
    const t = this.tickets.get(key);
    this.tickets.delete(key);
    if (!t || t.expiresAt <= this.now()) return undefined;
    return this.get(t.deviceId);
  }

  update(id: string, patch: { name?: string; scopes?: DeviceScope[] }): Device | undefined {
    const before = this.get(id);
    if (!before) return undefined;
    if (patch.name !== undefined && patch.name.trim() && patch.name.trim() !== before.name) {
      this.db.prepare("UPDATE device SET name = ? WHERE id = ?").run(patch.name.trim().slice(0, 60), id);
      this.audit({ ...before, name: patch.name.trim() }, "device.renamed", { from: before.name });
    }
    if (patch.scopes) {
      const scopes = DEVICE_SCOPES.filter((s) => patch.scopes!.includes(s));
      if (scopes.join() !== before.scopes.join()) {
        this.db.prepare("UPDATE device SET scopes_json = ? WHERE id = ?").run(JSON.stringify(scopes), id);
        this.audit(before, "device.scopes", { from: before.scopes, to: scopes });
        // Open sockets close, so subscriptions made under the old scopes end.
        this.onCut?.(id);
      }
    }
    return this.get(id);
  }

  revoke(id: string): boolean {
    const d = this.get(id);
    if (!d) return false;
    this.remove(d, "device.revoked");
    return true;
  }

  private remove(d: Device, action: "device.revoked" | "device.expired"): void {
    this.db.prepare("DELETE FROM device WHERE id = ?").run(d.id);
    for (const [k, t] of this.tickets) if (t.deviceId === d.id) this.tickets.delete(k);
    this.audit(d, action, action === "device.expired" ? { lastSeenAt: d.lastSeenAt } : undefined);
    this.onCut?.(d.id);
  }

  audit(d: Pick<Device, "id" | "name">, action: DeviceAuditAction, detail?: Record<string, unknown>): void {
    this.db
      .prepare("INSERT INTO device_audit (ts, device_id, device_name, action, detail_json) VALUES (?, ?, ?, ?, ?)")
      .run(new Date(this.now()).toISOString(), d.id, d.name, action, detail ? JSON.stringify(detail) : null);
  }

  auditTrail(limit = 50): DeviceAuditEntry[] {
    const rows = this.db.prepare("SELECT * FROM device_audit ORDER BY id DESC LIMIT ?").all(limit) as unknown as { id: number; ts: string; device_id: string; device_name: string; action: DeviceAuditAction; detail_json: string | null }[];
    return rows.map((r) => ({ id: r.id, ts: r.ts, deviceId: r.device_id, deviceName: r.device_name, action: r.action, ...(r.detail_json ? { detail: JSON.parse(r.detail_json) as Record<string, unknown> } : {}) }));
  }

  /** Trail entries from `sinceIso` to `untilIso` (inclusive), oldest first, at most `limit` (audit log). */
  auditBetween(sinceIso: string, untilIso: string, limit: number): DeviceAuditEntry[] {
    const rows = this.db.prepare("SELECT * FROM device_audit WHERE ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?").all(sinceIso, untilIso, limit) as unknown as { id: number; ts: string; device_id: string; device_name: string; action: DeviceAuditAction; detail_json: string | null }[];
    return rows.map((r) => ({ id: r.id, ts: r.ts, deviceId: r.device_id, deviceName: r.device_name, action: r.action, ...(r.detail_json ? { detail: JSON.parse(r.detail_json) as Record<string, unknown> } : {}) }));
  }
}
