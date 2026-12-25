// The Cloudflare web build (wrangler.jsonc, roadmap Appendix R): node --test scripts/test/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { APP_PAGE, route, SECURITY_HEADERS } from "../../apps/desktop/cloudflare/routes.mjs";
import worker from "../../apps/desktop/cloudflare/worker.mjs";
import { buildWeb, headersFile } from "../build-web.mjs";
import { buildDocs, readNav, slugify, webLink } from "../build-docs.mjs";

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
    // The web shell (roadmap/ws-web-shell.md): "Use on desktop" on the site links here.
    assert.deepEqual(at("/app"), { asset: APP_PAGE });
    assert.deepEqual(at("/app/"), { asset: APP_PAGE });
  });

  it("old links move to the new pages", () => {
    assert.deepEqual(at("/?demo=1"), { redirect: "https://web.example/demo", status: 301 });
    assert.deepEqual(at("/site/"), { redirect: "https://web.example/", status: 301 });
    assert.deepEqual(at("/site"), { redirect: "https://web.example/", status: 301 });
    assert.deepEqual(at("/site/tokens.css"), { redirect: "https://web.example/tokens.css", status: 301 });
  });

  it("serves only release installers under /download", () => {
    const gh = "https://github.com/thanhtranarch/t3lab_harness/releases/download";
    assert.deepEqual(at("/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe"), { download: `${gh}/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe`, name: "T3Lab-Harness-0.2.1-setup-win-x64.exe" });
    assert.deepEqual(at("/download/v0.2.1-beta.2/T3Lab-Harness-0.2.1-beta.2-setup-win-x64.exe").name, "T3Lab-Harness-0.2.1-beta.2-setup-win-x64.exe");
    assert.ok(at("/download/v0.3.0/T3Lab-Harness-0.3.0-macos-arm64.dmg").download);
    for (const bad of [
      "/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe.sig",
      "/download/v0.2.1/T3Lab-Harness-0.2.1-win-x64.msi",
      "/download/v0.2.1/latest.json",
      "/download/channel-beta/T3Lab-Harness-0.2.1-setup-win-x64.exe",
      "/download/v0.2.0-local.1/T3Lab-Harness-0.2.0-setup-win-x64.exe",
      "/download/v0.2.1/../x-setup-win-x64.exe",
      "/download/v0.2.1/a/b-setup-win-x64.exe",
    ]) assert.deepEqual(at(bad), { notFound: true }, bad);
  });

  it("streams an installer from GitHub with its size, and never a missing one", async () => {
    const real = globalThis.fetch;
    const asked = [];
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      return String(url).endsWith("/gone-setup-win-x64.exe") ? new Response("no", { status: 404 }) : new Response("MZ1234", { status: 200, headers: { "Content-Length": "6" } });
    };
    try {
      const ok = await get("/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe");
      assert.equal(ok.status, 200);
      assert.equal(await ok.text(), "MZ1234");
      assert.equal(ok.headers.get("content-length"), "6");
      assert.match(ok.headers.get("content-disposition"), /attachment; filename="T3Lab-Harness-0\.2\.1-setup-win-x64\.exe"/);
      assert.equal(asked[0], "https://github.com/thanhtranarch/t3lab_harness/releases/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe");
      const gone = await get("/download/v0.2.1/gone-setup-win-x64.exe");
      assert.equal(gone.status, 404);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(ok.headers.get(k), v);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("anything else is 404, not the app", () => {
    assert.deepEqual(at("/chats"), { notFound: true });
    assert.deepEqual(at("/demonstration"), { notFound: true });
    assert.deepEqual(at("/pairing"), { notFound: true });
    assert.deepEqual(at("/application"), { notFound: true });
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
      writeFileSync(join(dist, "manifest.webmanifest"), JSON.stringify({ name: "T3Lab Harness", start_url: "/", id: "/", icons: [{ src: "/icons/icon-192.png" }] }));
      buildWeb(dist);
      // The installed web app starts at the web shell, not the product site.
      const m = JSON.parse(readFileSync(join(dist, "manifest.webmanifest"), "utf8"));
      assert.equal(m.start_url, "/app");
      assert.equal(m.id, "/app");
      assert.equal(m.icons.length, 1);
      assert.deepEqual(m.protocol_handlers, [{ protocol: "web+t3lab", url: "/app?link=%s" }]);
      assert.equal(readFileSync(join(dist, "app.html"), "utf8"), "<html>app</html>");
      assert.match(readFileSync(join(dist, "index.html"), "utf8"), /T3Lab Harness/);
      assert.ok(existsSync(join(dist, "tokens.css")));
      assert.ok(existsSync(join(dist, "img")));
      assert.ok(!existsSync(join(dist, "site")));
      assert.ok(existsSync(join(dist, "docs", "index.html")));
      assert.match(readFileSync(join(dist, "index.html"), "utf8"), /href="\/docs\/"/);
      // The MCP client's public id file (apps/core/src/tools/mcpOAuth.ts): its address is its client_id.
      assert.equal(JSON.parse(readFileSync(join(dist, "oauth", "client.json"), "utf8")).client_id, "https://harness.t3lab.space/oauth/client.json");
      // Use on desktop opens the web shell.
      assert.match(readFileSync(join(dist, "index.html"), "utf8"), /href="\/app"/);
      assert.equal(readFileSync(join(dist, "_headers"), "utf8"), headersFile());
      // Vite's hashed files stay in the browser's cache; pages do not.
      assert.match(headersFile(), /\n\/assets\/\*\n {2}Cache-Control: public, max-age=31536000, immutable\n/);
      assert.equal(headersFile().match(/Cache-Control/g).length, 1);
      // The command /app shows gets the repository's own install script.
      assert.equal(readFileSync(join(dist, "install.ps1"), "utf8"), readFileSync(new URL("../install/install.ps1", import.meta.url), "utf8"));
      assert.match(headersFile(), /\/install\.ps1\n  Content-Type: text\/plain/);
      assert.equal(readFileSync(join(dist, "install.sh"), "utf8"), readFileSync(new URL("../install/install.sh", import.meta.url), "utf8"));
      assert.match(headersFile(), /\/install\.sh\n  Content-Type: text\/plain/);
      // A second run keeps the app page.
      buildWeb(dist);
      assert.equal(readFileSync(join(dist, "app.html"), "utf8"), "<html>app</html>");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe("docs (user guide at /docs)", () => {
  it("/docs goes to /docs/; pages are files, not the app", () => {
    assert.deepEqual(at("/docs"), { redirect: "https://web.example/docs/", status: 301 });
  });

  it("reads the sidebar from the guide index: groups and linked pages only", () => {
    const nav = readNav("# Guide\n\n## Getting started\n\n- [Welcome](welcome-page.md)\n- Chat (not written yet)\n- [Models](models.md) (also: [x](models.md#y))\n\n## Empty\n\n- Later (not written yet)\n");
    assert.deepEqual(nav, [{ title: "Getting started", pages: [{ slug: "welcome-page", label: "Welcome" }, { slug: "models", label: "Models" }] }]);
  });

  it("links: guide pages stay on the site, other repo files go to GitHub, outside links stay", () => {
    const slugs = new Set(["issues"]);
    assert.equal(webLink("issues.md#export", slugs), "/docs/issues#export");
    assert.equal(webLink("README.md", slugs), "/docs/");
    assert.equal(webLink("../it-deployment.md", slugs), "https://github.com/thanhtranarch/t3lab_harness/blob/main/docs/it-deployment.md");
    assert.equal(webLink("../../roadmap/", slugs), "https://github.com/thanhtranarch/t3lab_harness/tree/main/roadmap");
    assert.equal(webLink("https://revizto.com", slugs), "https://revizto.com");
    assert.equal(webLink("#top", slugs), "#top");
    assert.equal(slugify("Sign in with ChatGPT (off for now)"), "sign-in-with-chatgpt-off-for-now");
  });

  it("builds every guide page with its sidebar, table of contents, source and search entry", () => {
    const out = mkdtempSync(join(tmpdir(), "t3-docs-"));
    try {
      const pages = buildDocs(out);
      const files = readFileSync(join(out, "search.json"), "utf8");
      const index = JSON.parse(files);
      assert.equal(index.length, pages.length);
      for (const p of pages) {
        const name = p.slug || "index";
        const html = readFileSync(join(out, `${name}.html`), "utf8");
        assert.ok(p.title, `${name} has a title`);
        assert.match(html, new RegExp(`<title>${p.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "&#38;")}`), name);
        assert.ok(html.includes('aria-current="page"'), `${name} marks itself in the sidebar`);
        assert.ok(!/href="[^"]*\.md(#[^"]*)?"/.test(html.replace(/href="\/docs\/[a-z0-9-]+\.md"/g, "").replace(/href="https:\/\/github\.com[^"]*"/g, "")), `${name} has no broken .md links`);
        assert.equal(readFileSync(join(out, `${name}.md`), "utf8"), p.md);
      }
      const revizto = readFileSync(join(out, "revizto.html"), "utf8");
      assert.match(revizto, /<h2 id="connect-revizto">/);
      assert.match(revizto, /<a href="#connect-revizto">Connect Revizto<\/a>/);
      assert.ok(existsSync(join(out, "docs.css")) && existsSync(join(out, "docs.js")));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe("the output folder argument", () => {
  // What each script needs in the folder before it runs, and a file it writes there.
  const scripts = { "build-docs.mjs": [null, "index.html"], "build-site.mjs": [null, "tokens.css"], "build-web.mjs": ["index.html", "app.html"] };
  for (const [script, [needs, writes]] of Object.entries(scripts)) {
    it(`${script}: --help prints the usage and writes nothing, a folder still works`, () => {
      const cwd = mkdtempSync(join(tmpdir(), "t3-out-"));
      const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { cwd, encoding: "utf8" });
      try {
        for (const arg of ["--help", "-h"]) {
          const r = run(arg);
          assert.equal(r.status, 0, r.stderr);
          assert.ok(r.stdout.startsWith(`Usage: node scripts/${script} [output folder]`), r.stdout);
        }
        const bad = run("--out");
        assert.equal(bad.status, 1);
        assert.match(bad.stderr, /^Unknown option: --out\nUsage: /);
        assert.deepEqual(readdirSync(cwd), []);
        if (needs) {
          mkdirSync(join(cwd, "out"));
          writeFileSync(join(cwd, "out", needs), "<html>app</html>");
        }
        const ok = run("out");
        assert.equal(ok.status, 0, ok.stderr);
        assert.ok(existsSync(join(cwd, "out", writes)));
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  }
});
