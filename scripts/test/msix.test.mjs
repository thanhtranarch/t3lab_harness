// Microsoft Store (MSIX) pieces, roadmap D12: the version rule (QD9), the manifest template and the config overlay.
// node --test scripts/test/   What this cannot test: running build-msix.ps1 / MakeAppx (Windows only, unrun until D11).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { fillManifest, readTemplate, storeVersion } from "../msix-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");
const attr = (xml, tag, name) => new RegExp(`<${tag}\\b[^>]*?\\s${name}="([^"]*)"`, "s").exec(xml)?.[1];

describe("storeVersion (QD9: major+1.minor.patch.0)", () => {
  it("maps the app version to a Store version", () => {
    assert.equal(storeVersion("0.2.0"), "1.2.0.0");
    assert.equal(storeVersion("1.0.0"), "2.0.0.0");
    assert.equal(storeVersion("v3.14.7"), "4.14.7.0");
    assert.equal(storeVersion("0.2.0-beta.1"), "1.2.0.0");
  });
  it("never starts with 0, always ends with 0, and grows with the app version", () => {
    const versions = ["0.0.1", "0.2.0", "0.10.0", "1.0.0", "1.2.3", "2.0.0"];
    const mapped = versions.map(storeVersion);
    for (const v of mapped) assert.match(v, /^[1-9]\d*\.\d+\.\d+\.0$/);
    const num = (v) => v.split(".").map(Number);
    for (let i = 1; i < mapped.length; i++) {
      const [a, b] = [num(mapped[i - 1]), num(mapped[i])];
      const cmp = a.findIndex((x, k) => x !== b[k]);
      assert.ok(cmp >= 0 && a[cmp] < b[cmp], `${mapped[i - 1]} should be below ${mapped[i]}`);
    }
  });
  it("rejects what is not a version or does not fit 16 bits", () => {
    assert.throws(() => storeVersion("latest"));
    assert.throws(() => storeVersion("1.2"));
    assert.throws(() => storeVersion("65535.0.0"));
    assert.throws(() => storeVersion("0.70000.0"));
  });
  it("the version the repo ships today is accepted", () => {
    const v = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")).version;
    assert.match(storeVersion(v), /^[1-9]\d*\.\d+\.\d+\.0$/);
  });
});

describe("AppxManifest.xml template", () => {
  const xml = fillManifest(readTemplate(), {
    appVersion: "0.2.0",
    identityName: "Publisher.T3LabHarness",
    publisher: "CN=ABCD-1234, O=Test & Co",
    publisherDisplayName: "Test <Co>",
  });

  it("is filled completely and is well formed enough for MakeAppx", () => {
    assert.doesNotMatch(xml, /\{\{|\}\}/);
    assert.match(xml, /^<\?xml version="1\.0" encoding="utf-8"\?>/);
    // Every opened element is closed (a cheap well-formedness check without an XML library).
    const body = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
    const stack = [];
    for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.]*)([^>]*?)(\/?)>/g)) {
      if (m[4] === "/") continue;
      if (m[1] === "/") assert.equal(stack.pop(), m[2]);
      else stack.push(m[2]);
    }
    assert.deepEqual(stack, []);
  });

  it("identity: name, publisher and display name from the config, XML-escaped; version by the QD9 rule", () => {
    assert.equal(attr(xml, "Identity", "Name"), "Publisher.T3LabHarness");
    assert.equal(attr(xml, "Identity", "Publisher"), "CN=ABCD-1234, O=Test &amp; Co");
    assert.equal(attr(xml, "Identity", "Version"), "1.2.0.0");
    assert.equal(attr(xml, "Identity", "ProcessorArchitecture"), "x64");
    assert.match(xml, /<PublisherDisplayName>Test &lt;Co&gt;<\/PublisherDisplayName>/);
  });

  it("a full-trust desktop app: runFullTrust is the only capability; packaged classic app at medium integrity", () => {
    assert.deepEqual([...xml.matchAll(/<(?:rescap:|uap:|)Capability\s+Name="([^"]+)"/g)].map((m) => m[1]), ["runFullTrust"]);
    assert.match(xml, /<Capabilities>\s*<rescap:Capability Name="runFullTrust" \/>\s*<\/Capabilities>/);
    assert.equal(attr(xml, "Application", "uap10:RuntimeBehavior"), "packagedClassicApp");
    assert.equal(attr(xml, "Application", "uap10:TrustLevel"), "mediumIL");
    for (const ns of ["uap10", "rescap"]) assert.match(xml, new RegExp(`xmlns:${ns}="`));
    assert.match(attr(xml, "Package", "IgnorableNamespaces") ?? "", /\buap10\b.*\brescap\b|\brescap\b.*\buap10\b/);
  });

  it("entry point: the Tauri exe, Windows.FullTrustApplication, on Windows.Desktop 10.0.19041.0 or later", () => {
    assert.equal(attr(xml, "Application", "Executable"), "t3lab-harness.exe");
    assert.equal(attr(xml, "Application", "EntryPoint"), "Windows.FullTrustApplication");
    assert.equal(attr(xml, "TargetDeviceFamily", "Name"), "Windows.Desktop");
    assert.equal(attr(xml, "TargetDeviceFamily", "MinVersion"), "10.0.19041.0");
  });

  it("the logo files it names are the ones build-msix.ps1 makes", () => {
    const ps1 = read("scripts/build-msix.ps1");
    for (const f of [...xml.matchAll(/Assets\\([\w]+\.png)/g)].map((m) => m[1])) assert.ok(ps1.includes(f), `build-msix.ps1 does not make ${f}`);
  });

  it("refuses an empty identity, a bad name, or an unknown placeholder", () => {
    assert.throws(() => fillManifest(readTemplate(), { appVersion: "0.2.0", publisher: " " }), /publisher/);
    assert.throws(() => fillManifest(readTemplate(), { appVersion: "0.2.0", identityName: "a b" }), /Identity Name/);
    assert.throws(() => fillManifest("<x>{{NOPE}}</x>", { appVersion: "0.2.0" }), /NOPE/);
  });

  it("works with the local-test defaults", () => {
    const t = fillManifest(readTemplate(), { appVersion: "1.0.0" });
    assert.equal(attr(t, "Identity", "Version"), "2.0.0.0");
    assert.equal(attr(t, "Identity", "Name"), "T3Lab.Harness.LocalTest");
  });
});

describe("tauri.microsoftstore.conf.json and build-msix.ps1", () => {
  const conf = JSON.parse(read("apps/desktop/src-tauri/tauri.microsoftstore.conf.json"));
  const ps1 = read("scripts/build-msix.ps1");

  it("turns the updater off: no endpoints and no updater artifacts", () => {
    assert.deepEqual(conf.plugins.updater.endpoints, []);
    assert.equal(conf.bundle.createUpdaterArtifacts, false);
  });
  it("the script uses --no-bundle with the bundle and Store overlays, and never signs", () => {
    for (const s of ["--no-bundle", "tauri.bundle.conf.json", "tauri.microsoftstore.conf.json", "makeappx.exe", "msix-manifest.mjs", "pack /d"]) {
      assert.ok(ps1.includes(s), `build-msix.ps1 lacks ${s}`);
    }
    assert.doesNotMatch(ps1, /signtool|certificateThumbprint|-Sign\b/i);
  });
  it("is ASCII only (Windows PowerShell 5.1 reads a file without a BOM in the system code page)", () => {
    assert.doesNotMatch(ps1, /[^\x00-\x7f]/);
  });
});
