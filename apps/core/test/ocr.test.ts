import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DrawingIndex } from "../src/drawings/index.js";
import { findText, fold } from "../src/drawings/sheets.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { KnowledgeWorker } from "../src/worker/knowledge.js";
import { makePdf } from "./fixtures/makePdf.js";

const fake = fileURLToPath(new URL("./fixtures/fake-ocr-worker.mjs", import.meta.url));
const fakeWorker = (idleMs?: number) =>
  new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: mkdtempSync(join(tmpdir(), "t3-rt-")), command: { program: process.execPath, args: [fake] }, ...(idleMs ? { idleMs } : {}) });

/** A set where page 1 has a text layer and pages 2-3 are scans (only lines, no text). */
function scanSet(root: string) {
  const frame = "1 w 40 40 2304 1604 re S";
  writeFileSync(
    join(root, "mixed.pdf"),
    makePdf([
      { width: 2384, height: 1684, draw: frame, texts: [{ x: 1950, y: 100, size: 8, text: "DRAWING NO" }, { x: 1950, y: 70, size: 24, text: "A-101" }, { x: 300, y: 900, size: 10, text: "NOTE" }] },
      { width: 2384, height: 1684, draw: frame, texts: [] },
      { width: 2384, height: 1684, draw: frame, texts: [] },
    ]),
  );
}

describe("diacritics", () => {
  it("folds Vietnamese marks for matching", () => {
    expect(fold("KÍCH THƯỚC Đường")).toBe("kich thuoc duong");
    const page = { width: 100, height: 100, items: [{ str: "GHI CHÚ: KÍCH THUC", x: 0, y: 0, w: 50, h: 5 }] };
    expect(findText([page], "kích thước")).toHaveLength(0); // the vowel itself differs (ươ vs u)
    expect(findText([page], "kich thuc")).toHaveLength(1);
    expect(findText([page], "Ghi chú")).toHaveLength(1);
  });
});

describe("knowledge worker", () => {
  it("says what is missing before anything is installed", async () => {
    const rt = mkdtempSync(join(tmpdir(), "t3-rt-"));
    expect(new KnowledgeWorker({ projectDir: undefined, uv: "uv", runtimesDir: rt }).status().state).toBe("unavailable");
    const proj = mkdtempSync(join(tmpdir(), "t3-kp-"));
    writeFileSync(join(proj, "pyproject.toml"), "");
    writeFileSync(join(proj, "uv.lock"), "lock");
    expect(new KnowledgeWorker({ projectDir: proj, uv: undefined, runtimesDir: rt }).status()).toMatchObject({ state: "unavailable", detail: expect.stringMatching(/uv was not found/) });
    const w = new KnowledgeWorker({ projectDir: proj, uv: "uv", runtimesDir: rt });
    expect(w.status().state).toBe("not-installed");
    await expect(w.request("ocr_page", { path: "x", page: 1 })).rejects.toThrow(/not installed.*Connections/);
  });

  it("runs requests in order, reports errors and restarts after a crash", async () => {
    const w = fakeWorker();
    const [a, b] = await Promise.all([w.request<{ page: number }>("ocr_page", { path: "x", page: 1 }), w.request<{ page: number }>("ocr_page", { path: "x", page: 2 })]);
    expect([a.page, b.page]).toEqual([1, 2]);
    expect(w.status().state).toBe("running");
    await expect(w.request("ocr_page", { path: "x", page: 9 })).rejects.toThrow("page 9 is outside 1..5");
    await expect(w.request("crash", {})).rejects.toThrow(/stopped \(exit 3\)/);
    expect(await w.request("calls", {})).toBe(0); // a new process
    await w.stop();
    expect(w.status().state).toBe("ready");
  });

  it("stops when idle", async () => {
    const w = fakeWorker(50);
    await w.request("calls", {});
    await new Promise((r) => setTimeout(r, 300));
    expect(w.status().state).toBe("ready");
  });
});

