// Reading the add-in zip without unzip (scripts/addins-bump.mjs): node --test scripts/test/
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readFromZip, zipTool } from "../addins-bump.mjs";

describe("reading the add-in zip without unzip", () => {
  it("returns one file of a zip, in a folder with spaces", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "t3 zip test-"));
    try {
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "manifest.json"), '{"version":"9.9.9"}');
      writeFileSync(join(dir, "src", "other.txt"), "x");
      const zip = join(dir, "a.zip");
      try {
        execFileSync(zipTool(), ["-a", "-cf", zip, "-C", join(dir, "src"), "manifest.json", "other.txt"], { stdio: "ignore" });
      } catch {
        t.skip("this tar cannot write zip files (GNU tar on Linux)");
        return;
      }
      assert.equal(readFromZip(zip, "manifest.json").toString("utf8"), '{"version":"9.9.9"}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the Windows bsdtar by full path, not whatever tar is first on PATH", () => {
    assert.equal(zipTool("win32", { SystemRoot: "C:\\Windows" }), join("C:\\Windows", "System32", "tar.exe"));
    assert.equal(zipTool("linux", {}), "tar");
  });
});
