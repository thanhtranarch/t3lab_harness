#!/usr/bin/env node
/**
 * Signs MCP catalogue files (docs/release.md "Catalogue signing", docs/architecture.md 6.2).
 *
 *   node scripts/catalog-sign.mjs keygen                          new Ed25519 key pair (public: base64 raw, private: PEM)
 *   node scripts/catalog-sign.mjs sign <catalog.json> <key.pem>   writes <catalog.json>.sig (base64, over the exact bytes)
 *   node scripts/catalog-sign.mjs verify <catalog.json> <public-key-base64>
 *
 * The same format as apps/core/src/tools/catalogSign.ts, which the Core uses to check the files.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const [cmd, a, b] = process.argv.slice(2);

if (cmd === "keygen") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  console.log(`Public key (put it in CATALOG_PUBLIC_KEYS): ${Buffer.from(der.subarray(der.length - 32)).toString("base64")}`);
  console.log("Private key (keep it secret, never commit it):");
  console.log(privateKey.export({ format: "pem", type: "pkcs8" }).toString().trim());
} else if (cmd === "sign" && a && b) {
  const sig = sign(null, readFileSync(a), createPrivateKey(readFileSync(b, "utf8"))).toString("base64");
  writeFileSync(`${a}.sig`, `${sig}\n`);
  console.log(`Wrote ${a}.sig`);
} else if (cmd === "verify" && a && b) {
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(b, "base64")]), format: "der", type: "spki" });
  const ok = verify(null, readFileSync(a), key, Buffer.from(readFileSync(`${a}.sig`, "utf8").trim(), "base64"));
  console.log(ok ? "Signature OK" : "Signature does NOT match");
  process.exit(ok ? 0 : 1);
} else {
  console.error("usage: catalog-sign.mjs keygen | sign <catalog.json> <key.pem> | verify <catalog.json> <public-key-base64>");
  process.exit(1);
}
