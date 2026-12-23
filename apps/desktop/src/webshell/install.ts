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

/** Saves a downloaded file under its name (the browser's downloads). */
export function saveFile(blob: Blob, name: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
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

/** Megabytes with one decimal, for "12.3 / 47.3 MB". */
export function mb(bytes: number): string {
  return (bytes / 1048576).toFixed(1);
}

/** The install steps: download, install (the user opens the file), connect (the app runs). */
export type InstallPhase = "idle" | "downloading" | "install" | "connect" | "failed";

/** The bar's share (0-100) of the whole install: the download is the first 60, installing up to 90. */
export function overallPercent(phase: InstallPhase, p: Progress | undefined): number {
  if (phase === "downloading") return p && p.total ? Math.min(60, Math.round((60 * p.got) / p.total)) : 0;
  if (phase === "install") return 60;
  if (phase === "connect") return 90;
  return 0;
}
