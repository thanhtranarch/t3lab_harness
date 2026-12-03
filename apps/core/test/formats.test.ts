/**
 * v1 formats: DXF, IFC and PDF tables as knowledge sources (with citations) and as read tools,
 * the worker's optional extras and progress lines, and the vector map with its query probe.
 * A fake worker (fixtures/fake-formats-worker.mjs) stands in for Python; with T3_TEST_WORKER=1
 * the last block runs the real worker from apps/knowledge-py/.venv (CI's knowledge worker job).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_CHUNKING, knowledgeCitation, type KnowledgeProgress } from "@t3lab/protocol";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { chunkTables, csvTable, Formats, markdownTable } from "../src/knowledge/formats.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { VectorMaps } from "../src/knowledge/vectorMap.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DxfServer, IfcServer, TablesServer } from "../src/tools/formats.js";
import { ToolHost } from "../src/tools/host.js";
import { KnowledgeWorker } from "../src/worker/knowledge.js";
import { startFakeEmbeddings, type FakeEmbeddings } from "./fixtures/fakeEmbeddings.js";
import { makePdf } from "./fixtures/makePdf.js";

const fake = fileURLToPath(new URL("./fixtures/fake-formats-worker.mjs", import.meta.url));
const WALL = "2O2Fr$t4X7Zf8NOew3FLOH";

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const fakeWorker = (extras: ("formats" | "umap")[] = ["formats"]) =>
  new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: tmp("t3-rt-"), command: { program: process.execPath, args: [fake] }, fakeExtras: extras });

/** A text-layer PDF whose page holds the door schedule the fake worker "finds". */
const schedulePdf = () => makePdf([{ width: 595, height: 842, texts: [{ x: 72, y: 760, size: 14, text: "Door schedule" }, { x: 72, y: 700, size: 10, text: "D-101 900 x 2100 EI 60" }] }]);

function project(files: Record<string, string | Uint8Array>): string {
  const root = tmp("t3-fmt-");
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}

let servers: FakeEmbeddings[] = [];
const workers: KnowledgeWorker[] = [];
afterEach(async () => {
  for (const s of servers) await s.close();
  for (const w of workers.splice(0)) await w.stop();
  servers = [];
});

async function setup(files: Record<string, string | Uint8Array>, opts: { worker?: KnowledgeWorker; embeddings?: FakeEmbeddings } = {}) {
  const root = project(files);
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const p = store.createProject("Clinic", "", root);
  const worker = opts.worker ?? fakeWorker();
  workers.push(worker);
  const formats = new Formats({ worker, cacheDir: tmp("t3-fcache-") });
  const providers = new ProviderRegistry();
  if (opts.embeddings) providers.add({ id: "srv", kind: "openai-compatible", label: "Fake server", credential: "none", baseUrl: opts.embeddings.url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: opts.embeddings.url }));
  const kb = new KnowledgeService(db, store, new DrawingIndex(), { formats, providers });
  return { root, db, store, project: p, kb, worker, formats };
}

