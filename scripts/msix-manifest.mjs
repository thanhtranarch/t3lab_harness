#!/usr/bin/env node
/**
 * Writes AppxManifest.xml from scripts/msix/AppxManifest.xml.template (called by scripts/build-msix.ps1).
 *
 * Usage: node scripts/msix-manifest.mjs --out <file> [--version 0.2.0] [--identity-name N] [--publisher "CN=..."]
 *          [--publisher-display-name P]      (--version defaults to apps/desktop/src-tauri/tauri.conf.json)
 *        node scripts/msix-manifest.mjs --print-version [--version 0.2.0]   prints the Store version only
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fillManifest, readTemplate, storeVersion } from "./msix-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  const v = i >= 0 ? args[i + 1] : undefined;
  return v && v.trim() ? v : undefined;
};

try {
  const appVersion = opt("version") || JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")).version;
  if (args.includes("--print-version")) {
    console.log(storeVersion(appVersion));
  } else {
    const out = opt("out");
    if (!out) throw new Error("--out <file> is required.");
    const identity = {};
    if (opt("identity-name")) identity.identityName = opt("identity-name");
    if (opt("publisher")) identity.publisher = opt("publisher");
    if (opt("publisher-display-name")) identity.publisherDisplayName = opt("publisher-display-name");
    writeFileSync(out, fillManifest(readTemplate(), { appVersion, ...identity }), "utf8");
    console.log(`Wrote ${out} (package version ${storeVersion(appVersion)})`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
