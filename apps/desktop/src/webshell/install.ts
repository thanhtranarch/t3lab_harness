/**
 * "Use on desktop" in the web shell (roadmap/ws-web-shell.md): the installer comes from this site
 * (/download/<tag>/<file>, cloudflare/routes.mjs), which streams it from GitHub Releases, so the
 * page can show the download's progress and no GitHub page opens. A web page cannot run an
 * installer: when the file is saved, the user opens it once from the browser's downloads, and the
 * page goes on by itself when the app starts (the Core answers on this PC).
 */

import { WEB_SHELL_ORIGIN } from "@t3lab/protocol";

const RELEASE_FILE = /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/([^/]+)\/([^/]+)$/;

/** This site's address of a GitHub release file, or undefined for any other URL. */
export function siteDownloadUrl(githubUrl: string): string | undefined {
  const m = RELEASE_FILE.exec(githubUrl);
  return m ? `/download/${m[1]}/${m[2]}` : undefined;
}

export interface Progress {
  got: number;
  /** Bytes in all; 0 when the server does not say. */
  total: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "headers" | "body" | "blob">>;

/** Downloads a file and reports each chunk; throws when the server refuses or the transfer breaks. */
export async function downloadWithProgress(url: string, onProgress: (p: Progress) => void, opts: { sizeHint?: number; signal?: AbortSignal; fetch?: Fetch } = {}): Promise<Blob> {
  const f: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const res = await f(url, opts.signal ? { signal: opts.signal } : undefined);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  // A page instead of the file (the dev server, a route that is not deployed): not an installer.
  if ((res.headers.get("Content-Type") ?? "").startsWith("text/html")) throw new Error("download failed: got a web page");
  const total = Number(res.headers.get("Content-Length")) || opts.sizeHint || 0;
  if (!res.body) {
    const blob = await res.blob();
    onProgress({ got: blob.size, total: total || blob.size });
    return blob;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  onProgress({ got, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    onProgress({ got, total });
  }
  if (total && got < total) throw new Error(`download stopped at ${got} of ${total} bytes`);
  return new Blob(chunks as BlobPart[], { type: "application/octet-stream" });
}

/** The installer, ready for the user's own click (a scripted save can lose the click, and the browser then holds the file). */
export interface ReadyInstaller {
  /** The link of the Save button: the downloaded file, or GitHub's address when this site could not get it. */
  href: string;
  /** Where the browser can get the same file itself, for "Download it again". */
  again: string;
  /** False: nothing is downloaded yet, the click downloads it from GitHub. */
  fetched: boolean;
}

/** Downloads the installer through this site; when that fails, the plain GitHub link is the way. Throws only when aborted. */
export async function prepareInstaller(
  d: { url: string; size?: number },
  onProgress: (p: Progress) => void,
  opts: { signal?: AbortSignal; fetch?: Fetch; objectUrl?: (b: Blob) => string } = {},
): Promise<ReadyInstaller> {
  const github: ReadyInstaller = { href: d.url, again: d.url, fetched: false };
  const local = siteDownloadUrl(d.url);
  if (!local) return github;
  try {
    const blob = await downloadWithProgress(local, onProgress, { ...(d.size ? { sizeHint: d.size } : {}), ...(opts.signal ? { signal: opts.signal } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) });
    return { href: (opts.objectUrl ?? ((b) => URL.createObjectURL(b)))(blob), again: local, fetched: true };
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    return github; // offline, or a build without the /download route
  }
}

/** Only a plain release version may go into a command the user runs. */
const PLAIN_VERSION = /^\d+\.\d+\.\d+(-beta\.\d+)?$/;

/**
 * The PowerShell command that installs this version without the browser: the site's install.ps1
 * (scripts/install/install.ps1, copied by scripts/build-web.mjs) downloads the installer, checks its
 * SHA-256 against the release and starts the app. The version is named because the script's own
 * default is the newest stable release, and there may be only betas.
 */
export function installCommand(version: string | undefined): string | undefined {
  return version && PLAIN_VERSION.test(version) ? `$env:T3LAB_VERSION='${version}'; irm ${WEB_SHELL_ORIGIN}/install.ps1 | iex` : undefined;
}

/** The same for a Mac: the site's install.sh. Only for a release that has a .dmg (the caller checks). */
export function macInstallCommand(version: string | undefined): string | undefined {
  return version && PLAIN_VERSION.test(version) ? `curl -fsSL ${WEB_SHELL_ORIGIN}/install.sh | sh -s -- --version ${version}` : undefined;
}

/** Megabytes with one decimal, for "12.3 / 47.3 MB". */
export function mb(bytes: number): string {
  return (bytes / 1048576).toFixed(1);
}

/** The install steps: download, save (the user's click), install (the user opens the file), connect (the app runs). */
export type InstallPhase = "idle" | "downloading" | "save" | "install" | "connect" | "failed";

/** The bar's share (0-100) of the whole install: the download is the first 60, installing up to 90. */
export function overallPercent(phase: InstallPhase, p: Progress | undefined): number {
  if (phase === "downloading") return p && p.total ? Math.min(60, Math.round((60 * p.got) / p.total)) : 0;
  if (phase === "save" || phase === "install") return 60;
  if (phase === "connect") return 90;
  return 0;
}
