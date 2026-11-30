#!/usr/bin/env node
/**
 * Lays out a release for the web host (docs/release.md):
 *   <out>/latest.json             what the app's updater reads on the stable channel (plain tags, v0.2.0)
 *   <out>/beta/latest.json        the same for the beta channel (tags with a suffix, v0.2.0-beta.1)
 *   <out>/index.html, beta/index.html   download page of the channel, with SHA-256 sums
 *   <out>/<version>/…             installer, portable zip, add-in zips, offline pack, SHA256SUMS.txt, latest.json
 * Only the channel's own latest.json and page are written: a beta never replaces the stable ones.
 * The copy of latest.json inside <version>/ is what a rollback puts back at the root.
 *
 * Input (searched recursively in --in): the NSIS `*-setup.exe` with its `.sig` (from
 * TAURI_SIGNING_PRIVATE_KEY), `T3Lab-Harness-portable-win-x64.zip`, `t3lab-revit-addin-<year>.zip`,
 * optionally `t3lab-autocad-plugin.zip` and the offline pack `T3Lab-Harness-<v>-offline-win-x64.zip`.
 * Optionally the Linux and macOS files from release-unix.yml under their final names
 * (releaseFileNames: the AppImage, the .deb, the .dmg and the macOS .app.tar.gz), each updater package with its `.sig`.
 *
 * Usage: node scripts/release-manifest.mjs --version 0.2.0 --base-url https://dl.example.com/harness \
 *          --in artifacts --out site [--notes-file notes.md] [--pub-date 2026-11-27T10:00:00Z] [--signing unsigned|pfx|trusted-signing]
 *          [--channel stable|beta]   (default: from the version; a pre-release can never go to stable)
 *          [--mac-signing notarized|unsigned]
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildLatestJson, channelLayout, channelOf, downloadPage, notesFromChangelog, releaseFileNames, REVIT_YEARS, sha256, sha256Sums, UNIX_KINDS, versionFromTag } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: { version: { type: "string" }, "base-url": { type: "string" }, in: { type: "string" }, out: { type: "string" }, "notes-file": { type: "string" }, "pub-date": { type: "string" }, signing: { type: "string" }, channel: { type: "string" }, "mac-signing": { type: "string" } },
});

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

try {
  const version = versionFromTag(values.version);
  const channel = values.channel ?? channelOf(version);
  if (channel === "stable" && channelOf(version) === "beta") throw new Error(`${version} is a pre-release: it goes to the beta channel only.`);
  const layout = channelLayout(channel);
  const base = values["base-url"];
  if (!base) throw new Error("--base-url is required (the public URL of the folder that holds latest.json)");
  if (!values.in || !values.out) throw new Error("--in and --out are required");
  const files = walk(values.in);
  const one = (pred, what) => {
    const found = files.filter(pred);
    if (found.length !== 1) throw new Error(`Expected one ${what} in ${values.in}, found ${found.length}${found.length ? `: ${found.join(", ")}` : ""}`);
    return found[0];
  };
  const installerPath = one((f) => f.endsWith("-setup.exe"), "NSIS installer (*-setup.exe)");
  const sigPath = `${installerPath}.sig`;
  if (!existsSync(sigPath)) throw new Error(`No updater signature next to the installer (${basename(sigPath)}). Set TAURI_SIGNING_PRIVATE_KEY for the build.`);
  const portablePath = one((f) => basename(f) === "T3Lab-Harness-portable-win-x64.zip", "portable zip");
  const addinPaths = REVIT_YEARS.map((year) => ({ year, path: files.find((f) => basename(f) === `t3lab-revit-addin-${year}.zip`) }));
  const names = releaseFileNames(version);
  const autocadPath = files.find((f) => basename(f) === "t3lab-autocad-plugin.zip");
  const offlinePath = files.find((f) => basename(f) === names.offline);
  const out = values.out;
  rmSync(out, { recursive: true, force: true });
  const vdir = join(out, version);
  mkdirSync(vdir, { recursive: true });
  const put = (src, name) => {
    copyFileSync(src, join(vdir, name));
    const buf = readFileSync(src);
    return { file: name, sha256: sha256(buf), bytes: buf.length };
  };
  const installer = { ...put(installerPath, names.installer), signature: readFileSync(sigPath, "utf8").trim() };
  const portable = put(portablePath, names.portable);
  const addins = addinPaths.filter((a) => a.path).map((a) => ({ revit: a.year, ...put(a.path, names.addin(a.year)) }));
  const missing = addinPaths.filter((a) => !a.path).map((a) => a.year);
  if (missing.length) console.warn(`No Revit add-in zip for ${missing.join(", ")}; the release goes out without them.`);
  const autocad = autocadPath ? put(autocadPath, names.autocad) : undefined;
  const offline = offlinePath ? put(offlinePath, names.offline) : undefined;
  // Linux and macOS (optional): each file under its final name; an updater package needs its .sig.
  const unix = UNIX_KINDS.flatMap((k) => {
    const path = files.find((f) => basename(f) === names[k.name]);
    if (!path) return [];
    const sig = `${path}.sig`;
    if (k.platforms.length && !existsSync(sig)) throw new Error(`No updater signature next to ${basename(path)}. Set TAURI_SIGNING_PRIVATE_KEY for the Linux/macOS build.`);
    return [{ kind: k.kind, label: k.label, note: k.note, ...put(path, names[k.name]), ...(k.platforms.length ? { signature: readFileSync(sig, "utf8").trim() } : {}) }];
  });

  let notes = values["notes-file"] && existsSync(values["notes-file"]) ? readFileSync(values["notes-file"], "utf8").trim() : "";
  if (!notes && existsSync(join(root, "CHANGELOG.md"))) notes = notesFromChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
  const pubDate = values["pub-date"] ?? new Date().toISOString();

  const latest = buildLatestJson({ version, notes, pubDate, baseUrl: base, installer, portable, addins, channel, ...(autocad ? { autocad } : {}), ...(offline ? { offline } : {}), unix });
  const latestText = JSON.stringify(latest, null, 2) + "\n";
  writeFileSync(join(vdir, "latest.json"), latestText);
  mkdirSync(dirname(join(out, layout.latest)), { recursive: true });
  writeFileSync(join(out, layout.latest), latestText);
  writeFileSync(join(vdir, "SHA256SUMS.txt"), sha256Sums([installer, portable, ...addins, ...(autocad ? [autocad] : []), ...(offline ? [offline] : []), ...unix]));

  const tokensCss = readFileSync(join(root, "design/design-system/tokens.css"), "utf8");
  const rows = [
    { label: "Installer (recommended)", file: installer.file, url: latest.installer.url, sha256: installer.sha256, bytes: installer.bytes, note: "Per user, no admin rights. Installs the Revit add-in for every Revit year found. Updates itself from Settings → Updates." },
    { label: "Portable zip", file: portable.file, url: latest.portable.url, sha256: portable.sha256, bytes: portable.bytes, note: "Unzip and run. Keeps data next to the exe. Download new versions here." },
    ...addins.map((a, i) => ({ label: `Revit ${a.revit} add-in`, file: a.file, url: latest.addins[i].url, sha256: a.sha256, bytes: a.bytes, note: `Manual install only (the installer does it for you): unzip into %APPDATA%\\Autodesk\\Revit\\Addins\\${a.revit}\\ with Revit closed.` })),
    ...(autocad ? [{ label: "AutoCAD plug-in (2024–2027)", file: autocad.file, url: latest.autocad.url, sha256: autocad.sha256, bytes: autocad.bytes, note: "Manual install only (the installer does it for you): unzip into %APPDATA%\\Autodesk\\ApplicationPlugins\\ with AutoCAD closed." }] : []),
    ...(offline ? [{ label: "Offline pack", file: offline.file, url: latest.offline.url, sha256: offline.sha256, bytes: offline.bytes, note: "For offices without internet: installer, add-ins and the OCR / embedding files. In the app: Settings → Updates → Install from offline pack." }] : []),
    ...unix.map((u, i) => ({ label: u.label, file: u.file, url: latest.downloads[i].url, sha256: u.sha256, bytes: u.bytes, note: u.note })),
  ];
  mkdirSync(dirname(join(out, layout.page)), { recursive: true });
  writeFileSync(join(out, layout.page), downloadPage({ version, pubDate, notes, files: rows, tokensCss, channel, signed: values.signing === "pfx" || values.signing === "trusted-signing", unixKinds: unix.map((u) => u.kind), macSigned: values["mac-signing"] === "notarized" }));
  console.log(`Release ${version} (${channel}) laid out in ${out}:`);
  for (const f of walk(out)) console.log(`  ${f.slice(out.length + 1)}`);
} catch (err) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${err.message}` : `Error: ${err.message}`);
  process.exit(1);
}
