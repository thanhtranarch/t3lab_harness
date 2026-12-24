/**
 * The installer for /app from the site's own release list (/release.json, cloudflare/releaseIndex.mjs),
 * instead of api.github.com. "none" (the list has no installer for this system) and "unreachable"
 * (no list at all) are told apart, so the page does not say "not published" when it could not look.
 */

import { pickInstaller, type DesktopOs } from "../webshell/release";

interface Entry { tag: string; files: { name: string; url: string; size?: number }[] }

export type InstallerLookup =
  | { kind: "found"; installer: NonNullable<ReturnType<typeof pickInstaller>> }
  | { kind: "none" }
  | { kind: "unreachable" };

export async function siteInstaller(os: DesktopOs, f: (url: string) => Promise<Pick<Response, "ok" | "json">> = (u) => fetch(u)): Promise<InstallerLookup> {
  try {
    const res = await f("/release.json");
    if (!res.ok) return { kind: "unreachable" };
    const index = (await res.json()) as { stable?: Entry | null; beta?: Entry | null };
    // The newest stable release; while it has nothing for this system, the newest beta.
    for (const r of [index.stable, index.beta]) {
      if (!r) continue;
      const installer = pickInstaller({ tag_name: r.tag, assets: r.files.map((a) => ({ name: a.name, browser_download_url: a.url, size: a.size })) }, os);
      if (installer) return { kind: "found", installer };
    }
    return { kind: "none" };
  } catch {
    // offline, or an answer that is not the list
    return { kind: "unreachable" };
  }
}
