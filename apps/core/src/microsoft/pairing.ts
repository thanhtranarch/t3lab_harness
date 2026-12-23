/**
 * Pairing a phone with the PC's Microsoft account (card BA45, the owner's "way B").
 *
 * A phone reaches the Core over the LAN listener or Tailscale on an http(s) origin that cannot be an
 * Entra redirect URI, so the Core runs the OAuth 2.0 device authorization grant (RFC 8628) itself:
 *
 * 1. The phone (not paired) asks to start; the Core asks Microsoft for a device code and gives the
 *    phone the user code and Microsoft's address. Only while the PC is signed in to Microsoft 365
 *    and the user turned "Allow pairing with my Microsoft account" on.
 * 2. The Core polls Microsoft's token endpoint (honouring `interval` and `slow_down`). When the
 *    phone's user finished, the id_token's tid and oid must equal the PC account's; any other
 *    account is refused. The phone's tokens are read for who signed in, then dropped: never kept.
 * 3. The PC shows "Allow <name> (signed in as <username>)?". Only Allow makes a device token, the
 *    same way a pairing code does (DeviceStore.pairApproved).
 * 4. The phone polls with its pair id and gets the token once.
 *
 * Microsoft only proves who the person is. The phone still reaches the PC over the LAN or
 * Tailscale, with the same checks as a pairing code (origin, IT policy, rate limit).
 */
import { randomBytes } from "node:crypto";
import { MS_PAIR_MAX_MS, type DeviceRoute, type MicrosoftPairPoll, type MicrosoftPairRequest, type MicrosoftPairStart } from "@t3lab/protocol";
import { PAIR_LIMITS, PairingError, type DeviceStore } from "../remote/devices.js";
import { MicrosoftError, type MicrosoftAuth } from "./auth.js";

/** Attempts that may wait at the same time (all addresses). */
const MAX_OPEN = 10;

interface Attempt {
  pairId: string;
  name: string;
  address: string;
  route?: DeviceRoute;
  deviceCode: string;
  /** The PC's app and account when the attempt started (MicrosoftAuth.signedInKey). */
  pcKey: string | undefined;
  intervalS: number;
  expiresAt: number;
  stage: "sign-in" | "confirm" | "refused" | "paired";
  username?: string;
  error?: string;
  result?: { token: string; device: { id: string; name: string } };
  timer?: NodeJS.Timeout;
}

export interface MicrosoftPairingOptions {
  auth: MicrosoftAuth;
  devices: DeviceStore;
  now?: () => number;
  /** Seconds of Microsoft's `interval` → milliseconds to wait (tests shorten it). */
  waitMs?: (seconds: number) => number;
  /** Called when the list of phones waiting for Allow changes (the UI push). */
  onPending?: (pending: MicrosoftPairRequest[]) => void;
  log?: (line: string) => void;
}

export class MicrosoftPairing {
  private readonly attempts = new Map<string, Attempt>();
  private readonly starts: { at: number; address: string }[] = [];
  private readonly now: () => number;
  private closed = false;
  private readonly listeners = new Set<(pending: MicrosoftPairRequest[]) => void>();

  constructor(private readonly o: MicrosoftPairingOptions) {
    this.now = o.now ?? Date.now;
  }

  /** On only while the PC is signed in to Microsoft 365 and the user allowed it. */
  enabled(): boolean {
    return this.o.auth.pairingAllowed && !!this.o.auth.signedInAccount();
  }

  private recentStarts(address?: string): number {
    const since = this.now() - PAIR_LIMITS.windowMs;
    while (this.starts.length && this.starts[0]!.at < since) this.starts.shift();
    return address === undefined ? this.starts.length : this.starts.filter((s) => s.address === address).length;
  }

  private sweep(): void {
    const now = this.now();
    for (const a of this.attempts.values()) {
      if (a.expiresAt <= now && a.stage !== "refused") this.refuse(a, "The pairing expired. Start again.");
      // A refused or used attempt is kept a little for the phone's last poll, then dropped.
      if (a.expiresAt + 60_000 <= now) this.drop(a);
    }
  }

  private drop(a: Attempt): void {
    clearTimeout(a.timer);
    this.attempts.delete(a.pairId);
  }

  async start(name: string, address: string, route?: DeviceRoute): Promise<MicrosoftPairStart> {
    if (!this.enabled()) throw new PairingError(403, "Pairing with a Microsoft account is off on this PC. Use the pairing code, or turn it on in Settings → Devices on the PC.");
    this.sweep();
    if (this.recentStarts(address) >= PAIR_LIMITS.perAddress || this.recentStarts() >= PAIR_LIMITS.total || this.attempts.size >= MAX_OPEN) {
      throw new PairingError(429, "Too many pairing attempts. Wait ten minutes, then try again.");
    }
    this.starts.push({ at: this.now(), address });
    const pcKey = this.o.auth.signedInKey();
    let dc;
    try {
      dc = await this.o.auth.startDeviceCode();
    } catch (err) {
      throw new PairingError(400, err instanceof MicrosoftError ? err.message : "Microsoft could not be reached from the PC.");
    }
    const pairId = randomBytes(24).toString("base64url");
    const expiresAt = this.now() + Math.min(dc.expiresIn * 1000, MS_PAIR_MAX_MS);
    const a: Attempt = { pairId, name: name.trim().slice(0, 60) || "Phone", address, ...(route ? { route } : {}), deviceCode: dc.deviceCode, pcKey, intervalS: Math.max(1, dc.interval), expiresAt, stage: "sign-in" };
    this.attempts.set(pairId, a);
    this.schedule(a);
    return { pairId, userCode: dc.userCode, verificationUri: dc.verificationUri, expiresAt: new Date(expiresAt).toISOString() };
  }

