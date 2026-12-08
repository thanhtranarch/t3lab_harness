import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Actor } from "@t3lab/protocol";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { readXlsx } from "../src/knowledge/office.js";
import { ExcelServer, MAX_EXPORT_ROWS, MAX_EXPORT_SHEETS, parseRange } from "../src/tools/excel.js";
import { makeXlsx } from "./fixtures/makeOffice.js";

const ctx = (rootFolder: string | null) => ({ conversationId: "c", rootFolder });

function project() {
  const root = mkdtempSync(join(tmpdir(), "t3-xlsx-"));
  writeFileSync(
    join(root, "doors.xlsx"),
    makeXlsx([
      {
        name: "Doors",
        rows: [
          ["Mark", "Level", "Fire rating", "Installed"],
          ["D-101", "L1", "EI30", new Date(Date.UTC(2026, 10, 27))],
          ["D-102", "L1", "", new Date(Date.UTC(2026, 10, 28))],
          ["D-103", "L2", "EI60 | S", 7],
        ],
      },
      { name: "Notes", rows: [["Topic"], ["Check ratings"]], startRow: 3 },
    ]),
  );
  return root;
}

describe("Excel tools", () => {
  it("lists the sheets with counts and the header row", async () => {
    const r = await new ExcelServer().call("sheets", { path: "doors.xlsx" }, ctx(project()));
    expect(r.isError).toBe(false);
    expect(r.text).toContain("2 sheets");
    expect(r.text).toContain('"Doors": 4 rows with values (last row 4), 4 columns; header (row 1): A=Mark; B=Level; C=Fire rating; D=Installed');
    expect(r.text).toContain('"Notes": 2 rows with values (last row 4), 1 columns; header (row 3): A=Topic');
  });

  it("reads rows with the Excel row number, pages with offset and limit, and shows dates as ISO text", async () => {
    const s = new ExcelServer();
    const root = project();
    const r = await s.call("read", { path: "doors.xlsx", limit: 2 }, ctx(root));
    expect(r.isError).toBe(false);
    expect(r.text).toContain("| Row | A | B | C | D |");
    expect(r.text).toContain("| 2 | D-101 | L1 | EI30 | 2026-11-27 |");
    expect(r.text.split("\n").filter((l) => /^\| \d+ \|/.test(l))).toHaveLength(2);
    expect(r.text.trimEnd().split("\n").pop()).toBe("2 more rows. Continue with offset 2.");

    const next = await s.call("read", { path: "doors.xlsx", offset: 2, limit: 2 }, ctx(root));
    expect(next.text).toContain("| 4 | D-103 |");
    expect(next.text.trimEnd().split("\n").pop()).toBe("0 more rows.");
  });

  it("reads a named sheet and a range", async () => {
    const s = new ExcelServer();
    const root = project();
    const r = await s.call("read", { path: "doors.xlsx", range: "A2:B3" }, ctx(root));
    expect(r.text).toContain("| Row | A | B |");
    expect(r.text).toContain("| 3 | D-102 | L1 |");
    expect(r.text).not.toContain("D-103");
    const notes = await s.call("read", { path: "doors.xlsx", sheet: "Notes" }, ctx(root));
    expect(notes.text).toContain("| 4 | Check ratings |");
    expect((await s.call("read", { path: "doors.xlsx", sheet: "Nope" }, ctx(root))).text).toMatch(/no sheet "Nope".*"Doors", "Notes"/);
    expect((await s.call("read", { path: "doors.xlsx", range: "1:2" }, ctx(root))).text).toMatch(/not a range/);
  });

  it("escapes pipes in cells", async () => {
    const r = await new ExcelServer().call("read", { path: "doors.xlsx", range: "A4:D5" }, ctx(project()));
    expect(r.text).toContain("| 4 | D-103 | L2 | EI60 \\| S | 7 |");
  });

  it("parses ranges", () => {
    expect(parseRange("A1:F200")).toEqual({ rowFrom: 1, rowTo: 200, colFrom: 0, colTo: 5 });
    expect(parseRange("B2")).toEqual({ rowFrom: 2, rowTo: 2, colFrom: 1, colTo: 1 });
    expect(parseRange("A:C")).toEqual({ rowFrom: 1, rowTo: Infinity, colFrom: 0, colTo: 2 });
  });

  it("refuses files outside the project, old .xls files, missing files and a project without a folder", async () => {
    const s = new ExcelServer();
    const root = project();
    const outside = mkdtempSync(join(tmpdir(), "t3-xlsx-out-"));
    writeFileSync(join(outside, "x.xlsx"), makeXlsx([{ name: "S", rows: [["a"]] }]));
    for (const tool of ["sheets", "read"]) {
      const r = await s.call(tool, { path: join(outside, "x.xlsx") }, ctx(root));
      expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/outside the project folder/) });
      expect((await s.call(tool, { path: "../x.xlsx" }, ctx(root))).isError).toBe(true);
    }
    mkdirSync(join(root, "old"));
    writeFileSync(join(root, "old", "a.xls"), "x");
    expect(await s.call("read", { path: "old/a.xls" }, ctx(root))).toMatchObject({ isError: true, text: expect.stringMatching(/old-format \.xls.*\.xlsx/) });
    expect((await s.call("read", { path: "missing.xlsx" }, ctx(root))).text).toMatch(/was not found/);
    writeFileSync(join(root, "bad.xlsx"), "not a zip");
    expect((await s.call("read", { path: "bad.xlsx" }, ctx(root))).isError).toBe(true);
    expect((await s.call("read", { path: "doors.xlsx" }, ctx(null))).text).toMatch(/no folder/);
  });

  it("has two read tools that tell the model how to cite, and one staged write tool", () => {
    const tools = new ExcelServer().listTools();
    expect(tools.map((t) => [t.name, t.risk])).toEqual([["sheets", "read"], ["read", "read"], ["export", "write"]]);
    for (const t of tools.filter((x) => x.risk === "read")) expect(t.description).toContain("[file, sheet, row N]");
    expect(tools[2]).toMatchObject({ staged: true, fileWrite: { args: ["path"], undo: true } });
  });
});

