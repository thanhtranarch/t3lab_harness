/**
 * Pure helpers for the Microsoft Store (MSIX) package (roadmap D12; roadmap/g-deploy.md G.8.2).
 * No file or network access except readTemplate(); tested in scripts/test/msix.test.mjs.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), "msix", "AppxManifest.xml.template");

/**
 * The Store forbids a first version number of 0 and wants the fourth number to be 0 (QD9, decided Yes):
 * "0.2.0" -> "1.2.0.0", "1.0.0" -> "2.0.0.0". A pre-release or build suffix ("0.2.0-beta.1") is ignored.
 * Every number must fit the 16 bits of an MSIX version part.
 */
export function storeVersion(appVersion) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(appVersion).trim());
  if (!m) throw new Error(`Not a version like 0.2.0: ${JSON.stringify(appVersion)}`);
  const parts = [Number(m[1]) + 1, Number(m[2]), Number(m[3]), 0];
  if (parts.some((p) => p > 65535)) throw new Error(`Version ${appVersion} does not fit an MSIX version (each number is at most 65535).`);
  return parts.join(".");
}

export function xmlEscape(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function readTemplate(path = TEMPLATE_PATH) {
  return readFileSync(path, "utf8");
}

/**
 * Defaults are for a local test only; the real Name, Publisher and PublisherDisplayName must be copied
 * exactly (case-sensitive) from Partner Center, "View app identity details" (D14).
 * [ASSUMPTION] A test package with these values installs with Add-AppxPackage -AllowUnsigned; D11 confirms.
 */
export const DEFAULT_IDENTITY = {
  identityName: "T3Lab.Harness.LocalTest",
  publisher: "CN=T3LabLocalTest",
  publisherDisplayName: "T3Lab (local test)",
};

/**
 * Fills the template. `appVersion` is the app's own version (tauri.conf.json); the package version is
 * derived with storeVersion(). Throws when a required value is empty or the template has an unknown placeholder.
 */
export function fillManifest(template, options) {
  const o = { ...DEFAULT_IDENTITY, displayName: "T3Lab Harness", description: "Local AI harness for AEC work", executable: "t3lab-harness.exe", ...options };
  for (const k of ["identityName", "publisher", "publisherDisplayName", "displayName", "executable"]) {
    if (!String(o[k] ?? "").trim()) throw new Error(`Missing ${k} for the MSIX manifest.`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/.test(o.identityName)) throw new Error(`Identity Name ${JSON.stringify(o.identityName)} is not valid (3-50 letters, digits, dots, hyphens).`);
  const values = {
    IDENTITY_NAME: o.identityName,
    PUBLISHER: o.publisher,
    PUBLISHER_DISPLAY_NAME: o.publisherDisplayName,
    VERSION: storeVersion(o.appVersion),
    DISPLAY_NAME: o.displayName,
    DESCRIPTION: o.description,
    EXECUTABLE: o.executable,
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`Unknown placeholder {{${key}}} in the manifest template.`);
    return xmlEscape(values[key]);
  });
}
