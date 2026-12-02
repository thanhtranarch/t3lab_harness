// The GitHub Actions workflows (node --test scripts/test/): Actions minutes are limited, so no job
// builds the Revit or AutoCAD add-ins (they live in thanhtranarch/t3lab_mcp-revit and
// thanhtranarch/t3lab_mcp-cad), the Windows build skips draft pull requests and docs-only changes
// build nothing. Parsed with the `yaml` package the Core already depends on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "apps/core/package.json"));
const YAML = require("yaml");
const load = (p) => YAML.parse(readFileSync(join(root, p), "utf8"));
const text = (p) => readFileSync(join(root, p), "utf8");

const ci = load(".github/workflows/ci.yml");
const release = load(".github/workflows/release.yml");
const action = load(".github/actions/windows-build/action.yml");

describe("CI workflow", () => {
  it("has no add-in jobs", () => {
    for (const wf of [ci, release]) {
      const ids = Object.keys(wf.jobs);
      assert.ok(!ids.some((j) => /addin|autocad|revit/i.test(j)), ids.join(", "));
      for (const [id, job] of Object.entries(wf.jobs)) {
        const needs = [job.needs ?? []].flat();
        assert.ok(!needs.some((n) => /addin|autocad|revit/i.test(n)), `${id} needs ${needs}`);
      }
    }
  });

  it("never builds, downloads or ships an add-in", () => {
    for (const p of [".github/workflows/ci.yml", ".github/workflows/release.yml", ".github/actions/windows-build/action.yml"]) {
      const s = text(p);
      assert.doesNotMatch(s, /apps\/(revit|autocad)-addin/, p);
      assert.doesNotMatch(s, /addin-dir|autocad-dir|addin-builds|autocad-builds|t3lab-revit-addin|t3lab-autocad-plugin|addin\.json/, p);
      assert.doesNotMatch(s, /dotnet (build|run)/, p);
    }
    assert.deepEqual(Object.keys(action.inputs).filter((k) => /addin|autocad/.test(k)), []);
  });

  it("runs the Windows build on push to main and on pull requests that are not drafts", () => {
    const job = ci.jobs["shell-windows"];
    assert.ok(job, "shell-windows job");
    assert.equal(job.if, "github.event_name == 'push' || !github.event.pull_request.draft");
    assert.equal(job.needs, undefined);
    assert.deepEqual(ci.on.pull_request.types, ["opened", "synchronize", "reopened", "ready_for_review"]);
    assert.deepEqual(ci.on.push.branches, ["main"]);
  });

  it("uploads only the installer, as the .exe itself (no zip of the build folders)", () => {
    const uploads = ci.jobs["shell-windows"].steps.filter((s) => String(s.uses ?? "").startsWith("actions/upload-artifact@"));
    assert.equal(uploads.length, 1);
    const [u] = uploads;
    assert.equal(u.uses, "actions/upload-artifact@v7");
    assert.equal(u.with.archive, false);
    assert.equal(u.with.path, "apps/desktop/src-tauri/target/release/bundle/nsis/*-setup.exe");
    assert.equal(u.with.name, undefined); // ignored with archive: false
  });

  it("uses no action version that still runs on Node.js 20 (GitHub removed Node 20 from its runners)", () => {
    // The first majors on Node 24: checkout v5, setup-node v5, pnpm/action-setup v4.4.0, upload-artifact v6,
    // download-artifact v7, setup-uv v7. setup-node v5 turned on pnpm caching from packageManager, so v6.
    const old = /uses: (actions\/checkout@v[1-4]|actions\/setup-node@v[1-5]|pnpm\/action-setup@v[1-4]|actions\/upload-artifact@v[1-5]|actions\/download-artifact@v[1-6]|astral-sh\/setup-uv@v[1-6])\b/;
    for (const p of [".github/workflows/ci.yml", ".github/workflows/release.yml", ".github/workflows/release-unix.yml", ".github/workflows/addins-bump.yml", ".github/workflows/self-improve.yml", ".github/actions/windows-build/action.yml"]) {
      assert.doesNotMatch(text(p), old, p);
    }
  });

  it("skips docs-only pull requests", () => {
    assert.deepEqual(ci.on.pull_request["paths-ignore"], ["docs/**", "**/*.md"]);
  });

  it("the release Windows job only waits for the check", () => {
    assert.deepEqual([release.jobs.windows.needs].flat(), ["check"]);
  });
});
