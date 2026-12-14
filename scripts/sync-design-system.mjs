/**
 * The T3Lab design system (github.com/thanhtranarch/t3lab-designsystem) is the one source of the
 * harness's tokens, component CSS and assistant icons. This repo keeps a pinned copy of the few files
 * it loads in design/t3lab-designsystem/, never edited by hand; design/design-system.lock.json names
 * the commit and the sha256 of each file.
 *
 *   node scripts/sync-design-system.mjs --check   offline: every copied file matches the lock (CI, via
 *                                                 scripts/test/design-system.test.mjs)
 *   node scripts/sync-design-system.mjs [<ref>]   fetch <ref> (a commit, tag or branch; default the
 *                                                 locked commit) with git, copy the files, rewrite the
 *                                                 lock. Needs read access to the design-system repo.
 *
 * To change a token or a component: change it in the design-system repo, then run this with the new
 * commit or tag and commit both the copied files and the lock.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const LOCK = "design/design-system.lock.json";

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

export function readLock(root = repoRoot) {
  return JSON.parse(readFileSync(join(root, LOCK), "utf8"));
}

/** Problems with the copied files, as sentences; empty when every file matches the lock. */
export function checkCopies(root = repoRoot) {
  const lock = readLock(root);
  const problems = [];
  if (!/^[0-9a-f]{40}$/.test(lock.commit ?? "")) problems.push(`${LOCK}: "commit" is not a full commit id`);
  for (const [from, { to, sha256: want }] of Object.entries(lock.files ?? {})) {
    const p = join(root, to);
    if (!existsSync(p)) problems.push(`${to} is missing (copy of ${from})`);
    else if (sha256(readFileSync(p)) !== want)
      problems.push(`${to} differs from ${from} at ${lock.commit.slice(0, 7)}: edit it in the design-system repo, then run node scripts/sync-design-system.mjs <ref>`);
  }
  return problems;
}

function pull(ref) {
  const lock = readLock();
  const tmp = mkdtempSync(join(tmpdir(), "t3-ds-"));
  const git = (...args) => execFileSync("git", ["-C", tmp, ...args], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    git("init", "-q");
    git("fetch", "-q", "--depth", "1", lock.repo, ref);
    const commit = git("rev-parse", "FETCH_HEAD").toString().trim();
    const show = (path) => git("show", `FETCH_HEAD:${path}`);
    const files = {};
    for (const [from, { to }] of Object.entries(lock.files)) {
      const buf = show(from);
      writeFileSync(join(repoRoot, to), buf);
      files[from] = { to, sha256: sha256(buf) };
    }
    const version = JSON.parse(show("package.json").toString()).version;
    writeFileSync(join(repoRoot, LOCK), JSON.stringify({ ...lock, version, commit, files }, null, 2) + "\n");
    console.log(`Design system ${version} (${commit.slice(0, 7)}): ${Object.keys(files).length} files copied.`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (arg === "--check") {
    const problems = checkCopies();
    for (const p of problems) console.error(p);
    if (problems.length) process.exit(1);
    console.log("Design-system copies match the lock.");
  } else {
    pull(arg ?? readLock().commit);
  }
}
