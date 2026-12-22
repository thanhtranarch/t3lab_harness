/**
 * Third-party notices for everything T3Lab Harness ships or downloads (docs/release.md "Licences").
 *
 *   shipped     npm packages in the Core, the t3lab CLI and the UI bundle (the production
 *               dependency trees of apps/core, apps/cli and apps/desktop, each with its licence
 *               text), the bundled Node.js and uv, the report fonts and the parts of Freefall in the Shell;
 *   downloaded  parts the app fetches only when the user clicks: the knowledge worker's Python
 *               wheels (every package of apps/knowledge-py/uv.lock outside the dev group), its
 *               private Python, the e5 embedding model, the MCP catalogue packages and the APS
 *               Viewer (loaded from Autodesk's CDN, not redistributed). Their licences are in
 *               scripts/third-party/downloaded.json.
 *
 *   node scripts/third-party.mjs check            fails on a production package without a licence, a
 *                                                 GPL or AGPL licence, LGPL in a shipped part, or a
 *                                                 downloaded part missing from downloaded.json (CI)
 *   node scripts/third-party.mjs json <file>      the list the UI shows (Settings → About → Licences)
 *   node scripts/third-party.mjs txt <file>       THIRD_PARTY_NOTICES.txt
 *
 * Read-only and offline: everything comes from node_modules, uv.lock and the repo.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The app parts whose production dependencies ship, and the name shown for them. */
export const SHIPPED_PARTS = { "apps/core": "Core", "apps/cli": "t3lab CLI", "apps/desktop": "UI", "packages/protocol": "Core" };

const LICENSE_FILE = /^(licen[sc]e|copying|notice|ofl)([-._].*)?$/i;

function readJson(p) {
  return JSON.parse(readFileSync(p, "utf8"));
}

/** The licence of a package.json: the SPDX string, or the old `licenses` array/object. */
export function licenseOf(pj) {
  if (typeof pj.license === "string") return pj.license.trim();
  if (pj.license && typeof pj.license === "object" && pj.license.type) return String(pj.license.type);
  if (Array.isArray(pj.licenses)) return pj.licenses.map((l) => (typeof l === "string" ? l : l.type)).filter(Boolean).join(" OR ");
  return "";
}

/** Licence and notice files of a package folder, in a stable order. */
function licenseTexts(dir) {
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => LICENSE_FILE.test(n) && statSync(join(dir, n)).isFile());
  } catch {
    return [];
  }
  return names.sort().map((n) => ({ file: n, text: readFileSync(join(dir, n), "utf8").replace(/\r\n/g, "\n").trim() }));
}

/** Finds `name` from `fromDir` the way Node does (node_modules folders up the tree). */
function resolvePackage(fromDir, name) {
  let d = fromDir;
  for (;;) {
    const p = join(d, "node_modules", name, "package.json");
    if (existsSync(p)) return dirname(realpathSync(p));
    const up = dirname(d);
    if (up === d) return undefined;
    d = up;
  }
}

/**
 * The production dependency trees of `parts` (folders with a package.json): dependencies and the
 * optional dependencies that are installed, recursively. Workspace packages (ours) are walked
 * but not listed.
 */
export function npmTree(root = repoRoot, parts = Object.keys(SHIPPED_PARTS)) {
  const found = new Map();
  const missing = [];
  const seen = new Set();
  const walk = (dir, part, depth) => {
    const key = `${dir}|${part}`;
    if (seen.has(key)) return;
    seen.add(key);
    const pj = readJson(join(dir, "package.json"));
    const ours = !dir.includes(`${"node_modules"}`);
    if (!ours) {
      const id = `${pj.name}@${pj.version}`;
      const e = found.get(id) ?? { name: pj.name, version: pj.version, license: licenseOf(pj), homepage: typeof pj.homepage === "string" ? pj.homepage : typeof pj.repository === "string" ? pj.repository : pj.repository?.url, parts: [], texts: licenseTexts(dir) };
      if (!e.parts.includes(part)) e.parts.push(part);
      found.set(id, e);
    }
    const deps = { ...(pj.optionalDependencies ?? {}), ...(pj.dependencies ?? {}) };
    for (const name of Object.keys(deps).sort()) {
      const d = resolvePackage(dir, name);
      if (!d) {
        if (!(pj.optionalDependencies && name in pj.optionalDependencies)) missing.push(`${name} (needed by ${pj.name})`);
        continue;
      }
      walk(d, part, depth + 1);
    }
  };
  for (const p of parts) walk(join(root, p), SHIPPED_PARTS[p] ?? p, 0);
  return { packages: [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)), missing };
}

