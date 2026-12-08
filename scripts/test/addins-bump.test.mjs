// The add-in release bump (scripts/addins-bump.mjs, run by hand on the build PC): node --test scripts/test/
// The download itself needs the network and is not run here.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bumpEntry, compareVersions, FIXTURES, hostOfRepo, LOCK } from "../addins-bump.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const lock = JSON.parse(readFileSync(LOCK, "utf8"));
const SHA = "a".repeat(64);

describe("addins.lock.json bump", () => {
  it("the lock has a fallback for both add-ins with an existing snapshot fixture", () => {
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
    // The same tag re-published with another zip (gh release upload --clobber): a new fallback entry.
    // Its snapshot copy gets a name of its own (tag plus the first 7 digits of the SHA-256).
    assert.deepEqual(bumpEntry(old, { tag: old.tag, sha256: SHA, size: 7, version: old.version, host: "revit" }), { ...old, sha256: SHA, size: 7, snapshotFixture: "revit-v1.0.0-aaaaaaa.tools_snapshot.json" });
    assert.equal(bumpEntry(old, { tag: "v0.9.0", sha256: SHA, size: 1, version: "0.9.0", host: "revit" }), undefined);
    const next = bumpEntry(old, { tag: "v1.10.0", sha256: SHA, size: 42, version: "1.10.0", host: "revit" });
    assert.deepEqual(next, { ...old, tag: "v1.10.0", sha256: SHA, size: 42, version: "1.10.0", snapshotFixture: "revit-v1.10.0-aaaaaaa.tools_snapshot.json" });
    // A new major version: no version range in the lock (the wire protocol decides), an old one is dropped.
    const major = bumpEntry({ ...old, maxVersionExclusive: "2.0.0" }, { tag: "v2.0.0", sha256: SHA, size: 1, version: "2.0.0", host: "revit" });
    assert.equal(major.version, "2.0.0");
    assert.equal("maxVersionExclusive" in major, false);
    assert.throws(() => bumpEntry(old, { tag: "v1.2.0", sha256: "nope", size: 1, version: "1.2.0", host: "revit" }), /SHA-256/);
    assert.throws(() => bumpEntry(old, { tag: "v1.2.0", sha256: SHA, size: 1, version: "1.3.0", host: "revit" }), /says version 1\.3\.0/);
    assert.equal(compareVersions("v1.10.0", "1.9.9"), 1);
  });
});
