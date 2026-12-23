import { readFileSync } from "node:fs";
import { DEFAULT_TABLE_SETTINGS, type ScanTable, type ScanVerifyPlan } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { acceptAll, BulkActions, cellState, cellTitle, PlanCard, ReaderSettings, ScanTableCard, ScanTableGrid, splitDrafts } from "./ScanTablesPanel";

const noop = () => {};
const table: ScanTable = {
  id: "p1-t1", page: 1, index: 1, box: { x: 54, y: 130, w: 410, h: 175 }, rows: 3, cols: 3, headerRows: 2, detection: "ruled", rotated: 0, skew: 0,
  method: "ocr+ai", confidence: 0.86, status: "draft",
  cells: [
    { r: 0, c: 0, rs: 2, cs: 1, text: "STT", conf: 0.95 },
    { r: 0, c: 1, rs: 1, cs: 2, text: "Kích thước (mm)", conf: 0.85, changed: "ai", alt: "Kích thưc (mm)", reason: "missing horn letter" },
    { r: 1, c: 1, rs: 1, cs: 1, text: "Dài", conf: 0.99, agreed: true },
    { r: 1, c: 2, rs: 1, cs: 1, text: "Rông", conf: 0.6 },
    { r: 2, c: 0, rs: 1, cs: 1, text: "1", conf: 1, changed: "user", alt: "l" },
    { r: 2, c: 1, rs: 1, cs: 1, text: "4500", conf: 0.98 },
    { r: 2, c: 2, rs: 1, cs: 1, text: "3600", conf: 0.98 },
  ],
};

