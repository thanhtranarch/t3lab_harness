#!/usr/bin/env node
/**
 * Lays out a release (docs/release.md), in one of two ways.
 *
 * GitHub Releases (--github owner/repo, what .github/workflows/release.yml uses): one flat folder <out>/
 * with exactly the assets of the GitHub Release of the tag (--tag, default v<version>):
 *   the installer and its .sig, the MSI, the portable zip, the offline pack and the Linux/macOS files
 *   when present (each under its final name, see releaseFileNames), latest.json and SHA256SUMS.txt.
 * The URLs in latest.json are https://github.com/<repo>/releases/download/<tag>/<file>, and its page is the
 * release page. The stable channel reads it through releases/latest/download/latest.json, the beta channel
 * through the `channel-beta` pre-release (release.yml replaces that release's latest.json).
 *
 * A web host (--base-url):
 *   <out>/latest.json             what the app's updater reads on the stable channel (plain tags, v0.2.0)
 *   <out>/beta/latest.json        the same for the beta channel (tags with a suffix, v0.2.0-beta.1)
 *   <out>/index.html, beta/index.html   download page of the channel, with SHA-256 sums
 *   <out>/<version>/…             installer, portable zip, offline pack, SHA256SUMS.txt, latest.json
 * Only the channel's own latest.json and page are written: a beta never replaces the stable ones.
 * The copy of latest.json inside <version>/ is what a rollback puts back at the root.
 *
 * Input (searched recursively in --in): the NSIS `*-setup.exe` with its `.sig` (from
 * TAURI_SIGNING_PRIVATE_KEY), `T3Lab-Harness-portable-win-x64.zip` and optionally the offline pack
 * `T3Lab-Harness-<v>-offline-win-x64.zip` and (GitHub only) one per-machine `*.msi`. The Revit and AutoCAD
 * add-ins are not part of a release. Optionally the Linux and macOS files under their final names
 * (releaseFileNames: the AppImage, the .deb, the .dmg and the macOS .app.tar.gz), each updater package with its `.sig`.
 *
 * Usage: node scripts/release-manifest.mjs --version 0.2.0 --github thanhtranarch/t3lab_harness [--tag v0.2.0] \
 *          --in artifacts --out release-assets [--notes-file notes.md] [--pub-date 2026-11-27T10:00:00Z]
 *        node scripts/release-manifest.mjs --version 0.2.0 --base-url https://dl.example.com/harness \
 *          --in artifacts --out site [--notes-file notes.md] [--pub-date …] [--signing unsigned|pfx|trusted-signing]
 *          [--mac-signing notarized|unsigned]
 *        Both: [--channel stable|beta]   (default: from the version; a pre-release can never go to stable)
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildLatestJson, channelLayout, channelOf, downloadPage, githubRelease, notesFromChangelog, releaseFileNames, sha256, sha256Sums, UNIX_KINDS, versionFromTag } from "./release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    version: { type: "string" },
    "base-url": { type: "string" },
    github: { type: "string" },
    tag: { type: "string" },
    in: { type: "string" },
    out: { type: "string" },
    "notes-file": { type: "string" },
    "pub-date": { type: "string" },
    signing: { type: "string" },
    channel: { type: "string" },
    "mac-signing": { type: "string" },
  },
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
  const github = values.github;
  const base = values["base-url"];
  if (github && base) throw new Error("Use either --github or --base-url, not both");
  if (!github && !base) throw new Error("--github owner/repo or --base-url is required (the public URL of the folder that holds latest.json)");
  const tag = values.tag ?? `v${version}`;
  if (github && versionFromTag(tag) !== version) throw new Error(`The tag ${tag} is not version ${version}`);
  const gh = github ? githubRelease(github, tag) : undefined;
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
  const msis = github ? files.filter((f) => f.endsWith(".msi")) : [];
  if (msis.length > 1) throw new Error(`Expected at most one .msi in ${values.in}, found ${msis.length}: ${msis.join(", ")}`);
  const names = releaseFileNames(version);
  const offlinePath = files.find((f) => basename(f) === names.offline);
  const out = values.out;
  rmSync(out, { recursive: true, force: true });
  // GitHub: one flat folder of release assets. Web host: the versioned folder under <out>.
  const vdir = github ? out : join(out, version);
  mkdirSync(vdir, { recursive: true });
  const put = (src, name) => {
    copyFileSync(src, join(vdir, name));
    const buf = readFileSync(src);
    return { file: name, sha256: sha256(buf), bytes: buf.length };
  };
  // On GitHub the .sig files are release assets too (the install scripts and people can check them).
  const putSig = (src, name) => {
    if (github) copyFileSync(src, join(vdir, `${name}.sig`));
    return readFileSync(src, "utf8").trim();
  };
  const installer = { ...put(installerPath, names.installer), signature: putSig(sigPath, names.installer) };
  const portable = put(portablePath, names.portable);
  const msi = msis.length ? put(msis[0], names.msi) : undefined;
  const offline = offlinePath ? put(offlinePath, names.offline) : undefined;
  // Linux and macOS (optional): each file under its final name; an updater package needs its .sig.
  const unix = UNIX_KINDS.flatMap((k) => {
    const path = files.find((f) => basename(f) === names[k.name]);
    if (!path) return [];
    const sig = `${path}.sig`;
    if (k.platforms.length && !existsSync(sig)) throw new Error(`No updater signature next to ${basename(path)}. Set TAURI_SIGNING_PRIVATE_KEY for the Linux/macOS build.`);
    return [{ kind: k.kind, label: k.label, note: k.note, ...put(path, names[k.name]), ...(k.platforms.length ? { signature: putSig(sig, names[k.name]) } : {}) }];
  });

  let notes = values["notes-file"] && existsSync(values["notes-file"]) ? readFileSync(values["notes-file"], "utf8").trim() : "";
  if (!notes && existsSync(join(root, "CHANGELOG.md"))) notes = notesFromChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
  const pubDate = values["pub-date"] ?? new Date().toISOString();

  const where = gh ? { assetBaseUrl: gh.assetBaseUrl, pageUrl: gh.page } : { baseUrl: base };
  const latest = buildLatestJson({ version, notes, pubDate, ...where, installer, portable, channel, ...(offline ? { offline } : {}), unix });
  const latestText = JSON.stringify(latest, null, 2) + "\n";
  writeFileSync(join(vdir, "latest.json"), latestText);
  writeFileSync(join(vdir, "SHA256SUMS.txt"), sha256Sums([installer, ...(msi ? [msi] : []), portable, ...(offline ? [offline] : []), ...unix]));

  if (!github) {
    mkdirSync(dirname(join(out, layout.latest)), { recursive: true });
    writeFileSync(join(out, layout.latest), latestText);
    const tokensCss = readFileSync(join(root, "design/t3lab-designsystem/tokens.css"), "utf8");
    const rows = [
      { label: "Installer (recommended)", file: installer.file, url: latest.installer.url, sha256: installer.sha256, bytes: installer.bytes, note: "Per user, no admin rights. Updates itself from Settings → Updates. The Revit and AutoCAD add-ins install from the app (Connections)." },
      { label: "Portable zip", file: portable.file, url: latest.portable.url, sha256: portable.sha256, bytes: portable.bytes, note: "Unzip and run. Keeps data next to the exe. Download new versions here." },
      ...(offline ? [{ label: "Offline pack", file: offline.file, url: latest.offline.url, sha256: offline.sha256, bytes: offline.bytes, note: "For offices without internet: installer and the OCR / embedding files. In the app: Settings → Updates → Install from offline pack." }] : []),
      ...unix.map((u, i) => ({ label: u.label, file: u.file, url: latest.downloads[i].url, sha256: u.sha256, bytes: u.bytes, note: u.note })),
    ];
    mkdirSync(dirname(join(out, layout.page)), { recursive: true });
    writeFileSync(join(out, layout.page), downloadPage({ version, pubDate, notes, files: rows, tokensCss, channel, signed: values.signing === "pfx" || values.signing === "trusted-signing", unixKinds: unix.map((u) => u.kind), macSigned: values["mac-signing"] === "notarized" }));
  }
  console.log(`Release ${version} (${channel}${gh ? `, GitHub ${github} ${tag}` : ""}) laid out in ${out}:`);
  for (const f of walk(out)) console.log(`  ${f.slice(out.length + 1)}`);
} catch (err) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${err.message}` : `Error: ${err.message}`);
  process.exit(1);
}
