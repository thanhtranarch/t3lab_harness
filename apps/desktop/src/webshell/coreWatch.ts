import type { WebPairing } from "@t3lab/protocol";
import { loopbackStatus, type LoopbackPermission, type LoopbackStatus } from "./loopback";
import { findCore, loadPairing, type CoreSearch } from "./pairing";

/**
 * Looks for the Core on this PC, and decides when it may (roadmap OC01). A look sends requests to
 * 127.0.0.1, and the first one makes the browser ask the user. So before the user's click the page
 * looks only when the permission is granted or a pairing is saved, and never when it is denied.
 */
export interface WatchState {
  /** Undefined until the browser has said. */
  permission?: LoopbackPermission;
  /** Undefined until the first look has ended. */
  search?: CoreSearch;
  /** A look is running (the browser may be asking the user now). */
  looking: boolean;
}

export const POLL_MS = 3000;
const LOOK_MS = 1500;
/** While the browser asks, the request waits for the user's answer: do not cut it short. */
const PROMPT_MS = 30_000;

export interface CoreWatch {
  /** The user clicked Use on desktop or Connect: the browser may ask now. */
  ask(): void;
  /** Something changed (a pairing arrived): look at once, if it is allowed. */
  lookNow(): void;
  stop(): void;
}

export function watchCore(onState: (s: WatchState) => void, deps: {
  status?: () => Promise<LoopbackStatus>;
  pairing?: () => WebPairing | undefined;
  find?: (p: WebPairing | undefined, timeoutMs: number) => Promise<CoreSearch>;
} = {}): CoreWatch {
  const pairing = deps.pairing ?? (() => loadPairing());
  const find = deps.find ?? ((p, ms) => findCore(p, undefined, ms));
  let status: LoopbackStatus | undefined;
  let search: CoreSearch | undefined;
  let looking = false;
  let asked = false;
  let done = false;
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off: (() => void) | undefined;

  const emit = () => onState({ ...(status ? { permission: status.get() } : {}), ...(search ? { search } : {}), looking });
  /** Drops the running look and the next one. */
  const halt = () => {
    run++;
    looking = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
  const look = async () => {
    const p = status?.get();
    if (done || p === undefined || p === "denied") return;
    const saved = pairing();
    if (p !== "granted" && !asked && !saved) return;
    halt();
    const mine = run;
    looking = true;
    emit();
    const r = await find(saved, p === "prompt" ? PROMPT_MS : LOOK_MS);
    if (mine !== run) return;
    looking = false;
    search = r;
    if (r.kind === "ready") done = true;
    // Still "prompt" after a look: the user closed the question. Do not ask again without a click.
    else if (status?.get() === "prompt") asked = false;
    else if (status?.get() !== "denied") timer = setTimeout(() => void look(), POLL_MS);
    emit();
  };
  const changed = () => {
    if (done) return;
    halt();
    if (status?.get() !== "granted") search = undefined;
    emit();
    if (status?.get() === "granted") void look();
  };

  let stopped = false;
  void (deps.status ?? loopbackStatus)().then((s) => {
    if (stopped) return;
    status = s;
    off = s.onChange(changed);
    emit();
    void look();
  });
  return {
    ask: () => {
      asked = true;
      void look();
    },
    lookNow: () => void look(),
    stop: () => {
      stopped = true;
      done = true;
      halt();
      off?.();
    },
  };
}