describe("OCR of scanned sheets", () => {
  it("reads scans, finds their sheet numbers and caches the text", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-scan-"));
    const ocrDir = mkdtempSync(join(tmpdir(), "t3-ocr-"));
    scanSet(root);
    const worker = fakeWorker();
    const index = new DrawingIndex({ ocr: worker, ocrDir });
    const before = (await index.open(root, "mixed.pdf")).set.sheets;
    expect(before.map((s) => [s.text, s.number])).toEqual([["layer", "A-101"], ["none", undefined], ["none", undefined]]);

    const progress: number[] = [];
    const after = (await index.ocr(root, "mixed.pdf", [3, 2, 2], undefined, (n) => progress.push(n))).set.sheets;
    expect(progress).toEqual([2, 3]);
    expect(after.map((s) => [s.text, s.number, s.source])).toEqual([["layer", "A-101", "title-block"], ["ocr", "S-102", "title-block"], ["ocr", "S-103", "title-block"]]);
    expect(readdirSync(join(ocrDir, readdirSync(ocrDir)[0]!)).sort()).toEqual(["p2.json", "p3.json"]);

    // A new index (the next app start) uses the cache and does not run OCR again.
    const again = new DrawingIndex({ ocr: fakeWorker(), ocrDir });
    expect((await again.open(root, "mixed.pdf")).set.sheets[1]).toMatchObject({ text: "ocr", number: "S-102" });
    expect(await worker.request("calls", {})).toBe(2);
    await worker.stop();
  });

  it("gives the assistant an ocr tool and points it there from the others", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-scan-"));
    scanSet(root);
    const worker = fakeWorker();
    const tools = new DrawingsServer(new DrawingIndex({ ocr: worker }));
    const ctx = { conversationId: "c", rootFolder: root };
    expect((await tools.call("sheets", { path: "mixed.pdf" }, ctx)).text).toContain("2 scanned pages without text: use drawings.ocr");
    expect((await tools.call("find", { text: "kich thuc" }, ctx)).text).toMatch(/No text .* 2 scanned pages have no text yet; drawings.ocr/);
    const r = await tools.call("ocr", { path: "mixed.pdf" }, ctx);
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Read 2 pages of mixed.pdf with OCR\./);
    expect(r.refs?.map((x) => x.label)).toEqual(["S-102", "S-103"]);
    const hit = await tools.call("find", { text: "kích thuc" }, ctx);
    expect(hit.text).toContain("mixed.pdf | 2 | S-102 | GHI CHÚ: KÍCH THUC TÍNH BĂNG MM");
    expect((await tools.call("ocr", { path: "mixed.pdf" }, ctx)).text).toBe("Every page of mixed.pdf already has text.");
    expect((await new DrawingsServer(new DrawingIndex()).call("ocr", { path: "mixed.pdf" }, ctx)).text).toMatch(/not available/);
    await worker.stop();
  });
});

// The real Python worker, when it is installed for development (uv sync in apps/knowledge-py).
const venvPython = fileURLToPath(new URL(`../../knowledge-py/.venv/${process.platform === "win32" ? "Scripts/python.exe" : "bin/python"}`, import.meta.url));
describe.runIf(process.env.T3_TEST_OCR === "1" && existsSync(venvPython))("real OCR worker", () => {
  it("reads a sheet rendered from a PDF", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-real-"));
    writeFileSync(join(root, "a.pdf"), makePdf([{ width: 2384, height: 1684, draw: "1 w 40 40 2304 1604 re S", texts: [{ x: 1950, y: 100, size: 8, text: "DRAWING NO" }, { x: 1950, y: 70, size: 24, text: "E-401" }, { x: 400, y: 900, size: 14, text: "DISTRIBUTION BOARD DB-3" }] }]));
    const worker = new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: root, command: { program: venvPython, args: ["-m", "t3lab_knowledge"] } });
    const index = new DrawingIndex({ ocr: worker });
    const open = await index.ocr(root, "a.pdf", [1]);
    // The worker read the line...
    const raw = index.ocrResult(open, 1);
    expect(raw?.items.some((i) => i.str.includes("DISTRIBUTION BOARD"))).toBe(true);
    // ...and its box landed on the text-layer line, so on this page (which has a text layer) it is left out as a
    // duplicate: only OCR lines outside the layer text are added. This only happens when OCR and layer boxes line up.
    const ocrItems = open.pages[0]!.items.slice(3); // after the 3 text-layer items
    expect(ocrItems.some((i) => i.str.includes("DISTRIBUTION BOARD"))).toBe(false);
    expect(open.pages[0]!.items.filter((i) => i.str === "DISTRIBUTION BOARD DB-3")).toHaveLength(1);
    await worker.stop();
  }, 120_000);
});
