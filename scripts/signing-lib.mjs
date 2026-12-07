/**
 * Authenticode signing of the Windows build (docs/release.md "Code signing"), optional and
 * driven by CI secrets. Pure functions, tested in scripts/test/signing.test.mjs.
 *
 * Modes:
 *   - unsigned: no signing secrets. The build works; SmartScreen warns on the first install.
 *   - pfx: WINDOWS_CERTIFICATE (base64 .pfx) + WINDOWS_CERTIFICATE_PASSWORD [+ WINDOWS_TIMESTAMP_URL].
 *     CI imports the certificate into Cert:\CurrentUser\My and passes its thumbprint
 *     (T3LAB_SIGN_THUMBPRINT); Tauri signs with signtool through `bundle.windows.certificateThumbprint`.
 *   - trusted-signing: Azure Trusted Signing (now "Artifact Signing") through `bundle.windows.signCommand`
 *     with artifact-signing-cli, as in Tauri's Windows signing guide. Secrets AZURE_CLIENT_ID,
 *     AZURE_CLIENT_SECRET, AZURE_TENANT_ID; variables T3LAB_ARTIFACT_SIGNING_ENDPOINT, _ACCOUNT, _PROFILE.
 *   - command: any signing tool a CA gives (cloud signing, a token tool). T3LAB_SIGN_COMMAND is its
 *     command line with %1 for the file; it becomes Tauri's `bundle.windows.signCommand` (object form).
 *     The tool reads its own credentials from its own environment variables: none go in the command.
 * The updater's Ed25519 signature (TAURI_SIGNING_PRIVATE_KEY) is separate and always used for releases.
 */

/** RFC 3161 time-stamp server used when WINDOWS_TIMESTAMP_URL is not set. */
export const DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com";
/** crates.io: artifact-signing-cli 0.12.0, 2026-10-18, MIT (levminer/trusted-signing-cli). */
export const ARTIFACT_SIGNING_CLI_VERSION = "0.12.0";
/** Shown as the description of signed files. */
export const SIGN_DESCRIPTION = "T3Lab Harness";

const TRUSTED_SECRETS = ["AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET", "AZURE_TENANT_ID"];
const TRUSTED_VARS = ["T3LAB_ARTIFACT_SIGNING_ENDPOINT", "T3LAB_ARTIFACT_SIGNING_ACCOUNT", "T3LAB_ARTIFACT_SIGNING_PROFILE"];

const COMMAND_VAR = "T3LAB_SIGN_COMMAND";

const set = (env, name) => typeof env[name] === "string" && env[name].trim() !== "";

/** { mode, problems }: problems are half-configured signing (fail the build rather than ship unsigned by mistake). */
export function signingMode(env) {
  const problems = [];
  const pfx = set(env, "WINDOWS_CERTIFICATE") || set(env, "WINDOWS_CERTIFICATE_PASSWORD");
  const trusted = [...TRUSTED_SECRETS, ...TRUSTED_VARS].some((n) => set(env, n));
  const command = set(env, COMMAND_VAR);
  const on = [pfx && "a PFX certificate (WINDOWS_CERTIFICATE)", trusted && "Trusted Signing (AZURE_* / T3LAB_ARTIFACT_SIGNING_*)", command && `a signing command (${COMMAND_VAR})`].filter(Boolean);
  if (on.length > 1) problems.push(`More than one signing mode is set: ${on.join(", ")}. Keep one.`);
  if (pfx) {
    for (const n of ["WINDOWS_CERTIFICATE", "WINDOWS_CERTIFICATE_PASSWORD"]) if (!set(env, n)) problems.push(`${n} is not set (PFX signing needs WINDOWS_CERTIFICATE and WINDOWS_CERTIFICATE_PASSWORD).`);
    if (set(env, "WINDOWS_TIMESTAMP_URL")) checkHttpUrl(env.WINDOWS_TIMESTAMP_URL, "WINDOWS_TIMESTAMP_URL", problems);
  }
  if (trusted) {
    for (const n of [...TRUSTED_SECRETS, ...TRUSTED_VARS]) if (!set(env, n)) problems.push(`${n} is not set (Trusted Signing needs ${[...TRUSTED_SECRETS, ...TRUSTED_VARS].join(", ")}).`);
    if (set(env, "T3LAB_ARTIFACT_SIGNING_ENDPOINT")) checkHttpUrl(env.T3LAB_ARTIFACT_SIGNING_ENDPOINT, "T3LAB_ARTIFACT_SIGNING_ENDPOINT", problems, true);
  }
  if (command) {
    try {
      signCommandParts(env);
    } catch (err) {
      problems.push(err.message);
    }
  }
  return { mode: pfx ? "pfx" : trusted ? "trusted-signing" : command ? "command" : "unsigned", problems };
}

/**
 * Splits a command line into words: spaces separate, double quotes group ("C:\Program Files\x.exe"),
 * backslashes are kept as they are (Windows paths).
 */