  private schedule(a: Attempt): void {
    if (this.closed || a.stage !== "sign-in") return;
    const ms = this.o.waitMs ? this.o.waitMs(a.intervalS) : a.intervalS * 1000;
    a.timer = setTimeout(() => void this.pollOnce(a).catch((err) => this.o.log?.(`[microsoft] pairing poll failed: ${err instanceof Error ? err.message : String(err)}`)), ms);
    a.timer.unref?.();
  }

  /** One poll of Microsoft's token endpoint for this attempt (exported for tests through `tick`). */
  private async pollOnce(a: Attempt): Promise<void> {
    if (a.stage !== "sign-in" || this.attempts.get(a.pairId) !== a) return;
    if (a.expiresAt <= this.now()) return this.refuse(a, "The pairing expired. Start again.");
    if (this.pcChanged(a)) return;
    let r;
    try {
      r = await this.o.auth.pollDeviceCode(a.deviceCode);
    } catch {
      // Microsoft not reachable this time: try again at the next interval.
      return this.schedule(a);
    }
    if (a.stage !== "sign-in" || this.pcChanged(a)) return;
    if (r.status === "pending") return this.schedule(a);
    if (r.status === "slow_down") {
      a.intervalS += 5;
      return this.schedule(a);
    }
    if (r.status === "refused") return this.refuse(a, r.error);
    const pc = this.o.auth.signedInAccount();
    if (!pc) return this.refuse(a, "The PC is no longer signed in to Microsoft 365.");
    if (r.account.tenantId !== pc.tenantId || r.account.objectId !== pc.objectId) {
      const who = r.account.username ? ` as ${r.account.username}` : "";
      return this.refuse(a, `The phone signed in${who}, which is not the Microsoft account this PC is signed in with. Sign in with the same account, or use the pairing code.`);
    }
    a.stage = "confirm";
    if (r.account.username) a.username = r.account.username;
    this.emit();
  }

  /**
   * Refuses the attempt when the PC is no longer signed in, or is signed in with another app, tenant or
   * user than when it started (the IT policy may change the first two): what the phone proved was for that one.
   */
  private pcChanged(a: Attempt): boolean {
    const now = this.o.auth.signedInKey();
    if (now && now === a.pcKey) return false;
    this.refuse(a, now ? "The PC's Microsoft 365 sign-in changed. Start again." : "The PC is no longer signed in to Microsoft 365.");
    return true;
  }

  private refuse(a: Attempt, error: string): void {
    const wasWaiting = a.stage === "confirm";
    clearTimeout(a.timer);
    a.stage = "refused";
    a.error = error;
    if (wasWaiting) this.emit();
  }

  private emit(): void {
    const list = this.pending();
    this.o.onPending?.(list);
    for (const l of this.listeners) l(list);
  }

  /** Called with the phones waiting for Allow each time that list changes (the `microsoftPair` push). */
  watch(cb: (pending: MicrosoftPairRequest[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Phones that proved the PC's account and wait for Allow. */
  pending(): MicrosoftPairRequest[] {
    this.sweep();
    return [...this.attempts.values()]
      .filter((a) => a.stage === "confirm")
      .map((a) => ({ pairId: a.pairId, name: a.name, ...(a.username ? { username: a.username } : {}), ...(a.route ? { route: a.route } : {}), expiresAt: new Date(a.expiresAt).toISOString() }));
  }

  /** The person at the PC allows or refuses a waiting phone. Only Allow makes a device token. */
  respond(pairId: string, allow: boolean): boolean {
    this.sweep();
    const a = this.attempts.get(pairId);
    if (!a || a.stage !== "confirm") return false;
    if (!allow) {
      this.refuse(a, "The PC did not allow this phone.");
      return true;
    }
    if (!this.enabled()) {
      this.refuse(a, "Pairing with a Microsoft account was turned off on the PC.");
      return true;
    }
    if (this.pcChanged(a)) return true;
    const r = this.o.devices.pairApproved(a.name, a.route, { via: "microsoft", ...(a.username ? { username: a.username } : {}) });
    a.stage = "paired";
    a.result = { token: r.token, device: { id: r.device.id, name: r.device.name } };
    this.emit();
    return true;
  }

  /** The phone asks how its attempt stands. The token is given once, then the attempt is gone. */
  poll(pairId: string): MicrosoftPairPoll {
    this.sweep();
    const a = this.attempts.get(pairId);
    if (!a) return { status: "refused", error: "This pairing is unknown or has expired. Start again." };
    if (a.stage === "refused") {
      this.drop(a);
      return { status: "refused", error: a.error ?? "Refused." };
    }
    if (a.stage === "paired" && a.result) {
      this.drop(a);
      return { status: "paired", ...a.result };
    }
    return { status: "pending", stage: a.stage === "confirm" ? "confirm" : "sign-in" };
  }

  /** Tests: run the waiting polls now instead of after Microsoft's interval. */
  async tick(): Promise<void> {
    for (const a of [...this.attempts.values()]) {
      if (a.stage !== "sign-in") continue;
      clearTimeout(a.timer);
      await this.pollOnce(a);
    }
  }

  close(): void {
    this.closed = true;
    for (const a of this.attempts.values()) clearTimeout(a.timer);
    this.attempts.clear();
  }
}
