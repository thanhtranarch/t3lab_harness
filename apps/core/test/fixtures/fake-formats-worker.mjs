// Speaks the knowledge worker protocol for the v1 formats: canned DXF, IFC and table extracts
// (the shapes apps/knowledge-py returns for tests/fixtures.py), progress lines, and a vector map
// whose "PCA" axes are the first two dimensions, written to the cache folder like the real one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

console.log(JSON.stringify({ ready: true, worker: "fake-formats" }));
const counts = {};

const DXF = {
  format: "dxf", version: "AC1032", release: "R2018", units: "Millimeters", size: 1000, repaired: 0, ms: 3,
  layers: [
    { name: "0", color: 7, linetype: "Continuous", on: true, frozen: false, locked: false, entities: 0 },
    { name: "A-WALL", color: 1, linetype: "Continuous", on: true, frozen: false, locked: false, entities: 1 },
    { name: "A-ANNO", color: 2, linetype: "Continuous", on: true, frozen: false, locked: false, entities: 3 },
    { name: "A-DIMS", color: 3, linetype: "Continuous", on: true, frozen: false, locked: false, entities: 1 },
    { name: "A-DOOR", color: 4, linetype: "Continuous", on: false, frozen: false, locked: false, entities: 3 },
    { name: "TITLE", color: 7, linetype: "Continuous", on: true, frozen: false, locked: false, entities: 1 },
  ],
  blocks: [
    { name: "DOOR-900", count: 3, attdefs: [{ tag: "MARK", prompt: "", default: "" }] },
    { name: "TITLEBLOCK-A1", count: 1, attdefs: ["DWG_NO", "TITLE", "REV"].map((tag) => ({ tag, prompt: "", default: "" })) },
  ],
  layouts: [
    {
      name: "Model", kind: "model", entities: 8, types: { INSERT: 3, TEXT: 1, MTEXT: 1, LWPOLYLINE: 1, DIMENSION: 1 },
      texts: [
        { text: "PLANT ROOM", layer: "A-ANNO", at: [2000, 3000], kind: "TEXT", height: 250 },
        { text: "NOTE 4: ALL FIRE DOORS TO BE SELF CLOSING", layer: "A-ANNO", at: [500, 5500], kind: "MTEXT", height: 120 },
      ],
      dimensions: [{ text: "10000", value: 10000, layer: "A-DIMS", at: [5000, -800] }],
      inserts: [1, 2, 3].map((i) => ({ block: "DOOR-900", layer: "A-DOOR", at: [i * 2000 - 1000, 0], attribs: { MARK: `D-10${i}` } })),
      titleBlocks: [], layers: ["A-ANNO", "A-DIMS", "A-DOOR"], truncated: false,
      summary: "Model space: 8 entities. 3 INSERT, 1 TEXT. 2 texts, 1 dimensions, 3 blocks with attributes on 3 layers.",
    },
    {
      name: "A1", kind: "paper", paper: "841 x 594 mm", entities: 2, types: { INSERT: 1, TEXT: 1 },
      texts: [{ text: "GENERAL NOTES", layer: "A-ANNO", at: [20, 560], kind: "TEXT", height: 5 }],
      dimensions: [],
      inserts: [{ block: "TITLEBLOCK-A1", layer: "TITLE", at: [650, 10], attribs: { DWG_NO: "A-101", TITLE: "GROUND FLOOR PLAN", REV: "C" } }],
      titleBlocks: [{ block: "TITLEBLOCK-A1", layer: "TITLE", at: [650, 10], attribs: { DWG_NO: "A-101", TITLE: "GROUND FLOOR PLAN", REV: "C" } }],
      layers: ["A-ANNO", "TITLE"], truncated: false,
      summary: "Layout A1, paper 841 x 594 mm: 2 entities. 1 texts, 0 dimensions, 1 blocks with attributes on 2 layers. title block TITLEBLOCK-A1: DWG_NO=A-101; TITLE=GROUND FLOOR PLAN; REV=C.",
    },
  ],
};

