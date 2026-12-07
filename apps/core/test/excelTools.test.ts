import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ExcelServer, parseRange } from "../src/tools/excel.js";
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

  it("has two read tools that tell the model how to cite", () => {
    const tools = new ExcelServer().listTools();
    expect(tools.map((t) => [t.name, t.risk])).toEqual([["sheets", "read"], ["read", "read"]]);
    for (const t of tools) expect(t.description).toContain("[file, sheet, row N]");
  });
});
