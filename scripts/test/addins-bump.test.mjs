// The add-in release bump (scripts/addins-bump.mjs, .github/workflows/addins-bump.yml): node --test scripts/test/
// The download itself needs the network and is not run here.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bumpEntry, compareVersions, FIXTURES, hostOfRepo, LOCK } from "../addins-bump.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const YAML = createRequire(join(root, "apps/core/package.json"))("yaml");
const lock = JSON.parse(readFileSync(LOCK, "utf8"));
const SHA = "a".repeat(64);

describe("addins.lock.json bump", () => {
  it("the lock pins both add-ins with an existing snapshot fixture", () => {
    assert.deepEqual(Object.keys(lock.hosts).sort(), ["autocad", "revit"]);
    for (const l of Object.values(lock.hosts)) {
      assert.match(l.sha256, /^[0-9a-f]{64}$/);
      assert.ok(existsSync(join(FIXTURES, l.snapshotFixture)), l.snapshotFixture);
    }
    assert.equal(hostOfRepo(lock, "thanhtranarch/t3lab_mcp-revit"), "revit");
    assert.equal(hostOfRepo(lock, "THANHTRANARCH/T3LAB_MCP-CAD"), "autocad");
    assert.equal(hostOfRepo(lock, "someone/else"), undefined);
  });

  it("moves to a newer tag only, with its hash, size and snapshot name", () => {
    const old = lock.hosts.revit;
    assert.equal(bumpEntry(old, { tag: old.tag, sha256: old.sha256, size: old.size, version: old.version, host: "revit" }), undefined);
    // The same tag re-published with another zip (gh release upload --clobber): a new pin.
    assert.deepEqual(bumpEntry(old, { tag: old.tag, sha256: SHA, size: 7, version: old.version, host: "revit" }), { ...old, sha256: SHA, size: 7 });
    assert.equal(bumpEntry(old, { tag: "v0.9.0", sha256: SHA, size: 1, version: "0.9.0", host: "revit" }), undefined);
    const next = bumpEntry(old, { tag: "v1.10.0", sha256: SHA, size: 42, version: "1.10.0", host: "revit" });
    assert.deepEqual(next, { ...old, tag: "v1.10.0", sha256: SHA, size: 42, version: "1.10.0", snapshotFixture: "revit-v1.10.0.tools_snapshot.json" });
    // A new major version is a contract change: the supported range moves with it.
    assert.equal(bumpEntry(old, { tag: "v2.0.0", sha256: SHA, size: 1, version: "2.0.0", host: "revit" }).maxVersionExclusive, "3.0.0");
    assert.throws(() => bumpEntry(old, { tag: "v1.2.0", sha256: "nope", size: 1, version: "1.2.0", host: "revit" }), /SHA-256/);
    assert.throws(() => bumpEntry(old, { tag: "v1.2.0", sha256: SHA, size: 1, version: "1.3.0", host: "revit" }), /says version 1\.3\.0/);
    assert.equal(compareVersions("v1.10.0", "1.9.9"), 1);
  });
});

describe("addins-bump workflow", () => {
  const wf = YAML.parse(readFileSync(join(root, ".github/workflows/addins-bump.yml"), "utf8"));
  it("runs on the add-ins' dispatch, weekly and by hand, on Ubuntu only", () => {
    assert.deepEqual(wf.on.repository_dispatch.types, ["addin-released"]);
    assert.equal(wf.on.schedule.length, 1);
    assert.ok("workflow_dispatch" in wf.on);
    for (const job of Object.values(wf.jobs)) assert.equal(job["runs-on"], "ubuntu-latest");
    assert.deepEqual(wf.permissions, { contents: "write", "pull-requests": "write" });
  });

  it("passes the dispatch payload through the environment, never into the script text", () => {
    const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
    for (const s of steps) if (s.run) assert.doesNotMatch(s.run, /\$\{\{/, s.name);
    const bump = steps.find((s) => s.id === "bump");
    assert.match(bump.env.REPO, /client_payload\.repo/);
    assert.match(bump.run, /node scripts\/addins-bump\.mjs/);
    // Only actions the other workflows already use; the pull request is opened with gh api.
    const used = new Set(steps.flatMap((s) => (s.uses ? [s.uses.split("@")[0]] : [])));
    assert.deepEqual([...used].sort(), ["actions/checkout", "actions/setup-node"]);
  });
});
