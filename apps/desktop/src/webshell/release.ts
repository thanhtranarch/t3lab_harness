/**
 * "Use on desktop": the newest Windows installer of the app (the Shell and the Core) from GitHub
 * Releases. Per user, no admin. The same rules as the site's download button (apps/site/desktop.js).
 */
export const REPO = "thanhtranarch/t3lab_harness";
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
export const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

export interface ReleaseAsset { name: string; browser_download_url: string; size?: number }
export interface Release { tag_name?: string; assets?: ReleaseAsset[] }

/** The per-user setup.exe of a release; never a signature, an MSI (admin) or a zip. */
export function pickInstaller(release: Release | undefined): { url: string; name: string; version: string; size?: number } | undefined {
  const assets = (release?.assets ?? []).filter((a) => typeof a.browser_download_url === "string" && a.browser_download_url.startsWith(DOWNLOAD_PREFIX));
  const exe = assets.find((a) => /-setup-win-x64\.exe$/i.test(a.name)) ?? assets.find((a) => /setup\.exe$/i.test(a.name));
  if (!exe) return undefined;
  return { url: exe.browser_download_url, name: exe.name, version: (release?.tag_name ?? "").replace(/^v/, ""), ...(exe.size ? { size: exe.size } : {}) };
}

/** The newest installer, or undefined (no release yet, offline, rate limit): then the releases page. */
export async function latestInstaller(f: (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">> = (u, i) => fetch(u, i)) {
  try {
    const res = await f(LATEST_API, { headers: { accept: "application/vnd.github+json" } });
    return res.ok ? pickInstaller((await res.json()) as Release) : undefined;
  } catch {
    return undefined;
  }
}

/** Compares dotted versions: true when `a` is newer than `b`. */
export function newer(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}
