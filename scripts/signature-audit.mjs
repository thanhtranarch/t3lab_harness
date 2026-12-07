#!/usr/bin/env node
/**
 * Signature audit of the PE files in a build (roadmap/g-deploy.md D01): for every .exe, .dll and
 * .node file, is it Authenticode-signed, and is it ours or a vendor's?
 *
 *   node scripts/signature-audit.mjs <folder or file>… [--signed] [--strict]
 *
 * `hasSignature` comes from the PE header (data directory 4, the certificate table, is not empty),
 * so it runs on any OS. On Windows, Get-AuthenticodeSignature also adds `status` and `signer`.
 * Prints a Markdown table. With --signed (a signed build), an unsigned "ours" file is an error
 * (exit 1) and an unsigned vendor file is a note; --strict makes that an error too. Without
 * --signed (an unsigned build) it only prints the table.
 * Tests: scripts/test/signature-audit.test.mjs.
 */
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** File extensions of the PE files we look at. */
export const PE_EXTENSIONS = [".exe", ".dll", ".node"];
/**
 * Our own PE files (file names, lower case): the app exe (target/release and the portable copy)
 * and the NSIS uninstaller. Everything else (node/, uv/, …) is a vendor file.
 */
export const OUR_FILES = ["t3lab-harness.exe", "t3lab harness.exe", "uninstall.exe"];

const isPe = (name) => PE_EXTENSIONS.some((e) => name.toLowerCase().endsWith(e));

/** "ours" | "vendor" for a file name. */
export const kindOf = (file) => (OUR_FILES.includes(basename(file).toLowerCase()) ? "ours" : "vendor");

function readAt(fd, pos, len) {
  const buf = Buffer.alloc(len);
  const n = readSync(fd, buf, 0, len, pos);
  return buf.subarray(0, n);
}

/**
 * Whether a PE file has a non-empty certificate table (data directory 4). false for a file that is
 * not a valid PE file.
 */
export function hasPeSignature(file) {
  const fd = openSync(file, "r");
  try {
    const dos = readAt(fd, 0, 64);
    if (dos.length < 64 || dos.toString("latin1", 0, 2) !== "MZ") return false;
    const peAt = dos.readUInt32LE(0x3c);
    // "PE\0\0", the 20-byte COFF header, then the optional header (up to its data directories).
    const hdr = readAt(fd, peAt, 24 + 112 + 16 * 8);
    if (hdr.length < 24 + 2 || hdr.toString("latin1", 0, 4) !== "PE\0\0") return false;
    const opt = 24;
    const magic = hdr.readUInt16LE(opt);
    const [countAt, dirsAt] = magic === 0x10b ? [92, 96] : magic === 0x20b ? [108, 112] : [];
    if (countAt === undefined || hdr.length < opt + dirsAt + 5 * 8) return false;
    if (hdr.readUInt32LE(opt + countAt) <= 4) return false;
    const cert = opt + dirsAt + 4 * 8;
    return hdr.readUInt32LE(cert) !== 0 && hdr.readUInt32LE(cert + 4) !== 0;
  } finally {
    closeSync(fd);
  }
}

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && isPe(e.name)) out.push(p);
  }
  return out;
}

/** `{ path, kind, hasSignature }` for every PE file under `dir`; `path` is relative to `dir`. */
export function auditFolder(dir) {
  return walk(dir, []).map((p) => ({ path: relative(dir, p).split("\\").join("/"), kind: kindOf(p), hasSignature: hasPeSignature(p) }));
}

/** The same rows for a list of folders and single files (a file is listed by its name). */
export function auditPaths(paths) {
  const rows = [];
  for (const p of paths) {
    if (statSync(p).isDirectory()) {
      const many = paths.length > 1;
      for (const r of auditFolder(p)) rows.push({ ...r, path: many ? `${basename(p)}/${r.path}` : r.path, full: join(p, r.path) });
    } else if (isPe(p)) rows.push({ path: basename(p), kind: kindOf(p), hasSignature: hasPeSignature(p), full: p });
  }
  return rows;
}

/** The PowerShell that prints `[{ path, status, signer }]` for the files in $env:T3LAB_AUDIT_FILES (JSON). */
export const AUTHENTICODE_SCRIPT =
  "$f = $env:T3LAB_AUDIT_FILES | ConvertFrom-Json; " +
  "ConvertTo-Json -Compress -InputObject @($f | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; " +
  "[pscustomobject]@{ path = $_; status = [string]$s.Status; signer = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' } } })";

/**
 * Adds `status` and `signer` from Get-AuthenticodeSignature (Windows only). `run(cmd, args, env)`
 * returns the stdout; injected by the tests.
 */
export function addAuthenticode(rows, run = (cmd, args, env) => execFileSync(cmd, args, { encoding: "utf8", env })) {
  if (!rows.length) return rows;
  const out = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", AUTHENTICODE_SCRIPT], { ...process.env, T3LAB_AUDIT_FILES: JSON.stringify(rows.map((r) => r.full)) });
  const byPath = new Map([].concat(JSON.parse(out)).map((s) => [s.path, s]));
  return rows.map((r) => {
    const s = byPath.get(r.full);
    return s ? { ...r, status: s.status, signer: s.signer } : r;
  });
}

const cell = (v) => String(v ?? "").replace(/\|/g, "\\|");

/** The Markdown table of the rows. */
export function auditTable(rows) {
  const win = rows.some((r) => r.status !== undefined);
  const head = ["File", "Kind", "Signed", ...(win ? ["Status", "Signer"] : [])];
  const lines = [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`];
  for (const r of rows) {
    const c = [r.path, r.kind, r.hasSignature ? "yes" : "**no**", ...(win ? [r.status, r.signer] : [])];
    lines.push(`| ${c.map(cell).join(" | ")} |`);
  }
  return lines.join("\n");
}

/** `{ errors, notes }`: what fails the build. An unsigned build has neither. */
export function auditVerdict(rows, { signed = false, strict = false } = {}) {
  const errors = [];
  const notes = [];
  if (!signed) return { errors, notes };
  for (const r of rows) {
    if (r.hasSignature) continue;
    if (r.kind === "ours") errors.push(`${r.path} is ours and not signed.`);
    else (strict ? errors : notes).push(`${r.path} is a vendor file and not signed.`);
  }
  return { errors, notes };
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { signed: { type: "boolean" }, strict: { type: "boolean" } } });
  if (!positionals.length) {
    console.error("Usage: node scripts/signature-audit.mjs <folder or file>… [--signed] [--strict]");
    process.exit(2);
  }
  let rows = auditPaths(positionals.map((p) => resolve(p)));
  if (process.platform === "win32") rows = addAuthenticode(rows);
  console.log(auditTable(rows));
  const { errors, notes } = auditVerdict(rows, { signed: values.signed, strict: values.strict });
  for (const n of notes) console.log(`Note: ${n}`);
  for (const e of errors) console.error(`Error: ${e}`);
  if (errors.length) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
