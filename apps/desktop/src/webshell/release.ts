/**
 * "Use on desktop": the newest installer of the app (the Shell and the Core) from GitHub Releases,
 * for the system this page runs on: the per-user setup.exe on Windows, the .dmg on a Mac (Apple
 * silicon), the AppImage on Linux. No admin rights on any of them.
 */
export const REPO = "thanhtranarch/t3lab_harness";
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
export const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
/** All releases, newest first: used when there is no stable release yet (only betas). */
export const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=20`;
/** A version tag the release workflow publishes: v1.2.3 or v1.2.3-beta.N (not `channel-beta` or a local test tag). */
const RELEASE_TAG = /^v\d+\.\d+\.\d+(-beta\.\d+)?$/;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

export interface ReleaseAsset { name: string; browser_download_url: string; size?: number }
export interface Release { tag_name?: string; assets?: ReleaseAsset[]; draft?: boolean; prerelease?: boolean }

export type DesktopOs = "windows" | "mac" | "linux";

/** The desktop system of this browser; Windows when it cannot tell (a phone or tablet included). */
export function desktopOs(nav: { userAgent?: string; platform?: string; userAgentData?: { platform?: string } } | undefined = typeof navigator === "undefined" ? undefined : navigator): DesktopOs {
  const s = `${nav?.userAgentData?.platform ?? ""} ${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  if (/windows|win32|win64/i.test(s)) return "windows";
  if (/mac ?os|macintosh|macintel/i.test(s) && !/iphone|ipad|ipod/i.test(s)) return "mac";
  if (/linux|x11/i.test(s) && !/android/i.test(s)) return "linux";
  return "windows";
}

const INSTALLER: Record<DesktopOs, RegExp[]> = {
  windows: [/-setup-win-x64\.exe$/i, /setup\.exe$/i],
  mac: [/-macos-arm64\.dmg$/i],
  linux: [/-linux-x86_64\.AppImage$/i],
};

/** The installer of a release for one system; never a signature, an MSI (admin), an update archive or a zip. */
export function pickInstaller(release: Release | undefined, os: DesktopOs = "windows"): { url: string; name: string; version: string; size?: number } | undefined {
  const assets = (release?.assets ?? []).filter((a) => typeof a.browser_download_url === "string" && a.browser_download_url.startsWith(DOWNLOAD_PREFIX));
  let exe: ReleaseAsset | undefined;
  for (const re of INSTALLER[os]) exe ??= assets.find((a) => re.test(a.name));
  if (!exe) return undefined;
  return { url: exe.browser_download_url, name: exe.name, version: (release?.tag_name ?? "").replace(/^v/, ""), ...(exe.size ? { size: exe.size } : {}) };
}

/**
 * The newest installer, or undefined (no release yet, offline, rate limit): then the releases page.
 * The newest stable release first; while there is none (or it has no installer for this system),
 * the newest beta, so a beta can be tried from the app page.
 */
export async function latestInstaller(os: DesktopOs = desktopOs(), f: (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">> = (u, i) => fetch(u, i)) {
  const init = { headers: { accept: "application/vnd.github+json" } };
  try {
    const res = await f(LATEST_API, init);
    const stable = res.ok ? pickInstaller((await res.json()) as Release, os) : undefined;
    if (stable) return stable;
  } catch {
    // offline or refused: try the list below once
  }
  try {
    const res = await f(RELEASES_API, init);
    if (!res.ok) return undefined;
    const list = (await res.json()) as Release[];
    if (!Array.isArray(list)) return undefined;
    for (const r of list) {
      if (r.draft || !RELEASE_TAG.test(r.tag_name ?? "")) continue;
      const pick = pickInstaller(r, os);
      if (pick) return pick;
    }
  } catch {
    // offline: the releases page
  }
  return undefined;
}

/** Compares versions: true when `a` is newer than `b`. A pre-release sorts before its release (0.2.1-beta.1 < 0.2.1). */
export function newer(a: string, b: string): boolean {
  const split = (v: string) => {
    const [core = "", pre] = v.replace(/^v/, "").split("-", 2);
    return { nums: core.split(".").map((x) => Number.parseInt(x, 10) || 0), pre: pre ? pre.split(".").map((x) => Number.parseInt(x, 10) || 0) : undefined };
  };
  const pa = split(a);
  const pb = split(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d) return d > 0;
  }
  if (!pa.pre || !pb.pre) return !pa.pre && !!pb.pre;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const d = (pa.pre[i] ?? 0) - (pb.pre[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}
