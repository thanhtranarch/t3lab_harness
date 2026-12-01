// The per-machine MSI for IT (docs/it-deployment.md): node --test scripts/test/
// Merges the configs the way `tauri build --config a --config b` does (JSON Merge Patch) and checks
// the result against the config schema shipped with @tauri-apps/cli, so no key is a guess.
// What this cannot test: WiX building the MSI and msiexec installing it (Windows only; release.yml does that).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tauriDir = join(root, "apps/desktop/src-tauri");
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const schema = read(join(root, "apps/desktop/node_modules/@tauri-apps/cli/config.schema.json"));

/** RFC 7396 JSON Merge Patch, which Tauri uses for --config files. */
function merge(target, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out = target && typeof target === "object" && !Array.isArray(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = merge(out[k], v);
  }
  return out;
}

/** A small JSON Schema check (draft-07 subset used by the Tauri schema): the errors, [] when valid. */
function check(value, s, path = "$") {
  if (s === true || s === undefined) return [];
  if (s.$ref) return check(value, schema.definitions[s.$ref.replace("#/definitions/", "")], path);
  const errs = [];
  for (const sub of s.allOf ?? []) errs.push(...check(value, sub, path));
  for (const key of ["anyOf", "oneOf"]) {
    if (s[key] && !s[key].some((sub) => check(value, sub, path).length === 0)) errs.push(`${path}: matches none of ${key}`);
  }
  if ("const" in s && value !== s.const) errs.push(`${path}: must be ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(value)) errs.push(`${path}: must be one of ${s.enum.join(", ")}`);
  if (s.type) {
    const types = [].concat(s.type);
    const t = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
    if (!types.includes(t) && !(t === "integer" && types.includes("number"))) errs.push(`${path}: is ${t}, not ${types.join(" | ")}`);
  }
  if (s.format === "uuid" && typeof value === "string" && !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value)) errs.push(`${path}: not a uuid`);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (s.properties?.[k]) errs.push(...check(v, s.properties[k], `${path}.${k}`));
      else if (s.additionalProperties === false) errs.push(`${path}.${k}: unknown key`);
      else if (typeof s.additionalProperties === "object") errs.push(...check(v, s.additionalProperties, `${path}.${k}`));
    }
  }
  if (Array.isArray(value) && s.items && !Array.isArray(s.items)) value.forEach((v, i) => errs.push(...check(v, s.items, `${path}[${i}]`)));
  return errs;
}

const base = read(join(tauriDir, "tauri.conf.json"));
const bundle = read(join(tauriDir, "tauri.bundle.conf.json"));
const msi = read(join(tauriDir, "tauri.msi.conf.json"));
const { $schema: _s1, ...msiPatch } = msi;

describe("per-machine MSI config", () => {
  it("the checker finds a wrong key (so a pass means something)", () => {
    assert.ok(check(merge(base, { bundle: { windows: { wix: { perUser: true } } } }), schema).some((e) => e.startsWith("$.bundle.windows.wix")));
    assert.ok(check(merge(base, { bundle: { windowz: {} } }), schema).some((e) => e.includes("bundle.windowz: unknown key")));
    assert.ok(check(merge(base, { bundle: { targets: ["exe"] } }), schema).length > 0);
  });

  it("base + bundle + msi overlay is a valid Tauri 2 config", () => {
    const merged = merge(merge(base, bundle), msiPatch);
    assert.deepEqual(check(merged, schema), []);
    assert.deepEqual(merged.bundle.targets, ["msi"]);
    // Same bundled Node, Core, CLI and add-ins as the NSIS installer.
    assert.deepEqual(merged.bundle.resources, bundle.bundle.resources);
  });

  it("keeps the per-user NSIS installer as the default build", () => {
    assert.deepEqual(base.bundle.targets, ["nsis"]);
    assert.equal(base.bundle.windows.nsis.installMode, "currentUser");
  });

  it("a fixed upgrade code, and no in-app updater in the MSI build (IT deploys new MSIs)", () => {
    assert.match(msi.bundle.windows.wix.upgradeCode, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    assert.equal(msi.bundle.createUpdaterArtifacts, false);
    // The release overlay sets the update address; the MSI overlay comes after it and empties it,
    // so the Shell reports "no update address" and never runs the per-user NSIS updater.
    const release = { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { endpoints: ["https://dl.example.test/latest.json"] } } };
    const merged = merge(merge(merge(base, bundle), release), msiPatch);
    assert.deepEqual(merged.plugins.updater.endpoints, []);
    assert.equal(merged.bundle.createUpdaterArtifacts, false);
    assert.equal(merged.plugins.updater.pubkey, base.plugins.updater.pubkey);
  });

  it("installs into Program Files even on a PC that had the per-user installer (own WiX template)", () => {
    assert.equal(msi.bundle.windows.wix.template, "wix/main.wxs");
    const wxs = readFileSync(join(tauriDir, "wix/main.wxs"), "utf8");
    assert.match(wxs, /InstallScope="perMachine"/);
    assert.match(wxs, /<Directory Id="INSTALLDIR" Name="\{\{product_name\}\}"\/>/);
    // Tauri's template reads INSTALLDIR from the HKCU key the NSIS installer writes; ours must not.
    assert.doesNotMatch(wxs, /<Property Id="INSTALLDIR"/);
    assert.doesNotMatch(wxs, /PrevInstallDir/);
    assert.match(wxs, /tauri-cli-v2\.12\.6/, "the header names the upstream version it was copied from");
    const cli = read(join(root, "apps/desktop/node_modules/@tauri-apps/cli/package.json")).version;
    assert.equal(cli, "2.12.6", "the Tauri CLI changed: compare wix/main.wxs with the new upstream template, then update this check and the header");
  });

  it("the Windows build action runs it only when asked, after the NSIS steps", () => {
    const action = readFileSync(join(root, ".github/actions/windows-build/action.yml"), "utf8");
    assert.match(action, /\n  msi:\n/);
    const nsis = action.indexOf("Build the per-user NSIS installer");
    const step = action.indexOf("Build the per-machine MSI");
    const portable = action.indexOf("Portable zip");
    const install = action.indexOf("Install silently for the current user");
    assert.ok(nsis > 0 && portable > nsis && install > portable && step > install, "the MSI build comes last, so the portable zip and the NSIS test keep the NSIS build's exe");
    assert.match(action.slice(step), /if: inputs\.msi == 'true'/);
    assert.match(action.slice(step), /src-tauri\/tauri\.msi\.conf\.json/);
    assert.match(action.slice(step), /msiexec/);
  });
});
