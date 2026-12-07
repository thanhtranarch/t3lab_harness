// Tests for the signature audit of the PE files in a build (scripts/signature-audit.mjs): node --test scripts/test/
// What this cannot test: Get-AuthenticodeSignature itself (Windows only); a fake PowerShell stands in for it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { addAuthenticode, auditFolder, auditPaths, auditTable, auditVerdict, hasPeSignature, kindOf } from "../signature-audit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * A tiny PE32+ file: DOS header (MZ, e_lfanew = 64), "PE\0\0", an empty COFF header, and an
 * optional header with 16 data directories. `signed` fills directory 4 (the certificate table).
 */
function tinyPe(signed, magic = 0x20b) {
  const plus = magic === 0x20b;
  const opt = 64 + 24;
  const dirs = opt + (plus ? 112 : 96);
  const buf = Buffer.alloc(dirs + 16 * 8 + (signed ? 16 : 0));
  buf.write("MZ", 0, "latin1");
  buf.writeUInt32LE(64, 0x3c);
  buf.write("PE\0\0", 64, "latin1");
  buf.writeUInt16LE(magic, opt);
  buf.writeUInt32LE(16, opt + (plus ? 108 : 92));
  if (signed) {
    buf.writeUInt32LE(dirs + 16 * 8, dirs + 4 * 8); // file offset of the certificate table
    buf.writeUInt32LE(16, dirs + 4 * 8 + 4); // its size
  }
  return buf;
}

/** A build folder: our app exe (signed or not), a signed node.exe, an unsigned uv.exe, a .node addon and a .cmd shim. */
function buildFolder({ appSigned }) {
  const dir = mkdtempSync(join(tmpdir(), "t3-audit-"));
  mkdirSync(join(dir, "node"));
  mkdirSync(join(dir, "uv"));
  mkdirSync(join(dir, "cli"));
  writeFileSync(join(dir, "T3Lab Harness.exe"), tinyPe(appSigned));
  writeFileSync(join(dir, "node", "node.exe"), tinyPe(true));
  writeFileSync(join(dir, "uv", "uv.exe"), tinyPe(false));
  writeFileSync(join(dir, "addon.node"), tinyPe(true, 0x10b));
  writeFileSync(join(dir, "cli", "t3lab.cmd"), "@node t3lab.mjs %*\r\n");
  writeFileSync(join(dir, "readme.txt"), "not a PE file");
  return dir;
}

describe("PE header", () => {
  it("reads the certificate table of PE32+ and PE32 files", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-audit-"));
    const write = (name, buf) => (writeFileSync(join(dir, name), buf), join(dir, name));
    assert.equal(hasPeSignature(write("signed.exe", tinyPe(true))), true);
    assert.equal(hasPeSignature(write("empty.exe", tinyPe(false))), false);
    assert.equal(hasPeSignature(write("signed32.dll", tinyPe(true, 0x10b))), true);
    assert.equal(hasPeSignature(write("empty32.dll", tinyPe(false, 0x10b))), false);
    assert.equal(hasPeSignature(write("text.exe", "MZ but nothing else")), false);
    assert.equal(hasPeSignature(write("zero.exe", "")), false);
  });

  it("knows our files from vendor files", () => {
    assert.equal(kindOf("x/t3lab-harness.exe"), "ours");
    assert.equal(kindOf("portable/T3Lab Harness/T3Lab Harness.exe"), "ours");
    assert.equal(kindOf("uninstall.exe"), "ours");
    assert.equal(kindOf("node/node.exe"), "vendor");
    assert.equal(kindOf("uv/uv.exe"), "vendor");
  });
});

describe("auditFolder", () => {
  it("lists every .exe, .dll and .node file, and ignores .cmd and other files", () => {
    const rows = auditFolder(buildFolder({ appSigned: true }));
    assert.deepEqual(rows, [
      { path: "addon.node", kind: "vendor", hasSignature: true },
      { path: "node/node.exe", kind: "vendor", hasSignature: true },
      { path: "T3Lab Harness.exe", kind: "ours", hasSignature: true },
      { path: "uv/uv.exe", kind: "vendor", hasSignature: false },
    ]);
    assert.ok(!rows.some((r) => r.path.endsWith(".cmd") || r.path.endsWith(".txt")));
  });

  it("audits single files next to folders", () => {
    const dir = buildFolder({ appSigned: false });
    const rows = auditPaths([join(dir, "T3Lab Harness.exe"), join(dir, "uv")]);
    assert.deepEqual(rows.map(({ path, kind, hasSignature }) => ({ path, kind, hasSignature })), [
      { path: "T3Lab Harness.exe", kind: "ours", hasSignature: false },
      { path: "uv/uv.exe", kind: "vendor", hasSignature: false },
    ]);
  });
});

