#!/usr/bin/env node
/**
 * Builds the product site (apps/site) into a folder: the page, its images and the design tokens
 * (design/design-system/tokens.css, the one CSS source of truth). Used by the Vercel preview
 * build only (apps/desktop/vercel.json); release builds of the app do not contain the site.
 *
 *   node scripts/build-site.mjs apps/desktop/dist/site
 */
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(repo, "apps/desktop/dist/site"));
mkdirSync(out, { recursive: true });
cpSync(join(repo, "apps/site"), out, { recursive: true });
cpSync(join(repo, "design/design-system/tokens.css"), join(out, "tokens.css"));
console.log(`Site written to ${out}`);
