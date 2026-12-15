#!/usr/bin/env node
/**
 * Moves the offline fallback in addins.lock.json to a newer release of the Revit / AutoCAD add-in
 * (.github/workflows/addins-bump.yml). Users get the newest GitHub release at install time anyway
 * (apps/core/src/hosts/install.ts); the lock is what Install takes when GitHub cannot be reached,
 * update checks are off, GitHub publishes no digest, or IT put the zip in data/hosts/downloads/<tag>/.
 *
 *   node scripts/addins-bump.mjs                      checks the latest release of both add-in repositories
 *   node scripts/addins-bump.mjs --repo thanhtranarch/t3lab_mcp-revit --tag v1.2.0
 *
 * For each host it downloads the asset of the latest (or the given) release and computes its SHA-256,
 * also when the tag is the pinned one: the add-in repositories re-publish the zip under the same tag
 * (gh release upload --clobber), so a tag's hash can change. When the tag is newer, or the same tag
 * now has another SHA-256, it takes the size, reads the version from the zip's manifest.json, copies the zip's
 * tools_snapshot.json to apps/core/test/fixtures/addins/<host>-<tag>-<sha7>.tools_snapshot.json
 * (<sha7>: the first 7 hex digits of the zip's SHA-256, so a re-published tag gets a new name; the
 * old copy is removed) and rewrites the lock. Prints one line per host and, last, a JSON summary
 * {"changed": [...]} for the workflow. The contract test (apps/core/test/hostContract.test.ts)
 * then shows whether the Harness's tool mapping still fits the new release (a recent known release,
 * not what users get).
 * Reads the zip with `tar -xOf` (bsdtar: Windows 10+ has it as System32	ar.exe, macOS has it; on Linux install libarchive-tools
 * or unzip, which is used when tar cannot read zips). GITHUB_TOKEN (optional) raises the API rate limit.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The bsdtar that reads zip files: the Windows one by full path (Git for Windows puts a GNU tar first on PATH, which cannot). */
export function zipTool(platform = process.platform, env = process.env) {
  return platform === "win32" ? join(env.SystemRoot ?? env.windir ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

/** One file out of a zip, as bytes. */
export function readFromZip(zipFile, name, platform = process.platform) {
  const opts = { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] };
  try {
    return execFileSync(zipTool(platform), ["-xOf", zipFile, name], opts);
  } catch (err) {
    // GNU tar (Linux) cannot read zips: fall back to unzip when it is there.
    if (platform === "win32") throw err;
    return execFileSync("unzip", ["-p", zipFile, name], opts);
  }
}

export const LOCK = join(root, "packages/protocol/src/addins.lock.json");
export const FIXTURES = join(root, "apps/core/test/fixtures/addins");

/** Where the zip keeps its manifest and tool snapshot, per host. */
export const LAYOUT = {
  revit: { manifest: "T3LabRevitMCP/manifest.json", snapshot: "T3LabRevitMCP/bridge/tools_snapshot.json" },
  autocad: { manifest: "manifest.json", snapshot: "T3LabCAD/tools_snapshot.json" },
};

/** Dotted versions compared numerically ("v1.10.0" > "1.9.2"); a suffix after "-" or "+" is ignored. */
export function compareVersions(a, b) {
  const p = (v) => String(v).replace(/^v/, "").split(/[-+]/)[0].split(".").map((x) => Number.parseInt(x, 10) || 0);
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

/** The host of an add-in repository in the lock, or undefined. */
export function hostOfRepo(lock, repo) {
  return Object.entries(lock.hosts).find(([, l]) => l.repo.toLowerCase() === String(repo).toLowerCase())?.[0];
}

/**
 * The new lock entry for a release, or undefined when it is older than the fallback, or the same
 * tag with the same SHA-256. The same tag with another SHA-256 (re-published) gives a new entry.
 * There is no version range to move: the wire protocol (minProtocol–maxProtocol) decides compatibility.
 */
export function bumpEntry(old, { tag, sha256, size, version, host }) {
  const order = compareVersions(tag, old.tag);
  if (order < 0 || (order === 0 && sha256 === old.sha256)) return undefined;
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`Bad SHA-256 for ${tag}`);
  if (`v${version}` !== tag) throw new Error(`The release ${tag} says version ${version} in its manifest.json`);
  const { maxVersionExclusive: _dropped, ...rest } = old;
  return {
    ...rest,
    tag,
    sha256,
    size,
    version,
    snapshotFixture: `${host}-${tag}-${sha256.slice(0, 7)}.tools_snapshot.json`,
  };
}

async function api(path) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "t3lab-addins-bump" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return res.json();
}

