#!/usr/bin/env node
/**
 * Sets the app version everywhere it is written (docs/release.md, step 1 of a release):
 * tauri.conf.json, Cargo.toml and Cargo.lock, the package.json files and the Core VERSION. The Revit
 * and AutoCAD add-ins have their own versions in their own repositories (installs take their newest release; addins.lock.json is the offline fallback).
 *
 * Usage: node scripts/bump-version.mjs 0.2.0
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readVersions, versionFromTag, writeVersions } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = process.argv[2];
if (!arg || arg === "--help") {
  console.log("Usage: node scripts/bump-version.mjs <version>   (for example 0.2.0)");
  console.log("Now:");
  for (const [file, v] of Object.entries(readVersions(root))) console.log(`  ${v}  ${file}`);
  process.exit(arg ? 0 : 1);
}
try {
  const version = versionFromTag(arg);
  const changed = writeVersions(root, version);
  console.log(changed.length ? `Set ${version} in:\n  ${changed.join("\n  ")}` : `Every file already has ${version}.`);
  console.log(`Next: add a "## [${version}]" section to CHANGELOG.md, commit, then: git tag -a v${version} -m "T3Lab Harness ${version}" && git push origin v${version}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
