#!/usr/bin/env node
/**
 * Makes the lock of one MCP catalogue package entry (docs/architecture.md 6.2, docs/release.md
 * "MCP catalogue"), for maintainers adding or updating an entry. Needs the network and uv / npm.
 *
 *   node scripts/catalog-lock.mjs uvx <package> <version> --before 2026-11-13 [--python 3.12]
 *   node scripts/catalog-lock.mjs npx <package> <version> --before 2026-11-13
 *
 * --before keeps every dependency at least as old as that date (uv --exclude-newer,
 * npm --before), so nothing newer than our two-week rule slips in through a range.
 * Prints the `runtime` object of the entry as JSON (requirements / package-lock text with sha256,
 * the wheel's sha256 or the tarball's integrity, from the registry).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { before: { type: "string" }, python: { type: "string", default: "3.12" }, command: { type: "string" }, bin: { type: "string" } } });
const [kind, pkg, version] = positionals;
if (!["uvx", "npx"].includes(kind) || !pkg || !version || !values.before) {
  console.error("usage: catalog-lock.mjs uvx|npx <package> <version> --before YYYY-MM-DD");
  process.exit(1);
}
const sha = (t) => createHash("sha256").update(t).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "t3-catalog-lock-"));
try {
  if (kind === "uvx") {
    const meta = await (await fetch(`https://pypi.org/pypi/${pkg}/${version}/json`)).json();
    const wheel = meta.urls.find((u) => u.packagetype === "bdist_wheel");
    if (!wheel) throw new Error(`${pkg} ${version} has no wheel on PyPI`);
    writeFileSync(join(dir, "in.txt"), `${pkg}==${version}\n`);
    execFileSync("uv", ["pip", "compile", join(dir, "in.txt"), "--universal", "--generate-hashes", "--no-header", "--no-annotate", "--python-version", values.python, "--exclude-newer", `${values.before}T00:00:00Z`, "-o", join(dir, "req.txt")], { stdio: ["ignore", "ignore", "inherit"] });
    const text = readFileSync(join(dir, "req.txt"), "utf8");
    // The console script; for the official servers it has the package's name.
    const command = values.command ?? pkg;
    console.log(JSON.stringify({ kind, package: pkg, version, python: values.python, wheel: { file: wheel.filename, sha256: wheel.digests.sha256 }, command, requirements: { sha256: sha(text), text } }, null, 2));
  } else {
    const meta = await (await fetch(`https://registry.npmjs.org/${pkg}/${version}`)).json();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t3lab-mcp-server", private: true, dependencies: { [pkg]: version } }, null, 2));
    execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", `--before=${values.before}`], { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });
    const text = readFileSync(join(dir, "package-lock.json"), "utf8");
    const bin = values.bin ?? (typeof meta.bin === "string" ? meta.bin : Object.values(meta.bin ?? {})[0]);
    console.log(JSON.stringify({ kind, package: pkg, version, integrity: meta.dist.integrity, bin: String(bin).replace(/^\.\//, ""), lock: { sha256: sha(text), text } }, null, 2));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
