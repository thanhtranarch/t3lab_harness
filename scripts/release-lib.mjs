/**
 * Release helpers (docs/release.md): version fields, tag checks, latest.json, the download page.
 * Pure functions plus small file helpers, so scripts/test/release.test.mjs can test them.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The committed updater public key starts with this until the owner sets the real one. */
export const PUBKEY_PLACEHOLDER = "REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY";
/** The updater target of the Windows build (tauri-plugin-updater: `<os>-<arch>`). */
export const WINDOWS_TARGET = "windows-x86_64";
export const REVIT_YEARS = ["2024", "2025", "2026", "2027"];
export const AUTOCAD_YEARS = ["2024", "2025", "2026", "2027"];

/**
 * The Linux and macOS files (.github/workflows/release-unix.yml), without the Autodesk add-ins.
 * `platforms`: the tauri-plugin-updater keys the file serves (it tries `<os>-<arch>-<installer>`, then
 * `<os>-<arch>`); empty for a file the updater never installs (the .dmg is for a first install).
 * The AppImage and the .deb each update themselves; the .app updates from its .app.tar.gz.
 */
export const UNIX_KINDS = [
  { kind: "appimage", name: "appimage", platforms: ["linux-x86_64-appimage", "linux-x86_64"], label: "Linux AppImage (x86_64)", note: "Any recent x86_64 distribution: chmod +x, then run. Updates itself from Settings → Updates." },
  { kind: "deb", name: "deb", platforms: ["linux-x86_64-deb"], label: "Linux .deb (Debian, Ubuntu, x86_64)", note: "sudo apt install ./<file>. Updates from Settings → Updates (asks for your password)." },
  { kind: "dmg", name: "dmg", platforms: [], label: "macOS (Apple silicon)", note: "Open, drag T3Lab Harness to Applications. Updates itself from Settings → Updates." },
  { kind: "macos-update", name: "macUpdate", platforms: ["darwin-aarch64-app", "darwin-aarch64"], label: "macOS update package (Apple silicon)", note: "What the macOS app downloads to update itself; not needed for a first install." },
];

// ── Channels ──────────────────────────────────────────────────────────────────

/**
 * A tag with a pre-release suffix (v0.2.0-beta.1) goes to the beta channel, a plain tag
 * (v0.2.0) to stable. Beta has its own latest.json and page under <base>/beta/; the versioned
 * files of both channels sit side by side under <base>/<version>/.
 */
export function channelOf(version) {
  if (!isVersion(version)) throw new Error(`"${version}" is not a version`);
  return version.includes("-") ? "beta" : "stable";
}