describe("chunks with citations", () => {
  it("DXF: a summary per layout and a section per layer, cited by layout and layer", async () => {
    const { kb, project: p } = await setup({ "dwg/A-101.dxf": "0\nSECTION\n" });
    const base = kb.create(p.id, "Drawings");
    await kb.addSources(base.id, ["dwg"]);
    await kb.idle();
    const doc = kb.get(base.id).documents[0]!;
    expect(doc).toMatchObject({ kind: "dxf", status: "indexed", pages: null });
    const hit = kb.search(p.id, "plant room")[0]!;
    expect(hit.range).toBe("model space, layer A-ANNO");
    expect(knowledgeCitation(hit)).toBe("[A-101.dxf, model space, layer A-ANNO]");
    const tb = kb.search(p.id, "GROUND FLOOR PLAN")[0]!;
    expect(tb.range).toBe("layout A1");
    expect(tb.text).toContain("Title block TITLEBLOCK-A1: DWG_NO=A-101; TITLE=GROUND FLOOR PLAN; REV=C");
    expect(kb.search(p.id, "D-102")[0]!.range).toBe("model space, layer A-DOOR");
    expect(kb.search(p.id, "D-102")[0]!.text).toContain("Layer A-DOOR (off or frozen)");
  });

  it("IFC: a section per storey and class; a match on an element cites its class and GlobalId", async () => {
    const { kb, project: p } = await setup({ "Model.ifc": "ISO-10303-21;" });
    const base = kb.create(p.id, "Model");
    await kb.addSources(base.id, ["Model.ifc"]);
    await kb.idle();
    const hits = kb.search(p.id, "Wall 1 EI60");
    expect(hits[0]!.range).toBe(`IfcWall ${WALL}`);
    expect(knowledgeCitation(hits[0]!)).toBe(`[Model.ifc, IfcWall ${WALL}]`);
    expect(hits[0]!.heading).toBe("Model > Level 1 > IfcWall (2)");
    const summary = kb.search(p.id, "storeys elevation")[0]!;
    expect(summary.range).toBe("project");
    expect(summary.text).toContain("Storeys: Level 1 (elevation 0), Level 2 (elevation 3600)");
    expect(kb.search(p.id, "Wall 3 EI30")[0]!.range).toBe("IfcWall 1WALL3");
    // The chunk table shows the storey and class.
    const page = kb.chunks(base.id, kb.get(base.id).documents[0]!.id);
    expect(page.chunks.map((c) => c.range)).toContain("Level 2, IfcWall");
  });

  it("PDF tables: markdown chunks with the page, counted on the document, rows for the view", async () => {
    const { kb, project: p } = await setup({ "Schedule.pdf": schedulePdf() });
    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["Schedule.pdf"]);
    await kb.idle();
    const doc = kb.get(base.id).documents[0]!;
    expect(doc.tables).toBe(1);
    const hit = kb.search(p.id, "D-102")[0]!;
    expect(hit).toMatchObject({ page: 1, range: "table 1", heading: "Schedule > Table 1 (p. 1)" });
    expect(hit.text).toBe("| Mark | Size | Fire rating |\n| --- | --- | --- |\n| D-101 | 900 x 2100 | EI 60 |\n| D-102 | 1000 x 2100 | EI 30 |");
    expect(knowledgeCitation(hit)).toBe("[Schedule.pdf, p. 1]");
    expect(hit.ref).toMatchObject({ path: "Schedule.pdf", page: 1 });
    expect(kb.tables(base.id, doc.id)).toMatchObject({ tables: [{ page: 1, rows: [["Mark", "Size", "Fire rating"], expect.any(Array), expect.any(Array)] }], scanned: [] });
  });

  it("long tables are cut into parts that repeat the header", () => {
    const rows = [["Mark", "Note"], ...Array.from({ length: 200 }, (_, i) => [`D-${i}`, "x".repeat(40)])];
    const chunks = chunkTables([{ page: 3, index: 1, box: { x: 0, y: 0, w: 1, h: 1 }, rows }], "Spec", { ...DEFAULT_CHUNKING, maxTokens: 200 }, 5);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.text.startsWith("| Mark | Note |\n| --- | --- |") && c.tokens <= 220 && c.page === 3 && c.range === "table 1")).toBe(true);
    expect(chunks[0]!.ordinal).toBe(5);
    expect(markdownTable([["a|b", "c"], ["d"]])).toBe("| a\\|b | c |\n| --- | --- |\n| d |  |");
    expect(csvTable([["a,b", 'say "hi"'], ["c", ""]])).toBe('"a,b","say ""hi"""\r\nc,');
  });

  it("without CAD/IFC formats: DXF waits with a clear note, PDFs keep their text; DWG is refused", async () => {
    const { kb, project: p } = await setup({ "A.dxf": "0\n", "B.pdf": schedulePdf(), "C.dwg": "AC1032" }, { worker: fakeWorker([]) });
    const base = kb.create(p.id, "All");
    await kb.addSources(base.id, ["A.dxf", "B.pdf"]);
    await kb.idle();
    const [a, b] = kb.get(base.id).documents;
    expect(a).toMatchObject({ status: "error", error: expect.stringMatching(/CAD\/IFC formats.*Connections, Knowledge worker/) });
    expect(b).toMatchObject({ status: "indexed" });
    expect(b!.tables).toBeUndefined();
    await expect(kb.addSources(base.id, ["C.dwg"])).rejects.toThrow(/DWG is not supported.*open it in AutoCAD/);
  });

  it("a PDF read before the formats were installed gets its tables on re-index", async () => {
    const worker = fakeWorker([]);
    const { kb, project: p } = await setup({ "S.pdf": schedulePdf() }, { worker });
    const base = kb.create(p.id, "S");
    await kb.addSources(base.id, ["S.pdf"]);
    await kb.idle();
    expect(kb.get(base.id).documents[0]!.tables).toBeUndefined();
    (worker as unknown as { opts: { fakeExtras: string[] } }).opts.fakeExtras = ["formats"];
    await kb.reindex(base.id);
    await kb.idle();
    expect(kb.get(base.id).documents[0]!.tables).toBe(1);
  });
});

