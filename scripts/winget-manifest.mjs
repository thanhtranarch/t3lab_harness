#!/usr/bin/env node
/**
 * Writes the winget manifest of one release (roadmap D08; docs/release.md "winget").
 *
 * Output: three YAML files, the multi-file format of microsoft/winget-pkgs:
 *   <out>/T3Lab.Harness.yaml                  version file
 *   <out>/T3Lab.Harness.installer.yaml        installer file (nullsoft, Scope: user, x64)
 *   <out>/T3Lab.Harness.locale.en-US.yaml     default locale file
 * Default <out>: release-out/v<version>/winget/.
 *
 * The release is unsigned (decision QX1, 2026-12-07): the manifest does not need a signature, and
 * nothing here signs anything. The pull request to microsoft/winget-pkgs is the owner's step;
 * this script never opens one.
 *
 * Input, either
 *   --latest <path>                       a latest.json of the release (scripts/release-manifest.mjs or
 *                                         scripts/release-local.ps1): version, installer.url, installer.sha256
 *   --version 0.2.0 --url <https://…> --sha256 <hex>   the same three values by hand
 * Options: --out <dir>, --tag <tag> (folder name under release-out, default v<version>),
 *          --release-date YYYY-MM-DD (default: pub_date of latest.json), --manifest-version 1.28.0
 *
 * Usage: node scripts/winget-manifest.mjs --latest release-out/v0.2.0/latest.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { channelOf, versionFromTag } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Highest schema folder in microsoft/winget-pkgs doc/manifest/schema when read on 2026-12-07; its
 * JSON schemas are in microsoft/winget-cli schemas/JSON/manifests/v1.28.0. The Learn page "Create
 * your package manifest" (2026-09-14) still shows 1.12.0 in its examples.
 * [ASSUMPTION] the winget-pkgs validation pipeline accepts 1.28.0 today; if a pull request is
 * refused for the version, pass --manifest-version 1.12.0 (no field used here is newer).
 */
export const MANIFEST_VERSION = "1.28.0";
export const PACKAGE_IDENTIFIER = "T3Lab.Harness";
export const DEFAULT_LOCALE = "en-US";

/** Same rule as the winget JSON schema (PackageIdentifier): 2 to 8 parts of 1–32 characters. */
const ID_RE = /^[^.\s\\/:*?"<>|\x01-\x1f]{1,32}(\.[^.\s\\/:*?"<>|\x01-\x1f]{1,32}){1,7}$/;
const SHA_RE = /^[A-Fa-f0-9]{64}$/;
const MANIFEST_VERSION_RE = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;

/**
 * Publisher and name as Tauri's NSIS installer writes them into "Add or remove programs":
 * DisplayName = productName; Publisher = bundle.publisher, else the second part of the identifier
 * ("vn.t3lab.harness" → "t3lab"). [ASSUMPTION] from Tauri's config reference for bundle.publisher;
 * check the real entry on Windows (Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*).
 */
export function appIdentity(tauriConf) {
  const name = String(tauriConf?.productName ?? "").trim();
  if (!name) throw new Error("tauri.conf.json has no productName");
  const publisher = String(tauriConf?.bundle?.publisher ?? String(tauriConf?.identifier ?? "").split(".")[1] ?? "").trim();
  if (!publisher) throw new Error("tauri.conf.json has neither bundle.publisher nor an identifier with a second part");
  const shortDescription = String(tauriConf?.bundle?.shortDescription ?? "").trim();
  return { name, publisher, shortDescription };
}

/** Checks the release values and returns them normalized (hash in upper case, as winget-pkgs writes it). */
export function releaseInput({ version, url, sha256, releaseDate }) {
  const v = versionFromTag(version);
  if (channelOf(v) !== "stable") throw new Error(`${v} is a pre-release: winget gets stable versions only.`);
  let u;
  try {
    u = new URL(String(url ?? ""));
  } catch {
    throw new Error(`The installer address is not a URL: ${url}`);
  }
  if (u.protocol !== "https:") throw new Error(`The installer address must use HTTPS: ${url}`);
  if (!/-setup(-win-x64)?\.exe$/i.test(decodeURIComponent(u.pathname))) throw new Error(`The installer address must point to the NSIS setup .exe: ${url}`);
  // A moving address ("latest") breaks the hash on the next release (winget-pkgs: Validation-Hash-Verification-Failed).
  if (!decodeURIComponent(u.pathname).includes(v)) throw new Error(`The installer address must contain the version ${v} (a versioned address that never changes): ${url}`);
  const hash = String(sha256 ?? "").trim();
  if (!SHA_RE.test(hash)) throw new Error(`The SHA-256 must be 64 hex characters: ${sha256}`);
  let date;
  if (releaseDate) {
    const d = new Date(releaseDate);
    if (Number.isNaN(d.getTime())) throw new Error(`Bad release date: ${releaseDate}`);
    date = d.toISOString().slice(0, 10);
  }
  return { version: v, url: u.href, sha256: hash.toUpperCase(), ...(date ? { releaseDate: date } : {}) };
}

/** Reads version, installer URL, hash and date from a release's latest.json. */
export function inputFromLatestJson(latest) {
  if (!latest?.installer?.url || !latest.installer.sha256) throw new Error("latest.json has no installer.url / installer.sha256");
  return { version: latest.version, url: latest.installer.url, sha256: latest.installer.sha256, releaseDate: latest.pub_date };
}

