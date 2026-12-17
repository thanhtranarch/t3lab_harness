// The site's Use on desktop button (apps/site/desktop.js, roadmap V07): node --test scripts/test/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { LATEST_API, OPEN_LINK, RELEASES_PAGE, latestInstaller, pickInstaller, sizeLabel } from "../../apps/site/desktop.js";

const repo = join(fileURLToPath(import.meta.url), "../../..");
const dl = (tag, name) => `https://github.com/thanhtranarch/t3lab_harness/releases/download/${tag}/${name}`;
const asset = (tag, name, size = 0) => ({ name, size, browser_download_url: dl(tag, name) });

describe("Use on desktop", () => {
  it("picks the per-user setup exe, never its signature, the MSI or the zips", () => {
    const tag = "v0.3.0";
    const release = {
      tag_name: tag,
      assets: [
        asset(tag, "T3Lab-Harness-0.3.0-setup-win-x64.exe.sig"),
        asset(tag, "T3Lab-Harness-0.3.0-win-x64.msi"),
        asset(tag, "T3Lab-Harness-0.3.0-portable-win-x64.zip"),
        asset(tag, "T3Lab-Harness-0.3.0-setup-win-x64.exe", 84_400_000),
        asset(tag, "latest.json"),
      ],
    };
    assert.deepEqual(pickInstaller(release), {
      url: dl(tag, "T3Lab-Harness-0.3.0-setup-win-x64.exe"), name: "T3Lab-Harness-0.3.0-setup-win-x64.exe", version: "0.3.0", size: 84_400_000,
    });
  });

  it("takes Tauri's own setup name when the canonical one is missing", () => {
    const release = { tag_name: "v0.2.1", assets: [asset("v0.2.1", "T3Lab Harness_0.2.1_x64-setup.exe")] };
    assert.equal(pickInstaller(release)?.name, "T3Lab Harness_0.2.1_x64-setup.exe");
  });

  it("gives nothing for drafts, empty releases and links outside this repository's releases", () => {
    assert.equal(pickInstaller(undefined), undefined);
    assert.equal(pickInstaller({ draft: true, assets: [asset("v1", "a-setup-win-x64.exe")] }), undefined);
    assert.equal(pickInstaller({ tag_name: "v1", assets: [] }), undefined);
    assert.equal(pickInstaller({ tag_name: "v1", assets: [{ name: "x-setup-win-x64.exe", browser_download_url: "https://evil.example/x-setup-win-x64.exe" }] }), undefined);
  });

  it("asks GitHub's public API and falls back quietly", async () => {
    let asked;
    const ok = async (url) => { asked = url; return { ok: true, json: async () => ({ tag_name: "v1.0.0", assets: [asset("v1.0.0", "T3Lab-Harness-1.0.0-setup-win-x64.exe")] }) }; };
    assert.equal((await latestInstaller(ok))?.version, "1.0.0");
    assert.equal(asked, LATEST_API);
    assert.equal(await latestInstaller(async () => ({ ok: false, json: async () => ({}) })), undefined);
    assert.equal(await latestInstaller(async () => { throw new Error("offline"); }), undefined);
  });

  it("sizes and links", () => {
    assert.equal(sizeLabel(0), "");
    assert.equal(sizeLabel(84_400_000), "84 MB");
    assert.equal(OPEN_LINK, "t3lab://open");
    assert.equal(RELEASES_PAGE, "https://github.com/thanhtranarch/t3lab_harness/releases");
  });

  it("the page has the dialog, its buttons and a Vietnamese text for each new label", () => {
    const html = readFileSync(join(repo, "apps/site/index.html"), "utf8");
    assert.match(html, /<dialog class="desk" id="desktop-dialog"/);
    for (const attr of ["data-desktop-download", "data-desktop-open", "data-desktop-meta", "data-desktop-close"]) assert.ok(html.includes(attr), attr);
    assert.equal(html.match(/ data-desktop[ >]/g)?.length, 3);
    for (const key of ["deskTitle", "deskLead", "deskStep1", "deskStep2", "deskStep3", "deskDownload", "deskOpen", "deskWarn"]) {
      assert.ok(html.includes(`data-i18n="${key}"`), key);
      assert.ok(html.includes(`${key}: "`), `VI ${key}`);
    }
  });
});
