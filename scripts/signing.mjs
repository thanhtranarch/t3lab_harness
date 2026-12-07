#!/usr/bin/env node
/**
 * Authenticode signing steps for the Windows build (docs/release.md "Code signing").
 *
 *   node scripts/signing.mjs mode                     unsigned | pfx | trusted-signing | command (also to GITHUB_OUTPUT); fails when half set
 *   node scripts/signing.mjs config --out <file>      the `tauri build --config` overlay (no file when unsigned)
 *   node scripts/signing.mjs sign <file>…             signs other files the same way, before packaging
 *   node scripts/signing.mjs summary                  one line for the workflow summary
 *
 * Reads the secrets from the environment (see scripts/signing-lib.mjs). Never prints them, nor the
 * signing command (T3LAB_SIGN_COMMAND).
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pickSigntool, signFilesCommand, signingMode, signingSummary, tauriSigningConfig } from "./signing-lib.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
const gh = !!process.env.GITHUB_ACTIONS;
const [cmd, ...rest] = positionals;

function fail(msg) {
  console.error(gh ? `::error::${msg}` : `Error: ${msg}`);
  process.exit(1);
}

const { mode, problems } = signingMode(process.env);
if (problems.length) fail(`Code signing is half configured: ${problems.join(" ")} See docs/release.md "Code signing".`);

try {
  if (cmd === "mode") {
    console.log(mode);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`);
  } else if (cmd === "config") {
    if (!values.out) fail("config needs --out <file>");
    const conf = tauriSigningConfig(mode, process.env);
    if (conf) {
      writeFileSync(values.out, JSON.stringify(conf, null, 2) + "\n");
      console.log(`Wrote ${values.out} (${mode})`);
    } else console.log("Unsigned build: no signing config.");
  } else if (cmd === "sign") {
    if (!rest.length) fail("sign needs files");
    let signtool;
    if (mode === "pfx") {
      const bin = `${process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)"}\\Windows Kits\\10\\bin`;
      signtool = existsSync(bin) ? pickSigntool(bin, readdirSync(bin)) : undefined;
      if (!signtool) fail(`signtool.exe not found under ${bin} (install the Windows SDK)`);
    }
    const cmds = signFilesCommand(mode, process.env, rest, signtool);
    if (!cmds) console.log(`Unsigned build: ${rest.length} file(s) left unsigned.`);
    else {
      for (const c of cmds) execFileSync(c.cmd, c.args, { stdio: "inherit" });
      console.log(`Signed ${rest.length} file(s) (${mode}).`);
    }
  } else if (cmd === "summary") {
    const line = signingSummary(mode);
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
    if (mode === "unsigned" && gh) console.log("::warning::Unsigned: SmartScreen will warn on the first install. See docs/release.md \"Code signing\".");
  } else fail(`Unknown command ${cmd ?? "(none)"}. Use mode, config, sign or summary.`);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