/** The packages of a uv.lock with their dependencies, optional dependencies (per extra) and dev groups. */
export function parseUvLock(text) {
  const pkgs = [];
  let cur;
  let section = "top";
  let list;
  for (const line of text.split(/\r?\n/)) {
    if (line === "[[package]]") {
      cur = { name: "", version: "", deps: [], optional: {}, dev: {} };
      pkgs.push(cur);
      section = "top";
      list = undefined;
      continue;
    }
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) {
      section = sec[1] === "package.optional-dependencies" ? "optional" : sec[1] === "package.dev-dependencies" ? "dev" : sec[1] === "package" ? "top" : "other";
      list = undefined;
      continue;
    }
    if (!cur) continue;
    const kv = /^([\w.-]+) = (.*)$/.exec(line);
    if (kv) {
      list = undefined;
      if (section === "top" && kv[1] === "name") cur.name = JSON.parse(kv[2]);
      else if (section === "top" && kv[1] === "version") cur.version = JSON.parse(kv[2]);
      else if (kv[2] === "[") {
        if (section === "top" && kv[1] === "dependencies") list = cur.deps;
        else if (section === "optional") list = cur.optional[kv[1]] = [];
        else if (section === "dev") list = cur.dev[kv[1]] = [];
      }
      continue;
    }
    if (list && /^\s+\{ name = /.test(line)) {
      const name = /name = "([^"]+)"/.exec(line)[1];
      const extra = /extra = \[([^\]]*)\]/.exec(line)?.[1]?.match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1)) ?? [];
      list.push({ name, extra });
    }
  }
  return pkgs;
}

