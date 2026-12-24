/**
 * The real-file cells of the gate O11 table (roadmap/o-rust-perf.md O.6). Run by `cold-start.mjs --o11`, not alone.
 * Each file is read once with the Core's own code. Prints one JSON line: sizes and times only, never a file name.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseClashReport } from "../src/clash/parse.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { chunkXlsx, readXlsx } from "../src/knowledge/office.js";

const { values } = parseArgs({ options: { excel: { type: "string" }, drawings: { type: "string" }, clash: { type: "string" } } });
const mb = (path: string) => `${(statSync(path).size / 1048576).toFixed(1)} MB`;
const timed = async <T>(f: () => T | Promise<T>): Promise<[string, T]> => {
  const t0 = performance.now();
  const v = await f();
  return [`${((performance.now() - t0) / 1000).toFixed(2)} s`, v];
};
const cell = async (path: string | undefined, run: (path: string) => Promise<string>) => {
  if (!path) return "-";
  try {
    return await run(path);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return "failed";
  }
};

const excel = await cell(values.excel, async (path) => {
  const buf = readFileSync(path);
  const [read, sheets] = await timed(() => readXlsx(buf));
  const [chunk] = await timed(() => chunkXlsx(buf, "o11", { maxTokens: 800, targetTokens: 600, overlap: 0.12 }));
  return `read ${read}, chunk ${chunk} (${sheets.reduce((n, s) => n + s.rows.length, 0)} rows, ${mb(path)})`;
});

const drawings = await cell(values.drawings, async (path) => {
  const textDir = mkdtempSync(join(tmpdir(), "t3o11-pdf-"));
  try {
    const open = () => new DrawingIndex({ textDir }).open(dirname(path), basename(path));
    const [first, set] = await timed(open);
    const [again] = await timed(open);
    return `open ${first}, again ${again} (${set.set.pages} sheets, ${mb(path)})`;
  } finally {
    rmSync(textDir, { recursive: true, force: true });
  }
});

const clash = await cell(values.clash, async (path) => {
  const buf = readFileSync(path);
  // As the clash service decodes it: older HTML reports may be UTF-16 with a BOM.
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
  const [parse, report] = await timed(() => parseClashReport(path, text));
  return `parse ${parse} (${report.clashes.length} clashes, ${mb(path)})`;
});

console.log(JSON.stringify({ excel, drawings, clash }));