/** Warnings that do not stop the script but will likely fail the winget-pkgs checks. */
export function inputWarnings({ url }) {
  const host = new URL(url).hostname;
  const out = [];
  if (host === "github.com" || host.endsWith(".githubusercontent.com")) {
    out.push("The installer is on GitHub. While the repository is private, winget's validation cannot download it (Error-Installer-Availability): publish the file on the public web host (R2) and use that address.");
  }
  return out;
}

/** A YAML scalar: plain when safe, else a double-quoted string (JSON escapes are valid YAML). */
function scalar(value) {
  const s = String(value);
  if (/^[A-Za-z0-9][A-Za-z0-9 ._\-/:+()]*$/.test(s) && !/: |\s$|^(true|false|yes|no|on|off|null|~)$/i.test(s) && !/^[\d.]+$/.test(s)) return s;
  return JSON.stringify(s);
}

function yaml(type, manifestVersion, fields) {
  const lines = [`# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${manifestVersion}.schema.json`, ""];
  const emit = (obj, indent) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        lines.push(`${indent}${k}:`);
        for (const item of v) {
          if (item && typeof item === "object") {
            const [first, ...rest] = Object.entries(item).filter(([, x]) => x !== undefined);
            lines.push(`${indent}- ${first[0]}: ${scalar(first[1])}`);
            emit(Object.fromEntries(rest), `${indent}  `);
          } else lines.push(`${indent}- ${scalar(item)}`);
        }
      } else if (v && typeof v === "object") {
        lines.push(`${indent}${k}:`);
        emit(v, `${indent}  `);
      } else lines.push(`${indent}${k}: ${scalar(v)}`);
    }
  };
  emit({ ...fields, ManifestType: type, ManifestVersion: manifestVersion }, "");
  return `${lines.join("\n")}\n`;
}

/**
 * The three manifest files as { fileName: text }.
 * input: from releaseInput(); app: from appIdentity().
 */
export function wingetManifests(input, app, { packageIdentifier = PACKAGE_IDENTIFIER, manifestVersion = MANIFEST_VERSION, locale = DEFAULT_LOCALE } = {}) {
  if (!ID_RE.test(packageIdentifier)) throw new Error(`Bad package identifier: ${packageIdentifier}`);
  if (!MANIFEST_VERSION_RE.test(manifestVersion)) throw new Error(`Bad manifest version: ${manifestVersion}`);
  const shortDescription = app.shortDescription && app.shortDescription.length >= 3 ? app.shortDescription : `${app.name} desktop app`;
  const common = { PackageIdentifier: packageIdentifier, PackageVersion: input.version };
  return {
    [`${packageIdentifier}.yaml`]: yaml("version", manifestVersion, { ...common, DefaultLocale: locale }),
    [`${packageIdentifier}.installer.yaml`]: yaml("installer", manifestVersion, {
      ...common,
      InstallerType: "nullsoft",
      Scope: "user",
      InstallModes: ["silent", "silentWithProgress"],
      UpgradeBehavior: "install",
      ReleaseDate: input.releaseDate,
      Installers: [{ Architecture: "x64", InstallerUrl: input.url, InstallerSha256: input.sha256 }],
    }),
    [`${packageIdentifier}.locale.${locale}.yaml`]: yaml("defaultLocale", manifestVersion, {
      ...common,
      PackageLocale: locale,
      Publisher: app.publisher,
      PackageName: app.name,
      // winget-pkgs: "Use Proprietary if no license information is available". The product has no licence file.
      License: "Proprietary",
      ShortDescription: shortDescription.slice(0, 256),
      Moniker: "t3lab",
      Tags: ["aec", "bim", "revit", "autocad", "ai"],
    }),
  };
}

function main() {
  const { values } = parseArgs({
    options: {
      latest: { type: "string" },
      version: { type: "string" },
      url: { type: "string" },
      sha256: { type: "string" },
      "release-date": { type: "string" },
      tag: { type: "string" },
      out: { type: "string" },
      "manifest-version": { type: "string" },
      "package-identifier": { type: "string" },
    },
  });
  const raw = values.latest ? inputFromLatestJson(JSON.parse(readFileSync(values.latest, "utf8"))) : { version: values.version, url: values.url, sha256: values.sha256 };
  if (values["release-date"]) raw.releaseDate = values["release-date"];
  if (!raw.version || !raw.url || !raw.sha256) throw new Error("Give --latest <latest.json>, or --version, --url and --sha256");
  const input = releaseInput(raw);
  const app = appIdentity(JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")));
  const files = wingetManifests(input, app, {
    ...(values["manifest-version"] ? { manifestVersion: values["manifest-version"] } : {}),
    ...(values["package-identifier"] ? { packageIdentifier: values["package-identifier"] } : {}),
  });
  const out = resolve(values.out ?? join(root, "release-out", values.tag ?? `v${input.version}`, "winget"));
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text);
  for (const w of inputWarnings(input)) console.warn(`Warning: ${w}`);
  console.log(`winget manifest for ${input.version} written to ${out}:`);
  for (const name of Object.keys(files)) console.log(`  ${name}`);
  console.log("Next (owner, on Windows): winget validate <folder>, then the winget-pkgs sandbox test and the pull request (docs/release.md \"winget\").");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
