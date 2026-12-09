#!/usr/bin/env node
/**
 * Finishes the web build for Cloudflare (wrangler.jsonc, roadmap Appendix R): copies the product
 * site into <dist>/site and writes <dist>/_headers. Run after the demo build of the desktop UI:
 *
 *   pnpm build:web          (protocol, VITE_DEMO=1 desktop build, then this script)
 *   node scripts/build-web.mjs apps/desktop/dist
 *
 * Release builds of the app do not run it, so `resources/ui` has neither the site nor `_headers`.
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SECURITY_HEADERS } from "../apps/desktop/cloudflare/worker.mjs";
import { buildSite } from "./build-site.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The `_headers` file: the security headers on every path. */
export function headersFile() {
  return ["/*", ...Object.entries(SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}`), ""].join("\n");
}

export function buildWeb(dist) {
  buildSite(join(dist, "site"));
  writeFileSync(join(dist, "_headers"), headersFile());
  console.log(`Web build finished in ${dist}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildWeb(resolve(process.argv[2] ?? join(repo, "apps/desktop/dist")));
}
