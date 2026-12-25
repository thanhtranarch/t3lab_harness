/**
 * /release.json (roadmap AH, OC02): the newest stable and the newest beta release with their file
 * names, sizes and SHA-256, so that /app and the install scripts do not call api.github.com from the
 * user's network (GitHub limits anonymous calls per IP). The Worker asks GitHub itself, without any
 * token, and keeps the answer at the edge for a few minutes. The last good answer is kept for a day
 * and is served when GitHub does not answer.
 *
 *   { "stable": { "tag": "v1.2.3", "version": "1.2.3",
 *                 "files": [{ "name", "url", "size", "sha256"? }] } | null,
 *     "beta": ... | null }
 */

import { RELEASE_REPO } from "./routes.mjs";

const LIST = `https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=100`;
const DOWNLOADS = `https://github.com/${RELEASE_REPO}/releases/download/`;
/** A tag the release workflow publishes (not `channel-beta` or a local test tag). */
const TAG = /^v(\d+\.\d+\.\d+(-beta\.\d+)?)$/;
const INSTALLER = /(-setup-win-x64\.exe|-macos-arm64\.dmg|-linux-x86_64\.AppImage)$/;
const FRESH = 300;
const KEPT = 86400;

/** Only good answers stay at the edge. */
const edge = { cacheEverything: true, cacheTtlByStatus: { "200-299": FRESH, "300-599": 0 } };
const agent = { "User-Agent": "T3Lab-site" };

function assetsOf(release) {
  return (release.assets ?? []).filter((a) => typeof a.browser_download_url === "string" && a.browser_download_url.startsWith(DOWNLOADS));
}

/** name -> sha256 from the release's SHA256SUMS.txt; empty when it cannot be read. */
async function sums(assets, fetcher) {
  const out = new Map();
  const file = assets.find((a) => a.name === "SHA256SUMS.txt");
  if (!file) return out;
  try {
    const res = await fetcher(file.browser_download_url, { headers: agent, cf: edge });
    if (!res.ok) return out;
    for (const line of (await res.text()).split(/\r?\n/)) {
      const m = /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
      if (m) out.set(m[2], m[1].toLowerCase());
    }
  } catch {
    // no hashes from the file: GitHub's own digest, if any
  }
  return out;
}

async function entry(release, fetcher) {
  if (!release) return null;
  const assets = assetsOf(release);
  const hashes = await sums(assets, fetcher);
  return {
    tag: release.tag_name,
    version: release.tag_name.slice(1),
    files: assets.map((a) => {
      const sha256 = hashes.get(a.name) ?? /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? "")?.[1];
      return { name: a.name, url: a.browser_download_url, size: a.size, ...(sha256 ? { sha256 } : {}) };
    }),
  };
}

/** The index from GitHub's release list; throws when GitHub does not give the list. */
export async function releaseIndex(fetcher = fetch) {
  const res = await fetcher(LIST, { headers: { ...agent, Accept: "application/vnd.github+json" }, cf: edge });
  if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) throw new Error("GitHub: not a release list");
  // GitHub lists the newest first. A release without an installer (a tag with no build) is passed over.
  const usable = list.filter((r) => !r.draft && TAG.test(r.tag_name ?? "") && assetsOf(r).some((a) => INSTALLER.test(a.name)));
  const beta = (r) => r.prerelease || r.tag_name.includes("-beta.");
  return { stable: await entry(usable.find((r) => !beta(r)), fetcher), beta: await entry(usable.find(beta), fetcher) };
}

const json = (body, status, cacheControl) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cacheControl },
});

/** The answer to GET /release.json. `store` is the Worker's cache (absent in tests and locally). */
export async function releaseResponse(url, fetcher = fetch, store = globalThis.caches?.default) {
  const key = new Request(new URL("/release.json?last-good", url));
  try {
    const index = await releaseIndex(fetcher);
    await store?.put(key, json(index, 200, `public, max-age=${KEPT}`)).catch(() => {});
    return json(index, 200, `public, max-age=${FRESH}`);
  } catch {
    const last = await store?.match(key).catch(() => undefined);
    if (last) return json(await last.json(), 200, "no-store");
    return json({ error: "Could not reach GitHub Releases." }, 502, "no-store");
  }
}
