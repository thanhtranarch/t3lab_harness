/**
 * "Use on desktop": the installer of the app (the Shell and the Core) in a GitHub release, for the
 * system this page runs on: the per-user setup.exe on Windows, the .dmg on a Mac (Apple
 * silicon), the AppImage on Linux. No admin rights on any of them. Which release is the newest comes
 * from the site's own list (core/releaseIndex.ts), never from api.github.com.
 */
export const REPO = "thanhtranarch/t3lab_harness";
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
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
