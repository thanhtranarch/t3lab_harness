// /release.json of the site (apps/desktop/cloudflare/releaseIndex.mjs): node --test scripts/test/
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { releaseIndex, releaseResponse } from "../../apps/desktop/cloudflare/releaseIndex.mjs";
import { route } from "../../apps/desktop/cloudflare/routes.mjs";
import worker from "../../apps/desktop/cloudflare/worker.mjs";

const DL = "https://github.com/thanhtranarch/t3lab_harness/releases/download";
const HASH = "a".repeat(64);
const DIGEST = "b".repeat(64);
const asset = (tag, name, extra = {}) => ({ name, size: 7, browser_download_url: `${DL}/${tag}/${name}`, ...extra });
const release = (tag, extra = {}) => ({
  tag_name: tag,
  prerelease: tag.includes("beta"),
  assets: [asset(tag, `T3Lab-Harness-${tag.slice(1)}-setup-win-x64.exe`, { digest: `sha256:${DIGEST}` }), asset(tag, "SHA256SUMS.txt")],
  ...extra,
});

/** GitHub: the release list and each release's SHA256SUMS.txt. */
const github = (list, { sums = true } = {}) => async (url) => {
  if (String(url).startsWith("https://api.github.com/")) return Response.json(list);
  const tag = String(url).split("/").at(-2);
  return sums ? new Response(`${HASH}  T3Lab-Harness-${tag.slice(1)}-setup-win-x64.exe\n`) : new Response("no", { status: 404 });
};
const down = async () => new Response("rate limit", { status: 403 });

function memoryStore() {
  const map = new Map();
  return { put: async (k, v) => void map.set(k.url, v), match: async (k) => map.get(k.url)?.clone() };
}

describe("/release.json", () => {
  it("gives the newest stable and beta with names, sizes and SHA-256", async () => {
    const index = await releaseIndex(github([
      { tag_name: "channel-beta", prerelease: true, assets: [] },
      release("v0.4.0", { draft: true }),
      release("v0.3.1-beta.2", { assets: [] }),
      release("v0.3.1-beta.1"),
      release("v0.3.0"),
      release("v0.2.0"),
    ]));
    assert.equal(index.stable.version, "0.3.0");
    assert.equal(index.beta.tag, "v0.3.1-beta.1");
    assert.deepEqual(index.stable.files[0], { name: "T3Lab-Harness-0.3.0-setup-win-x64.exe", url: `${DL}/v0.3.0/T3Lab-Harness-0.3.0-setup-win-x64.exe`, size: 7, sha256: HASH });
  });

  it("only betas: stable is null; without SHA256SUMS.txt the hash is GitHub's digest", async () => {
    const index = await releaseIndex(github([release("v0.2.1-beta.3")], { sums: false }));
    assert.equal(index.stable, null);
    assert.equal(index.beta.files[0].sha256, DIGEST);
    assert.equal(index.beta.files[1].sha256, undefined);
  });

  it("never takes a local test tag, a draft or the channel tag; with nothing else both are null", async () => {
    const local = release("v0.2.0-local.20261209.2344", { prerelease: true });
    const index = await releaseIndex(github([{ tag_name: "channel-beta", prerelease: true, assets: [] }, release("v0.2.2-beta.1", { draft: true }), release("v0.2.1-beta.1"), local]));
    assert.equal(index.stable, null);
    assert.equal(index.beta.version, "0.2.1-beta.1");
    assert.deepEqual(await releaseIndex(github([local])), { stable: null, beta: null });
  });

  it("is cached, serves the last good answer, and says when it could not reach GitHub", async () => {
    const url = new URL("https://web.example/release.json");
    const store = memoryStore();
    const none = await releaseResponse(url, down, store);
    assert.equal(none.status, 502);
    assert.equal(none.headers.get("cache-control"), "no-store");
    assert.match((await none.json()).error, /Could not reach/);
    const good = await releaseResponse(url, github([release("v0.3.0")]), store);
    assert.match(good.headers.get("cache-control"), /max-age=300/);
    const old = await releaseResponse(url, down, store);
    assert.equal(old.status, 200);
    assert.equal((await old.json()).stable.version, "0.3.0");
  });

  it("the Worker routes it", async () => {
    assert.deepEqual(route(new URL("https://web.example/release.json")), { releaseIndex: true });
    const real = globalThis.fetch;
    globalThis.fetch = github([release("v0.3.0")]);
    try {
      const res = await worker.fetch(new Request("https://web.example/release.json"), {});
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal((await res.json()).stable.version, "0.3.0");
      const post = await worker.fetch(new Request("https://web.example/release.json", { method: "POST" }), {});
      assert.equal(post.status, 405);
    } finally {
      globalThis.fetch = real;
    }
  });
});