describe("verdict and table", () => {
  const rows = [
    { path: "T3Lab Harness.exe", kind: "ours", hasSignature: false },
    { path: "uv/uv.exe", kind: "vendor", hasSignature: false },
    { path: "node/node.exe", kind: "vendor", hasSignature: true },
  ];

  it("a signed build fails on an unsigned file of ours, and notes an unsigned vendor file", () => {
    const v = auditVerdict(rows, { signed: true });
    assert.equal(v.errors.length, 1);
    assert.match(v.errors[0], /T3Lab Harness\.exe is ours/);
    assert.equal(v.notes.length, 1);
    assert.match(v.notes[0], /uv\/uv\.exe is a vendor file/);
  });

  it("--strict makes an unsigned vendor file an error", () => {
    const v = auditVerdict(rows.slice(1), { signed: true, strict: true });
    assert.equal(v.errors.length, 1);
    assert.equal(v.notes.length, 0);
  });

  it("an unsigned build only prints the table", () => {
    assert.deepEqual(auditVerdict(rows, { signed: false, strict: true }), { errors: [], notes: [] });
  });

  it("prints a Markdown table, with status and signer when Windows gave them", () => {
    const t = auditTable(rows);
    assert.match(t, /^\| File \| Kind \| Signed \|$/m);
    assert.match(t, /^\| T3Lab Harness\.exe \| ours \| \*\*no\*\* \|$/m);
    assert.match(t, /^\| node\/node\.exe \| vendor \| yes \|$/m);
    const w = auditTable([{ ...rows[2], status: "Valid", signer: "CN=OpenJS Foundation, O=OpenJS Foundation" }]);
    assert.match(w, /^\| File \| Kind \| Signed \| Status \| Signer \|$/m);
    assert.match(w, /\| Valid \| CN=OpenJS Foundation, O=OpenJS Foundation \|$/m);
  });

  it("adds status and signer from Get-AuthenticodeSignature (fake PowerShell)", () => {
    const calls = [];
    const fake = (cmd, args, env) => {
      calls.push({ cmd, args, files: JSON.parse(env.T3LAB_AUDIT_FILES) });
      return JSON.stringify([{ path: "C:\\b\\node.exe", status: "Valid", signer: "CN=OpenJS" }]);
    };
    const out = addAuthenticode([{ path: "node.exe", kind: "vendor", hasSignature: true, full: "C:\\b\\node.exe" }, { path: "a.exe", kind: "ours", hasSignature: false, full: "C:\\b\\a.exe" }], fake);
    assert.equal(calls[0].cmd, "powershell.exe");
    assert.ok(calls[0].args.at(-1).includes("Get-AuthenticodeSignature"));
    assert.deepEqual(calls[0].files, ["C:\\b\\node.exe", "C:\\b\\a.exe"]);
    assert.equal(out[0].status, "Valid");
    assert.equal(out[0].signer, "CN=OpenJS");
    assert.equal(out[1].status, undefined);
  });
});

describe("signature-audit.mjs", () => {
  const run = (args) => spawnSync(process.execPath, [join(root, "scripts/signature-audit.mjs"), ...args], { encoding: "utf8" });

  it("exits 1 for a signed build with an unsigned file of ours; 0 for an unsigned build", () => {
    const dir = buildFolder({ appSigned: false });
    const bad = run([dir, "--signed"]);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /\| T3Lab Harness\.exe \| ours \| \*\*no\*\* \|/);
    assert.match(bad.stderr, /T3Lab Harness\.exe is ours and not signed/);
    const unsigned = run([dir]);
    assert.equal(unsigned.status, 0);
    assert.doesNotMatch(unsigned.stdout, /Note:/);
  });

  it("a signed build with only an unsigned vendor file passes with a note, and fails with --strict", () => {
    const dir = buildFolder({ appSigned: true });
    const ok = run([dir, "--signed"]);
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /Note: uv\/uv\.exe is a vendor file and not signed/);
    assert.equal(run([dir, "--signed", "--strict"]).status, 1);
  });

  it("build-windows.ps1 runs the audit after the build, with --signed for a signed build", () => {
    const ps = readFileSync(join(root, "scripts/build-windows.ps1"), "utf8");
    assert.ok(ps.includes("node scripts/signature-audit.mjs @auditArgs"));
    assert.ok(ps.includes('$auditArgs += "--signed"'));
    assert.ok(ps.indexOf("signature-audit.mjs @auditArgs") > ps.indexOf('Invoke-Native "tauri build"'));
  });
});
