import { describe, expect, it } from "vitest";
import { changeSetKey, revitDocumentKey, revitDocumentName } from "./changesets.js";
import { batchCounts, batchCsv, BatchTaskSchema, type BatchRun } from "./revit.js";

describe("Revit document keys", () => {
  it("keys saved documents by path (case and slashes ignored) and unsaved ones by title and window", () => {
    expect(revitDocumentKey({ title: "A", path: "C:\\P\\A.rvt" })).toBe(revitDocumentKey({ title: "A renamed", path: "c:/p/a.rvt" }));
    expect(revitDocumentKey({ title: "Project1", session: "revit-1" })).not.toBe(revitDocumentKey({ title: "Project1", session: "revit-2" }));
    expect(changeSetKey({ target: "files" })).toBe("files");
    expect(changeSetKey({ target: "revit", document: { title: "B", path: "C:\\P\\B.rvt" } })).toBe("revit:path:c:\\p\\b.rvt");
    expect(revitDocumentName({ title: "B", path: "C:\\P\\B.rvt" })).toBe("B.rvt");
    expect(revitDocumentName({ title: "Project1" })).toBe("Project1");
  });
});

describe("batch reports", () => {
  it("validates tasks and writes CSV that Excel reads", () => {
    expect(BatchTaskSchema.safeParse({ kind: "check", checks: [] }).success).toBe(false);
    expect(BatchTaskSchema.safeParse({ kind: "write", rules: [{ kind: "rename", what: "sheets", field: "number", find: "^A", replace: "A-" }] }).success).toBe(true);
    const b: BatchRun = {
      id: "b1", title: "t", state: "done", task: { kind: "check", checks: ["warnings"] }, options: { allowUpgrade: false, fileTimeoutSec: 600 }, proposedBy: "You", createdAt: "",
      files: [
        { path: "C:\\M\\A.rvt", name: "A.rvt", status: "done", values: [{ check: "warnings", metric: "warnings", value: 2 }], details: [{ check: "warnings", item: 'Room "1, 2" is not enclosed', value: "2" }] },
        { path: "C:\\M\\B.rvt", name: "B.rvt", status: "failed", message: "Damaged" },
      ],
    };
    expect(batchCsv(b).split("\r\n")).toEqual([
      "file,path,status,check,metric,value,message",
      "A.rvt,C:\\M\\A.rvt,done,warnings,warnings,2,",
      'A.rvt,C:\\M\\A.rvt,done,warnings,"Room ""1, 2"" is not enclosed",2,',
      "B.rvt,C:\\M\\B.rvt,failed,,,,Damaged",
      "",
    ]);
    expect(batchCounts(b)).toMatchObject({ done: 1, failed: 1, waiting: 0 });
  });

  it("guards text that Excel would run as a formula, and keeps offsets as numbers", () => {
    const b: BatchRun = {
      id: "b2", title: "t", state: "done", task: { kind: "check", checks: ["warnings"] }, options: { allowUpgrade: false, fileTimeoutSec: 600 }, proposedBy: "You", createdAt: "",
      files: [{ path: "A.rvt", name: "A.rvt", status: "done", values: [{ check: "levels", metric: "offset", value: -150 }], details: [{ check: "levels", item: "=1+1", value: "+3.5" }, { check: "levels", item: '@SUM(1,"2")', value: "-see note" }] }],
    };
    expect(batchCsv(b).split("\r\n").slice(1, 4)).toEqual(["A.rvt,A.rvt,done,levels,offset,-150,", "A.rvt,A.rvt,done,levels,'=1+1,+3.5,", `A.rvt,A.rvt,done,levels,"'@SUM(1,""2"")",'-see note,`]);
  });
});
