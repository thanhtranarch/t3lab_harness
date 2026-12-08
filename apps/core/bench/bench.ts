/**
 * Performance benchmark for the self-improvement workflow (and for people):
 * times the hot paths of the Core, checks them against budgets, and writes
 * bench-results/latest.json and bench-results/latest.md at the repo root.
 *
 *   pnpm --filter @t3lab/core bench          (T3_BENCH_OCR=1 also times OCR, if the worker is installed)
 *
 * bench/perf.ts adds the heavy hot-path rows (T3_BENCH_SKIP_PERF=1 skips them, T3_BENCH_SKIP_PDF=1 only the PDF row;
 * the cold-start row needs `pnpm --filter @t3lab/core build`; bench/cold-start.mjs can also be run alone).
 *
 * Budgets are generous on purpose: they catch regressions, not small noise.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { startCore } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { makePdf, type PdfPage } from "../src/drawings/makePdf.js";
import { findText } from "../src/drawings/sheets.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { runCase } from "../src/improve/evals.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { KnowledgeWorker } from "../src/worker/knowledge.js";
import { perfRows } from "./perf.js";

interface Result {
  name: string;
  value: number;
  unit: string;
  budget?: number;
  note?: string;
}

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const results: Result[] = [];
const time = async <T>(f: () => Promise<T> | T): Promise<[number, T]> => {
  const t0 = performance.now();
  const v = await f();
  return [Math.round(performance.now() - t0), v];
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** Count the files fetched before desktop Chat, including shared chunks and one language. */
function desktopStartupBytes(dist: string): number {
  const manifest = JSON.parse(readFileSync(join(dist, ".vite/manifest.json"), "utf8")) as Record<string, {
    file: string; name?: string; imports?: string[]; dynamicImports?: string[];
  }>;
  const entry = manifest["index.html"];
  const children = entry?.dynamicImports ?? [];
  const app = children.find((id) => manifest[id]?.name === "App");
  const bridge = children.find((id) => id.includes("@tauri-apps/api/core.js"));
  if (!app || !bridge) throw new Error("The desktop entry is missing the App or Tauri bridge in the Vite manifest");
  const roots = ["index.html", app, bridge];

  function total(lang: "en" | "vi"): number {
    const files = new Set(["boot.js"]);
    const visit = (id: string) => {
      const chunk = manifest[id];
      if (!chunk) throw new Error(`The Vite manifest is missing ${id}`);
      if (files.has(chunk.file)) return;
      files.add(chunk.file);
      for (const dep of chunk.imports ?? []) visit(dep);
    };
    for (const id of [...roots, `src/i18n/${lang}.ts?startup`]) visit(id);
    return [...files].reduce((sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length, 0);
  }

  return Math.max(total("en"), total("vi"));
}

// A 60-sheet A1 set with a realistic amount of text per sheet.
function bigSet(): Buffer {
  const pages: PdfPage[] = [];
  for (let i = 0; i < 60; i++) {
    const texts: PdfPage["texts"] = [];
    for (let n = 0; n < 150; n++) texts.push({ x: 100 + (n % 10) * 170, y: 200 + Math.floor(n / 10) * 80, size: 8, text: `NOTE ${i}-${n}: DOOR D-${100 + n} FIRE RATED EI${n % 2 ? 30 : 60}` });
    texts.push({ x: 1950, y: 100, size: 8, text: "DRAWING NO" }, { x: 1950, y: 70, size: 24, text: `A-${100 + i}` }, { x: 1950, y: 160, size: 16, text: `PLAN LEVEL ${i}` });
    pages.push({ width: 2384, height: 1684, draw: "1 w 40 40 2304 1604 re S", texts });
  }
  return makePdf(pages);
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), "t3-bench-"));
  writeFileSync(join(root, "big.pdf"), bigSet());

  // 1. Sheet index of a 60-sheet set (first open), then a search.
  const index = new DrawingIndex();
  const [openMs, open] = await time(() => index.open(root, "big.pdf"));
  results.push({ name: "Sheet index, 60 A1 sheets, first open", value: openMs, unit: "ms", budget: 6000, note: `${open.set.sheets.filter((s) => s.number).length} sheet numbers found` });
  const findRuns: number[] = [];
  for (let i = 0; i < 5; i++) findRuns.push((await time(() => findText(open.pages, "D-149", 100)))[0]);
  results.push({ name: "Find text in 60 sheets (median of 5)", value: median(findRuns), unit: "ms", budget: 250 });

  // 2. Core start (in memory, no MCP servers).
  const [startMs, core] = await time(() => startCore({ ...loadConfig({}), port: 0, token: "bench", dataDir: ":memory:" }, { db: ":memory:" }));
  await core.close();
  results.push({ name: "Core start", value: startMs, unit: "ms", budget: 3000 });

  // 3. Harness overhead per eval case (offline mock model, so this is our own cost).
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const drawings = new DrawingIndex();
  const caseMs: number[] = [];
  for (const c of EVAL_CASES) caseMs.push((await runCase(c, { accountId: "mock", model: "mock-echo", reasoning: "off", instructions: "", maxSteps: 16, toolResultChars: 50_000 }, { providers, drawings })).durationMs);
  results.push({ name: "Harness time per eval case (mock model, median)", value: median(caseMs), unit: "ms", budget: 1500 });

  // 4. UI entry and all desktop startup JS, if the UI was built (pnpm build).
  const dist = join(repo, "apps/desktop/dist");
  const assets = join(dist, "assets");
  if (existsSync(assets)) {
    const main = readdirSync(assets).filter((f) => /^index-.*\.js$/.test(f)).map((f) => join(assets, f)).sort((a, b) => statSync(b).size - statSync(a).size)[0];
    if (main) results.push({ name: "UI main chunk (gzip)", value: Math.round(gzipSync(readFileSync(main)).length / 1024), unit: "KB", budget: 120 });
  }
  if (existsSync(join(dist, ".vite/manifest.json"))) {
    results.push({ name: "Desktop startup JS (gzip)", value: Math.ceil(desktopStartupBytes(dist) / 1024), unit: "KiB", budget: 175, note: "larger of EN and VI" });
  }

  // 5. OCR of one A1 sheet, only when asked and the worker is installed for development.
  const py = join(repo, "apps/knowledge-py/.venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (process.env.T3_BENCH_OCR === "1" && existsSync(py)) {
    writeFileSync(join(root, "one.pdf"), makePdf([bigSetPage()]));
    const worker = new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: root, command: { program: py, args: ["-m", "t3lab_knowledge"] } });
    const ocrIndex = new DrawingIndex({ ocr: worker });
    const [ms] = await time(() => ocrIndex.ocr(root, "one.pdf", [1]));
    await worker.stop();
    results.push({ name: "OCR, one A1 sheet (incl. worker start)", value: ms, unit: "ms", budget: 30000 });
  }

  // 6. Hot paths from the performance study (events, Excel, clash XML, vectors, walk + hash, PDF text, cold start).
  await perfRows((r) => results.push(r));

  const over = results.filter((r) => r.budget !== undefined && r.value > r.budget);
  const out = join(repo, "bench-results");
  mkdirSync(out, { recursive: true });
  const report = { at: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`, results, overBudget: over.map((r) => r.name) };
  writeFileSync(join(out, "latest.json"), JSON.stringify(report, null, 2));
  const md = [
    "| Benchmark | Value | Budget | |",
    "|---|---:|---:|---|",
    ...results.map((r) => `| ${r.name} | ${r.value} ${r.unit} | ${r.budget ?? "-"} ${r.budget ? r.unit : ""} | ${r.budget !== undefined && r.value > r.budget ? "**over budget**" : "ok"}${r.note ? `, ${r.note}` : ""} |`),
  ].join("\n");
  writeFileSync(join(out, "latest.md"), `${md}\n`);
  console.log(md);
  if (over.length) {
    console.error(`\n${over.length} benchmark(s) over budget: ${over.map((r) => r.name).join("; ")}`);
    process.exitCode = 1;
  }
}

function bigSetPage(): PdfPage {
  const texts: PdfPage["texts"] = [];
  for (let n = 0; n < 60; n++) texts.push({ x: 120 + (n % 6) * 300, y: 300 + Math.floor(n / 6) * 110, size: 10, text: `ROOM ${n} AREA ${20 + n} M2` });
  return { width: 2384, height: 1684, draw: "1 w 40 40 2304 1604 re S", texts };
}

await main();
