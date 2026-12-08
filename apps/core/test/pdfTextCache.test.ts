import { mkdirSync, mkdtempSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DrawingIndex } from "../src/drawings/index.js";
import * as pdf from "../src/drawings/pdf.js";
import { PdfTextCache, TEXT_CACHE_VERSION } from "../src/drawings/textCache.js";
import { makePdf } from "./fixtures/makePdf.js";

const sheet = (n: string) => ({ width: 2384, height: 1684, texts: [{ x: 1950, y: 70, size: 24, text: n }, { x: 400, y: 900, size: 9, text: `DOOR ${n} EI60` }] });

let root: string;
let textDir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "t3-ptc-root-"));
  textDir = join(mkdtempSync(join(tmpdir(), "t3-ptc-")), "pdf-text");
  writeFileSync(join(root, "a.pdf"), makePdf([sheet("A-101"), sheet("A-102")]));
});

const cacheFiles = () => readdirSync(textDir).filter((n) => n.endsWith(".json"));

describe("PDF text cache on disk", () => {
  it("opens from the cache after a restart without reading the PDF again", async () => {
    const spy = vi.spyOn(pdf, "readPdfText");
    const first = await new DrawingIndex({ textDir }).open(root, "a.pdf");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cacheFiles()).toEqual([`${first.sha}.json`]);
    const again = await new DrawingIndex({ textDir }).open(root, "a.pdf"); // a new index = a restart
    expect(spy).toHaveBeenCalledTimes(1);
    expect(again.set.sheets.map((s) => s.number)).toEqual(["A-101", "A-102"]);
    expect(again.pages).toEqual(first.pages);
    spy.mockRestore();
  });

  it("reads a changed file again", async () => {
    await new DrawingIndex({ textDir }).open(root, "a.pdf");
    writeFileSync(join(root, "a.pdf"), makePdf([sheet("B-201")]));
    const spy = vi.spyOn(pdf, "readPdfText");
    const o = await new DrawingIndex({ textDir }).open(root, "a.pdf");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(o.set.sheets.map((s) => s.number)).toEqual(["B-201"]);
    expect(cacheFiles()).toHaveLength(2);
    spy.mockRestore();
  });

  it("ignores files of another format version", () => {
    const text = { pages: [{ width: 1, height: 1, items: [] }], labels: null, outline: [] };
    new PdfTextCache(textDir, 1e9, TEXT_CACHE_VERSION).put("abc", text);
    expect(new PdfTextCache(textDir, 1e9, TEXT_CACHE_VERSION).get("abc")).toEqual(text);
    const next = new PdfTextCache(textDir, 1e9, TEXT_CACHE_VERSION + 1);
    expect(next.get("abc")).toBeUndefined();
    next.put("abc", text);
    expect(new PdfTextCache(textDir, 1e9, TEXT_CACHE_VERSION).get("abc")).toBeUndefined();
    expect(next.get("abc")).toEqual(text);
  });

  it("ignores a corrupt cache file and reads the PDF", async () => {
    const o = await new DrawingIndex({ textDir }).open(root, "a.pdf");
    const bads = ["{not json", "", JSON.stringify({ v: TEXT_CACHE_VERSION, sha: o.sha, pages: "x" }), JSON.stringify({ v: TEXT_CACHE_VERSION, sha: "other", pages: [], labels: null, outline: [] })];
    for (const bad of bads) {
      writeFileSync(join(textDir, `${o.sha}.json`), bad);
      const spy = vi.spyOn(pdf, "readPdfText");
      const again = await new DrawingIndex({ textDir }).open(root, "a.pdf");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(again.set.pages).toBe(2);
      spy.mockRestore();
      expect(new PdfTextCache(textDir).get(o.sha)).toBeDefined(); // replaced by a good file
    }
  });

  it("removes the files used longest ago when the folder is over its limit", () => {
    const text = { pages: [{ width: 1, height: 1, items: [{ str: "x".repeat(1000), x: 0, y: 0, w: 1, h: 1 }] }], labels: null, outline: [] };
    const unlimited = new PdfTextCache(textDir, 1e9);
    for (const k of ["old", "mid", "new"]) unlimited.put(k, text);
    const size = statSync(join(textDir, "old.json")).size;
    const at = (k: string, s: number) => utimesSync(join(textDir, `${k}.json`), s, s);
    at("old", 1000);
    at("mid", 2000);
    at("new", 3000);
    expect(unlimited.get("old")).toBeDefined(); // used just now: no longer the oldest
    new PdfTextCache(textDir, size * 2 + 10).trim();
    expect(cacheFiles().sort()).toEqual(["new.json", "old.json"]);
    // The file just written stays even when it alone is over the limit.
    new PdfTextCache(textDir, 10).put("fresh", text);
    expect(cacheFiles()).toEqual(["fresh.json"]);
  });

  it("clears everything", () => {
    mkdirSync(textDir, { recursive: true });
    const c = new PdfTextCache(textDir);
    c.put("k", { pages: [], labels: null, outline: [] });
    c.clear();
    expect(c.get("k")).toBeUndefined();
  });
});