/** Where a channel's latest.json and download page go on the host, relative to <base>. */
export function channelLayout(channel) {
  if (channel === "stable") return { latest: "latest.json", page: "index.html", prefix: "" };
  if (channel === "beta") return { latest: "beta/latest.json", page: "beta/index.html", prefix: "beta/" };
  throw new Error(`Unknown channel ${channel}`);
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function isVersion(v) {
  return typeof v === "string" && SEMVER.test(v);
}

/** "v1.2.3" or "1.2.3" → "1.2.3"; throws on anything else. */
export function versionFromTag(tag) {
  const v = String(tag ?? "").trim().replace(/^refs\/tags\//, "").replace(/^v/, "");
  if (!isVersion(v)) throw new Error(`"${tag}" is not a release tag. Use v<major>.<minor>.<patch>, for example v0.2.0.`);
  return v;
}

/** -1, 0 or 1. Pre-releases sort before the release (1.0.0-beta.1 < 1.0.0). */
export function compareVersions(a, b) {
  const pa = SEMVER.exec(a);
  const pb = SEMVER.exec(b);
  if (!pa || !pb) throw new Error(`Cannot compare "${a}" and "${b}"`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return Math.sign(d);
  }
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  const xa = pa[4].split(".");
  const xb = pb[4].split(".");
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    if (na && nb && Number(xa[i]) !== Number(xb[i])) return Math.sign(Number(xa[i]) - Number(xb[i]));
    if (na !== nb) return na ? -1 : 1;
    if (xa[i] !== xb[i]) return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

// ── Version fields ────────────────────────────────────────────────────────────

const jsonVersion = {
  read: (t) => JSON.parse(t).version,
  write: (t, v) => {
    if (!/"version"\s*:\s*"[^"]*"/.test(t)) throw new Error("no version field");
    return t.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${v}"`);
  },
};

/** Replaces the first capture group of `re` (which must match once). */
function regexField(re) {
  return {
    read: (t) => re.exec(t)?.[2],
    write: (t, v) => {
      if (!re.test(t)) throw new Error(`pattern ${re} not found`);
      return t.replace(re, (_m, a, _old, c) => `${a}${v}${c}`);
    },
  };
}

/**
 * Every place that holds the app version. scripts/bump-version.mjs writes them all and
 * scripts/release-check.mjs fails a release when one differs from the tag.
 */
export const VERSION_FIELDS = [
  { file: "apps/desktop/src-tauri/tauri.conf.json", ...jsonVersion },
  { file: "apps/desktop/src-tauri/Cargo.toml", ...regexField(/(\[package\][^[]*?\nversion = ")([^"]*)(")/) },
  { file: "apps/desktop/src-tauri/Cargo.lock", ...regexField(/(\nname = "t3lab-harness"\nversion = ")([^"]*)(")/) },
  { file: "apps/desktop/package.json", ...jsonVersion },
  { file: "apps/core/package.json", ...jsonVersion },
  { file: "apps/cli/package.json", ...jsonVersion },
  { file: "packages/protocol/package.json", ...jsonVersion },
  { file: "apps/core/src/app.ts", ...regexField(/(export const VERSION = ")([^"]*)(")/) },
  { file: "apps/revit-addin/T3Lab.Revit.csproj", ...regexField(/(<Version>)([^<]*)(<\/Version>)/) },
  { file: "apps/revit-addin/src/App.cs", ...regexField(/(public const string AddinVersion = ")([^"]*)(")/) },
  { file: "apps/autocad-addin/Directory.Build.props", ...regexField(/(<Version>)([^<]*)(<\/Version>)/) },
  { file: "apps/autocad-addin/src/T3Lab.AutoCAD.Core/Bridge/Hello.cs", ...regexField(/(public const string AddinVersion = ")([^"]*)(")/) },
];

/** { file: version } for every version field under `root`. */
export function readVersions(root) {
  const out = {};
  for (const f of VERSION_FIELDS) out[f.file] = f.read(readFileSync(join(root, f.file), "utf8")) ?? null;
  return out;
}

/** Writes `version` into every version field under `root`; returns the files it changed. */
export function writeVersions(root, version) {
  if (!isVersion(version)) throw new Error(`"${version}" is not a version (x.y.z or x.y.z-pre.1)`);
  const changed = [];
  for (const f of VERSION_FIELDS) {
    const path = join(root, f.file);
    const before = readFileSync(path, "utf8");
    let after;
    try {
      after = f.write(before, version);
    } catch (err) {
      throw new Error(`${f.file}: ${err.message}`);
    }
    if (after !== before) {
      writeFileSync(path, after);
      changed.push(f.file);
    }
  }
  return changed;
}

/** Problems with the versions for a release of `expected`: empty when all fields match. */
export function versionProblems(versions, expected) {
  return Object.entries(versions)
    .filter(([, v]) => v !== expected)
    .map(([file, v]) => `${file} has version ${v ?? "(none)"}, the release is ${expected}`);
}

// ── Updater configuration ─────────────────────────────────────────────────────

export function isPlaceholderPubkey(pubkey) {
  return typeof pubkey !== "string" || !pubkey.trim() || pubkey.trim().startsWith(PUBKEY_PLACEHOLDER);
}

/** Checks the update URL that CI writes into the bundle; returns it trimmed. */
export function checkUpdateUrl(url) {
  const u = String(url ?? "").trim();
  if (!u) return "";
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error(`T3LAB_UPDATE_URL is not a URL: ${u}`);
  }
  if (parsed.protocol !== "https:") throw new Error(`T3LAB_UPDATE_URL must use https: ${u}`);
  if (!parsed.pathname.endsWith(".json")) throw new Error(`T3LAB_UPDATE_URL must point to the latest.json file: ${u}`);
  return u;
}

/** The overlay that `tauri build --config` merges for a release: updater artifacts and the address. */
export function releaseConfig(updateUrl) {
  return {
    bundle: { createUpdaterArtifacts: true },
    plugins: { updater: { endpoints: updateUrl ? [updateUrl] : [] } },
  };
}

// ── Release notes ─────────────────────────────────────────────────────────────

/** The body of the `## [x.y.z]` (or `## x.y.z`) section of CHANGELOG.md, without its heading. */
export function notesFromChangelog(md, version) {
  const lines = String(md).split(/\r?\n/);
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const head = new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start === -1) return "";
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join("\n").trim();
}

// ── Artifacts, latest.json and the download page ──────────────────────────────

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** Canonical file names on the web host (no spaces, version in the name). */
export function releaseFileNames(version) {
  return {
    installer: `T3Lab-Harness-${version}-setup-win-x64.exe`,
    portable: `T3Lab-Harness-${version}-portable-win-x64.zip`,
    addin: (year) => `T3Lab-Revit-Addin-${version}-Revit${year}.zip`,
    autocad: `T3Lab-AutoCAD-Plugin-${version}.zip`,
    offline: `T3Lab-Harness-${version}-offline-win-x64.zip`,
    appimage: `T3Lab-Harness-${version}-linux-x86_64.AppImage`,
    deb: `T3Lab-Harness-${version}-linux-amd64.deb`,
    dmg: `T3Lab-Harness-${version}-macos-arm64.dmg`,
    macUpdate: `T3Lab-Harness-${version}-macos-arm64.app.tar.gz`,
  };
}

function joinUrl(base, ...parts) {
  return [base.replace(/\/+$/, ""), ...parts.map((p) => encodeURIComponent(p))].join("/");
}

function checkBase(baseUrl) {
  let u;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new Error(`The public base URL is not a URL: ${baseUrl}`);
  }
  if (u.protocol !== "https:") throw new Error(`The public base URL must use https: ${baseUrl}`);
}

/**
 * latest.json for tauri-plugin-updater (static format), plus fields our UI reads:
 * `page` (download page), `installer` and `portable` (URL and SHA-256), `addins`.
 * Layout on the host: <base>/latest.json, <base>/index.html, <base>/<version>/<files>.
 *
 * `unix`: [{ kind (UNIX_KINDS), file, sha256, signature? }] from the Linux and macOS builds. A file with
 * an updater signature is added under each of its updater keys in `platforms`; every file is listed in
 * `downloads` with its SHA-256, which the Shell shows for that platform. The Windows entries stay as they are.
 */
export function buildLatestJson({ version, notes, pubDate, baseUrl, installer, portable, addins = [], autocad, offline, channel = "stable", unix = [] }) {
  if (!isVersion(version)) throw new Error(`"${version}" is not a version`);
  checkBase(baseUrl);
  if (!installer?.file || !installer.sha256) throw new Error("The installer is missing");
  const signature = String(installer.signature ?? "").trim();
  if (!signature) throw new Error("The installer has no updater signature (.sig). Was TAURI_SIGNING_PRIVATE_KEY set?");
  const date = new Date(pubDate);
  if (Number.isNaN(date.getTime())) throw new Error(`Bad pub_date: ${pubDate}`);
  const installerUrl = joinUrl(baseUrl, version, installer.file);
  const platforms = { [WINDOWS_TARGET]: { signature, url: installerUrl } };
  const downloads = unix.map((u) => {
    const k = UNIX_KINDS.find((x) => x.kind === u.kind);
    if (!k) throw new Error(`Unknown Linux/macOS file kind ${u.kind}`);
    if (!u.file || !u.sha256) throw new Error(`The ${u.kind} file is missing`);
    const url = joinUrl(baseUrl, version, u.file);
    const sig = String(u.signature ?? "").trim();
    if (k.platforms.length && !sig) throw new Error(`The ${u.kind} file has no updater signature (.sig). Was TAURI_SIGNING_PRIVATE_KEY set?`);
    for (const p of k.platforms) platforms[p] = { signature: sig, url };
    return { kind: u.kind, url, sha256: u.sha256 };
  });
  return {
    version,
    notes: notes ?? "",
    pub_date: date.toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms,
    ...(channel === "beta" ? { channel: "beta" } : {}),
    page: [baseUrl.replace(/\/+$/, ""), channelLayout(channel).page].join("/"),
    installer: { url: installerUrl, sha256: installer.sha256 },
    ...(portable ? { portable: { url: joinUrl(baseUrl, version, portable.file), sha256: portable.sha256 } } : {}),
    addins: addins.map((a) => ({ revit: a.revit, url: joinUrl(baseUrl, version, a.file), sha256: a.sha256 })),
    ...(autocad ? { autocad: { url: joinUrl(baseUrl, version, autocad.file), sha256: autocad.sha256 } } : {}),
    ...(offline ? { offline: { url: joinUrl(baseUrl, version, offline.file), sha256: offline.sha256 } } : {}),
    ...(downloads.length ? { downloads } : {}),
  };
}

/** Lines in the `sha256sum` format. */
export function sha256Sums(files) {
  return files.map((f) => `${f.sha256}  ${f.file}`).join("\n") + "\n";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function size(bytes) {
  if (!Number.isFinite(bytes)) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * A static download page in T3 Lattice styling (tokens inlined, no external requests).
 * `files`: [{ label, file, url, sha256, bytes, note }].
 */
export function downloadPage({ version, pubDate, notes, files, tokensCss, signed = false, channel = "stable", unixKinds = [], macSigned = false }) {
  const linux = unixKinds.some((k) => k === "appimage" || k === "deb");
  const mac = unixKinds.includes("dmg");
  const oses = ["Windows", ...(mac ? ["macOS"] : []), ...(linux ? ["Linux"] : [])].join(" · ");
  const rows = files
    .map(
      (f) => `      <tr>
        <td><a href="${esc(f.url)}">${esc(f.label)}</a><div class="faint">${esc(f.note ?? "")}</div></td>
        <td class="data">${esc(f.file)}</td>
        <td class="data num">${esc(size(f.bytes))}</td>
        <td class="data sha">${esc(f.sha256)}</td>
      </tr>`,
    )
    .join("\n");
  const date = new Date(pubDate).toISOString().slice(0, 10);
  return `<!doctype html>
<html lang="en" data-theme="night">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>T3Lab Harness ${esc(version)}</title>
<style>
${tokensCss.trim()}

body { margin: 0; background: var(--t3-canvas); color: var(--t3-text); font: var(--t3-fs-body)/var(--t3-lh-body) var(--t3-font-ui); }
main { max-width: 1080px; margin: var(--t3-sp-9) auto; padding: var(--t3-sp-8); background: var(--t3-surface-1); border-radius: var(--t3-r-lg); }
h1 { font: 600 var(--t3-fs-xl)/var(--t3-lh-tight) var(--t3-font-display); margin: 0 0 var(--t3-sp-3); }
h2 { font: 600 var(--t3-fs-lg)/var(--t3-lh-tight) var(--t3-font-display); margin: var(--t3-sp-8) 0 var(--t3-sp-4); }
.label { font: 600 var(--t3-fs-label)/1 var(--t3-font-display); letter-spacing: var(--t3-track-label); text-transform: uppercase; color: var(--t3-text-3); }
.muted { color: var(--t3-text-2); }
.faint { color: var(--t3-text-3); font-size: var(--t3-fs-sm); }
.data { font-family: var(--t3-font-data); font-size: var(--t3-fs-sm); }
.num { text-align: right; white-space: nowrap; }
.sha { word-break: break-all; color: var(--t3-text-2); }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; padding: var(--t3-sp-4); border-bottom: 1px solid var(--t3-line-strong); }
td { padding: var(--t3-sp-4); border-bottom: 1px solid var(--t3-line); vertical-align: top; }
a { color: var(--t3-text); font-weight: 600; }
a:focus-visible { outline: 2px solid var(--t3-focus); outline-offset: 2px; }
pre { white-space: pre-wrap; font: var(--t3-fs-sm)/var(--t3-lh-body) var(--t3-font-ui); color: var(--t3-text-2); background: var(--t3-surface-2); padding: var(--t3-sp-6); border-radius: var(--t3-r-md); margin: 0; }
ul { padding-left: var(--t3-sp-7); }
</style>
</head>
<body>
<main>
  <div class="label">T3Lab Harness · ${oses} · ${channel === "beta" ? "beta" : "stable"}</div>${
    channel === "beta" ? '\n  <p class="muted">This is a beta: try it on one PC first. Settings → Updates → Beta gets these builds; switching back to Stable keeps this version until a newer stable one comes out.</p>' : ""
  }
  <h1>Version ${esc(version)}</h1>
  <p class="muted">Released ${esc(date)}. The installer is per user and needs no admin rights. The portable zip runs from any folder and keeps its data next to the exe.</p>
  <table>
    <thead>
      <tr><th class="label">Download</th><th class="label">File</th><th class="label num">Size</th><th class="label">SHA-256</th></tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>
  <h2>Before you install</h2>
  <ul class="muted">
    <li>${
      signed
        ? "The installer, the app and the Revit add-in are code-signed by T3Lab. Windows SmartScreen may still warn for a new release until it has enough downloads; check the publisher name and the SHA-256 above."
        : 'The files are not code-signed yet, so Windows SmartScreen shows a warning on the first run. Choose <b>More info</b>, then <b>Run anyway</b>, after you have checked the SHA-256 above (PowerShell: <span class="data">Get-FileHash &lt;file&gt;</span>).'
    }</li>
    <li>The installed app updates itself when you click <b>Download and install</b> in Settings → Updates. The portable build does not: download the new zip from this page.</li>
    <li>The installer also installs the T3Lab Revit add-in for you, for every Revit 2024–2027 it finds (no admin rights). If Revit is open, restart it afterwards. The portable build installs it from Settings → Connections → <b>Install / repair add-in</b>.</li>
    <li>The add-in zips are for a manual install only: close Revit, unzip into <span class="data">%APPDATA%\\Autodesk\\Revit\\Addins\\&lt;year&gt;\\</span>, start Revit again.</li>${
      mac
        ? `\n    <li>macOS (Apple silicon, macOS 11 or later): ${macSigned ? "the app is signed and notarized by T3Lab." : 'the app is not notarized yet, so macOS says it cannot check it. After checking the SHA-256 (<span class="data">shasum -a 256 &lt;file&gt;</span>), open it once with right-click → <b>Open</b>, or run <span class="data">xattr -dr com.apple.quarantine "/Applications/T3Lab Harness.app"</span>.'} The Revit and AutoCAD add-ins are Windows only.</li>`
        : ""
    }${
      linux
        ? '\n    <li>Linux (x86_64): the AppImage runs from any folder (<span class="data">chmod +x</span> it first); the .deb installs for the whole system. Keys are kept in the Secret Service (GNOME Keyring or KWallet). The Revit and AutoCAD add-ins are Windows only.</li>'
        : ""
    }
  </ul>
  <h2>What is new</h2>
  <pre>${esc(notes || "See CHANGELOG.md.").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</pre>
</main>
</body>
</html>
`;
}

// ── Offline pack ──────────────────────────────────────────────────────────────

export const OFFLINE_FORMAT = "t3lab-offline-pack";

/**
 * The layout of an offline pack (docs/release.md "Offline pack"): what goes where, the
 * offline.json text and the SHA256SUMS.txt text. The Shell (src-tauri/src/offline.rs) checks
 * SHA256SUMS.txt against its updater signature (SHA256SUMS.txt.sig, added by CI), every file
 * against SHA256SUMS.txt, and the installer's own signature and version.
 *
 * `files`: [{ src, kind: "installer" | "signature" | "addin" | "knowledge" | "doc", dest? , bytes, sha256 }]
 */
export function offlinePackLayout({ version, created, installer, signature, addins = [], knowledge = [], readme }) {
  if (!isVersion(version)) throw new Error(`"${version}" is not a version`);
  if (!installer?.sha256 || !signature?.sha256) throw new Error("An offline pack needs the installer and its updater signature");
  const names = releaseFileNames(version);
  const safe = (p) => {
    const n = String(p).replace(/\\/g, "/");
    if (!n || n.startsWith("/") || n.split("/").some((x) => x === ".." || x === "")) throw new Error(`Bad path in the pack: ${p}`);
    return n;
  };
  const entries = [
    { ...installer, dest: `installer/${names.installer}` },
    { ...signature, dest: `installer/${names.installer}.sig` },
    ...addins.map((a) => ({ ...a, dest: `addins/${safe(a.name)}` })),
    ...knowledge.map((k) => ({ ...k, dest: `knowledge/${safe(k.name)}` })),
  ];
  const manifest = {
    format: OFFLINE_FORMAT,
    version,
    channel: channelOf(version),
    created: new Date(created).toISOString().replace(/\.\d{3}Z$/, "Z"),
    installer: `installer/${names.installer}`,
    contents: {
      addins: addins.map((a) => `addins/${safe(a.name)}`),
      knowledge: knowledge.length,
    },
  };
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  const readmeText = readme ?? `T3Lab Harness ${version} offline pack\n\nIn the app: Settings → Updates → Install from offline pack, then pick this folder or the zip.\nThe app checks SHA256SUMS.txt (signed by T3Lab), every file and the installer's signature before it runs anything.\nNew PC: run installer/${names.installer}.\n`;
  const sums = sha256Sums([
    { file: "offline.json", sha256: sha256(manifestText) },
    { file: "README.txt", sha256: sha256(readmeText) },
    ...entries.map((e) => ({ file: e.dest, sha256: e.sha256 })),
  ].sort((a, b) => (a.file < b.file ? -1 : 1)));
  return { manifest, manifestText, readmeText, entries, sums, folder: names.offline.replace(/\.zip$/, "") };
}

/** The pinned model from localEmbed.ts (repo, revision, files with sha256 and size). */
export function e5Manifest(source) {
  const block = /export const E5_SMALL[^=]*=\s*\{([\s\S]*?)\n\};/.exec(source)?.[1];
  if (!block) throw new Error("E5_SMALL not found in localEmbed.ts");
  const str = (k) => new RegExp(`${k}: "([^"]+)"`).exec(block)?.[1];
  const files = [...block.matchAll(/\{ path: "([^"]+)", sha256: "([0-9a-f]{64})", size: ([\d_]+) \}/g)].map((m) => ({ path: m[1], sha256: m[2], size: Number(m[3].replace(/_/g, "")) }));
  return { model: str("model"), repo: str("repo"), revision: str("revision"), host: str("host"), files };
}
