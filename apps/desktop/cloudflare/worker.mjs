/**
 * Cloudflare Worker in front of the web build (wrangler.jsonc at the repo root, roadmap Appendix R).
 * Static files and the SPA fallback are served by Workers Static Assets; this script runs only for
 * "/" (assets.run_worker_first) because a `_redirects` rule cannot look at the query string:
 *   "/"          -> 302 to the product site "/site/"
 *   "/?demo=..." -> the app's demo (index.html)
 */

/** The headers every response gets (the same list as `_headers`, written by scripts/build-web.mjs). */
export const SECURITY_HEADERS = {
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** Where a request for `url` goes: a redirect target, or null to serve the assets. */
export function redirectTarget(url) {
  if (url.pathname === "/" && !url.searchParams.has("demo")) return new URL("/site/", url).toString();
  return null;
}

/** Copies the response with the security headers set (a Worker's own responses do not get `_headers`). */
function withHeaders(response) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request, env) {
    const target = redirectTarget(new URL(request.url));
    if (target) return withHeaders(new Response(null, { status: 302, headers: { Location: target } }));
    return withHeaders(await env.ASSETS.fetch(request));
  },
};