describe("scanned table review panel", () => {
  it("draws the grid with merged cells and header rows; marks low-confidence, AI-corrected and edited cells", () => {
    const html = renderToStaticMarkup(<ScanTableGrid t={table} onEdit={noop} />);
    expect(html).toContain('rowspan="2"');
    expect(html).toContain('colSpan="2"');
    expect(html.match(/<th /g)).toHaveLength(4); // the two header rows
    expect(html.match(/<td /g)).toHaveLength(3);
    expect(html).toMatch(/class="scan-cell scan-cell--ai"[^>]*title="Confidence 85%\. AI-corrected: missing horn letter\. OCR read &quot;Kích thưc \(mm\)&quot;"/);
    expect(html).toMatch(/class="scan-cell scan-cell--low"[^>]*data-cell="1,2"/);
    expect(html).toMatch(/class="scan-cell scan-cell--user"/);
    expect(html).toContain(">AI</span>");
    expect(html).toContain(">Edited</span>");
    expect(cellState(table.cells[2]!)).toBe("ok");
    expect(cellTitle(table.cells[2]!)).toContain("The model read the same text");
    // Without onEdit the cells cannot be edited.
    expect(renderToStaticMarkup(<ScanTableGrid t={table} />)).toContain("disabled");
  });

  it("a table card shows method, status with confidence, the crop beside the grid, and the review actions", () => {
    const html = renderToStaticMarkup(<ScanTableCard n={2} t={table} onEdit={noop} onReview={noop} onExport={noop} onOpen={noop} />);
    expect(html).toContain("Table 2");
    expect(html).toContain("OCR + AI");
    expect(html).toContain("Draft, confidence 86%");
    expect(html).toContain("1 cell to check (marked). 1 cell corrected by AI.");
    expect(html).toContain('class="scan-pair"');
    expect(html).toContain("Rendering the page");
    for (const b of ["Accept table", "Reject table", "Export CSV", "Open page 1"]) expect(html).toContain(b);
    expect(html).not.toContain("Back to draft");
    const accepted = renderToStaticMarkup(<ScanTableCard n={1} t={{ ...table, status: "accepted" }} onReview={noop} />);
    expect(accepted).toContain("t3-status--ok");
    expect(accepted).toContain("Back to draft");
    expect(accepted).not.toContain("Accept table");
  });

  it("the cost guard says tables, pages and estimated tokens, and where the images go", () => {
    const plan: ScanVerifyPlan = { tables: 3, pages: 2, skipped: 1, estTokens: 7421, reader: { accountId: "cloud", model: "vision-model" }, where: "cloud", host: "api.example.com", ids: ["p1-t1"] };
    const html = renderToStaticMarkup(<PlanCard plan={plan} onStart={noop} onCancel={noop} />);
    expect(html.replace(/<[^>]+>/g, "")).toContain("3 tables on 2 pages; estimated tokens 7,421. 1 more wait for the next check (limits).");
    expect(html).toContain("cloud: page images go to api.example.com");
    expect(html).toContain("Start check");
    const blocked = renderToStaticMarkup(<PlanCard plan={{ ...plan, blocked: "The table reader is off for this document." }} onStart={noop} onCancel={noop} />);
    expect(blocked).not.toContain("Start check");
    expect(blocked).toContain("t3-status--warn");
  });

  it("reader settings: model list grouped by where it runs; a missing cloud consent is a warning, not an error", () => {
    const html = renderToStaticMarkup(
      <ReaderSettings
        view={{ settings: { ...DEFAULT_TABLE_SETTINGS, reader: { accountId: "cloud", model: "vision-model" }, enabled: true }, source: "document", where: "cloud", host: "api.example.com", needsConsent: true }}
        readers={[{ accountId: "lm", label: "LM Studio", where: "this-pc", models: [{ id: "qwen-vl", displayName: "qwen-vl", caps: { streaming: true, tools: true, parallelTools: false, vision: true, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: false }, source: "probe" }] }]}
        onSave={async () => {}}
        onLoadReaders={noop}
      />,
    );
    expect(html).toContain('label="LM Studio (This PC)"');
    expect(html).toContain("None (OCR only)");
    expect(html).toContain("Page images would go to api.example.com");
    expect(html).toContain("t3-status--warn");
    expect(html).not.toContain("err");
    expect(html).toContain("Knowledge threshold");
    expect(html).toContain('value="90"');
  });

  const clean: ScanTable = { ...table, id: "p2-t1", page: 2, confidence: 0.97, method: "ocr", cells: [{ r: 0, c: 0, rs: 1, cs: 1, text: "A", conf: 0.97 }, { r: 1, c: 0, rs: 1, cs: 1, text: "B", conf: 1, changed: "user", alt: "8" }] };
  const only = (id: string, cells: ScanTable["cells"], more: Partial<ScanTable> = {}): ScanTable => ({ ...clean, id, cells, ...more });
  const held: ScanTable[] = [
    only("low", [{ r: 0, c: 0, rs: 1, cs: 1, text: "A", conf: 0.79 }]),
    only("ai", [{ r: 0, c: 0, rs: 1, cs: 1, text: "A", conf: 0.85, changed: "ai", alt: "4" }]),
    only("failed", clean.cells, { verify: { accountId: "a", model: "m", at: "", ok: false, changed: 0, note: "not reached" } }),
    only("note", clean.cells, { verify: { accountId: "a", model: "m", at: "", ok: true, changed: 0, note: "The model saw another grid." } }),
    only("weak", clean.cells, { confidence: 0.77 }),
  ];
  const clean2 = only("p3-t1", clean.cells, { page: 3 });

  it("accept all takes only drafts with nothing to check, and the button shows the count", () => {
    const all = [clean, ...held, clean2, only("done", clean.cells, { status: "accepted" }), only("no", clean.cells, { status: "rejected" })];
    expect(splitDrafts(all).ready.map((x) => x.id)).toEqual(["p2-t1", "p3-t1"]);
    expect(splitDrafts(all).look.map((x) => x.id)).toEqual(["low", "ai", "failed", "note", "weak"]);
    const html = renderToStaticMarkup(<BulkActions tables={all} result={{ accepted: 0, failed: [{ id: "p3-t1", n: 7, page: 3, message: "disk full" }] }} onAcceptAll={noop} onNext={noop} onExport={noop} />);
    expect(html).toContain("Accept all with nothing to check (2)");
    expect(html).toContain("Export 1 accepted table (XLSX)");
    expect(html).toContain("Not accepted, left out of the export: 8.");
    expect(html).toContain("Left to review: 7. cells to check: 1, AI corrections not reviewed: 1, model note, failed check or low confidence: 3.");
    expect(html).toContain("Show next table");
    expect(html).toContain("Table 7 (page 3) was not accepted: disk full");
  });

  it("accept all re-reads the list, leaves changed tables alone and goes on after a failure", async () => {
    const third = only("p4-t1", clean.cells, { page: 4 });
    let tables = [clean, only("p3-t1", held[1]!.cells), third];
    const reviewed: string[] = [];
    const core = {
      call: async (method: string, params: { id?: string }) => {
        if (method === "tables.scan.review") {
          reviewed.push(params.id!);
          if (params.id === "p2-t1") throw new Error("internal: disk full");
          tables = tables.map((x) => (x.id === params.id ? { ...x, status: "accepted" as const } : x));
        }
        return { path: "scan.pdf", sha: "s", pages: [1], tables, unread: [] };
      },
    };
    // p3-t1 had nothing to check at the click; the newest list says the model has changed it since.
    const r = await acceptAll(core as never, { projectId: "p", path: "scan.pdf" }, ["p2-t1", "p3-t1", "p4-t1"]);
    expect(reviewed).toEqual(["p2-t1", "p4-t1"]);
    expect(r.accepted).toBe(1);
    expect(r.failed).toEqual([{ id: "p2-t1", n: 1, page: 2, message: "disk full" }]);
  });

  it("uses the warn token for cells to check (DESIGN.md: red only for errors)", () => {
    const css = readFileSync(new URL("../app.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.scan-cell--low \{ background: color-mix\(in srgb, var\(--t3-warn\)/);
    const block = css.slice(css.indexOf("/* Scanned tables"), css.indexOf(".scan-sheet-btn"));
    expect(block).not.toMatch(/--t3-error|--t3-data-8/);
  });
});
