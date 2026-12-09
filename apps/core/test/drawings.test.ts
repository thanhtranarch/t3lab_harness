import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DrawingIndex } from "../src/drawings/index.js";
import { itemBox, readPdfText } from "../src/drawings/pdf.js";
import { findText, fold, indexSheets, isSheetNumber, pageLines, parseSheetTitle, readTitleBlock, type PageText, type TextItem } from "../src/drawings/sheets.js";
import { DrawingsServer, paperSize } from "../src/tools/drawings.js";
import { makePdf, type PdfPage } from "./fixtures/makePdf.js";

// A1 landscape in points.
const W = 2384;
const H = 1684;
const t = (str: string, x: number, y: number, h = 10): TextItem => ({ str, x, y, w: str.length * h * 0.55, h });
const page = (items: TextItem[]): PageText => ({ width: W, height: H, items });

/** A title block in the bottom right corner, in PDF coordinates (y up), like a real export. */
function sheetPage(number: string, title: string, rev: string, extra: PdfPage["texts"] = []): PdfPage {
  return {
    width: W,
    height: H,
    texts: [
      { x: 120, y: 1500, size: 12, text: "GENERAL NOTES: ALL DIMENSIONS IN MM" },
      { x: 400, y: 900, size: 9, text: "DOOR D-104 FIRE RATED EI60" },
      { x: 1950, y: 260, size: 8, text: "PROJECT" },
      { x: 1950, y: 240, size: 14, text: "RIVERSIDE OFFICE" },
      { x: 1950, y: 180, size: 8, text: "DRAWING TITLE" },
      { x: 1950, y: 160, size: 16, text: title },
      { x: 1950, y: 100, size: 8, text: "DRAWING NO" },
      { x: 1950, y: 70, size: 24, text: number },
      { x: 2250, y: 100, size: 8, text: "REV" },
      { x: 2250, y: 70, size: 14, text: rev },
      { x: 2150, y: 40, size: 8, text: "SCALE 1:100" },
      ...extra,
    ],
  };
}

describe("sheet numbers and titles", () => {
  it("knows sheet numbers from other text", () => {
    for (const s of ["A-101", "A101", "S2.01", "M-201A", "FP-001", "PRJ-ORG-ZZ-01-DR-A-1001"]) expect(isSheetNumber(s), s).toBe(true);
    for (const s of ["A1", "A0", "1:100", "2024-05-01", "PLAN", "RIVERSIDE OFFICE", "12"]) expect(isSheetNumber(s), s).toBe(false);
  });

  it("splits bookmark and label titles", () => {
    expect(parseSheetTitle("A-101 - Ground Floor Plan")).toEqual({ number: "A-101", name: "Ground Floor Plan" });
    expect(parseSheetTitle("Sheet: A102 - Level 1")).toEqual({ number: "A102", name: "Level 1" });
    expect(parseSheetTitle("S-201")).toEqual({ number: "S-201" });
    expect(parseSheetTitle("Cover page")).toEqual({ name: "Cover page" });
  });
});

describe("title block reading", () => {
  it("reads labelled fields, including a two-line title", () => {
    const p = page([
      t("SHEET TITLE", 1950, 1500, 8),
      t("GROUND FLOOR", 1950, 1512, 16),
      t("GENERAL ARRANGEMENT", 1950, 1530, 16),
      t("SHEET NO:", 1950, 1580, 8),
      t("A-101", 2010, 1578, 24),
      t("REV", 2250, 1580, 8),
      t("P02", 2250, 1592, 14),
      t("SCALE 1:100", 2150, 1640, 8),
    ]);
    expect(readTitleBlock(p)).toEqual({ number: "A-101", name: "GROUND FLOOR GENERAL ARRANGEMENT", revision: "P02" });
  });

  it("reads a value written after the label on the same item", () => {
    expect(readTitleBlock(page([t("DWG NO. M-301", 2000, 1600, 12), t("SECTIONS", 2000, 1560, 16)])).number).toBe("M-301");
  });

  it("falls back to the largest sheet-number-like text when there are no labels", () => {
    const p = page([t("A1", 2300, 1650, 8), t("RIVERSIDE OFFICE", 1950, 1500, 14), t("E-402", 2100, 1600, 28), t("P01", 2250, 1620, 10)]);
    expect(readTitleBlock(p).number).toBe("E-402");
  });

  it("ignores sheet references outside the title block", () => {
    const p = page([t("SEE A-501", 300, 300, 30), t("A-201", 2200, 1600, 20)]);
    expect(readTitleBlock(p).number).toBe("A-201");
  });
});

