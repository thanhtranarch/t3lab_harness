// The Cloudflare web build (wrangler.jsonc, roadmap Appendix R): node --test scripts/test/
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import worker, { redirectTarget, SECURITY_HEADERS } from "../../apps/desktop/cloudflare/worker.mjs";
import { buildWeb, headersFile } from "../build-web.mjs";

const assets = { fetch: async () => new Response("<html>app</html>", { status: 200 }) };
const get = (path) => worker.fetch(new Request(`https://web.example${path}`), { ASSETS: assets });

describe("web worker", () => {
  it("sends / to the product site, keeps the demo", () => {
    assert.equal(redirectTarget(new URL("https://web.example/")), "https://web.example/site/");
    assert.equal(redirectTarget(new URL("https://web.example/?demo=1")), null);
    assert.equal(redirectTarget(new URL("https://web.example/?demo")), null);
    assert.equal(redirectTarget(new URL("https://web.example/chats")), null);
  });

  it("redirect and served page both carry the security headers", async () => {
    const r = await get("/");
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://web.example/site/");
    const a = await get("/?demo=1");
    assert.equal(a.status, 200);
    for (const res of [r, a]) for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(k), v);
  });
});

describe("build-web", () => {
  it("writes the site and _headers into the dist folder", () => {
    const dist = mkdtempSync(join(tmpdir(), "t3-web-"));
    try {
      buildWeb(dist);
      assert.ok(existsSync(join(dist, "site/index.html")));
      assert.ok(existsSync(join(dist, "site/tokens.css")));
      const h = readFileSync(join(dist, "_headers"), "utf8");
      assert.equal(h, headersFile());
      assert.match(h, /^\/\*\n  X-Robots-Tag: noindex\n/);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
