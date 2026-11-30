import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BatchRun } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { BATCH_UNAVAILABLE, BatchService } from "../src/batch/batch.js";

/**
 * Batch runs over closed Revit files needed batch methods of the add-in that used to live in this
 * repo. The external T3Lab Revit MCP add-in has none, so Start and Apply are refused with a clear
 * message; folders can still be scanned and earlier reports read, exported and discarded.
 */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "t3-batch-"));
  const folder = join(dir, "models");
  mkdirSync(folder);
  for (const f of ["A.rvt", "B.rvt", "A.0001.rvt", "notes.txt"]) writeFileSync(join(folder, f), "x");
  return { dir, folder };
}

describe("batch runs over closed Revit files (not available with the external add-in)", () => {
  it("scans a folder for .rvt files without backups", () => {
    const s = setup();
    const b = new BatchService({ dir: null });
    expect(b.scan(s.folder).files.map((f) => f.name)).toEqual(["A.rvt", "B.rvt"]);
    expect(b.scan(s.folder).windows).toEqual([]);
  });

  it("refuses to start or apply, and opens nothing", () => {
    const s = setup();
    const b = new BatchService({ dir: null });
    expect(() => b.start({ folder: s.folder, task: { kind: "check", checks: ["counts"] } })).toThrow(BATCH_UNAVAILABLE);
    const p = b.propose({ folder: s.folder, task: { kind: "check", checks: ["sheets"] }, proposedBy: "Claude" });
    expect(() => b.start({ id: p.id })).toThrow(/not available with the T3Lab Revit MCP add-in/);
    expect(b.get(p.id).state).toBe("proposed");
    expect(b.discard(p.id).state).toBe("cancelled");
  });

  it("keeps earlier reports readable: list, CSV, and a write batch in review can be discarded but not applied", () => {
    const s = setup();
    const reports = join(s.dir, "batches");
    mkdirSync(reports);
    const old: BatchRun = {
      id: "batch_old", title: "Comments on 1 file", state: "review", task: { kind: "write", rules: [{ kind: "setParameter", category: "Walls", parameter: "Comments", value: "Done" }] },
      options: { allowUpgrade: false, fileTimeoutSec: 600 } as BatchRun["options"], files: [{ path: join(s.folder, "A.rvt"), name: "A.rvt", status: "staged", rows: [] }], proposedBy: "You", createdAt: "2026-11-27T10:00:00.000Z",
    } as unknown as BatchRun;
    writeFileSync(join(reports, "batch_old.json"), JSON.stringify(old));
    const b = new BatchService({ dir: reports });
    expect(b.list().map((x) => x.id)).toEqual(["batch_old"]);
    expect(b.csv("batch_old").csv.split("\r\n")[0]).toMatch(/^file,path,status/);
    expect(() => b.apply("batch_old", { mode: "copy", folder: join(s.dir, "out") })).toThrow(BATCH_UNAVAILABLE);
    expect(b.discard("batch_old")).toMatchObject({ state: "done", message: "The staged changes were discarded. No file was changed." });
  });
});