describe("sheet index", () => {
  const blank = page([]);
  it("prefers page labels, then bookmarks, then the title block", () => {
    const tb = page([t("DRAWING NO", 2000, 1580, 8), t("A-103", 2000, 1595, 20)]);
    const sheets = indexSheets([blank, blank, tb, blank], ["A-101", "", "", ""], [{ title: "A-102 - Level 1", page: 1 }]);
    expect(sheets.map((s) => [s.number, s.name, s.source])).toEqual([
      ["A-101", undefined, "page-label"],
      ["A-102", "Level 1", "bookmark"],
      ["A-103", undefined, "title-block"],
      [undefined, undefined, "none"],
    ]);
  });

  it("ignores plain page-number labels", () => {
    expect(indexSheets([blank, blank], ["1", "2"], []).map((s) => s.source)).toEqual(["none", "none"]);
  });

  it("names paper sizes", () => {
    expect(paperSize(W, H)).toBe("A1, 841 x 594 mm");
    expect(paperSize(612, 792)).toBe("216 x 279 mm");
  });
});

describe("text boxes and search", () => {
  it("maps a text run to the page as shown, also on rotated pages", () => {
    // Upright page: the view flips y.
    expect(itemBox([10, 0, 0, 10, 100, 1600], 50, 10, [1, 0, 0, -1, 0, 1684])).toEqual({ x: 100, y: 74, w: 50, h: 12 });
    // Page with /Rotate 90: the view swaps the axes, so the run is vertical.
    const b = itemBox([10, 0, 0, 10, 100, 100], 50, 10, [0, 1, 1, 0, 0, 0]);
    expect(b).toEqual({ x: 98, y: 100, w: 12, h: 50 });
  });

  it("finds text across items and boxes the hit", () => {
    const p = page([t("DOOR", 100, 100), t("D-104", 130, 100), t("WALL", 100, 300)]);
    expect(pageLines(p).map((l) => l.text)).toEqual(["DOOR D-104", "WALL"]);
    const [hit] = findText([p], "d-104");
    expect(hit).toMatchObject({ page: 1, text: "DOOR D-104", box: { x: 130, y: 100 } });
  });
});