async function main() {
  const { values } = parseArgs({ options: { repo: { type: "string" }, tag: { type: "string" } } });
  const lock = JSON.parse(readFileSync(LOCK, "utf8"));
  if (values.tag !== undefined && !/^v\d+\.\d+\.\d+$/.test(values.tag)) throw new Error(`"${values.tag}" is not a release tag (vX.Y.Z)`);
  if (values.tag !== undefined && !values.repo) throw new Error("--tag needs --repo");
  const targets = values.repo ? [[hostOfRepo(lock, values.repo), values.tag]] : Object.keys(lock.hosts).map((h) => [h, undefined]);
  const changed = [];
  for (const [host, wanted] of targets) {
    if (!host) throw new Error(`${values.repo} is not an add-in repository in addins.lock.json`);
    const old = lock.hosts[host];
    const rel = wanted ? await api(`/repos/${old.repo}/releases/tags/${encodeURIComponent(wanted)}`) : await api(`/repos/${old.repo}/releases/latest`);
    const tag = rel.tag_name;
    if (compareVersions(tag, old.tag) < 0) {
      console.log(`${host}: the fallback ${old.tag} stays (the release asked for is older: ${tag}).`);
      continue;
    }
    const asset = (rel.assets ?? []).find((a) => a.name === old.asset);
    if (!asset) throw new Error(`${old.repo} ${tag} has no ${old.asset}`);
    const res = await fetch(asset.browser_download_url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Download of ${asset.browser_download_url} failed: ${res.status}`);
    const zip = Buffer.from(await res.arrayBuffer());
    const dir = mkdtempSync(join(tmpdir(), "t3-bump-"));
    try {
      const file = join(dir, old.asset);
      writeFileSync(file, zip);
      const read = (name) => readFromZip(file, name);
      const manifest = JSON.parse(read(LAYOUT[host].manifest).toString("utf8"));
      const entry = bumpEntry(old, { tag, sha256: createHash("sha256").update(zip).digest("hex"), size: zip.length, version: manifest.version, host });
      if (!entry) {
        console.log(`${host}: ${old.tag} is current, same SHA-256.`);
        continue;
      }
      writeFileSync(join(FIXTURES, entry.snapshotFixture), read(LAYOUT[host].snapshot));
      if (old.snapshotFixture !== entry.snapshotFixture) rmSync(join(FIXTURES, old.snapshotFixture), { force: true });
      lock.hosts[host] = entry;
      const republished = tag === old.tag;
      changed.push({ host, from: old.tag, to: tag, sha256: entry.sha256, ...(republished ? { republished: true, oldSha256: old.sha256 } : {}) });
      console.log(republished ? `${host}: ${tag} was re-published: SHA-256 ${old.sha256} -> ${entry.sha256}` : `${host}: ${old.tag} -> ${tag} (SHA-256 ${entry.sha256}, ${zip.length} bytes)`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (changed.length) writeFileSync(LOCK, JSON.stringify(lock, null, 2) + "\n");
  console.log(JSON.stringify({ changed }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${err.message}` : `Error: ${err.message}`);
    process.exit(1);
  });
}
