import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { sampleRevitConnection } from "../src/improve/sampleRevit.js";
import { exportRevitModel, revitExportPath, revitReader, writeRevitExport } from "../src/knowledge/revitExport.js";

const sample = () => revitReader(sampleRevitConnection());
import { KnowledgeService } from "../src/knowledge/service.js";

describe("Revit model export to knowledge", () => {
  it("writes the model as Markdown tables, main categories first", async () => {
    const out = await exportRevitModel(sample(), { now: () => new Date("2026-11-30T08:00:00Z") });
    expect(out).toMatchObject({ title: "Sample Office", categories: 3, elements: 11, truncated: false });
    expect(out.markdown).toContain("# Revit model: Sample Office");
    expect(out.markdown).toContain("| 312 | Level 2 | 3600 |");
    expect(out.markdown.indexOf("### Rooms")).toBeLessThan(out.markdown.indexOf("### Doors"));
    expect(out.markdown).toMatch(/\| 410102 \| Single-Flush \| 900 x 2100 \| Level 1 \| D-102 \|/);
    expect(out.markdown).toMatch(/\| 510003 \| A-201 \| Elevations \| C \|/);
    expect(revitExportPath("Tower: B/C.rvt")).toBe("T3Lab/Revit export/Tower_ B_C.md");
  });

  it("caps rows per category and says so", async () => {
    const out = await exportRevitModel(sample(), { maxRows: 2 });
    expect(out.truncated).toBe(true);
    expect(out.markdown).toContain("_First 2 of 6 shown._");
  });

  it("the written file is indexed and found by knowledge search", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-rvx-"));
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const project = store.createProject("P", "", root);
    const kb = new KnowledgeService(db, store, new DrawingIndex());
    try {
      const out = await exportRevitModel(sample());
      const path = revitExportPath(out.title);
      writeRevitExport(root, path, out.markdown);
      expect(readFileSync(join(root, "T3Lab", "Revit export", "Sample Office.md"), "utf8")).toContain("D-104");
      const base = kb.create(project.id, "Model");
      await kb.addSources(base.id, [path]);
      await kb.idle();
      const hits = kb.search(project.id, "D-102 fire rating");
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.text).toContain("D-102");
    } finally {
      await kb.close();
    }
  });
});
