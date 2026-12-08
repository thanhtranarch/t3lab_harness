import { describe, expect, it } from "vitest";
import { csvToRows } from "./artifactCsv";

const all = { maxRows: 1000, maxCols: 100 };

describe("csvToRows", () => {
  it("splits plain rows and skips the last line end", () => {
    expect(csvToRows("Door,Rating\nD-104,EI30\nD-105,EI60\n", all)).toEqual({
      rows: [["Door", "Rating"], ["D-104", "EI30"], ["D-105", "EI60"]],
      hiddenRows: 0,
      hiddenCols: 0,
    });
  });

  it("reads quotes, doubled quotes, separators and line breaks inside quotes", () => {
    const csv = 'Name,Note\n"Smith, J.","He said ""ok"""\n"two\nlines","x"\n"",end';
    expect(csvToRows(csv, all).rows).toEqual([
      ["Name", "Note"],
      ["Smith, J.", 'He said "ok"'],
      ["two\nlines", "x"],
      ["", "end"],
    ]);
  });

  it("handles CRLF and CR line ends, also inside quotes", () => {
    expect(csvToRows('a,b\r\n"1\r\n2",3\r\n', all).rows).toEqual([["a", "b"], ["1\r\n2", "3"]]);
    expect(csvToRows("a,b\r1,2", all).rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("drops a leading BOM", () => {
    expect(csvToRows("﻿Id,Name\n1,A", all).rows).toEqual([["Id", "Name"], ["1", "A"]]);
  });

  it("uses ; when the first line has no comma", () => {
    expect(csvToRows("Mã;Tên phòng\nP-01;Phòng họp, tầng 2\n", all).rows).toEqual([["Mã", "Tên phòng"], ["P-01", "Phòng họp, tầng 2"]]);
    expect(csvToRows("﻿a;b\n1;2", all).rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(csvToRows("a,b;c\n1,2;3", all).rows).toEqual([["a", "b;c"], ["1", "2;3"]]);
  });

  it("keeps Vietnamese text as is", () => {
    const csv = "Tầng,Diện tích (m²),Ghi chú\nTầng 1,\"1.250,5\",\"Sảnh chính – cửa chống cháy\"\n";
    expect(csvToRows(csv, all).rows).toEqual([
      ["Tầng", "Diện tích (m²)", "Ghi chú"],
      ["Tầng 1", "1.250,5", "Sảnh chính – cửa chống cháy"],
    ]);
  });

  it("skips empty lines and keeps empty fields", () => {
    expect(csvToRows("a,b\n\n1,\n,\n\n", all).rows).toEqual([["a", "b"], ["1", ""], ["", ""]]);
    expect(csvToRows("", all)).toEqual({ rows: [], hiddenRows: 0, hiddenCols: 0 });
  });

  it("cuts rows and columns and counts what it hid", () => {
    const csv = "a,b,c,d\n1,2,3,4\n5,6,7,8,9\n10,11\n";
    expect(csvToRows(csv, { maxRows: 2, maxCols: 2 })).toEqual({
      rows: [["a", "b"], ["1", "2"]],
      hiddenRows: 2,
      hiddenCols: 3,
    });
  });

  it("keeps a quoted field that never closes", () => {
    expect(csvToRows('a,"b\nc', all).rows).toEqual([["a", "b\nc"]]);
  });
});
