#!/usr/bin/env node
/**
 * Lays out the offline pack (docs/release.md "Offline pack") for an office without internet:
 *
 *   <out>/<T3Lab-Harness-<v>-offline-win-x64>/
 *     offline.json, README.txt, SHA256SUMS.txt
 *     installer/T3Lab-Harness-<v>-setup-win-x64.exe (+ .sig, the updater signature)
 *     addins/T3Lab-Revit-Addin-<v>-Revit<year>.zip, T3Lab-AutoCAD-Plugin-<v>.zip
 *     knowledge/…   from --knowledge (scripts/offline-knowledge.mjs): wheels, Python, model files
 *
 * CI then signs SHA256SUMS.txt with the updater key (`tauri signer sign`, giving
 * SHA256SUMS.txt.sig) and zips the folder. The app refuses a pack without that signature.
 *
 * Usage: node scripts/offline-pack.mjs --version 0.2.0 --in artifacts --out offline [--knowledge dir] [--created ISO]
 * Prints the pack folder.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { offlinePackLayout, releaseFileNames, REVIT_YEARS, sha256, versionFromTag } from "./release-lib.mjs";

const { values } = parseArgs({ options: { version: { type: "string" }, in: { type: "string" }, out: { type: "string" }, knowledge: { type: "string" }, created: { type: "string" } } });

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const fileInfo = (src) => {
  const buf = readFileSync(src);
  return { src, sha256: sha256(buf), bytes: buf.length };
};

try {
  const version = versionFromTag(values.version);
  if (!values.in || !values.out) throw new Error("--in and --out are required");
  const files = walk(values.in);
  const installers = files.filter((f) => f.endsWith("-setup.exe") || f.endsWith("-setup-win-x64.exe"));
  if (installers.length !== 1) throw new Error(`Expected one installer (*-setup.exe) in ${values.in}, found ${installers.length}`);
  const installer = installers[0];
  if (!existsSync(`${installer}.sig`)) throw new Error(`No updater signature next to ${basename(installer)}. Set TAURI_SIGNING_PRIVATE_KEY for the build.`);
  const names = releaseFileNames(version);
  const addins = [
    ...REVIT_YEARS.flatMap((y) => {
      const f = files.find((p) => basename(p) === `t3lab-revit-addin-${y}.zip` || basename(p) === names.addin(y));
      return f ? [{ ...fileInfo(f), name: names.addin(y) }] : [];
    }),
    ...files.filter((p) => basename(p) === "t3lab-autocad-plugin.zip" || basename(p) === names.autocad).slice(0, 1).map((f) => ({ ...fileInfo(f), name: names.autocad })),
  ];
  const knowledge = values.knowledge && existsSync(values.knowledge) ? walk(values.knowledge).map((f) => ({ ...fileInfo(f), name: relative(values.knowledge, f).split("\\").join("/") })) : [];
  const layout = offlinePackLayout({ version, created: values.created ?? new Date().toISOString(), installer: fileInfo(installer), signature: fileInfo(`${installer}.sig`), addins, knowledge });
  const dir = join(values.out, layout.folder);
  rmSync(dir, { recursive: true, force: true });
  for (const e of layout.entries) {
    mkdirSync(dirname(join(dir, e.dest)), { recursive: true });
    copyFileSync(e.src, join(dir, e.dest));
  }
  writeFileSync(join(dir, "offline.json"), layout.manifestText);
  writeFileSync(join(dir, "README.txt"), layout.readmeText);
  writeFileSync(join(dir, "SHA256SUMS.txt"), layout.sums);
  console.log(dir);
} catch (err) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${err.message}` : `Error: ${err.message}`);
  process.exit(1);
}