export function splitCommandLine(line) {
  const words = [];
  let word = "";
  let inWord = false;
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') {
      quoted = !quoted;
      inWord = true;
    } else if (!quoted && /\s/.test(ch)) {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (quoted) throw new Error(`${COMMAND_VAR} has an unclosed double quote.`);
  if (inWord) words.push(word);
  return words;
}

/** { cmd, args } of T3LAB_SIGN_COMMAND; throws when it is empty or has no %1 for the file. */
export function signCommandParts(env) {
  const [cmd, ...args] = splitCommandLine(String(env[COMMAND_VAR] ?? "").trim());
  if (!cmd) throw new Error(`${COMMAND_VAR} is empty.`);
  if (!args.some((a) => a.includes("%1"))) throw new Error(`${COMMAND_VAR} has no %1 (the file to sign), for example: mytool sign --file %1`);
  return { cmd, args };
}

function checkHttpUrl(value, name, problems, httpsOnly = false) {
  try {
    const u = new URL(value.trim());
    if (u.protocol !== "https:" && (httpsOnly || u.protocol !== "http:")) problems.push(`${name} must be an ${httpsOnly ? "https" : "http(s)"} URL: ${value}`);
  } catch {
    problems.push(`${name} is not a URL: ${value}`);
  }
}

function thumbprint(env) {
  const t = String(env.T3LAB_SIGN_THUMBPRINT ?? "").replace(/\s/g, "").toUpperCase();
  if (!/^[0-9A-F]{40}$/.test(t)) throw new Error("T3LAB_SIGN_THUMBPRINT (the SHA-1 thumbprint of the imported certificate) is missing or not 40 hex characters");
  return t;
}

function trustedArgs(env) {
  return ["-e", env.T3LAB_ARTIFACT_SIGNING_ENDPOINT.trim(), "-a", env.T3LAB_ARTIFACT_SIGNING_ACCOUNT.trim(), "-c", env.T3LAB_ARTIFACT_SIGNING_PROFILE.trim(), "-d", SIGN_DESCRIPTION];
}

/**
 * The `tauri build --config` overlay that makes Tauri sign the app exe, the NSIS uninstaller
 * and the installer. null when unsigned.
 */
export function tauriSigningConfig(mode, env) {
  if (mode === "unsigned") return null;
  if (mode === "pfx") {
    return {
      bundle: {
        windows: {
          certificateThumbprint: thumbprint(env),
          digestAlgorithm: "sha256",
          timestampUrl: (env.WINDOWS_TIMESTAMP_URL || DEFAULT_TIMESTAMP_URL).trim(),
          tsp: true,
        },
      },
    };
  }
  if (mode === "trusted-signing") {
    // Object notation, so no argument is split on spaces; Tauri replaces %1 with the file.
    return { bundle: { windows: { signCommand: { cmd: "artifact-signing-cli", args: [...trustedArgs(env), "%1"] } } } };
  }
  if (mode === "command") return { bundle: { windows: { signCommand: signCommandParts(env) } } };
  throw new Error(`Unknown signing mode ${mode}`);
}

/**
 * The commands that sign other files the same way, before they are packaged: one command for all
 * files (pfx, trusted-signing), or one per file with %1 replaced (command). null when unsigned.
 */
export function signFilesCommand(mode, env, files, signtool = "signtool.exe") {
  if (!files.length) throw new Error("No files to sign");
  if (mode === "pfx") {
    return [{ cmd: signtool, args: ["sign", "/sha1", thumbprint(env), "/s", "My", "/fd", "sha256", "/tr", (env.WINDOWS_TIMESTAMP_URL || DEFAULT_TIMESTAMP_URL).trim(), "/td", "sha256", "/d", SIGN_DESCRIPTION, ...files] }];
  }
  if (mode === "trusted-signing") return [{ cmd: "artifact-signing-cli", args: [...trustedArgs(env), ...files] }];
  if (mode === "command") {
    const { cmd, args } = signCommandParts(env);
    return files.map((f) => ({ cmd, args: args.map((a) => a.split("%1").join(f)) }));
  }
  return null;
}

/** The newest x64 signtool.exe of the Windows SDK, from a list of `Windows Kits\10\bin` entries. */
export function pickSigntool(kitsBin, entries) {
  const versions = entries.filter((e) => /^10\.\d+\.\d+\.\d+$/.test(e)).sort((a, b) => {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
    return 0;
  });
  return versions.length ? `${kitsBin}\\${versions[0]}\\x64\\signtool.exe` : undefined;
}

/** One line for the workflow summary. */
export function signingSummary(mode) {
  if (mode === "pfx") return "Code signing: **signed** with the PFX certificate (Authenticode, SHA-256, time-stamped): app exe, NSIS installer and uninstaller.";
  if (mode === "trusted-signing") return "Code signing: **signed** with Azure Trusted Signing (Authenticode): app exe, NSIS installer and uninstaller.";
  if (mode === "command") return "Code signing: **signed** with the signing command (T3LAB_SIGN_COMMAND, Authenticode): app exe, NSIS installer and uninstaller.";
  return "Code signing: **unsigned: SmartScreen will warn** on the first install (no WINDOWS_CERTIFICATE, Trusted Signing or T3LAB_SIGN_COMMAND; see docs/release.md).";
}