describe("read tools", () => {
  const tools = async () => {
    const s = await setup({ "A-101.dxf": "0\n", "Model.ifc": "ISO", "Schedule.pdf": schedulePdf(), "old.dwg": "AC1032" });
    const host = new ToolHost();
    host.add(new DxfServer(s.formats));
    host.add(new IfcServer(s.formats));
    host.add(new TablesServer(s.formats));
    const call = (id: string, args: unknown) => host.call(id, args, { conversationId: "c", rootFolder: s.root });
    return { ...s, host, call };
  };

  it("are read-only and named dxf.inspect, ifc.inspect, ifc.query and tables.extract", async () => {
    const { host } = await tools();
    expect(host.list().map((t) => [t.server, t.name, t.risk])).toEqual([["dxf", "inspect", "read"], ["ifc", "inspect", "read"], ["ifc", "query", "read"], ["tables", "extract", "read"]]);
  });

  it("dxf.inspect: layouts, title blocks, layers, blocks; find and layer filters; DWG refused", async () => {
    const { call } = await tools();
    const all = await call("dxf__inspect", { path: "A-101.dxf" });
    expect(all.isError).toBe(false);
    expect(all.text).toContain("A-101.dxf: DXF R2018, units Millimeters, 2 layouts, 6 layers");
    expect(all.text).toContain("- A1 | TITLEBLOCK-A1 | DWG_NO=A-101; TITLE=GROUND FLOOR PLAN; REV=C");
    expect(all.text).toContain("A-DOOR | no | no | 3");
    expect(all.text).toContain("DOOR-900 | 3 | MARK");
    const find = await call("dxf__inspect", { path: "A-101.dxf", find: "fire doors" });
    expect(find.text).toContain("1 match");
    expect(find.text).toContain("Model | A-ANNO | MTEXT | 500, 5500 | NOTE 4: ALL FIRE DOORS TO BE SELF CLOSING");
    const layer = await call("dxf__inspect", { path: "A-101.dxf", layer: "a-door" });
    expect(layer.text).toContain("3 matches");
    expect((await call("dxf__inspect", { path: "old.dwg" })).text).toMatch(/DWG is not supported.*open it in AutoCAD.*AutoCAD tools/i);
    expect((await call("dxf__inspect", { path: "../x.dxf" })).isError).toBe(true);
  });

  it("ifc.inspect and ifc.query by class, storey and property", async () => {
    const { call } = await tools();
    const inspect = await call("ifc__inspect", { path: "Model.ifc" });
    expect(inspect.text).toContain('Model.ifc: IFC4, project "Clinic", 5 elements');
    expect(inspect.text).toContain("Level 2 | 3600 | 0L2");
    expect(inspect.text).toContain("IfcWall | 3");
    expect(inspect.text).toContain('    - IfcBuildingStorey "Level 1" 0L1 elevation 0: 2 IfcWall, 1 IfcDoor');
    const walls = await call("ifc__query", { path: "Model.ifc", class: "IfcWall", property: "FireRating", value: "ei60" });
    expect(walls.text).toContain("2 elements match");
    expect(walls.text).toContain(`${WALL} | IfcWall | Wall 1 | Basic Wall:Ext 300 | Level 1 | Pset_WallCommon.FireRating=EI60`);
    const l2 = await call("ifc__query", { path: "Model.ifc", storey: "level 2", properties: true });
    expect(l2.text).toContain("1WALL3 | IfcWall | Wall 3");
    expect(l2.text).toContain("Pset_WallCommon.IsExternal=false");
    const none = await call("ifc__query", { path: "Model.ifc", class: "IfcBeam" });
    expect(none.text).toMatch(/0 elements match\. Classes in the model: IfcWall, IfcDoor, IfcSpace/);
  });

  it("tables.extract returns CSV with the page and refs that open the table", async () => {
    const { call } = await tools();
    const r = await call("tables__extract", { path: "Schedule.pdf" });
    expect(r.text).toContain("# Table 1, page 1 (3 rows x 3 columns; method text-layer) [Schedule.pdf, p. 1, table 1]\nMark,Size,Fire rating\r\nD-101,900 x 2100,EI 60");
    expect(r.refs).toEqual([{ path: "Schedule.pdf", page: 1, box: { x: 72, y: 120, w: 300, h: 80 }, label: "Schedule.pdf, p. 1, table 1" }]);
    expect((await call("tables__extract", { path: "Schedule.pdf", page: 2 })).text).toMatch(/No tables found in Schedule.pdf on page 2/);
    expect((await call("tables__extract", { path: "A-101.dxf" })).isError).toBe(true);
  });

  it("each file is read once (cached by its hash)", async () => {
    const { call, worker } = await tools();
    await call("ifc__query", { path: "Model.ifc", class: "IfcDoor" });
    await call("ifc__inspect", { path: "Model.ifc" });
    expect(await worker.request<Record<string, number>>("counts", {})).toMatchObject({ ifc_extract: 1 });
  });

  it("say how to install the formats when they are missing", async () => {
    const s = await setup({ "A.dxf": "0\n" }, { worker: fakeWorker([]) });
    const r = await new DxfServer(s.formats).call("inspect", { path: "A.dxf" }, { conversationId: "c", rootFolder: s.root });
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/CAD\/IFC formats are not installed.*Connections, Knowledge worker/) });
  });
});

