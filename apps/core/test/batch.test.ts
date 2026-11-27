import type { BatchRun } from "@t3lab/protocol";
import { batchCsv } from "@t3lab/protocol";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BatchService } from "../src/batch/batch.js";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { fakeRevitApp, until, type FakeElement, type FakeFile } from "./fakeRevit.js";

const doors = (): Record<number, FakeElement> => ({
  11: { category: "Doors", name: "Single 900", params: { Comments: { value: null }, Mark: { value: "D1" }, "Fire Rating": { value: "30 min" } } },
  12: { category: "Doors", name: "Single 900", params: { Comments: { value: "x" }, Mark: { value: "D2" }, "Fire Rating": { value: "60 min" } } },
  13: { category: "Walls", name: "Wall", params: { Comments: { value: null } } },
  21: { category: "Sheets", name: "A101", params: { "Sheet Number": { value: "A101" }, "Sheet Name": { value: "Plan" } } },
  22: { category: "Sheets", name: "A-102", params: { "Sheet Number": { value: "A-102" }, "Sheet Name": { value: "Sections" } } },
  31: { category: "Views", name: "L1", params: { "View Name": { value: "Level 1" } } },
  41: { category: "Levels", name: "Level 1", params: { Elevation: { value: "0" } } },
});

let bridge: HostBridge;
afterEach(() => bridge?.stop());

/** Three closed files on disk (empty: the fake add-in holds their content) and a Revit 2025 window. */
async function setup(files: Record<string, Partial<FakeFile>>, opts: { dataDir?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "t3-batch-"));
  const folder = join(dir, "models");
  mkdirSync(folder);
  const fake: Record<string, FakeFile> = {};
  for (const [name, f] of Object.entries(files)) {
    const p = join(folder, name);
    writeFileSync(p, "");
    fake[p] = { format: "2025", elements: doors(), ...f };
  }
  writeFileSync(join(folder, "A.0001.rvt"), ""); // a Revit backup: never listed
  writeFileSync(join(folder, "notes.txt"), "");
  bridge = new HostBridge(join(dir, "b.sock"), { timeoutMs: 2000 });
  await bridge.start();
  const revit = await fakeRevitApp(bridge.path, { docs: [{ title: "Open one", path: "C:\\P\\Open one.rvt", active: true, elements: {} }], files: fake });
  await until(() => bridge.sessions().length === 1);
  const batches = new BatchService({ dir: opts.dataDir ?? null, revit: bridge });
  const pushed: BatchRun[] = [];
  batches.listeners.add((b) => pushed.push(b));
  const path = (name: string) => join(folder, name);
  return { dir, folder, revit, batches, pushed, path, fake };
}