describe("excel.export", () => {
  const AGENT: Actor = { kind: "agent", id: "native", label: "Model" };
  function staged() {
    const root = mkdtempSync(join(tmpdir(), "t3-xlsx-exp-"));
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const project = store.createProject("P", "", root);
    const conv = store.createConversation("C", project.id);
    const changes = new ChangeSets({ dir: null, bus, rootFor: () => root, projectFor: () => project.id });
    return { root, conv, changes, ctx: { conversationId: conv.id, rootFolder: root, staging: changes.staging(conv.id, AGENT, "run_1") } };
  }
  const sheets = [
    { name: "Doors", header: ["Mark", "Level", "Count"], rows: [["D-101", "L1", 2], ["=SUM(1)", "L2", null]] },
    { name: "Notes", header: ["Topic"], rows: [["Check ratings"]] },
  ];

  it("stages the workbook and writes nothing until Apply", async () => {
    const s = staged();
    const r = await new ExcelServer().call("export", { path: "out/doors.xlsx", sheets }, s.ctx);
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Staged out/doors.xlsx");
    expect(r.text).toContain("not in the project folder yet");
    expect(r.text).toContain("2 sheets, 3 rows");
    expect(existsSync(join(s.root, "out", "doors.xlsx"))).toBe(false);

    const set = s.changes.open(s.conv.id)!;
    expect(set.items).toMatchObject([{ kind: "file", path: "out/doors.xlsx", op: "create", mode: "staged", status: "pending" }]);
    const content = s.changes.content(set.id, set.items[0]!.id);
    expect(content.after).toBeNull();
    expect(content.note).toMatch(/not text/);

    await s.changes.apply(set.id);
    const book = readXlsx(readFileSync(join(s.root, "out", "doors.xlsx")));
    expect(book.map((b) => b.name)).toEqual(["Doors", "Notes"]);
    expect(book[0]!.rows.map((x) => x.cells)).toEqual([["Mark", "Level", "Count"], ["D-101", "L1", "2"], ["=SUM(1)", "L2"]]);
  });

  it("writes the workbook when there is no change set (an approved write)", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-xlsx-exp-"));
    const r = await new ExcelServer().call("export", { path: "a.xlsx", sheets }, ctx(root));
    expect(r.isError).toBe(false);
    expect(readXlsx(readFileSync(join(root, "a.xlsx")))).toHaveLength(2);
  });

  it("refuses a path outside the project, a path that is not .xlsx, and bad sheets, and stages nothing", async () => {
    const s = staged();
    const x = new ExcelServer();
    const outside = mkdtempSync(join(tmpdir(), "t3-xlsx-out-"));
    for (const path of [join(outside, "x.xlsx"), "../x.xlsx"]) {
      expect(await x.call("export", { path, sheets }, s.ctx)).toMatchObject({ isError: true, text: expect.stringMatching(/outside the project folder/) });
    }
    expect(await x.call("export", { path: "a.csv", sheets }, s.ctx)).toMatchObject({ isError: true, text: expect.stringMatching(/must end in \.xlsx/) });
    expect(await x.call("export", { path: "a.xlsx", sheets: [] }, s.ctx)).toMatchObject({ isError: true });
    expect(await x.call("export", { path: "a.xlsx", sheets: [{ name: "S", header: ["a"], rows: [[{}]] }] }, s.ctx)).toMatchObject({ isError: true, text: expect.stringMatching(/not a text, number or null/) });
    expect(await x.call("export", { path: "a.xlsx", sheets }, ctx(null))).toMatchObject({ isError: true, text: expect.stringMatching(/no folder/) });
    expect(s.changes.open(s.conv.id)).toBeUndefined();
  });

  it("refuses more than 20 sheets and more than 50,000 rows in all", async () => {
    const s = staged();
    const x = new ExcelServer();
    const many = Array.from({ length: MAX_EXPORT_SHEETS + 1 }, (_, i) => ({ name: `S${i}`, header: ["a"], rows: [] }));
    expect(await x.call("export", { path: "a.xlsx", sheets: many }, s.ctx)).toMatchObject({ isError: true, text: expect.stringMatching(/21 sheets is too many; at most 20/) });
    const rows = (n: number) => Array.from({ length: n }, (_, i) => [i]);
    const tooMany = [{ name: "A", header: ["n"], rows: rows(MAX_EXPORT_ROWS) }, { name: "B", header: ["n"], rows: rows(1) }];
    expect(await x.call("export", { path: "a.xlsx", sheets: tooMany }, s.ctx)).toMatchObject({ isError: true, text: expect.stringMatching(/More than 50000 rows/) });
    expect(s.changes.open(s.conv.id)).toBeUndefined();
    // Exactly the limits are fine.
    const edge = Array.from({ length: MAX_EXPORT_SHEETS }, (_, i) => ({ name: `S${i}`, header: ["n"], rows: rows(i === 0 ? MAX_EXPORT_ROWS : 0) }));
    expect((await x.call("export", { path: "a.xlsx", sheets: edge }, s.ctx)).isError).toBe(false);
  });
});
