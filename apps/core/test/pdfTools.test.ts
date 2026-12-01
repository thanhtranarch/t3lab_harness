import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readPdfText } from "../src/drawings/pdf.js";
import { parseDoc } from "../src/reports/docPdf.js";
import { PdfServer, parsePageRanges } from "../src/tools/pdf.js";
import { makePdf } from "./fixtures/makePdf.js";

const ctx = (rootFolder: string | null) => ({ conversationId: "c", rootFolder, actorLabel: "Test model" });
const textOf = async (file: string) => (await readPdfText(new Uint8Array(readFileSync(file)))).pages.map((p) => p.items.map((i) => i.str).join(" ")).join("\n");

function project() {
  const root = mkdtempSync(join(tmpdir(), "t3-pdf-"));
  // Two sets: A has 3 A1 sheets, B has 2 A3 sheets (sizes in points).
  writeFileSync(join(root, "A.pdf"), makePdf([1, 2, 3].map((n) => ({ width: 2384, height: 1684, texts: [{ x: 100, y: 100, size: 24, text: `A-10${n}` }] }))));
  writeFileSync(join(root, "B.pdf"), makePdf([1, 2].map((n) => ({ width: 1191, height: 842, texts: [{ x: 100, y: 100, size: 24, text: `B-20${n}` }] }))));
  return root;
}

describe("PDF tools", () => {
  it("reads page ranges", () => {
    expect(parsePageRanges(undefined, 3)).toEqual([0, 1, 2]);
    expect(parsePageRanges("1-2, 5, 7-", 8)).toEqual([0, 1, 4, 6, 7]);
    expect(parsePageRanges("3-1", 3)).toEqual([2, 1, 0]);
    expect(() => parsePageRanges("4", 3)).toThrow(/outside 1–3/);
    expect(() => parsePageRanges("a-b", 3)).toThrow(/not a page or a range/);
  });

  it("splits Markdown into headings, paragraphs, items, tables and rules", () => {
    const blocks = parseDoc("# Title\n\nSome **bold** text\nnext line.\n\n- one\n2. two\n\n| Door | Rating |\n|---|---|\n| D-1 | EI30 |\n\n---");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "para", "item", "item", "table", "rule"]);
    expect(blocks[1]).toEqual({ kind: "para", text: "Some bold text next line." });
    expect(blocks[4]).toEqual({ kind: "table", header: ["Door", "Rating"], rows: [["D-1", "EI30"]] });
  });

  it("exports a document as a PDF with Vietnamese text, and never replaces a file unless asked", async () => {
    const root = project();
    const s = new PdfServer();
    const rows = Array.from({ length: 80 }, (_, i) => `| D-${100 + i} | Cửa chống cháy | ${i % 3 ? "EI30" : ""} |`).join("\n");
    const content = `# Kiểm tra cửa\n\nBáo cáo cửa thiếu cấp chống cháy.\n\n- Tầng 3\n- Tầng 4\n\n| Cửa | Loại | Cấp |\n|---|---|---|\n${rows}`;
    const r = await s.call("export", { path: "Reports/Door check.pdf", title: "Kiểm tra cửa chống cháy", content }, ctx(root));
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Wrote Reports\/Door check\.pdf: [2-9] pages/);
    expect(r.refs).toEqual([{ path: "Reports/Door check.pdf", page: 1, label: "Kiểm tra cửa chống cháy" }]);
    const file = join(root, "Reports/Door check.pdf");
    expect((await PDFDocument.load(readFileSync(file))).getPageCount()).toBeGreaterThan(1);
    const text = await textOf(file);
    expect(text).toContain("Kiểm tra cửa chống cháy");
    expect(text).toContain("Cửa chống cháy");
    expect(text).toContain("D-179");
    expect(text).not.toContain("?");

    const again = await s.call("export", { path: "Reports/Door check.pdf", title: "x", content: "y" }, ctx(root));
    expect(again).toMatchObject({ isError: true, text: expect.stringMatching(/already exists.*overwrite/) });
    expect((await s.call("export", { path: "Reports/Door check.pdf", title: "x", content: "y", overwrite: true }, ctx(root))).isError).toBe(false);
  });

  it("combines PDFs in order with page ranges, keeping each sheet's size", async () => {
    const root = project();
    const s = new PdfServer();
    const r = await s.call("combine", { output: "Issue/Set.pdf", inputs: [{ path: "B.pdf", pages: "2" }, { path: "A.pdf", pages: "1, 3" }, { path: "B.pdf" }], title: "Issue set" }, ctx(root));
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Wrote Issue\/Set\.pdf: 5 pages from 3 files/);
    const doc = await PDFDocument.load(readFileSync(join(root, "Issue/Set.pdf")));
    expect(doc.getTitle()).toBe("Issue set");
    expect(doc.getPages().map((p) => Math.round(p.getWidth()))).toEqual([1191, 2384, 2384, 1191, 1191]);
    const text = await textOf(join(root, "Issue/Set.pdf"));
    expect(text.split("\n")).toEqual(["B-202", "A-101", "A-103", "B-201", "B-202"]);

    const info = await s.call("info", { paths: ["A.pdf", "Issue/Set.pdf"] }, ctx(root));
    expect(info.text).toMatch(/A\.pdf: 3 pages; 3 × 841×594 mm/);
    expect(info.text).toMatch(/Issue\/Set\.pdf: 5 pages;.*title "Issue set"/);
  });

  it("refuses paths outside the folder, bad ranges, non-PDFs and writing over an input", async () => {
    const root = project();
    writeFileSync(join(root, "notes.txt"), "hi");
    const s = new PdfServer();
    expect((await s.call("combine", { output: "../out.pdf", inputs: [{ path: "A.pdf" }] }, ctx(root))).text).toMatch(/outside the project folder/);
    expect((await s.call("combine", { output: "out.pdf", inputs: [{ path: "A.pdf", pages: "9" }] }, ctx(root))).text).toMatch(/A\.pdf: Page 9 is outside 1–3/);
    expect((await s.call("combine", { output: "out.pdf", inputs: [{ path: "notes.txt" }] }, ctx(root))).text).toMatch(/not a \.pdf file/);
    expect((await s.call("combine", { output: "A.pdf", inputs: [{ path: "A.pdf" }], overwrite: true }, ctx(root))).text).toMatch(/also the output/);
    expect((await s.call("export", { path: "x.docx", title: "t", content: "c" }, ctx(root))).text).toMatch(/must end in \.pdf/);
    expect((await s.call("info", { paths: ["A.pdf"] }, ctx(null))).text).toMatch(/no folder/);
  });

  it("declares reads and writes for the permission engine", () => {
    expect(new PdfServer().listTools().map((t) => [t.name, t.risk])).toEqual([["info", "read"], ["export", "write"], ["combine", "write"]]);
  });
});