describe("knowledge worker extras and progress", () => {
  it("passes progress lines to the caller before the result", async () => {
    const w = fakeWorker();
    workers.push(w);
    const seen: KnowledgeProgress[] = [];
    const r = await w.request<{ counts: Record<string, number> }>("ifc_extract", { path: "x.ifc" }, undefined, (p) => seen.push(p));
    expect(r.counts.IfcWall).toBe(3);
    expect(seen).toEqual([{ stage: "reading properties", done: 0, total: 5 }, { stage: "done", done: 5, total: 5 }]);
  });

  it("installs exactly the extras asked for with uv, and reports their size for this PC", async () => {
    const proj = tmp("t3-kp-");
    writeFileSync(join(proj, "pyproject.toml"), "");
    writeFileSync(join(proj, "uv.lock"), "lock");
    writeFileSync(join(proj, "extras.json"), JSON.stringify({ extras: [{ id: "formats", label: "CAD/IFC formats and PDF tables", packages: ["ezdxf"], download: { "linux-x64": 79_000_000, "win-x64": 60_000_000 }, diskMb: 267 }, { id: "umap", label: "UMAP", packages: ["umap-learn"], download: { "linux-x64": 1 } }] }));
    const rt = tmp("t3-rt-");
    // A fake uv: records its arguments and creates the venv's python.
    let uv: string;
    if (process.platform === "win32") {
      // A sh script cannot be spawned on Windows: the node binary is the uv, with the fake preloaded (fixtures/fake-uv-preload.mjs).
      uv = process.execPath;
      const saved = { NODE_OPTIONS: process.env.NODE_OPTIONS, FAKE_UV_SYNC_LOG: process.env.FAKE_UV_SYNC_LOG };
      process.env.NODE_OPTIONS = `--import ${pathToFileURL(fileURLToPath(new URL("./fixtures/fake-uv-preload.mjs", import.meta.url))).href}`;
      process.env.FAKE_UV_SYNC_LOG = join(rt, "uv-args.txt");
      onTestFinished(() => {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      });
    } else {
      uv = join(rt, "fake-uv.sh");
      writeFileSync(uv, `#!/bin/sh
echo "$@" >> "${join(rt, "uv-args.txt")}"
mkdir -p "$UV_PROJECT_ENVIRONMENT/bin" "$UV_PROJECT_ENVIRONMENT/Scripts"
touch "$UV_PROJECT_ENVIRONMENT/bin/python" "$UV_PROJECT_ENVIRONMENT/Scripts/python.exe"
`);
      chmodSync(uv, 0o755);
    }
    const w = new KnowledgeWorker({ projectDir: proj, uv, runtimesDir: rt, platform: "linux", arch: "x64" });
    expect(w.status().extras).toEqual([
      { id: "formats", label: "CAD/IFC formats and PDF tables", packages: ["ezdxf"], download: 79_000_000, diskMb: 267, installed: false },
      { id: "umap", label: "UMAP", packages: ["umap-learn"], download: 1, installed: false },
    ]);
    let s = await w.install(["umap", "formats"]);
    expect(s.state).toBe("ready");
    expect(s.extras!.map((e) => e.installed)).toEqual([true, true]);
    expect(w.hasExtra("formats")).toBe(true);
    // Without a list the installed set is kept; a shorter list removes the rest.
    await w.install();
    s = await w.install(["formats"]);
    expect(s.extras!.map((e) => e.installed)).toEqual([true, false]);
    expect(readFileSync(join(rt, "uv-args.txt"), "utf8").trim().split("\n")).toEqual([
      `sync --frozen --no-dev --no-editable --extra formats --extra umap --project ${proj}`,
      `sync --frozen --no-dev --no-editable --extra formats --extra umap --project ${proj}`,
      `sync --frozen --no-dev --no-editable --extra formats --project ${proj}`,
    ]);
  });
});

