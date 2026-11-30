import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTitleBlockFields, type PageText, type TextItem } from "../src/drawings/sheets.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { makePdf } from "./fixtures/makePdf.js";

const W = 2384;
const H = 1684;
const t = (str: string, x: number, y: number, h = 10): TextItem => ({ str, x, y, w: str.length * h * 0.55, h });
const page = (items: TextItem[]): PageText => ({ width: W, height: H, items });

describe("title block fields (drawing register)", () => {
  it("reads the English fields next to or under their labels", () => {
    const f = readTitleBlockFields(page([
      t("PROJECT", 1950, 1380, 8), t("RIVERSIDE OFFICE", 1950, 1392, 14),
      t("PROJECT NO", 2200, 1380, 8), t("P-2026-014", 2200, 1392, 10),
      t("CLIENT", 1950, 1420, 8), t("ACME DEVELOPMENTS", 1950, 1432, 10),
      t("DRAWING TITLE", 1950, 1500, 8), t("GROUND FLOOR PLAN", 1950, 1512, 16),
      t("DRAWING NO", 1950, 1580, 8), t("A-101", 1950, 1592, 24),
      t("REV", 2250, 1580, 8), t("C", 2250, 1592, 14),
      t("SCALE: 1:100", 2150, 1630, 8), t("DATE", 2250, 1630, 8), t("2026-11-15", 2290, 1630, 8),
      t("DRAWN BY", 1950, 1650, 8), t("TT", 2010, 1650, 8), t("CHECKED BY", 2060, 1650, 8), t("NV", 2125, 1650, 8),
      t("STATUS", 2200, 1650, 8), t("FOR CONSTRUCTION", 2245, 1650, 8), t("SIZE", 2330, 1610, 8), t("A1", 2330, 1622, 8),
    ]));
    expect(f).toMatchObject({
      number: "A-101", name: "GROUND FLOOR PLAN", revision: "C", project: "RIVERSIDE OFFICE", projectNo: "P-2026-014", client: "ACME DEVELOPMENTS",
      scale: "1:100", date: "2026-11-15", drawnBy: "TT", checkedBy: "NV", status: "FOR CONSTRUCTION", size: "A1",
    });
    expect(f.approvedBy).toBeUndefined();
  });

  it("reads Vietnamese labels", () => {
    const f = readTitleBlockFields(page([
      t("CÔNG TRÌNH", 1950, 1380, 8), t("NHÀ VĂN PHÒNG RIVERSIDE", 1950, 1392, 12),
      t("CHỦ ĐẦU TƯ", 1950, 1420, 8), t("CÔNG TY ABC", 1950, 1432, 10),
      t("TÊN BẢN VẼ", 1950, 1500, 8), t("MẶT BẰNG TẦNG 1", 1950, 1512, 16),
      t("KÝ HIỆU BẢN VẼ", 1950, 1580, 8), t("KT-101", 1950, 1592, 20),
      t("TỶ LỆ", 2150, 1630, 8), t("1:100", 2200, 1630, 8),
      t("NGÀY", 2250, 1630, 8), t("15/11/2026", 2290, 1630, 8),
      t("NGƯỜI VẼ", 1950, 1650, 8), t("Trần T.", 2020, 1650, 8),
      t("CHỦ TRÌ", 2100, 1650, 8), t("Nguyễn V.", 2160, 1650, 8),
    ]));
    expect(f).toMatchObject({ number: "KT-101", name: "MẶT BẰNG TẦNG 1", project: "NHÀ VĂN PHÒNG RIVERSIDE", client: "CÔNG TY ABC", scale: "1:100", date: "15/11/2026", drawnBy: "Trần T.", approvedBy: "Nguyễn V." });
  });

  it("drawings.register lists every sheet of a PDF set, as a table or CSV", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-reg-"));
    mkdirSync(join(root, "Drawings"));
    const sheet = (no: string, title: string) => ({
      width: W, height: H,
      texts: [
        { x: 1950, y: 260, size: 8, text: "PROJECT" }, { x: 1950, y: 240, size: 14, text: "RIVERSIDE OFFICE" },
        { x: 1950, y: 180, size: 8, text: "DRAWING TITLE" }, { x: 1950, y: 160, size: 16, text: title },
        { x: 1950, y: 100, size: 8, text: "DRAWING NO" }, { x: 1950, y: 70, size: 24, text: no },
        { x: 2150, y: 40, size: 8, text: "SCALE 1:100" },
      ],
    });
    writeFileSync(join(root, "Drawings", "A.pdf"), makePdf([sheet("A-101", "GROUND FLOOR PLAN"), sheet("A-102", "FIRST FLOOR PLAN")]));
    const server = new DrawingsServer(new DrawingIndex());
    const ctx = { conversationId: "c", rootFolder: root };
    const table = await server.call("register", { path: "Drawings/A.pdf" }, ctx);
    expect(table.isError).toBe(false);
    expect(table.text).toContain("2 sheets in 1 set");
    expect(table.text).toMatch(/A-101 \| GROUND FLOOR PLAN \| - \| RIVERSIDE OFFICE .*1:100/);
    expect(table.refs).toHaveLength(2);
    const csv = await server.call("register", { format: "csv" }, ctx);
    expect(csv.text.split("\n")[0]).toBe("set,page,number,title,revision,project,projectNo,client,scale,date,drawnBy,checkedBy,approvedBy,status,size");
    expect(csv.text).toContain("Drawings/A.pdf,2,A-102,FIRST FLOOR PLAN,,RIVERSIDE OFFICE");
  });
});
