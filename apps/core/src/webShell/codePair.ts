/**
 * Pairing the web shell with a code (roadmap/ws-web-shell.md). The usual pairing is a link the
 * Shell opens in the default browser; when the web app was installed from another browser, that
 * link never reaches it. Then the page asks for a code: the Core makes a 6-digit code, the Shell
 * shows it on this PC in its own dialog, and the user types it in the page, which gets the web id
 * and token in return. The code never goes over the network: the page reaches this Core on
 * loopback only, from the web shell's own origin (checked in server.ts).
 */
import { randomInt, timingSafeEqual } from "node:crypto";

/** How long a code stays valid. */
export const WEB_PAIR_CODE_TTL_MS = 2 * 60_000;
/** Wrong codes allowed before the code is thrown away (the page asks for a new one). */
export const WEB_PAIR_CODE_TRIES = 5;
/** A second "show the code" within this time shows the same code, without a new dialog. */
const RESHOW_AFTER_MS = 10_000;

export type WebPairStart = { ok: true; expiresInMs: number } | { ok: false; error: "no-shell" };
export type WebPairFinish = { ok: true } | { ok: false; error: "wrong" | "expired" | "none" };

export class WebCodePairing {
  private pending: { code: string; until: number; shownAt: number; tries: number } | undefined;

  /** `show`: puts the code in front of the user on this PC; false when it cannot (no Shell). */
  constructor(private readonly show: (code: string) => boolean, private readonly now: () => number = Date.now) {}

  /** Makes a code and shows it on this PC; an unexpired code is kept (and shown again after a while). */
  start(): WebPairStart {
    const t = this.now();
    const p = this.pending && this.pending.until > t ? this.pending : undefined;
    if (p && t - p.shownAt < RESHOW_AFTER_MS) return { ok: true, expiresInMs: p.until - t };
    const code = p?.code ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
    if (!this.show(code)) {
      this.pending = undefined;
      return { ok: false, error: "no-shell" };
    }
    this.pending = { code, until: p?.until ?? t + WEB_PAIR_CODE_TTL_MS, shownAt: t, tries: p?.tries ?? 0 };
    return { ok: true, expiresInMs: this.pending.until - t };
  }

  /** Checks a typed code; a right one is used up. */
  finish(given: string): WebPairFinish {
    const p = this.pending;
    if (!p) return { ok: false, error: "none" };
    if (p.until <= this.now()) {
      this.pending = undefined;
      return { ok: false, error: "expired" };
    }
    const typed = Buffer.from(given.replace(/\D/g, "").slice(0, 6).padEnd(6, "x"));
    if (timingSafeEqual(typed, Buffer.from(p.code))) {
      this.pending = undefined;
      return { ok: true };
    }
    p.tries += 1;
    if (p.tries >= WEB_PAIR_CODE_TRIES) this.pending = undefined;
    return { ok: false, error: "wrong" };
  }
}
