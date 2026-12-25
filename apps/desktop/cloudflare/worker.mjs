/**
 * Cloudflare Worker in front of the web build (wrangler.jsonc at the repo root, roadmap Appendix R).
 * One domain, one page per purpose:
 *
 *   /            product site (static, dist/index.html)
 *   /demo        the desktop app on recorded sample data (dist/app.html, VITE_DEMO build)
 *   /docs/...    the user guide (static, dist/docs/*.html from docs/user/*.md, scripts/build-docs.mjs)
 *   /pair        the pairing page of the web app (dist/app.html); opened from the app, not linked
 *                from the site
 *   /app         the web shell (dist/app.html): the app's screen, installable as an app; the work
 *                runs in the Core on the user's PC (roadmap/ws-web-shell.md). "Use on desktop" links here
 *   /release.json  the newest stable and beta release with file names, sizes and SHA-256
 *                (releaseIndex.mjs); read by /app and the install scripts
 *   /download/<tag>/<file>  an installer of a GitHub release, streamed from this domain (the web
 *                shell shows its progress)
 *   /?demo=...   old link -> 301 /demo
 *   /site/...    old site address -> 301 /...
 *   anything else that is not a file: 404
 *
 * Files (/assets/..., /img/..., /icons/..., sw.js) are served by Workers Static Assets without this
 * script. The script runs for "/" (assets.run_worker_first, for the old ?demo link) and for every
 * path that matches no file. The rules are in routes.mjs; this module exports only the handler.
 */

import { releaseResponse } from "./releaseIndex.mjs";
import { APP_PAGE, route, SECURITY_HEADERS } from "./routes.mjs";

/** Copies the response with the security headers set (a Worker's own responses do not get `_headers`). */
function withHeaders(response) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const r = route(url);
    if (r.redirect) return withHeaders(new Response(null, { status: r.status, headers: { Location: r.redirect } }));
    if (r.notFound) {
      return withHeaders(new Response('Not found. <a href="/">T3Lab Harness</a>', {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }));
    }
    if (r.releaseIndex) {
      if (request.method !== "GET" && request.method !== "HEAD") return withHeaders(new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
      return withHeaders(await releaseResponse(url));
    }
    if (r.download) {
      if (request.method !== "GET" && request.method !== "HEAD") return withHeaders(new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
      // A release file never changes: cache it at the edge for a day.
      const file = await fetch(r.download, { method: request.method, redirect: "follow", cf: { cacheEverything: true, cacheTtl: 86400 } });
      if (!file.ok) return withHeaders(new Response("Not found.", { status: file.status === 404 ? 404 : 502 }));
      const headers = {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${r.name}"`,
        "Cache-Control": "public, max-age=86400",
      };
      const length = file.headers.get("Content-Length");
      if (length) headers["Content-Length"] = length;
      return withHeaders(new Response(file.body, { status: 200, headers }));
    }
    if (r.asset === null) return withHeaders(await env.ASSETS.fetch(request));
    // The app page itself, whatever the path: the app reads the path (/demo or /pair).
    const page = await env.ASSETS.fetch(new Request(new URL(r.asset, url), { method: "GET", headers: request.headers }));
    // Workers Static Assets may answer /app.html with a redirect to /app (html_handling); follow it once.
    const loc = page.status >= 300 && page.status < 400 ? page.headers.get("Location") : null;
    const final = loc ? await env.ASSETS.fetch(new Request(new URL(loc, url), { method: "GET", headers: request.headers })) : page;
    return withHeaders(final);
  },
};