/** Every package a user can get from uv.lock: the project's dependencies and all its extras, not the dev groups. */
export function uvRuntimePackages(text, project) {
  const pkgs = parseUvLock(text);
  const byName = new Map();
  for (const p of pkgs) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  const root = pkgs.find((p) => p.name === project);
  if (!root) throw new Error(`uv.lock has no package ${project}`);
  const out = new Map();
  const queue = [...root.deps, ...Object.values(root.optional).flat()];
  while (queue.length) {
    const d = queue.shift();
    for (const p of byName.get(d.name) ?? []) {
      const id = `${p.name}@${p.version}`;
      const extras = d.extra.flatMap((x) => p.optional[x] ?? []);
      if (out.has(id) && !extras.length) continue;
      out.set(id, { name: p.name, version: p.version });
      queue.push(...p.deps, ...extras);
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** A small SPDX expression check: OR needs one allowed side, AND both. `leafOk` decides one licence id. */
export function spdxAllowed(expr, leafOk) {
  const tokens = expr.replace(/[()]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
  let i = 0;
  const atom = () => {
    if (tokens[i] === "(") {
      i++;
      const v = or();
      i++; // ")"
      return v;
    }
    let id = tokens[i++] ?? "";
    if (tokens[i] === "WITH") {
      i++;
      id += ` WITH ${tokens[i++]}`;
    }
    return leafOk(id);
  };
  const and = () => {
    let v = atom();
    while (tokens[i] === "AND") {
      i++;
      v = atom() && v;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (tokens[i] === "OR") {
      i++;
      v = and() || v;
    }
    return v;
  };
  return tokens.length > 0 && or();
}

const isGpl = (id) => /^(A?GPL|AGPL)(-|$)/i.test(id) || /^GPL/i.test(id);
const isLgpl = (id) => /^LGPL/i.test(id);

/** Problems of the licence list; empty when everything may ship or be downloaded. */
export function licenseProblems({ shipped, downloaded, missing = [] }) {
  const problems = missing.map((m) => `not installed, so its licence cannot be read: ${m}`);
  for (const p of shipped) {
    const where = `${p.name} ${p.version} (${p.parts.join(", ")})`;
    if (!p.license || /^(UNLICENSED|UNKNOWN|SEE LICENSE IN)/i.test(p.license) && !p.texts?.length) problems.push(`${where}: no licence entry`);
    else if (!spdxAllowed(p.license.replace(/^SEE LICENSE IN .*/i, "LicenseRef-file"), (id) => !isGpl(id) && !isLgpl(id))) problems.push(`${where}: ${p.license} may not ship with the app (GPL, AGPL and LGPL are not allowed in shipped parts)`);
    else if (!p.texts?.length && !p.noTextNeeded) problems.push(`${where}: no licence text in the package`);
  }
  for (const d of downloaded) {
    const where = `${d.name}${d.version ? ` ${d.version}` : ""} (downloaded: ${d.group})`;
    if (!d.license) problems.push(`${where}: no licence entry in scripts/third-party/downloaded.json`);
    else if (!spdxAllowed(d.license, (id) => !isGpl(id) && (!isLgpl(id) || d.separateProcess === true))) problems.push(`${where}: ${d.license} is not allowed${isLgpl(d.license) ? " (LGPL only for a part that runs as a separate process)" : ""}`);
  }
  return problems;
}

/** The downloaded parts: uv.lock packages with their licence from downloaded.json, the model, the MCP catalogue and the APS Viewer. */
export function downloadedParts(root = repoRoot) {
  const table = readJson(join(root, "scripts/third-party/downloaded.json"));
  const out = [];
  for (const p of uvRuntimePackages(readFileSync(join(root, "apps/knowledge-py/uv.lock"), "utf8"), "t3lab-knowledge")) {
    const e = table.python[p.name];
    out.push({ group: "Knowledge worker (Python wheels from PyPI, installed when you turn on the worker or one of its parts)", name: p.name, version: p.version, license: e?.license ?? "", separateProcess: true, ...(e?.note ? { note: e.note } : {}), url: `https://pypi.org/project/${p.name}/${p.version}/` });
  }
  for (const x of table.other) out.push({ ...x });
  const cat = readJson(join(root, "apps/core/src/tools/catalog/builtin.json"));
  for (const e of cat.entries) {
    const rt = e.runtime ?? {};
    out.push({ group: "MCP catalogue (installed when you add the server)", name: rt.package ?? e.id, version: rt.version ?? "", license: e.license ?? "", separateProcess: true, url: rt.kind === "npx" ? `https://www.npmjs.com/package/${rt.package}/v/${rt.version}` : rt.kind === "uvx" ? `https://pypi.org/project/${rt.package}/${rt.version}/` : (e.homepage ?? "") });
  }
  return out;
}

/** Shipped parts that are not npm packages: the bundled runtimes, the report fonts and code taken into the Shell. */
export function shippedExtras(root = repoRoot) {
  const runtimes = readJson(join(root, "apps/desktop/src-tauri/runtime.json"));
  const text = (p) => (existsSync(join(root, p)) ? [{ file: p.split("/").pop(), text: readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n").trim() }] : []);
  return [
    { name: "Node.js", version: runtimes.node.version, license: "MIT", parts: ["Runtime"], homepage: "https://nodejs.org", texts: [{ file: "LICENSE", text: "The Node.js licence (MIT, with the licences of its bundled parts) is installed next to node.exe as node/LICENSE." }], noTextNeeded: true },
    { name: "uv", version: runtimes.uv.version, license: "MIT OR Apache-2.0", parts: ["Runtime"], homepage: "https://github.com/astral-sh/uv", texts: text("apps/desktop/src-tauri/licenses/uv-LICENSE-MIT") },
    { name: "Freefall (parts of the Windows desktop control helper)", version: "67d3757", license: "MIT", parts: ["Shell"], homepage: "https://github.com/walidboulanouar/freefall", texts: text("apps/desktop/src-tauri/crates/desktop-control/LICENSE-freefall") },
    { name: "Noto Sans (Latin + Vietnamese subset, PDF reports)", version: "2.015", license: "OFL-1.1", parts: ["Core"], homepage: "https://github.com/notofonts/latin-greek-cyrillic", texts: text("apps/core/assets/fonts/OFL.txt") },
  ];
}

/**
 * Licence texts for packages that ship without a licence file: the text from downloaded.json
 * (npmTexts), or the file of the main package for its per-platform binaries
 * (@napi-rs/canvas-win32-x64-msvc takes @napi-rs/canvas's).
 */
export function fillTexts(packages, npmTexts = {}) {
  for (const p of packages) {
    if (p.texts.length) continue;
    if (npmTexts[p.name]) p.texts = [{ file: "LICENSE (from scripts/third-party/downloaded.json: the package has none)", text: npmTexts[p.name] }];
    else {
      const main = packages.find((q) => q !== p && q.texts.length && q.version === p.version && p.name.startsWith(`${q.name}-`));
      if (main) p.texts = main.texts.map((t) => ({ ...t, file: `${t.file} (of ${main.name})` }));
    }
  }
  return packages;
}

export function collect(root = repoRoot) {
  const tree = npmTree(root);
  const thirdPartyDir = join(root, "scripts/third-party");
  const { npmTexts, npmTextFiles, npmLicenses = {} } = readJson(join(thirdPartyDir, "downloaded.json"));
  // Packages whose package.json has no licence field (khroma, a Mermaid dependency, ships an MIT file).
  for (const p of tree.packages) if (!p.license && typeof npmLicenses[p.name] === "string") p.license = npmLicenses[p.name];
  // The AWS SDK packages without licence files share the repository's Apache licence
  // from aws/aws-sdk-js-v3 commit 54a3d0dbe09dac8bfa05f6e0d2654bac2b85d3e1.
  const fileTexts = Object.fromEntries(Object.entries(npmTextFiles ?? {}).map(([name, file]) =>
    [name, readFileSync(join(thirdPartyDir, file), "utf8").trim()]));
  fillTexts(tree.packages, { ...npmTexts, ...fileTexts });
  return { shipped: [...tree.packages, ...shippedExtras(root)], downloaded: downloadedParts(root), missing: tree.missing };
}

/** The JSON the UI reads: no file paths, texts deduplicated by content. */
export function noticesJson(c = collect()) {
  const texts = [];
  const index = new Map();
  const ref = (t) => {
    if (!index.has(t.text)) {
      index.set(t.text, texts.length);
      texts.push(t.text);
    }
    return { file: t.file, text: index.get(t.text) };
  };
  return {
    format: "t3lab-third-party",
    shipped: c.shipped.map((p) => ({ name: p.name, version: p.version, license: p.license, parts: p.parts, ...(p.homepage ? { homepage: String(p.homepage).replace(/^git\+/, "") } : {}), texts: (p.texts ?? []).map(ref) })),
    downloaded: c.downloaded.map((d) => ({ group: d.group, name: d.name, version: d.version, license: d.license, ...(d.note ? { note: d.note } : {}), ...(d.url ? { url: d.url } : {}) })),
    texts,
  };
}

export function noticesText(c = collect()) {
  const out = ["Third-party software in T3Lab Harness.", "", "PART 1. SHIPPED WITH THE APP (Core, t3lab CLI, UI, runtimes, fonts)", ""];
  for (const p of c.shipped) {
    out.push("=".repeat(72), `${p.name} ${p.version}  (${p.license || "no licence given"})  in: ${p.parts.join(", ")}`, "");
    for (const t of p.texts ?? []) out.push(`--- ${t.file}`, t.text, "");
    if (!p.texts?.length) out.push("No licence file in the package.", "");
  }
  out.push("", "PART 2. DOWNLOADED ON YOUR CLICK (not in the installer; each keeps its own licence files)", "");
  let group = "";
  for (const d of c.downloaded) {
    if (d.group !== group) out.push("", `## ${(group = d.group)}`, "");
    out.push(`${d.name} ${d.version}  ${d.license}${d.url ? `  ${d.url}` : ""}${d.note ? `\n    ${d.note}` : ""}`);
  }
  return out.join("\n") + "\n";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, file] = process.argv.slice(2);
  const c = collect();
  if (cmd === "check") {
    const problems = licenseProblems(c);
    console.log(`${c.shipped.length} shipped parts, ${c.downloaded.length} downloaded parts.`);
    for (const p of problems) console.error(process.env.GITHUB_ACTIONS ? `::error::${p}` : `Licence problem: ${p}`);
    if (problems.length) process.exit(1);
  } else if ((cmd === "json" || cmd === "txt") && file) {
    writeFileSync(file, cmd === "json" ? JSON.stringify(noticesJson(c)) : noticesText(c));
    console.log(`Wrote ${file}`);
  } else {
    console.error("Usage: node scripts/third-party.mjs check | json <file> | txt <file>");
    process.exit(1);
  }
}
