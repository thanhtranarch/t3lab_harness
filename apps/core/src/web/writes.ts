/**
 * Writes from websites (roadmap/f-web-chats.md F.4.3; task W10): what each connection's write calls
 * are doing, for `harness_status`, and the switch that ends them.
 *
 * A web write waits for the user's approval (Allow once / Deny, in the "Web · …" chat, the
 * Approvals dock or on a phone with `approve`). The website's HTTP call returns after at most
 * 100 seconds with the "waiting" text; the approval card stays open and the write goes on here.
 * Each write runs under its own AbortSignal, not the website's request: revoking the connection,
 * turning the connector off or the IT policy turning it off aborts it, which denies the approval
 * that waits (the permission engine answers an aborted request with Deny).
 *
 * Memory only: after a restart nothing waits (the permission engine's requests are gone too).
 */

/** What became of one web write. */
export type WebWriteState = "waiting" | "running" | "staged" | "denied" | "failed";

export interface WebWriteEntry {
  id: string;
  grantId: string;
  toolId: string;
  startedAt: number;
  /** The permission request, once the approval card is up. */
  requestId?: string;
  state: WebWriteState;
  /** The change set it was staged in. */
  changeSetId?: string;
  finishedAt?: number;
}

/** Finished writes kept per connection for `harness_status`. */
const KEEP_FINISHED = 10;
/** Finished writes older than this are dropped. */
const KEEP_MS = 24 * 60 * 60_000;

export class WebWriteTracker {
  private readonly entries = new Map<string, WebWriteEntry>();
  private readonly aborts = new Map<string, AbortController>();
  private seq = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** A write starts: its entry and the signal it runs under. */
  begin(grantId: string, toolId: string): { id: string; signal: AbortSignal } {
    const id = `ww_${++this.seq}`;
    const ac = new AbortController();
    this.entries.set(id, { id, grantId, toolId, startedAt: this.now(), state: "running" });
    this.aborts.set(id, ac);
    this.prune(grantId);
    return { id, signal: ac.signal };
  }

  /** The approval card is up. */
  asked(id: string, requestId: string): void {
    const e = this.entries.get(id);
    if (e && e.state === "running") Object.assign(e, { requestId, state: "waiting" as const });
  }

  /** The user answered (Allow): the write runs. */
  resumed(id: string): void {
    const e = this.entries.get(id);
    if (e && e.state === "waiting") e.state = "running";
  }

  /** The write ended: staged (with its change set), denied or failed. */
  end(id: string, state: Exclude<WebWriteState, "waiting" | "running">, changeSetId?: string): void {
    const e = this.entries.get(id);
    this.aborts.delete(id);
    if (!e) return;
    e.state = state;
    e.finishedAt = this.now();
    if (changeSetId) e.changeSetId = changeSetId;
  }

  /** The request id of a write, when its card is up. */
  requestOf(id: string): string | undefined {
    return this.entries.get(id)?.requestId;
  }

  /** One connection's writes that wait for approval or run, and the last finished ones (newest first). */
  forGrant(grantId: string): { open: WebWriteEntry[]; finished: WebWriteEntry[] } {
    const all = [...this.entries.values()].filter((e) => e.grantId === grantId);
    const open = all.filter((e) => e.state === "waiting" || e.state === "running");
    const finished = all.filter((e) => e.finishedAt !== undefined).sort((a, b) => b.finishedAt! - a.finishedAt!).slice(0, KEEP_FINISHED);
    return { open: open.map((e) => ({ ...e })), finished: finished.map((e) => ({ ...e })) };
  }

  /** Ends the open writes of one connection (revoked): their waiting approvals are denied. Returns how many. */
  cancel(grantId: string): number {
    let n = 0;
    for (const [id, ac] of this.aborts) {
      if (this.entries.get(id)?.grantId !== grantId) continue;
      ac.abort();
      n++;
    }
    return n;
  }

  /**
   * Ends the writes of one connection that still wait for the user's answer (its mode was lowered
   * to Read-only): their approval cards are denied. A write the user already allowed is not
   * touched. Returns how many.
   */
  cancelWaiting(grantId: string): number {
    let n = 0;
    for (const [id, ac] of this.aborts) {
      const e = this.entries.get(id);
      if (e?.grantId !== grantId) continue;
      // `running` without a request id: its card is about to be asked.
      if (e.state === "waiting" || (e.state === "running" && !e.requestId)) {
        ac.abort();
        n++;
      }
    }
    return n;
  }

  /** Ends every open write (the connector or the IT policy turned it off). Returns how many. */
  cancelAll(): number {
    const n = this.aborts.size;
    for (const ac of this.aborts.values()) ac.abort();
    return n;
  }

  /** Connections that have open writes. */
  openGrants(): string[] {
    return [...new Set([...this.aborts.keys()].map((id) => this.entries.get(id)?.grantId).filter((g): g is string => !!g))];
  }

  private prune(grantId: string): void {
    const now = this.now();
    const finished = [...this.entries.values()].filter((e) => e.grantId === grantId && e.finishedAt !== undefined).sort((a, b) => b.finishedAt! - a.finishedAt!);
    finished.forEach((e, i) => {
      if (i >= KEEP_FINISHED || now - e.finishedAt! > KEEP_MS) this.entries.delete(e.id);
    });
  }
}
