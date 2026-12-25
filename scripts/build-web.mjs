#!/usr/bin/env node
/**
 * Finishes the web build for Cloudflare (wrangler.jsonc, roadmap Appendix R): moves the app page
 * (Vite's index.html) to <dist>/app.html, puts the product site at the root (<dist>/index.html,
 * img/, tokens.css), the install scripts at /install.ps1 and /install.sh, the user guide at <dist>/docs/ (scripts/build-docs.mjs, served at /docs) and
 * writes <dist>/_headers. The Worker serves app.html at /demo and /pair.
 * Run after the demo build of the desktop UI:
 *
 *   pnpm build:web          (protocol, VITE_DEMO=1 desktop build, then this script)
 *   node scripts/build-web.mjs apps/desktop/dist
 *
 * Release builds of the app do not run it, so `resources/ui` has neither the site nor `_headers`.
 */
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APP_PAGE, SECURITY_HEADERS } from "../apps/desktop/cloudflare/routes.mjs";
import { buildSite } from "./build-site.mjs";
import { buildDocs } from "./build-docs.mjs";
import { outDirArg } from "./build-lib.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The `_headers` file: the security headers on every path, the install scripts as text (`irm … | iex`), and
 * a year in the browser's cache for Vite's files (a new build has new names), so the demo does not
 * ask about each one again.
 */
export function headersFile() {
  return [
    "/*", ...Object.entries(SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}`),
    "/install.ps1", "  Content-Type: text/plain; charset=utf-8",
    "/install.sh", "  Content-Type: text/plain; charset=utf-8",
    "/assets/*", "  Cache-Control: public, max-age=31536000, immutable", "",
  ].join("\n");
}

/**
 * The web manifest of the web build: the installed app starts at the web shell (/app,
 * roadmap/ws-web-shell.md), not at the product site. The desktop build keeps public/manifest.webmanifest
 * (start "/", the web app the Core serves to phones).
 */
export function webManifest(base) {
  return {
    ...base,
    description: "T3Lab Harness: the app's screen. The work, your keys and your files stay in the T3Lab app on your PC.",
    id: "/app",
    start_url: "/app",
    scope: "/",
    // web+t3lab://new?prompt=… links open in the installed app (core/promptLink.ts, OC15).
    protocol_handlers: [{ protocol: "web+t3lab", url: "/app?link=%s" }],
  };
}

export function buildWeb(dist) {
  const app = join(dist, APP_PAGE.slice(1));
  // Run twice in a row, the app page is already moved: keep it, do not move the site over it.
  if (!existsSync(app)) renameSync(join(dist, "index.html"), app);
  buildSite(dist);
  buildDocs(join(dist, "docs"));
  for (const f of ["install.ps1", "install.sh"]) copyFileSync(join(repo, "scripts/install", f), join(dist, f));
  writeFileSync(join(dist, "_headers"), headersFile());
  const manifest = join(dist, "manifest.webmanifest");
  if (existsSync(manifest)) writeFileSync(manifest, JSON.stringify(webManifest(JSON.parse(readFileSync(manifest, "utf8"))), null, 2) + "\n");
  console.log(`Web build finished in ${dist}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildWeb(outDirArg("build-web.mjs", "apps/desktop/dist"));
}
