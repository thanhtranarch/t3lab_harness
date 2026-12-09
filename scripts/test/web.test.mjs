// The Cloudflare web build (wrangler.jsonc, roadmap Appendix R): node --test scripts/test/
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { APP_PAGE, route, SECURITY_HEADERS } from "../../apps/desktop/cloudflare/routes.mjs";
import worker from "../../apps/desktop/cloudflare/worker.mjs";
import { buildWeb, headersFile } from "../build-web.mjs";

const at = (path) => route(new URL(`https://web.example${path}`));

/** A fake ASSETS binding: the site at "/", the app page at /app.html. */
const assets = {
  seen: [],
  async fetch(req) {
    const p = new URL(req.url).pathname;
    this.seen.push(p);
    if (p === "/") return new Response("<html>site</html>", { status: 200 });
    if (p === APP_PAGE) return new Response("<html>app</html>", { status: 200 });
    return new Response("missing", { status: 404 });
  },
};
const get = (path) => worker.fetch(new Request(`https://web.example${path}`), { ASSETS: assets });

describe("web routes", () => {
  it("site at /, app at /demo and /pair", () => {
    assert.deepEqual(at("/"), { asset: null });
    assert.deepEqual(at("/demo"), { asset: APP_PAGE });
    assert.deepEqual(at("/demo/"), { asset: APP_PAGE });
    assert.deepEqual(at("/pair"), { asset: APP_PAGE });
    assert.deepEqual(at("/pair/x"), { asset: APP_PAGE });
  });

  it("old links move to the new pages", () => {
    assert.deepEqual(at("/?demo=1"), { redirect: "https://web.example/demo", status: 301 });
    assert.deepEqual(at("/site/"), { redirect: "https://web.example/", status: 301 });
    assert.deepEqual(at("/site"), { redirect: "https://web.example/", status: 301 });
    assert.deepEqual(at("/site/tokens.css"), { redirect: "https://web.example/tokens.css", status: 301 });
  });

  it("anything else is 404, not the app", () => {
    assert.deepEqual(at("/chats"), { notFound: true });
    assert.deepEqual(at("/demonstration"), { notFound: true });
    assert.deepEqual(at("/pairing"), { notFound: true });
  });

  it("serves the right page and sets the security headers on every answer", async () => {
    const site = await get("/");
    assert.equal(await site.text(), "<html>site</html>");
    const demo = await get("/demo");
    assert.equal(await demo.text(), "<html>app</html>");
    const pair = await get("/pair");
    assert.equal(await pair.text(), "<html>app</html>");
    const old = await get("/?demo=1");
    assert.equal(old.status, 301);
    assert.equal(old.headers.get("location"), "https://web.example/demo");
    const missing = await get("/nope");
    assert.equal(missing.status, 404);
    for (const r of [site, demo, pair, old, missing]) {
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v);
    }
  });
});

describe("build-web", () => {
  it("moves the app page, puts the site at the root and writes _headers", () => {
    const dist = mkdtempSync(join(tmpdir(), "t3-web-"));
    try {
      mkdirSync(join(dist, "assets"));
      writeFileSync(join(dist, "index.html"), "<html>app</html>");
      buildWeb(dist);
      assert.equal(readFileSync(join(dist, "app.html"), "utf8"), "<html>app</html>");
      assert.match(readFileSync(join(dist, "index.html"), "utf8"), /T3Lab Harness/);
      assert.ok(existsSync(join(dist, "tokens.css")));
      assert.ok(existsSync(join(dist, "img")));
      assert.ok(!existsSync(join(dist, "site")));
      assert.equal(readFileSync(join(dist, "_headers"), "utf8"), headersFile());
      // A second run keeps the app page.
      buildWeb(dist);
      assert.equal(readFileSync(join(dist, "app.html"), "utf8"), "<html>app</html>");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