describe("batch runs over closed Revit files", () => {
  it("runs a read-only check one file at a time, keeps going after a failed file, and writes a report", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "t3-batch-data-"));
    const s = await setup({ "A.rvt": { warnings: [{ text: "Room is not enclosed", count: 2 }] }, "B.rvt": { fail: "The file is damaged." }, "C.rvt": { workshared: true, central: true } }, { dataDir });
    expect(s.batches.scan(s.folder).files.map((f) => f.name)).toEqual(["A.rvt", "B.rvt", "C.rvt"]);

    const started = s.batches.start({ folder: s.folder, task: { kind: "check", checks: ["counts", "warnings", "sheets", "naming"], naming: { sheetNumber: "^[A-Z]-\\d{3}$" } } });
    expect(started.state).toBe("running");
    const done = await s.batches.idle(started.id);
    expect(done.state).toBe("done");
    expect(done.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "done"], ["B.rvt", "failed"], ["C.rvt", "done"]]);
    expect(done.files[1]!.message).toBe("The file is damaged.");
    expect(done.files[0]!.values).toEqual([
      { check: "counts", metric: "elements", value: 3 },
      { check: "counts", metric: "categories", value: 2 },
      { check: "warnings", metric: "warnings", value: 2 },
      { check: "sheets", metric: "sheets", value: 2 },
      { check: "naming", metric: "sheet numbers not matching", value: 1 },
    ]);
    expect(done.files[0]!.details).toContainEqual({ check: "naming", item: "sheet A101", value: "Plan" });
    // A workshared (central) file is opened detached for a check, and nothing is saved.
    const opens = s.revit.seen.filter((x) => x.method === "batch.open");
    expect(opens.map((x) => [String(x.params.path).split(/[\\/]/).pop(), x.params.detach, x.params.forWrite])).toEqual([["A.rvt", false, false], ["B.rvt", false, false], ["C.rvt", true, false]]);
    expect(done.files[2]!.detached).toBe(true);
    expect(s.revit.seen.filter((x) => x.method === "batch.close").map((x) => x.params.save)).toEqual(["none", "none"]);
    expect(s.revit.saved).toEqual([]);
    expect(s.revit.background.size).toBe(0);
    // One request at a time: every batch.open comes after the previous file's close (or failure).
    const order = s.revit.methods().filter((m) => m.startsWith("batch.") && m !== "batch.dialogs");
    expect(order).toEqual(["batch.inspect", "batch.open", "batch.close", "batch.inspect", "batch.open", "batch.inspect", "batch.open", "batch.close", "batch.closeAll"]);

    // Progress was pushed: running, then each file.
    const states = s.pushed.filter((b) => b.id === started.id).map((b) => `${b.current ?? "-"}:${b.files.map((f) => f.status[0]).join("")}`);
    expect(states).toContain("0:rww");
    expect(states).toContain("1:dfw".replace("f", "r"));
    expect(states.at(-1)).toBe("-:dfd");

    // The report is kept in the data folder, with a CSV export.
    expect(JSON.parse(readFileSync(join(dataDir, `${started.id}.json`), "utf8")).state).toBe("done");
    const { csv, file } = s.batches.csv(started.id);
    expect(existsSync(file!)).toBe(true);
    expect(csv.split("\r\n")[0]).toBe("file,path,status,check,metric,value,message");
    expect(csv).toContain(`B.rvt,${s.path("B.rvt")},failed,,,,The file is damaged.`);
    expect(csv).toContain("A.rvt");
    // A Core restart reads the reports again.
    expect(new BatchService({ dir: dataDir }).list().map((b) => b.id)).toEqual([started.id]);
  });

  it("refuses older and newer files unless the user allows the upgrade", async () => {
    const s = await setup({ "Old.rvt": { format: "2023" }, "New.rvt": { format: "2026" }, "Now.rvt": {} });
    const task = { kind: "check" as const, checks: ["levels" as const] };
    const a = await s.batches.idle(s.batches.start({ folder: s.folder, task }).id);
    expect(a.files.map((f) => [f.name, f.status])).toEqual([["New.rvt", "refused"], ["Now.rvt", "done"], ["Old.rvt", "refused"]]);
    expect(a.files[0]!.message).toBe("Saved in Revit 2026, which is newer than this Revit (2025). It cannot be opened here.");
    expect(a.files[2]!.message).toMatch(/^Saved in Revit 2023\. Opening it in Revit 2025 upgrades it, so it was not opened\. Tick "Allow upgrade \(saved copy only\)"/);
    expect(s.revit.seen.filter((x) => x.method === "batch.open")).toHaveLength(1);

    const b = await s.batches.idle(s.batches.start({ folder: s.folder, task, options: { allowUpgrade: true } }).id);
    expect(b.files.map((f) => [f.name, f.status, f.upgraded])).toEqual([["New.rvt", "refused", undefined], ["Now.rvt", "done", false], ["Old.rvt", "done", true]]);
  });

  it("cancels after the current file, closing it without saving", async () => {
    const s = await setup({ "A.rvt": {}, "B.rvt": {}, "C.rvt": {} });
    const b = s.batches.start({ folder: s.folder, task: { kind: "check", checks: ["counts"] } });
    s.batches.listeners.add((x) => {
      if (x.id === b.id && x.current === 0 && x.state === "running" && !x.message) s.batches.cancel(b.id);
    });
    const done = await s.batches.idle(b.id);
    expect(done.state).toBe("cancelled");
    expect(done.files.map((f) => f.status)).toEqual(["done", "cancelled", "cancelled"]);
    expect(s.revit.seen.filter((x) => x.method === "batch.open")).toHaveLength(1);
    expect(s.revit.background.size).toBe(0);
    expect(() => s.batches.cancel(b.id)).toThrow(/not running/);
  });

  it("gives up a file that does not finish in time and runs the next one", async () => {
    const s = await setup({ "A.rvt": { hang: true }, "B.rvt": {} });
    const done = await s.batches.idle(s.batches.start({ folder: s.folder, task: { kind: "check", checks: ["counts"] }, options: { fileTimeoutSec: 1 } }).id);
    expect(done.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "failed"], ["B.rvt", "done"]]);
    expect(done.files[0]!.message).toBe("A.rvt did not finish within 1 s, so it was skipped. The other files still run.");
    expect(s.revit.methods().at(-1)).toBe("batch.closeAll");
  });

  it("stages writes per file as a dry run and saves copies on Apply", async () => {
    const s = await setup({ "A.rvt": {}, "B.rvt": {} });
    const task = {
      kind: "write" as const,
      rules: [
        { kind: "setParameter" as const, category: "Doors", parameter: "Comments", value: "Checked", where: { parameter: "Fire Rating", equals: "60 min" } },
        { kind: "rename" as const, what: "sheets" as const, field: "number" as const, find: "^A(\\d)", replace: "A-$1" },
      ],
    };
    const b = await s.batches.idle(s.batches.start({ folder: s.folder, task }).id);
    expect(b.state).toBe("review");
    expect(b.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "done"], ["B.rvt", "done"]]);
    expect(b.files[0]!.rows!.map((r) => [r.elementId, r.parameter, r.before, r.after, r.status])).toEqual([[12, "Comments", "x", "Checked", "pending"], [21, "Sheet Number", "A101", "A-101", "pending"]]);
    // Only the dry run ran; nothing was saved.
    expect(s.revit.saved).toEqual([]);
    expect(s.revit.seen.filter((x) => x.method === "batch.open").map((x) => String(x.params.path).split(/[\\/]/).pop())).toEqual(["A.rvt", "B.rvt"]);

    // The user leaves B out and saves copies.
    s.batches.exclude(b.id, s.path("B.rvt"), true);
    const out = join(s.dir, "out");
    expect(() => s.batches.apply(b.id, { mode: "copy", folder: s.folder })).toThrow(/another folder/);
    s.batches.apply(b.id, { mode: "copy", folder: out });
    const applied = await s.batches.idle(b.id);
    expect(applied.state).toBe("applied");
    expect(applied.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "applied"], ["B.rvt", "skipped"]]);
    expect(applied.files[0]!.savedAs).toBe("copy");
    expect(applied.files[0]!.savedTo).toBe(join(out, "A.rvt"));
    expect(applied.files[0]!.rows!.map((r) => r.status)).toEqual(["applied", "applied"]);
    const apply = s.revit.seen.find((x) => x.method === "changes.apply")!;
    expect(apply.params).toMatchObject({ label: "T3Lab batch: 2 changes", document: "batch:3" });
    expect(s.revit.saved.map((x) => [x.mode, x.to])).toEqual([["copy", join(out, "A.rvt")]]);
    expect(s.revit.saved[0]!.elements[12]!.params.Comments!.value).toBe("Checked");
    // The original stays as it was.
    expect(s.fake[s.path("A.rvt")]!.elements[12]!.params.Comments!.value).toBe("x");
    expect(batchCsv(applied).split("\r\n")[0]).toBe("file,path,status,element,category,name,parameter,before,after,row status,message");
  });

  it("saves in place only when asked, and never an upgraded file in place", async () => {
    const s = await setup({ "A.rvt": {}, "Old.rvt": { format: "2024" } });
    const task = { kind: "write" as const, rules: [{ kind: "setParameter" as const, category: "Walls", parameter: "Comments", value: "Done" }] };
    const b = await s.batches.idle(s.batches.start({ folder: s.folder, task, options: { allowUpgrade: true } }).id);
    expect(b.files.map((f) => [f.name, f.status, f.upgraded])).toEqual([["A.rvt", "done", false], ["Old.rvt", "done", true]]);
    s.batches.apply(b.id, { mode: "inPlace" });
    const done = await s.batches.idle(b.id);
    expect(done.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "applied"], ["Old.rvt", "refused"]]);
    expect(done.files[1]!.message).toMatch(/upgraded when it opened\. Saving it in place would upgrade the original/);
    expect(s.revit.saved.map((x) => [x.mode, x.from === x.to])).toEqual([["inPlace", true]]);
    expect(s.fake[s.path("A.rvt")]!.elements[13]!.params.Comments!.value).toBe("Done");
    expect(s.fake[s.path("Old.rvt")]!.elements[13]!.params.Comments!.value).toBeNull();
  });

  it("writes to a workshared model the safe way only: detached, saved as a new central copy, the original untouched", async () => {
    const s = await setup({ "A.rvt": {}, "W.rvt": { workshared: true, central: true } });
    const task = { kind: "write" as const, rules: [{ kind: "setParameter" as const, category: "Walls", parameter: "Comments", value: "Done" }] };
    const b = await s.batches.idle(s.batches.start({ folder: s.folder, task }).id);
    expect(b.state).toBe("review");
    expect(b.files.map((f) => [f.name, f.status, f.detached])).toEqual([["A.rvt", "done", false], ["W.rvt", "done", true]]);
    expect(b.files[1]!.rows!.map((r) => [r.elementId, r.after])).toEqual([[13, "Done"]]);
    // The dry run opened the workshared file detached (worksets kept), for a write.
    const open = () => s.revit.seen.filter((x) => x.method === "batch.open" && String(x.params.path).endsWith("W.rvt")).map((x) => [x.params.detach, x.params.forWrite]);
    expect(open()).toEqual([[true, true]]);

    // Save in place stays refused for the workshared file (the other file is saved in place).
    const keep = structuredClone(s.fake[s.path("W.rvt")]!.elements);
    s.batches.apply(b.id, { mode: "inPlace" });
    const inPlace = await s.batches.idle(b.id);
    expect(inPlace.files.map((f) => [f.name, f.status])).toEqual([["A.rvt", "applied"], ["W.rvt", "refused"]]);
    expect(inPlace.files[1]!.message).toBe("Central model: a batch never saves a workshared model in place. Save a copy instead: it becomes a new central model and the original central is not touched.");
    expect(s.revit.saved.map((x) => x.mode)).toEqual(["inPlace"]);
    expect(s.fake[s.path("W.rvt")]!.elements).toEqual(keep);

    // A second batch saves copies: the workshared file becomes a new central model in the copy folder.
    const b2 = await s.batches.idle(s.batches.start({ files: [s.path("W.rvt")], task }).id);
    const copies = join(s.folder, "T3Lab copies");
    s.batches.apply(b2.id, { mode: "copy", folder: copies });
    const done = await s.batches.idle(b2.id);
    const w = done.files[0]!;
    expect(w).toMatchObject({ status: "applied", savedAs: "newCentral", savedTo: join(copies, "W.rvt"), detached: true });
    expect(w.message).toBe(`1 of 1 applied, saved as a new central model ${join(copies, "W.rvt")}. The original central model was not touched.`);
    expect(open().at(-1)).toEqual([true, true]);
    const close = s.revit.seen.filter((x) => x.method === "batch.close" && x.params.save === "copy").at(-1)!;
    expect(close.params).toMatchObject({ save: "copy", asCentral: true, path: join(copies, "W.rvt") });
    expect(s.revit.saved.at(-1)).toMatchObject({ mode: "newCentral", from: s.path("W.rvt"), to: join(copies, "W.rvt") });
    expect(s.revit.saved.at(-1)!.elements[13]!.params.Comments!.value).toBe("Done");
    // The original central model is never written to.
    expect(s.fake[s.path("W.rvt")]!.elements).toEqual(keep);
    expect(s.revit.saved.filter((x) => x.to === s.path("W.rvt"))).toEqual([]);
  });

  it("records Revit dialogs in the per-file report: a link is ignored, an unknown dialog fails the file, an error that would delete elements is cancelled", async () => {
    const s = await setup({
      "Links.rvt": {
        dialogs: [
          { id: "TaskDialog_Unresolved_References", text: "Revit could not find or read 2 references." },
          { id: "f-warn", kind: "failure", severity: "warning", text: "Room is not enclosed." },
        ],
      },
      "Odd.rvt": { dialogs: [{ id: "TaskDialog_Something_New", text: "Do you want to do something new?" }] },
      "Delete.rvt": { dialogs: [{ id: "f-del", kind: "failure", severity: "error", deletesElements: true, text: "Elements have no host.", stage: "run" }] },
    });
    // A check: Links opens (the link is ignored, the warning dismissed); Odd fails with the dialog id and text.
    const c = await s.batches.idle(s.batches.start({ files: [s.path("Links.rvt"), s.path("Odd.rvt")], task: { kind: "check", checks: ["counts"] } }).id);
    expect(c.files.map((f) => [f.name, f.status])).toEqual([["Links.rvt", "done"], ["Odd.rvt", "failed"]]);
    expect(c.files[0]!.dialogs).toEqual([
      { id: "TaskDialog_Unresolved_References", kind: "dialog", text: "Revit could not find or read 2 references.", stage: "open", answer: "Ignore and continue opening the project", outcome: "continued" },
      { id: "f-warn", kind: "failure", text: "Room is not enclosed.", stage: "open", answer: "Dismissed (warning)", outcome: "dismissed" },
    ]);
    expect(c.files[1]!.dialogs).toEqual([{ id: "TaskDialog_Something_New", kind: "dialog", text: "Do you want to do something new?", stage: "open", answer: "Cancelled: an unknown dialog. This file failed.", outcome: "cancelled" }]);
    expect(c.files[1]!.message).toBe('Revit showed the dialog TaskDialog_Something_New: "Do you want to do something new?". Cancelled: an unknown dialog. This file failed.');
    expect(batchCsv(c)).toContain("Odd.rvt,");
    expect(batchCsv(c)).toContain(",dialog,TaskDialog_Something_New,Cancelled: an unknown dialog. This file failed.,Do you want to do something new?");

    // A write: the error that would delete elements is cancelled while applying, so the file fails and is not saved.
    const w = await s.batches.idle(s.batches.start({ files: [s.path("Delete.rvt")], task: { kind: "write", rules: [{ kind: "setParameter", category: "Walls", parameter: "Comments", value: "Done" }] } }).id);
    expect(w.state).toBe("review");
    s.batches.apply(w.id, { mode: "copy", folder: join(s.dir, "out") });
    const d = await s.batches.idle(w.id);
    expect(d.files[0]!.status).toBe("failed");
    expect(d.files[0]!.message).toBe('Revit showed the error f-del: "Elements have no host.". Cancelled: Revit offered to delete elements. Nothing was deleted; this file failed.');
    expect(d.files[0]!.dialogs!.map((x) => [x.stage, x.outcome])).toEqual([["run", "cancelled"]]);
    expect(s.revit.saved).toEqual([]);
    expect(s.revit.background.size).toBe(0);
  });

  it("keeps an agent's proposal until the user starts it", async () => {
    const s = await setup({ "A.rvt": {} });
    const p = s.batches.propose({ folder: s.folder, task: { kind: "check", checks: ["sheets"] }, proposedBy: "Claude", conversationId: "c1" });
    expect(p).toMatchObject({ state: "proposed", proposedBy: "Claude", files: [{ name: "A.rvt", status: "waiting" }] });
    expect(s.revit.methods().filter((m) => m.startsWith("batch."))).toEqual([]);
    const done = await s.batches.idle(s.batches.start({ id: p.id }).id);
    expect(done.state).toBe("done");
    expect(() => s.batches.start({ id: p.id })).toThrow(/already started/);
    expect(() => s.batches.start({ files: ["relative.rvt"], task: { kind: "check", checks: ["sheets"] } })).toThrow(/full paths/);
  });
});
