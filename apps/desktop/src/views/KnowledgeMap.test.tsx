import type { KnowledgeDocument, VectorMap, VectorProbe } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { colours, MapHints, MapPlot, mapScale, PALETTE, ProbeTable } from "./KnowledgeMap";
import { TableView } from "./KnowledgeTables";
import { DocProgress } from "./KnowledgeView";
import { WorkerExtraRow } from "./OcrEngine";

const noop = () => {};
const map: VectorMap = {
  kbId: "kb1", method: "pca", key: "abc", model: "fake-embed-small", clusters: 2, explained: [0.41, 0.18], cached: true, ms: 0,
  documents: [
    { id: "d1", path: "Specs/fire.pdf", kind: "pdf", chunks: 2, vectors: 2 },
    { id: "d2", path: "A-101.dxf", kind: "dxf", chunks: 1, vectors: 1 },
    { id: "d3", path: "Model.ifc", kind: "ifc", chunks: 3, vectors: 0 },
  ],
  points: [
    { chunkId: 1, documentId: "d1", x: 0, y: 0, cluster: 0, page: 4, heading: "fire > 3 Walls", preview: "Fire walls EI 60" },
    { chunkId: 2, documentId: "d1", x: 1, y: 1, cluster: 0, page: 5, heading: "", preview: "Doors open outwards" },
    { chunkId: 3, documentId: "d2", x: 2, y: 0.5, cluster: 1, range: "layout A1, layer A-ANNO", heading: "A-101 > Layout A1", preview: "PLANT ROOM" },
  ],
  hints: { duplicates: [{ a: 1, b: 2, similarity: 0.991 }], outliers: [3], noVectors: [{ documentId: "d3", path: "Model.ifc", chunks: 3, vectors: 0 }] },
};
const probe: VectorProbe = {
  query: "fire wall", method: "pca", key: "abc", x: 0.2, y: 0.1,
  neighbours: [{ chunkId: 1, rank: 1, similarity: 0.912 }, { chunkId: 3, rank: 2, similarity: 0.4 }],
  hybrid: [{ chunkId: 1, rank: 1, score: 0.0328, match: "both", similarity: 0.912 }, { chunkId: 9, rank: 2, score: 0.0161, match: "keyword" }],
};

describe("vector map", () => {
  it("scales both axes alike, so distances keep their meaning, and flips y up", () => {
    const s = mapScale([{ x: 0, y: 0 }, { x: 10, y: 1 }]);
    expect(s.sx(10) - s.sx(0)).toBeCloseTo((s.sy(0) - s.sy(1)) * 10);
    expect(s.sy(1)).toBeLessThan(s.sy(0));
  });

  it("colours by document, type or cluster with a legend; red is never used", () => {
    const byDoc = colours(map, "document");
    expect(byDoc.legend).toEqual([{ label: "fire.pdf", color: PALETTE[0], n: 2 }, { label: "A-101.dxf", color: PALETTE[1], n: 1 }]);
    expect(colours(map, "type").legend.map((l) => l.label)).toEqual(["PDF", "DXF"]);
    expect(colours(map, "cluster").legend.map((l) => l.label)).toEqual(["Cluster 1", "Cluster 2"]);
    expect(PALETTE.join()).not.toContain("--t3-data-8");
  });

  it("draws points, outliers hollow, axis labels with the explained variance", () => {
    const html = renderToStaticMarkup(<MapPlot map={map} colorBy="document" />);
    expect(html.match(/data-chunk=/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Map of 3 chunks (PCA)"');
    expect(html).toContain("PC 1 (41%)");
    expect(html).toContain("PC 2 (18%)");
    expect(html).toMatch(/fill="none"[^>]*data-chunk="3"/);
    expect(html).toContain("outlier");
  });

  it("shows the hover card with the citation and passage", () => {
    const html = renderToStaticMarkup(<MapPlot map={map} colorBy="type" hover={3} />);
    expect(html).toContain('role="tooltip"');
    expect(html).toContain("[A-101.dxf, layout A1, layer A-ANNO]");
    expect(html).toContain("PLANT ROOM");
  });

  it("places the probe and marks its neighbours (n) and hybrid hits (h) with ranks", () => {
    const html = renderToStaticMarkup(<MapPlot map={map} colorBy="document" probe={probe} />);
    expect(html).toContain('aria-label="Query"');
    expect(html).toContain(">n1 h1<");
    expect(html).toContain(">n2<");
    expect(html.match(/class="vm-near"/g)).toHaveLength(2);
    expect(html.match(/class="vm-hit"/g)).toHaveLength(1); // chunk 9 is not on the map
    expect(html).toContain("nearest (n)");
  });

  it("lists ranks and scores in a table, and the quality hints", () => {
    const table = renderToStaticMarkup(<ProbeTable map={map} probe={probe} onSelect={noop} />);
    expect(table).toContain("[fire.pdf, p. 4]");
    expect(table).toContain("0.912");
    expect(table).toContain("0.0328");
    expect(table).toContain("keyword + meaning");
    expect(table).toContain("chunk 9 (not on the map)");
    const hints = renderToStaticMarkup(<MapHints map={map} onSelect={noop} />);
    expect(hints).toContain("cosine 0.991");
    expect(hints).toContain("[A-101.dxf, layout A1, layer A-ANNO]");
    expect(hints).toContain("Model.ifc");
    expect(hints).toContain("0/3");
  });
});

describe("formats in the knowledge view", () => {
  it("an extracted table with its page", () => {
    const html = renderToStaticMarkup(<TableView n={2} t={{ page: 3, index: 1, box: { x: 0, y: 0, w: 1, h: 1 }, rows: [["Mark", "Rating"], ["D-101", "EI 60"]] }} onOpen={noop} />);
    expect(html).toContain("Table 2");
    expect(html).toContain("page 3, 2 rows x 2 columns");
    expect(html).toContain("<th>Mark</th>");
    expect(html).toContain("<td>EI 60</td>");
    expect(html).toContain("Open page 3");
  });

  it("a progress bar while the worker reads a model", () => {
    const d = { id: "d", path: "Model.ifc", progress: { stage: "reading properties", done: 250, total: 1000 } } as KnowledgeDocument;
    const html = renderToStaticMarkup(<DocProgress d={d} />);
    expect(html).toContain('aria-valuenow="250"');
    expect(html).toContain("width:25%");
    expect(html).toContain("reading properties");
    expect(renderToStaticMarkup(<DocProgress d={{ ...d, progress: undefined } as unknown as KnowledgeDocument} />)).toBe("");
  });

  it("an optional worker part shows its size until installed", () => {
    const extra = { id: "formats" as const, label: "CAD/IFC formats and PDF tables", packages: ["ezdxf"], download: 59_917_855, diskMb: 267, installed: false };
    const off = renderToStaticMarkup(<WorkerExtraRow extra={extra} busy={false} onToggle={noop} />);
    expect(off).toContain("60 MB download, about 267 MB on disk");
    expect(off).toContain("DWG is not read");
    const on = renderToStaticMarkup(<WorkerExtraRow extra={{ ...extra, installed: true }} busy={false} onToggle={noop} />);
    expect(on).toContain("Installed");
    expect(on).toContain("checked");
  });
});
