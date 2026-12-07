import { describe, expect, it } from "vitest";
import { readXlsx } from "../src/knowledge/office.js";
import { readZip } from "../src/reports/zip.js";
import { writeXlsx } from "../src/reports/xlsx.js";

describe("writeXlsx", () => {
  it("round-trips two sheets through readXlsx", () => {
    const buf = writeXlsx([
      { name: "Cửa", header: ["Tên", "Số lượng"], rows: [["Cửa đi", 12.5], ["Cửa sổ", 3]], widths: [20, 10] },
      { name: "Phòng", header: ["Mã"], rows: [["P01"], ["P02"]] },
    ]);
    const sheets = readXlsx(buf);
    expect(sheets.map((s) => s.name)).toEqual(["Cửa", "Phòng"]);
    expect(sheets[0]!.rows.map((r) => r.cells)).toEqual([["Tên", "Số lượng"], ["Cửa đi", "12.5"], ["Cửa sổ", "3"]]);
    expect(sheets[1]!.rows.map((r) => r.cells)).toEqual([["Mã"], ["P01"], ["P02"]]);
  });

  it("writes numbers as numbers and formula-like text as text", () => {
    const zip = readZip(writeXlsx([{ name: "A", header: ["x"], rows: [[12.5, "=1+1", null, 7]] }]));
    const s = zip.get("xl/worksheets/sheet1.xml")!.toString("utf8");
    expect(s).toContain('<c r="A2"><v>12.5</v></c>');
    expect(s).toContain('<c r="B2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>');
    expect(s).not.toContain("C2");
    expect(s).toContain('<c r="D2"><v>7</v></c>');
    expect(s).not.toContain("<f>");
    expect(readXlsx(writeXlsx([{ name: "A", header: [], rows: [["=1+1"]] }]))[0]!.rows[0]!.cells).toEqual(["=1+1"]);
  });

  it("cuts, cleans and de-duplicates sheet names", () => {
    const long = "x".repeat(40);
    const names = readXlsx(writeXlsx([
      { name: long, header: ["a"], rows: [] },
      { name: "x".repeat(31).toUpperCase(), header: ["a"], rows: [] },
      { name: "a[b]:c*d?e/f\\g", header: ["a"], rows: [] },
      { name: "", header: ["a"], rows: [] },
    ])).map((s) => s.name);
    expect(names[0]).toBe("x".repeat(31));
    expect(names[1]).toBe(`${"X".repeat(27)} (2)`);
    expect(names[2]).toBe("abcdefg");
    expect(names[3]).toBe("Sheet4");
    expect(names.every((n) => n.length <= 31)).toBe(true);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });

  it("uses column letters past Z", () => {
    const row = Array.from({ length: 30 }, (_, i) => i);
    const buf = writeXlsx([{ name: "W", header: [], rows: [row] }]);
    const s = readZip(buf).get("xl/worksheets/sheet1.xml")!.toString("utf8");
    expect(s).toContain('r="Z1"');
    expect(s).toContain('r="AA1"');
    expect(s).toContain('r="AD1"');
    expect(s).toContain('<dimension ref="A1:AD1"/>');
    expect(readXlsx(buf)[0]!.rows[0]!.cells).toHaveLength(30);
  });

  it("escapes XML, drops forbidden characters and skips non-finite numbers", () => {
    const buf = writeXlsx([{ name: "A&B", header: ["<h>"], rows: [["a & b < c \u0001\u0008￾ ok", NaN, Infinity, -Infinity, 1]] }]);
    const sheet = readXlsx(buf)[0]!;
    expect(sheet.name).toBe("A&B");
    expect(sheet.rows[0]!.cells).toEqual(["<h>"]);
    expect(sheet.rows[1]!.cells).toEqual(["a & b < c  ok", "", "", "", "1"]);
    const raw = readZip(buf).get("xl/worksheets/sheet1.xml")!.toString("utf8");
    expect(raw).not.toMatch(/NaN|Infinity/);
    expect(raw).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  });

  it("puts cols before sheetData, styles the header bold, and refuses an empty workbook", () => {
    const zip = readZip(writeXlsx([{ name: "A", header: ["h"], rows: [["v"]], widths: [12, NaN, 5] }]));
    const s = zip.get("xl/worksheets/sheet1.xml")!.toString("utf8");
    expect(s.indexOf("<cols>")).toBeGreaterThan(s.indexOf("<dimension"));
    expect(s.indexOf("<cols>")).toBeLessThan(s.indexOf("<sheetData>"));
    expect(s).toContain('<col min="1" max="1" width="12" customWidth="1"/>');
    expect(s).toContain('<col min="3" max="3" width="5" customWidth="1"/>');
    expect(s).not.toContain('min="2"');
    expect(s).toContain('<c r="A1" s="1" t="inlineStr">');
    expect(zip.get("xl/styles.xml")!.toString("utf8")).toContain("<b/>");
    expect(() => writeXlsx([])).toThrow();
  });
});