const WALL = "2O2Fr$t4X7Zf8NOew3FLOH";
const IFC = {
  format: "ifc", schema: "IFC4", size: 2000, ms: 4, truncated: false, total: 5,
  project: { id: "0PROJ", cls: "IfcProject", name: "Clinic", longName: "" },
  sites: [{ id: "0SITE", cls: "IfcSite", name: "Site" }],
  buildings: [{ id: "0BLDG", cls: "IfcBuilding", name: "Block A" }],
  storeys: [{ id: "0L1", cls: "IfcBuildingStorey", name: "Level 1", elevation: 0 }, { id: "0L2", cls: "IfcBuildingStorey", name: "Level 2", elevation: 3600 }],
  counts: { IfcWall: 3, IfcDoor: 1, IfcSpace: 1 },
  spatial: { id: "0PROJ", cls: "IfcProject", name: "Clinic", children: [{ id: "0SITE", cls: "IfcSite", name: "Site", children: [{ id: "0BLDG", cls: "IfcBuilding", name: "Block A", children: [{ id: "0L1", cls: "IfcBuildingStorey", name: "Level 1", elevation: 0, elements: 3, classes: { IfcWall: 2, IfcDoor: 1 } }, { id: "0L2", cls: "IfcBuildingStorey", name: "Level 2", elevation: 3600, elements: 1, classes: { IfcWall: 1 } }] }] }] },
  elements: [
    { id: WALL, cls: "IfcWall", name: "Wall 1", type: "Basic Wall:Ext 300", storey: "Level 1", psets: { Pset_WallCommon: { FireRating: "EI60", IsExternal: true } }, qtos: { Qto_WallBaseQuantities: { Length: 5, Width: 0.3 } } },
    { id: "1WALL2", cls: "IfcWall", name: "Wall 2", type: "Basic Wall:Ext 300", storey: "Level 1", psets: { Pset_WallCommon: { FireRating: "EI60", IsExternal: true } } },
    { id: "1WALL3", cls: "IfcWall", name: "Wall 3", type: "Basic Wall:Ext 300", storey: "Level 2", psets: { Pset_WallCommon: { FireRating: "EI30", IsExternal: false } } },
    { id: "1DOOR1", cls: "IfcDoor", name: "D-101", storey: "Level 1", psets: { Pset_DoorCommon: { FireRating: "EI30" } } },
    { id: "1SPACE", cls: "IfcSpace", name: "101", storey: "Level 1" },
  ],
};

const TABLES = {
  pages: 1, read: 1, ms: 2, scanned: [],
  tables: [{ page: 1, index: 1, box: { x: 72, y: 120, w: 300, h: 80 }, rows: [["Mark", "Size", "Fire rating"], ["D-101", "900 x 2100", "EI 60"], ["D-102", "1000 x 2100", "EI 30"]] }],
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (body) => console.log(JSON.stringify({ id, ...body }));
  const progress = (stage, done, total) => console.log(JSON.stringify({ id, progress: { stage, done, total } }));
  counts[method] = (counts[method] ?? 0) + 1;
  if (method === "counts") return reply({ result: counts });
  if (method === "dxf_extract") {
    if (/\.dwg$/i.test(params.path)) return reply({ error: { message: "This is a DWG file. DWG is not supported" } });
    progress("layout Model", 0, 2);
    return reply({ result: DXF });
  }
  if (method === "ifc_extract") {
    progress("reading properties", 0, 5);
    progress("done", 5, 5);
    return reply({ result: IFC });
  }
  if (method === "tables_extract") return reply({ result: TABLES });
  if (method === "vecmap") {
    const buf = readFileSync(params.path);
    const x = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const { n, dims, key, method: m, cache_dir } = params;
    const rows = Array.from({ length: n }, (_, i) => Array.from(x.subarray(i * dims, (i + 1) * dims)));
    const unit = (v) => { const s = Math.hypot(...v) || 1; return v.map((a) => a / s); };
    const u = rows.map(unit);
    const duplicates = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const s = u[i].reduce((a, b, k) => a + b * u[j][k], 0); if (s > 0.98) duplicates.push([i, j, Math.round(s * 1e4) / 1e4]); }
    const mean = new Array(dims).fill(0);
    const axes = [Array.from({ length: dims }, (_, k) => (k === 1 ? 1 : 0)), Array.from({ length: dims }, (_, k) => (k === 2 ? 1 : 0))];
    const out = { key, method: m, n, dims, coords: u.map((v) => [v[1], v[2]]), clusters: u.map((v) => (v[1] > v[2] ? 0 : 1)), duplicates, outliers: [n - 1], ...(m === "pca" ? { explained: [0.5, 0.2], mean, axes } : {}) };
    mkdirSync(cache_dir, { recursive: true });
    writeFileSync(join(cache_dir, `${key}-${m}.json`), JSON.stringify(out));
    return reply({ result: { ...out, cached: false, ms: 1 } });
  }
  if (method === "vecmap_transform") {
    if (!existsSync(join(params.cache_dir, `${params.key}-${params.method}.json`))) return reply({ error: { message: "not cached" } });
    return reply({ result: { coords: params.vectors.map((v) => { const s = Math.hypot(...v) || 1; return [v[1] / s, v[2] / s]; }) } });
  }
  reply({ error: { message: `unknown method: ${method}` } });
});
