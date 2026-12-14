// The design system comes from the design-system repo, pinned in design/t3lab-designsystem/ (scripts/sync-design-system.mjs).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { checkCopies, readLock, repoRoot } from "../sync-design-system.mjs";

test("the copied design-system files match the lock", () => {
  assert.deepEqual(checkCopies(), []);
  assert.ok(Object.keys(readLock().files).length >= 3);
});

// The pinned copies are left out: they come from the design-system repo as is, and harness.css's header names the old path as history.
test("nothing loads the old local copy (design/design-system/)", () => {
  let hits = "";
  try {
    hits = execFileSync("git", ["grep", "-l", "design/design-system/", "--", "apps", "scripts", "design", ":!scripts/test/design-system.test.mjs", ":!design/t3lab-designsystem/"], { cwd: repoRoot }).toString();
  } catch {
    /* git grep exits 1 when nothing matches */
  }
  assert.equal(hits, "");
});
