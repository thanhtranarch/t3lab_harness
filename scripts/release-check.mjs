#!/usr/bin/env node
/**
 * Fails fast before a release build (docs/release.md):
 *   - the tag (or --version) is x.y.z and every version field has that version;
 *   - the updater public key is not the committed placeholder: --pubkey when given (release.yml passes the
 *     TAURI_UPDATER_PUBKEY repository variable; an empty value fails), else plugins.updater.pubkey in tauri.conf.json;
 *   - with --require-signing-key: the TAURI_SIGNING_PRIVATE_KEY environment variable is set, so the update
 *     packages can be signed (release.yml; a release without it could never be installed as an update);
 *   - T3LAB_UPDATE_URL, when set, is an https URL to a .json file;
 *   - CHANGELOG.md has a section for the version (a warning only: the tag message is used then).
 * With --write-config <file> it also writes the `tauri build --config` overlay for the release
 * (updater artifacts, the address and the --pubkey key).
 *
 * Usage: node scripts/release-check.mjs --tag v0.2.0 [--update-url https://…/latest.json] [--pubkey <key>]
 *          [--require-signing-key] [--write-config file]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkUpdateUrl, isPlaceholderPubkey, notesFromChangelog, readVersions, releaseConfig, versionFromTag, versionProblems } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    tag: { type: "string" },
    version: { type: "string" },
    "update-url": { type: "string" },
    pubkey: { type: "string" },
    "require-signing-key": { type: "boolean" },
    "write-config": { type: "string" },
  },
});
const gh = !!process.env.GITHUB_ACTIONS;
const fail = (msg) => {
  console.error(gh ? `::error::${msg}` : `Error: ${msg}`);
  process.exitCode = 1;
};

let version;
try {
  version = versionFromTag(values.tag ?? values.version);
} catch (err) {
  fail(err.message);
  process.exit(1);
}

for (const p of versionProblems(readVersions(root), version)) fail(`${p}. Run: node scripts/bump-version.mjs ${version}`);

const KEY_HELP =
  "Generate a key pair with `pnpm --filter @t3lab/desktop tauri signer generate -w ~/.tauri/t3lab-harness.key`, put the private key in the TAURI_SIGNING_PRIVATE_KEY secret (its password in TAURI_SIGNING_PRIVATE_KEY_PASSWORD) and the .pub content in the TAURI_UPDATER_PUBKEY repository variable. See docs/release.md.";
let pubkey = "";
if (values.pubkey !== undefined) {
  pubkey = values.pubkey.trim();
  if (isPlaceholderPubkey(pubkey)) fail(`The updater public key (TAURI_UPDATER_PUBKEY) is empty or the placeholder. ${KEY_HELP}`);
} else {
  const conf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
  if (isPlaceholderPubkey(conf.plugins?.updater?.pubkey)) {
    fail(`The updater public key in apps/desktop/src-tauri/tauri.conf.json (plugins.updater.pubkey) is still the placeholder. ${KEY_HELP}`);
  }
}

if (values["require-signing-key"] && !String(process.env.TAURI_SIGNING_PRIVATE_KEY ?? "").trim()) {
  fail(`TAURI_SIGNING_PRIVATE_KEY is not set, so the update packages cannot be signed and installed apps could not update. ${KEY_HELP}`);
}

let url = "";
try {
  url = checkUpdateUrl(values["update-url"] ?? process.env.T3LAB_UPDATE_URL);
} catch (err) {
  fail(err.message);
}
if (!url) console.log(gh ? "::warning::No T3LAB_UPDATE_URL: this build will have updates off (the UI says so)." : "No update URL: this build will have updates off.");

const changelog = existsSync(join(root, "CHANGELOG.md")) ? readFileSync(join(root, "CHANGELOG.md"), "utf8") : "";
if (!notesFromChangelog(changelog, version)) console.log(gh ? `::warning::CHANGELOG.md has no "## [${version}]" section; the tag message becomes the release notes.` : `CHANGELOG.md has no section for ${version}.`);

if (process.exitCode) process.exit(1);
if (values["write-config"]) {
  writeFileSync(values["write-config"], JSON.stringify(releaseConfig(url, pubkey), null, 2) + "\n");
  console.log(`Wrote ${values["write-config"]}`);
}
console.log(`Release ${version} is ready to build${url ? `; updates from ${url}` : ""}.`);
