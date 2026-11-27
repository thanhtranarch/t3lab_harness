#!/usr/bin/env node
/**
 * Fills the `knowledge/` folder of the offline pack (docs/release.md "Offline pack"). Run in CI on
 * the Windows runner (the files are for Windows x64), with the network:
 *
 *   uv-cache/   the uv cache after `uv sync --frozen --no-dev` of apps/knowledge-py: every wheel of
 *               uv.lock (RapidOCR, onnxruntime, pypdfium2, sentencepiece and their dependencies,
 *               each checked by uv against the hash in uv.lock) and the worker's build backend
 *   python/     the private CPython that uv installs (python-build-standalone, PSF licence)
 *   models/multilingual-e5-small/<revision>/   the built-in embedding model files (MIT licence,
 *               checked on 2026-11-27 at huggingface.co/api/models/intfloat/multilingual-e5-small),
 *               each checked against the SHA-256 pinned in apps/core/src/knowledge/localEmbed.ts
 *
 * The Core uses them when they are in <data>/offline/knowledge (the Shell copies them there from a
 * verified pack): uv runs with UV_OFFLINE=1 on that cache and Python, and the model is copied
 * instead of downloaded.
 *
 * Usage: node scripts/offline-knowledge.mjs --out <dir> [--uv uv]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { e5Manifest } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { out: { type: "string" }, uv: { type: "string", default: "uv" } } });
if (!values.out) {
  console.error("--out is required");
  process.exit(1);
}

const out = values.out;
mkdirSync(out, { recursive: true });
const venv = mkdtempSync(join(tmpdir(), "t3-offline-venv-"));
execFileSync(values.uv, ["sync", "--frozen", "--no-dev", "--no-editable", "--project", join(root, "apps/knowledge-py")], {
  stdio: "inherit",
  env: { ...process.env, UV_CACHE_DIR: join(out, "uv-cache"), UV_PYTHON_INSTALL_DIR: join(out, "python"), UV_PROJECT_ENVIRONMENT: venv, UV_PYTHON_PREFERENCE: "only-managed", UV_NO_PROGRESS: "1" },
});
rmSync(venv, { recursive: true, force: true });
// The cache's lock files and temporary folders are not needed offline.
for (const t of [".lock", ".tmp"]) rmSync(join(out, "uv-cache", t), { recursive: true, force: true });

const m = e5Manifest(readFileSync(join(root, "apps/core/src/knowledge/localEmbed.ts"), "utf8"));
const dir = join(out, "models", m.model, m.revision);
mkdirSync(dir, { recursive: true });
for (const f of m.files) {
  const res = await fetch(`https://${m.host}/${m.repo}/resolve/${m.revision}/${f.path}`);
  if (!res.ok) throw new Error(`${f.path}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = createHash("sha256").update(buf).digest("hex");
  if (hash !== f.sha256 || buf.length !== f.size) throw new Error(`${f.path} does not match its pinned SHA-256`);
  writeFileSync(join(dir, f.path.split("/").pop()), buf);
}
console.log(`Knowledge files for the offline pack are in ${out}`);
