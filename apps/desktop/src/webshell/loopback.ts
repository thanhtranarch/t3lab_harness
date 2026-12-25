/**
 * The browser's permission for a page to reach programs on this PC (127.0.0.1), roadmap OC01.
 * Chrome and Edge ask the user at the first request, so the page must not send one before a click.
 * Only the name `loopback-network` is ever queried: the older `local-network-access` can crash
 * older Chrome versions. A browser that does not know the name is "unknown", never "granted".
 */
export type LoopbackPermission = "granted" | "prompt" | "denied" | "unknown";

type Status = Pick<PermissionStatus, "state"> & Partial<Pick<PermissionStatus, "addEventListener" | "removeEventListener">>;
type Nav = { permissions?: { query?: (d: never) => Promise<Status> } };

export interface LoopbackStatus {
  /** The state now. */
  get(): LoopbackPermission;
  onChange(cb: () => void): () => void;
}

const UNKNOWN: LoopbackStatus = { get: () => "unknown", onChange: () => () => {} };

export async function loopbackStatus(nav: Nav | undefined = typeof navigator === "undefined" ? undefined : (navigator as unknown as Nav)): Promise<LoopbackStatus> {
  try {
    if (typeof nav?.permissions?.query !== "function") return UNKNOWN;
    const s = await nav.permissions.query({ name: "loopback-network" } as never);
    return {
      get: () => (s.state === "granted" || s.state === "prompt" || s.state === "denied" ? s.state : "unknown"),
      onChange: (cb) => {
        s.addEventListener?.("change", cb);
        return () => s.removeEventListener?.("change", cb);
      },
    };
  } catch {
    return UNKNOWN; // TypeError: this browser does not know the name
  }
}

export type BrowserKind = "chrome" | "edge" | "firefox";

/** The browser's name, only to pick the words on screen; undefined for any other (Safari). */
export function browserKind(nav: { userAgent?: string } | undefined = typeof navigator === "undefined" ? undefined : navigator): BrowserKind | undefined {
  const ua = nav?.userAgent ?? "";
  if (/\bEdg\//.test(ua)) return "edge";
  if (/\bFirefox\//.test(ua)) return "firefox";
  if (/\bChrome\//.test(ua) && !/\bOPR\//.test(ua)) return "chrome";
  return undefined;
}
