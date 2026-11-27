// Tests for the Authenticode signing config: node --test scripts/test/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_TIMESTAMP_URL, pickSigntool, signFilesCommand, signingMode, signingSummary, tauriSigningConfig } from "../signing-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const THUMB = "a1b1a2b2a3b3a4b4a5b5a6b6a7b7a8b8a9b9a0b0";
const PFX = { WINDOWS_CERTIFICATE: "MIIK…base64", WINDOWS_CERTIFICATE_PASSWORD: "pw", T3LAB_SIGN_THUMBPRINT: THUMB };
const TRUSTED = {
  AZURE_CLIENT_ID: "id", AZURE_CLIENT_SECRET: "secret", AZURE_TENANT_ID: "tenant",
  T3LAB_ARTIFACT_SIGNING_ENDPOINT: "https://wus2.codesigning.azure.net", T3LAB_ARTIFACT_SIGNING_ACCOUNT: "t3lab", T3LAB_ARTIFACT_SIGNING_PROFILE: "t3lab-public",
};

describe("signing mode", () => {
  it("is unsigned without secrets (empty values count as not set)", () => {
    assert.deepEqual(signingMode({}), { mode: "unsigned", problems: [] });
    assert.deepEqual(signingMode({ WINDOWS_CERTIFICATE: "", AZURE_CLIENT_ID: " " }), { mode: "unsigned", problems: [] });
    assert.equal(tauriSigningConfig("unsigned", {}), null);
    assert.equal(signFilesCommand("unsigned", {}, ["a.dll"]), null);
    assert.match(signingSummary("unsigned"), /unsigned: SmartScreen will warn/);
  });

  it("is pfx with a certificate and its password; half set is an error", () => {
    assert.deepEqual(signingMode(PFX), { mode: "pfx", problems: [] });
    assert.match(signingMode({ WINDOWS_CERTIFICATE: "x" }).problems.join(), /WINDOWS_CERTIFICATE_PASSWORD is not set/);
    assert.match(signingMode({ ...PFX, WINDOWS_TIMESTAMP_URL: "ftp://x" }).problems.join(), /WINDOWS_TIMESTAMP_URL must be/);
  });

  it("is trusted-signing with all Azure values; a missing one is an error; both modes at once is an error", () => {
    assert.deepEqual(signingMode(TRUSTED), { mode: "trusted-signing", problems: [] });
    const { AZURE_TENANT_ID: _t, ...noTenant } = TRUSTED;
    assert.match(signingMode(noTenant).problems.join(), /AZURE_TENANT_ID is not set/);
    assert.match(signingMode({ ...TRUSTED, T3LAB_ARTIFACT_SIGNING_ENDPOINT: "http://x.example" }).problems.join(), /must be an https URL/);
    assert.match(signingMode({ ...TRUSTED, ...PFX }).problems.join(), /Keep one/);
  });
});

describe("Tauri signing config", () => {
  it("pfx: Tauri's signtool with the certificate thumbprint, SHA-256 and an RFC 3161 time stamp", () => {
    assert.deepEqual(tauriSigningConfig("pfx", PFX), {
      bundle: { windows: { certificateThumbprint: THUMB.toUpperCase(), digestAlgorithm: "sha256", timestampUrl: DEFAULT_TIMESTAMP_URL, tsp: true } },
    });
    assert.equal(tauriSigningConfig("pfx", { ...PFX, WINDOWS_TIMESTAMP_URL: "http://timestamp.sectigo.com" }).bundle.windows.timestampUrl, "http://timestamp.sectigo.com");
    assert.throws(() => tauriSigningConfig("pfx", { ...PFX, T3LAB_SIGN_THUMBPRINT: "" }), /T3LAB_SIGN_THUMBPRINT/);
    // The certificate itself and its password never go into the config.
    const text = JSON.stringify(tauriSigningConfig("pfx", PFX));
    assert.ok(!text.includes("MIIK") && !text.includes('"pw"'));
  });

  it("trusted-signing: signCommand with artifact-signing-cli in object notation, %1 last", () => {
    assert.deepEqual(tauriSigningConfig("trusted-signing", TRUSTED), {
      bundle: { windows: { signCommand: { cmd: "artifact-signing-cli", args: ["-e", "https://wus2.codesigning.azure.net", "-a", "t3lab", "-c", "t3lab-public", "-d", "T3Lab Harness", "%1"] } } },
    });
    assert.ok(!JSON.stringify(tauriSigningConfig("trusted-signing", TRUSTED)).includes("secret"));
  });

  it("signs the add-in DLLs with the same certificate or service", () => {
    assert.deepEqual(signFilesCommand("pfx", PFX, ["a.dll", "b.dll"], "C:\\sdk\\signtool.exe"), {
      cmd: "C:\\sdk\\signtool.exe",
      args: ["sign", "/sha1", THUMB.toUpperCase(), "/s", "My", "/fd", "sha256", "/tr", DEFAULT_TIMESTAMP_URL, "/td", "sha256", "/d", "T3Lab Harness", "a.dll", "b.dll"],
    });
    assert.deepEqual(signFilesCommand("trusted-signing", TRUSTED, ["a.dll"]).args.slice(-3), ["-d", "T3Lab Harness", "a.dll"]);
    assert.throws(() => signFilesCommand("pfx", PFX, []), /No files/);
  });

  it("picks the newest x64 signtool of the Windows SDK", () => {
    assert.equal(pickSigntool("K", ["10.0.19041.0", "10.0.26100.0", "10.0.22621.0", "x64"]), "K\\10.0.26100.0\\x64\\signtool.exe");
    assert.equal(pickSigntool("K", []), undefined);
  });
});

describe("signing.mjs", () => {
  const run = (args, env) => spawnSync(process.execPath, [join(root, "scripts/signing.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });

  it("writes no config and says unsigned without secrets", () => {
    const out = join(mkdtempSync(join(tmpdir(), "t3-sign-")), "sign.json");
    const r = run(["config", "--out", out], {});
    assert.equal(r.status, 0);
    assert.equal(existsSync(out), false);
    assert.match(run(["summary"], {}).stdout, /unsigned: SmartScreen will warn/);
    assert.equal(run(["mode"], {}).stdout.trim(), "unsigned");
  });

  it("writes the overlay for each signed mode and fails fast when half set", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-sign-"));
    assert.equal(run(["config", "--out", join(dir, "a.json")], PFX).status, 0);
    assert.equal(JSON.parse(readFileSync(join(dir, "a.json"), "utf8")).bundle.windows.certificateThumbprint, THUMB.toUpperCase());
    assert.equal(run(["config", "--out", join(dir, "b.json")], TRUSTED).status, 0);
    assert.equal(JSON.parse(readFileSync(join(dir, "b.json"), "utf8")).bundle.windows.signCommand.cmd, "artifact-signing-cli");
    const bad = run(["mode"], { WINDOWS_CERTIFICATE: "x" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /half configured/);
    assert.ok(!bad.stderr.includes("x\n") && !bad.stdout.includes("MIIK"));
  });
});
