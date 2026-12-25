/**
 * Routes of the web build on Cloudflare (roadmap Appendix R), kept apart from worker.mjs: a Worker
 * module may export only handlers, and the build script and tests need these values.
 */

/** The headers every response gets (the same list as `_headers`, written by scripts/build-web.mjs). */
export const SECURITY_HEADERS = {
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** The app page in the build (scripts/build-web.mjs moves Vite's index.html here). */
export const APP_PAGE = "/app.html";

/**
 * Pages served by the app, each with its sub-paths: the demo, the pairing page, and the web shell
 * (/app: the app's screen against the Core on the user's PC, roadmap/ws-web-shell.md).
 */
const APP_ROUTES = /^\/(demo|pair|app)(\/.*)?$/;

/** The GitHub repository whose releases hold the installers (release.ts REPO). */
export const RELEASE_REPO = "thanhtranarch/t3lab_harness";

/**
 * /download/<tag>/<file>: an installer of a release, served from this domain so the web shell can
 * show its download progress (a cross-origin GitHub download cannot be read by the page). Only a
 * release tag the release workflow publishes and only installer files: never a signature, an
 * update archive or any other path on GitHub.
 */
const DOWNLOAD = /^\/download\/(v\d+\.\d+\.\d+(?:-beta\.\d+)?)\/([A-Za-z0-9._-]+(?:-setup-win-x64\.exe|-macos-arm64\.dmg|-linux-x86_64\.AppImage))$/;

/**
 * What to do with a request URL:
 *   { redirect, status } -> send the browser there
 *   { asset }            -> serve this asset path (null: the requested path itself)
 *   { download, name }   -> stream this GitHub release file (the installer) from this domain
 *   { releaseIndex: true } -> the release list (releaseIndex.mjs)
 *   { notFound: true }   -> 404
 */
export function route(url) {
  const p = url.pathname;
  if (p === "/" && url.searchParams.has("demo")) return { redirect: new URL("/demo", url).toString(), status: 301 };
  if (p === "/" || p === "/index.html") return { asset: null };
  if (p === "/site" || p.startsWith("/site/")) {
    const rest = p.slice("/site".length) || "/";
    return { redirect: new URL(rest + url.search, url).toString(), status: 301 };
  }
  // The user guide is files under /docs/ (scripts/build-docs.mjs); the bare /docs goes to its index.
  if (p === "/docs") return { redirect: new URL("/docs/" + url.search, url).toString(), status: 301 };
  if (p === "/release.json") return { releaseIndex: true };
  if (APP_ROUTES.test(p)) return { asset: APP_PAGE };
  const d = DOWNLOAD.exec(p);
  if (d) return { download: `https://github.com/${RELEASE_REPO}/releases/download/${d[1]}/${d[2]}`, name: d[2] };
  return { notFound: true };
}