describe("vector map and query probe", () => {
  const DOCS = {
    "fire.md": "# Fire\n\nFire walls between compartments shall be EI 60.\n\n# Doors\n\nDoors on escape routes open outwards.\n\n# Ducts\n\nDucts crossing a wall need a fire damper.\n",
    "copy.md": "# Fire\n\nFire walls between compartments shall be EI 60.\n",
    "Model.ifc": "ISO",
  };

  async function embedded() {
    const embeddings = await startFakeEmbeddings();
    servers.push(embeddings);
    const s = await setup(DOCS, { embeddings });
    const base = s.kb.create(s.project.id, "Specs", { ...DEFAULT_CHUNKING, maxTokens: 30, targetTokens: 10 }, { accountId: "srv", model: "fake-embed-small" });
    await s.kb.addSources(base.id, Object.keys(DOCS));
    await s.kb.idle();
    const cacheDir = tmp("t3-vm-");
    const maps = new VectorMaps({ db: s.db, kb: s.kb, worker: s.worker, cacheDir });
    return { ...s, base, maps, cacheDir, embeddings };
  }

  it("maps every vector with its document, cluster and preview; hints duplicates and outliers; cached by hash", async () => {
    const { maps, base, kb, worker, cacheDir } = await embedded();
    const docs = kb.get(base.id).documents;
    const m = await maps.map(base.id, "pca");
    const vectors = docs.reduce((n, d) => n + d.embedded, 0);
    expect(m.points).toHaveLength(vectors);
    expect(m).toMatchObject({ method: "pca", model: "fake-embed-small", cached: false, explained: [0.5, 0.2] });
    expect(m.points[0]).toMatchObject({ chunkId: expect.any(Number), documentId: expect.any(String), cluster: expect.any(Number), preview: expect.any(String) });
    // copy.md repeats a chunk of fire.md.
    const byId = new Map(m.points.map((p) => [p.chunkId, p]));
    expect(m.hints.duplicates.some((d) => byId.get(d.a)!.preview === byId.get(d.b)!.preview)).toBe(true);
    expect(m.hints.outliers).toEqual([m.points.at(-1)!.chunkId]);
    expect(m.hints.noVectors).toEqual([]);
    expect(m.documents.map((d) => d.path)).toEqual(["Model.ifc", "copy.md", "fire.md"]);
    expect(readdirSync(cacheDir)).toEqual([`${m.key}-pca.json`]);
    const again = await maps.map(base.id, "pca");
    expect(again).toMatchObject({ key: m.key, cached: true });
    expect((await worker.request<Record<string, number>>("counts", {})).vecmap).toBe(1);
  });

  it("a changed vector set gets a new key; documents without vectors are listed", async () => {
    const { maps, base, kb, db } = await embedded();
    const m = await maps.map(base.id);
    const doc = kb.get(base.id).documents.find((d) => d.path === "fire.md")!;
    db.prepare("DELETE FROM kb_vector WHERE chunk_id IN (SELECT id FROM kb_chunk WHERE document_id = ?)").run(doc.id);
    const n = await maps.map(base.id);
    expect(n.key).not.toBe(m.key);
    expect(n.hints.noVectors).toEqual([{ documentId: doc.id, path: "fire.md", chunks: doc.chunks, vectors: 0 }]);
  });

  it("the probe places the query with the map's axes and lists neighbours and hybrid hits with ranks", async () => {
    const { maps, base } = await embedded();
    const p = await maps.probe(base.id, "fire damper in ducts", "pca", 5);
    expect(p.neighbours.map((n) => n.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(p.neighbours[0]!.similarity).toBeGreaterThanOrEqual(p.neighbours[1]!.similarity);
    expect(p.hybrid[0]).toMatchObject({ rank: 1, match: expect.stringMatching(/keyword|vector|both/) });
    expect(p.hybrid.some((h) => h.match === "both")).toBe(true);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    // A query equal to a chunk lands on that chunk's point.
    const m = await maps.map(base.id);
    const target = m.points.find((pt) => pt.preview.includes("Ducts crossing"))!;
    const same = await maps.probe(base.id, "Ducts crossing a wall need a fire damper.", "pca", 3);
    expect(Math.hypot(same.x - target.x, same.y - target.y)).toBeLessThan(0.2);
  });

  it("UMAP needs its extra; bases without a model say so", async () => {
    const { maps, base, kb, project: p } = await embedded();
    await expect(maps.map(base.id, "umap")).rejects.toThrow(/UMAP is not installed/);
    const plain = kb.create(p.id, "Plain");
    await expect(maps.map(plain.id)).rejects.toThrow(/no embedding model/);
  });
});

/* ── The real worker (CI: knowledge worker job, after uv sync --extra formats --extra umap) ── */

const PY_DIR = fileURLToPath(new URL("../../knowledge-py", import.meta.url));
const PY = join(PY_DIR, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const REAL = process.env.T3_TEST_WORKER === "1";

describe.runIf(REAL)("the real knowledge worker", () => {
  const realWorker = () => new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: tmp("t3-rt-"), command: { program: PY, args: ["-m", "t3lab_knowledge"] }, fakeExtras: ["formats", "umap"] });

  function fixtures(): Record<string, Uint8Array> {
    const dir = tmp("t3-pyfx-");
    const r = spawnSync(PY, ["-c", `import sys; sys.path.insert(0, "tests"); from pathlib import Path; from fixtures import *; d = Path(sys.argv[1]); make_dxf(d / "A-101.dxf"); make_ifc(d / "Model.ifc"); make_table_pdf(d / "Schedule.pdf")`, dir], { cwd: PY_DIR, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return Object.fromEntries(["A-101.dxf", "Model.ifc", "Schedule.pdf"].map((f) => [f, readFileSync(join(dir, f))]));
  }

  it("indexes DXF, IFC and PDF tables with citations, and the tools read them", async () => {
    expect(existsSync(PY)).toBe(true);
    const s = await setup(fixtures(), { worker: realWorker() });
    const base = s.kb.create(s.project.id, "All");
    await s.kb.addSources(base.id, ["A-101.dxf", "Model.ifc", "Schedule.pdf"]);
    await s.kb.idle();
    expect(s.kb.get(base.id).documents.map((d) => [d.path, d.status, d.error ?? ""])).toEqual([["A-101.dxf", "indexed", ""], ["Model.ifc", "indexed", ""], ["Schedule.pdf", "indexed", ""]]);
    expect(knowledgeCitation(s.kb.search(s.project.id, "plant room")[0]!)).toBe("[A-101.dxf, model space, layer A-ANNO]");
    expect(knowledgeCitation(s.kb.search(s.project.id, "Wall 1 EI60")[0]!)).toBe(`[Model.ifc, IfcWall ${WALL}]`);
    expect(s.kb.search(s.project.id, "D-102 EI 30").find((h) => h.range === "table 1")).toMatchObject({ page: 1, heading: "Schedule > Table 1 (p. 1)" });
    const tables = new TablesServer(s.formats);
    const r = await tables.call("extract", { path: "Schedule.pdf" }, { conversationId: "c", rootFolder: s.root });
    expect(r.text).toContain("Mark,Size,Fire rating\r\nD-101,900 x 2100,EI 60");
    const q = await new IfcServer(s.formats).call("query", { path: "Model.ifc", property: "FireRating", value: "EI30" }, { conversationId: "c", rootFolder: s.root });
    expect(q.text).toContain("2 elements match");
  }, 120_000);

  it("draws the map with PCA and UMAP and probes both", async () => {
    const embeddings = await startFakeEmbeddings();
    servers.push(embeddings);
    const words = ["fire wall", "fire door", "escape stair", "duct damper", "roof drain", "facade glass"];
    const files = Object.fromEntries(words.map((w, i) => [`d${i}.md`, `# ${w}\n\n${`${w} requirement ${i}. `.repeat(3)}\n\n# more\n\n${w} note.`]));
    const s = await setup(files, { worker: realWorker(), embeddings });
    const base = s.kb.create(s.project.id, "M", { ...DEFAULT_CHUNKING, maxTokens: 30, targetTokens: 10 }, { accountId: "srv", model: "fake-embed-small" });
    await s.kb.addSources(base.id, Object.keys(files));
    await s.kb.idle();
    const maps = new VectorMaps({ db: s.db, kb: s.kb, worker: s.worker, cacheDir: tmp("t3-vm-") });
    for (const method of ["pca", "umap"] as const) {
      const m = await maps.map(base.id, method);
      expect(m.points.length).toBeGreaterThanOrEqual(12);
      const p = await maps.probe(base.id, "fire damper", method, 5);
      expect(p.neighbours).toHaveLength(5);
      expect((await maps.map(base.id, method)).cached).toBe(true);
    }
  }, 180_000);
});