describe("reading a real PDF", () => {
  const root = mkdtempSync(join(tmpdir(), "t3-dwg-"));
  mkdirSync(join(root, "Drawings"));
  writeFileSync(
    join(root, "Drawings", "Arch set.pdf"),
    makePdf([sheetPage("A-101", "GROUND FLOOR PLAN", "P02"), sheetPage("A-102", "FIRST FLOOR PLAN", "P01"), { width: H, height: W, texts: [{ x: 100, y: 100, size: 10, text: "COVER" }] }], {
      outline: [{ title: "A-102 - First Floor Plan", page: 1 }],
    }),
  );
  writeFileSync(join(root, "Drawings", "labelled.pdf"), makePdf([sheetPage("X-1", "IGNORED", "A")], { labels: ["S-001"] }));
  writeFileSync(join(root, "notes.txt"), "not a drawing");
  const ctx = { conversationId: "c", rootFolder: root };

  it("reads text, labels and bookmarks with pdf.js", async () => {
    const pdf = makePdf([sheetPage("A-101", "PLAN", "1")], { labels: ["A-101"], outline: [{ title: "A-101 - Plan", page: 0 }] });
    const r = await readPdfText(new Uint8Array(pdf));
    expect(r.labels).toEqual(["A-101"]);
    expect(r.outline).toEqual([{ title: "A-101 - Plan", page: 0 }]);
    const num = r.pages[0]!.items.find((i) => i.str === "A-101")!;
    // PDF y = 70 from the bottom, 24 pt text: the box top is near 1684 - 70 - 24.
    expect(num.x).toBe(1950);
    expect(num.y).toBeGreaterThan(1580);
    expect(num.y).toBeLessThan(1595);
  });

  it("lists PDFs and indexes a set", async () => {
    const index = new DrawingIndex();
    expect((await index.list(root)).map((f) => f.path)).toEqual(["Drawings/Arch set.pdf", "Drawings/labelled.pdf"]);
    const { set } = await index.open(root, "Drawings/Arch set.pdf");
    expect(set.pages).toBe(3);
    expect(set.sheets.map((s) => [s.number, s.name, s.revision, s.source])).toEqual([
      ["A-101", "GROUND FLOOR PLAN", "P02", "title-block"],
      ["A-102", "First Floor Plan", "P01", "bookmark"],
      [undefined, undefined, undefined, "none"],
    ]);
    expect(set.sheets[2]).toMatchObject({ width: H, height: W });
    expect((await index.open(root, "Drawings/labelled.pdf")).set.sheets[0]).toMatchObject({ number: "S-001", source: "page-label" });
  });

  it("reads each file once until it changes", async () => {
    const index = new DrawingIndex();
    const [a, b] = await Promise.all([index.open(root, "Drawings/Arch set.pdf"), index.open(root, "Drawings/Arch set.pdf")]);
    expect(a).toBe(b);
    expect(await index.open(root, "Drawings/Arch set.pdf")).toBe(a);
  });

  it("refuses files outside the folder and files that are not PDFs", async () => {
    const index = new DrawingIndex();
    await expect(index.open(root, "../x.pdf")).rejects.toThrow(/outside/);
    await expect(index.open(root, "notes.txt")).rejects.toThrow(/not a PDF/);
  });

  it("answers the drawings tools with refs to the sheet", async () => {
    const tools = new DrawingsServer(new DrawingIndex());
    expect(tools.listTools().every((x) => x.risk === "read")).toBe(true);
    expect((await tools.call("sets", {}, ctx)).text).toContain("Drawings/Arch set.pdf");

    const sheets = await tools.call("sheets", { path: "Drawings/Arch set.pdf" }, ctx);
    expect(sheets.text).toContain("1 | A-101 | GROUND FLOOR PLAN | P02 | A1, 841 x 594 mm");

    const find = await tools.call("find", { text: "d-104" }, ctx);
    expect(find.isError).toBe(false);
    expect(find.text).toContain("Drawings/Arch set.pdf | 1 | A-101 | DOOR D-104 FIRE RATED EI60");
    expect(find.refs).toHaveLength(3); // two sheets in the set, one in the labelled file
    expect(find.refs![0]).toMatchObject({ path: "Drawings/Arch set.pdf", page: 1, label: "A-101" });
    expect(find.refs![0]!.box!.x).toBe(400);

    const text = await tools.call("page_text", { path: "Drawings/Arch set.pdf", sheet: "a102" }, ctx);
    expect(text.text).toMatch(/^Drawings\/Arch set.pdf, page 2, sheet A-102 First Floor Plan/);
    expect(text.text).toContain("GENERAL NOTES");
    expect(text.refs).toEqual([{ path: "Drawings/Arch set.pdf", page: 2, label: "A-102" }]);
    expect((await tools.call("page_text", { path: "Drawings/Arch set.pdf", sheet: "Z-9" }, ctx)).isError).toBe(true);
    expect((await tools.call("sets", {}, { conversationId: "c", rootFolder: null })).text).toMatch(/No project folder/);
  });
});

describe("fold", () => {
  // The first version, kept here to prove the faster one gives the same text.
  const slow = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
  it("matches the plain normalise-and-strip version on Vietnamese, combining marks, İ and mixed text", () => {
    const samples = ["THƯỚC", "Phòng cháy chữa cháy EI60", "đường Đ-104", "é ậ (decomposed)", "İstanbul ǅ Ω ß", "", "plain ASCII 123", "tường ngăn cháy", "日本語 text", "𝓗ello 😀 phòng"];
    for (const s of samples) expect(fold(s)).toBe(slow(s));
    expect(fold("Phòng cháy")).toBe("phong chay");
  });
});
