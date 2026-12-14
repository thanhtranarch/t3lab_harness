#!/usr/bin/env node
/**
 * Builds the product site (apps/site) into a folder: the page, its images and the design tokens
 * (design/t3lab-designsystem/tokens.css, the pinned copy of the design system's tokens). Used by the Cloudflare web build
 * (scripts/build-web.mjs); release builds of the app do not contain the site.
 *
 *   node scripts/build-site.mjs apps/desktop/dist/site
 */
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

export function buildSite(out) {
  mkdirSync(out, { recursive: true });
  cpSync(join(repo, "apps/site"), out, { recursive: true });
  cpSync(join(repo, "design/t3lab-designsystem/tokens.css"), join(out, "tokens.css"));
  console.log(`Site written to ${out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildSite(resolve(process.argv[2] ?? join(repo, "apps/desktop/dist/site")));
}
