/**
 * Signed MCP catalogue files (docs/architecture.md 6.2).
 *
 * A catalogue file is JSON; its signature is a detached Ed25519 signature over the file's exact
 * bytes, base64, in `<file>.sig`. The public keys the app trusts are compiled in
 * (CATALOG_PUBLIC_KEYS) and an office can add its own in `<data>/catalog-keys.json`
 * (IT puts it there; the app never writes it). The built-in catalogue ships inside the signed
 * app and needs no signature file. A file whose signature does not verify with a trusted key,
 * or that has an invalid entry, is refused as a whole and the built-in entries stay.
 *
 * `node scripts/catalog-sign.mjs keygen | sign <file>` makes a key pair and signs a file.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";

/**
 * Raw Ed25519 public keys (32 bytes, base64) trusted for catalogue files. Empty until the
 * owner makes the key pair (docs/release.md "Catalogue signing"); until then only the built-in
 * catalogue and office keys from catalog-keys.json are used.
 */
export const CATALOG_PUBLIC_KEYS: readonly string[] = [];

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw 32-byte key follows. */
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** A trusted key: raw base64 or a PEM SPKI block. */
export function publicKeyFrom(text: string): KeyObject {
  const t = text.trim();
  if (t.startsWith("-----BEGIN")) return createPublicKey(t);
  const raw = Buffer.from(t, "base64");
  if (raw.length !== 32) throw new Error("An Ed25519 public key is 32 bytes (base64)");
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

/** Short id shown in the UI: the first 8 bytes of the raw key, hex. */
export function keyId(key: KeyObject): string {
  const der = key.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - 32, der.length - 24)).toString("hex");
}

export function rawPublicKey(key: KeyObject): string {
  const der = key.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - 32)).toString("base64");
}

/** The key that signed `data`, or undefined. `signature` is base64 (whitespace ignored). */
export function verifyCatalog(data: Buffer, signature: string, keys: readonly KeyObject[]): KeyObject | undefined {
  let sig: Buffer;
  try {
    sig = Buffer.from(signature.replace(/\s+/g, ""), "base64");
  } catch {
    return undefined;
  }
  if (sig.length !== 64) return undefined;
  return keys.find((k) => {
    try {
      return verify(null, data, k, sig);
    } catch {
      return false;
    }
  });
}

/** Signs a catalogue file (for scripts/catalog-sign.mjs and the tests). */
export function signCatalog(data: Buffer, privateKeyPem: string): string {
  return sign(null, data, createPrivateKey(privateKeyPem)).toString("base64");
}

export function newCatalogKeyPair(): { publicKey: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKey: rawPublicKey(publicKey), privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
}

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
