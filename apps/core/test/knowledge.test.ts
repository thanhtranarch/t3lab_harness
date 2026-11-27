import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CHUNKING, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import type { PageText } from "../src/drawings/sheets.js";
import { chunkPdf, chunkTable, chunkText, chunkUnits, documentTitle, foldAligned, ftsQuery, headingLevel, matchRanges, snippet, textUnits } from "../src/knowledge/chunk.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { KnowledgeServer } from "../src/tools/knowledge.js";
import { makePdf } from "./fixtures/makePdf.js";

const VN_SPEC = `# Chỉ dẫn kỹ thuật phòng cháy

## 1 Quy định chung

Công trình phải tuân thủ QCVN 06:2022/BXD về an toàn cháy cho nhà và công trình.

## 2 Tường ngăn cháy

Tường ngăn cháy giữa các khoang cháy phải có giới hạn chịu lửa không nhỏ hơn EI 60.
Đường ống thoát nước đi xuyên tường phải được chèn kín bằng vật liệu chống cháy.

## 3 Cửa

Cửa đi trên lối thoát nạn phải mở theo chiều thoát nạn.
`;

/** A spec page in PDF coordinates (y up). Helvetica WinAnsi: only Latin-1 letters. */
function specPdf(): Buffer {
  return makePdf(
    [
      {
        width: 595,
        height: 842,
        texts: [
          { x: 60, y: 780, size: 18, text: "3 Fire safety" },
          { x: 60, y: 740, size: 10, text: "Fire walls between fire compartments shall have a rating of EI 60." },
          { x: 60, y: 726, size: 10, text: "Doors in fire walls shall be self-closing." },
          { x: 60, y: 690, size: 14, text: "3.2 Wall types" },
          { x: 60, y: 660, size: 10, text: "Wall type W3 is a 200 mm concrete wall, phòng cháy class A." },
        ],
      },
      {
        width: 595,
        height: 842,
        texts: [
          { x: 60, y: 780, size: 18, text: "4 Acoustics" },
          { x: 60, y: 740, size: 10, text: "Partitions between offices shall reach Rw 45 dB." },
          { x: 60, y: 300, size: 10, text: "Ducts crossing a fire wall need a fire damper." },
        ],
      },
    ],
    { outline: [{ title: "3 Fire safety", page: 0 }, { title: "4 Acoustics", page: 1 }] },
  );
}

function project(files: Record<string, string | Buffer>) {
  const root = mkdtempSync(join(tmpdir(), "t3-kb-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

function setup(files: Record<string, string | Buffer>) {
  const root = project(files);
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const p = store.createProject("Tower", "", root);
  const kb = new KnowledgeService(db, store, new DrawingIndex());
  return { root, db, store, project: p, kb };
}

describe("migration", () => {
  it("creates the knowledge tables and the FTS5 index", () => {
    const db = openDatabase(":memory:");
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'kb%'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["kb", "kb_document", "kb_chunk", "kb_chunk_fts"]));
    expect((db.prepare("SELECT version FROM schema_version").get() as { version: number }).version).toBeGreaterThanOrEqual(4);
    // The tokenizer ignores tone marks; đ is folded by the Core before indexing.
    db.prepare("INSERT INTO kb_chunk_fts (rowid, title, heading, body) VALUES (1, '', '', 'phòng cháy')").run();
    expect(db.prepare("SELECT rowid FROM kb_chunk_fts WHERE kb_chunk_fts MATCH 'phong'").all()).toHaveLength(1);
  });
});

describe("chunking", () => {
  it("finds headings by numbering, section words and size", () => {
    expect(headingLevel("3.2 Wall types")).toBe(2);
    expect(headingLevel("Điều 5. Phạm vi")).toBe(3);
    expect(headingLevel("Chương II QUY ĐỊNH CHUNG")).toBe(1);
    expect(headingLevel("1 m of wall is enough.")).toBe(0);
    expect(headingLevel("2 x 600 mm ducts")).toBe(0);
    expect(headingLevel("Acoustics", { size: 18, bodySize: 10 })).toBe(1);
  });

  it("splits Markdown by section and keeps the heading path and line numbers", () => {
    const chunks = chunkText(VN_SPEC, "spec.md", DEFAULT_CHUNKING);
    expect(chunks.map((c) => c.heading)).toEqual([
      "Chỉ dẫn kỹ thuật phòng cháy > 1 Quy định chung",
      "Chỉ dẫn kỹ thuật phòng cháy > 2 Tường ngăn cháy",
      "Chỉ dẫn kỹ thuật phòng cháy > 3 Cửa",
    ]);
    expect(chunks[1]!.line).toBe(7);
    expect(chunks[1]!.text).toContain("EI 60");
    expect(documentTitle("specs/spec.md", VN_SPEC)).toBe("Chỉ dẫn kỹ thuật phòng cháy");
    expect(documentTitle("specs/BEP v2.txt")).toBe("BEP v2");
  });

  it("cuts long sections near the size limit, with overlap, and never mid-heading", () => {
    const para = (n: number) => `Sentence ${n} about concrete cover and reinforcement spacing in slabs.`;
    const text = ["1 Concrete", ...Array.from({ length: 200 }, (_, i) => para(i))].join("\n");
    const s = { maxTokens: 200, targetTokens: 150, overlap: 0.15 };
    const chunks = chunkText(text, "a.txt", s);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.tokens).toBeLessThanOrEqual(200);
      expect(c.heading).toBe("1 Concrete");
    }
    // The next chunk starts with the last lines of the one before.
    const lastLine = chunks[0]!.text.split("\n").at(-1)!;
    expect(chunks[1]!.text.startsWith(lastLine)).toBe(true);
  });

  it("cuts one very long line at sentence ends", () => {
    const long = Array.from({ length: 100 }, (_, i) => `Clause ${i} applies.`).join(" ");
    const chunks = chunkUnits(textUnits(long, "plain"), { maxTokens: 50, targetTokens: 40, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.text.length <= 200 && c.text.endsWith("."))).toBe(true);
  });

  it("chunks tables by rows and repeats the header", () => {
    const csv = ["Type,Rating,Thickness", ...Array.from({ length: 50 }, (_, i) => `W${i},EI ${i % 2 ? 60 : 90},${100 + i} mm`)].join("\n");
    const chunks = chunkTable(csv, { maxTokens: 60, targetTokens: 50, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.text.startsWith("Type,Rating,Thickness\n"))).toBe(true);
    expect(chunks[1]!.line).toBeGreaterThan(2);
  });

  it("keeps PDF chunks on one page, with page, heading and line boxes", () => {
    const line = (str: string, y: number, h = 10): PageText["items"][number] => ({ str, x: 60, y, w: str.length * 5, h });
    const pages: PageText[] = [
      { width: 595, height: 842, items: [line("3 Fire safety", 50, 18), line("Fire walls shall be EI 60.", 90), line("Doors shall close.", 104)] },
      { width: 595, height: 842, items: [line("More text on fire walls.", 60)] },
    ];
    const chunks = chunkPdf(pages, [], DEFAULT_CHUNKING);
    expect(chunks.map((c) => [c.page, c.heading])).toEqual([[1, "3 Fire safety"], [2, "3 Fire safety"]]);
    expect(chunks[0]!.lines).toHaveLength(3);
    expect(chunks[0]!.box).toEqual({ x: 60, y: 50, w: 130, h: 64 });
  });

  it("matches words without diacritics and builds a snippet with marks", () => {
    expect(foldAligned("Đường ống")).toBe("duong ong");
    expect(ftsQuery('tường "EI 60" đường')).toBe(`"ei 60" "tuong"* "duong"*`);
    expect(ftsQuery("a wall", "or")).toBe(`"a" OR "wall"*`);
    expect(ftsQuery("  ;: ")).toBeUndefined();
    const text = "Tường ngăn cháy phải có giới hạn chịu lửa EI 60. Đường ống đi xuyên tường.";
    const ranges = matchRanges(text, "tuong duong");
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual(["Tường", "Đường", "tường"]);
    const s = snippet(text, ranges, 40);
    expect(s.marks.length).toBeGreaterThan(0);
    for (const [a, b] of s.marks) expect(foldAligned(s.snippet.slice(a, b))).toMatch(/^(tuong|duong)$/);
  });
});

describe("knowledge service", () => {
  it("ingests PDFs and text files from folders, in the background, and searches them", async () => {
    const { kb, project: p } = setup({ "Specs/fire.pdf": specPdf(), "Specs/vn-spec.md": VN_SPEC, "Specs/notes.txt": "Wall type W3 notes.", "Specs/model.rvt": "x", "other.txt": "not added" });
    const base = kb.create(p.id, "Specs");
    const queued = await kb.addSources(base.id, ["Specs"]);
    expect(queued.documents.map((d) => [d.path, d.kind])).toEqual([["Specs/fire.pdf", "pdf"], ["Specs/notes.txt", "text"], ["Specs/vn-spec.md", "text"]]);
    expect(queued.documents.every((d) => d.status === "queued" || d.status === "parsing")).toBe(true);
    await kb.idle();
    const done = kb.get(base.id);
    expect(done.documents.map((d) => d.status)).toEqual(["indexed", "indexed", "indexed"]);
    const pdf = done.documents.find((d) => d.kind === "pdf")!;
    expect(pdf.pages).toBe(2);
    expect(pdf.chunks).toBeGreaterThanOrEqual(3);

    const hits = kb.search(p.id, "fire wall");
    expect(hits[0]!.path).toBe("Specs/fire.pdf");
    expect(hits[0]!.page).toBe(1);
    expect(hits[0]!.heading).toBe("3 Fire safety");
    expect(hits[0]!.ref).toMatchObject({ path: "Specs/fire.pdf", page: 1, label: "fire.pdf, p. 1" });
    expect(hits[0]!.ref!.box).toBeDefined();
    // The duct line on page 2 is boxed, not the whole page.
    const duct = kb.search(p.id, "damper")[0]!;
    expect(duct.page).toBe(2);
    expect(duct.box!.y).toBeGreaterThan(500);
    expect(duct.heading).toBe("4 Acoustics");

    expect(kb.search(p.id, "W3").map((h) => h.path).sort()).toEqual(["Specs/fire.pdf", "Specs/notes.txt"]);
    expect(kb.search(p.id, "W3").find((h) => h.path === "Specs/notes.txt")!.ref).toBeUndefined();
    expect(kb.search(p.id, "QCVN 06:2022")[0]).toMatchObject({ path: "Specs/vn-spec.md", line: 5 });
    expect(kb.search(p.id, "added")).toEqual([]);
  });

  it("ignores Vietnamese diacritics and đ in documents and queries", async () => {
    const { kb, project: p } = setup({ "spec.md": VN_SPEC, "fire.pdf": specPdf() });
    const base = kb.create(p.id, "VN");
    await kb.addSources(base.id, ["spec.md", "fire.pdf"]);
    await kb.idle();
    for (const q of ["duong ong", "Đường ống", "ĐƯỜNG ỐNG", "duờng ông"]) {
      const h = kb.search(p.id, q);
      expect(h[0]?.heading, q).toBe("Chỉ dẫn kỹ thuật phòng cháy > 2 Tường ngăn cháy");
      expect(h[0]!.snippet.slice(h[0]!.marks[0]![0], h[0]!.marks[0]![1])).toBe("Đường");
    }
    // "phong chay" finds the Markdown spec and the PDF line written with diacritics.
    const pc = kb.search(p.id, "phong chay");
    expect(new Set(pc.map((h) => h.path))).toEqual(new Set(["spec.md", "fire.pdf"]));
    // A match in the text counts more than one only in the section path ("3 Cửa" has neither word in its text).
    expect([pc[0]!.path, pc[0]!.line]).toEqual(["spec.md", 1]);
    expect(pc.findIndex((h) => h.path === "fire.pdf")).toBeLessThan(pc.findIndex((h) => h.line === 12));
    expect(kb.search(p.id, "tuong ngan chay")[0]!.heading).toContain("Tường ngăn cháy");
  });

  it("ranks the chunk with more and denser matches first, and falls back to any word", async () => {
    const { kb, project: p } = setup({
      "a.md": "# A\n\n## 1 Dampers\n\nFire damper. Fire damper test. Each fire damper is listed.\n",
      "b.md": `# B\n\n## 1 General\n\n${"Ventilation ducts run above the ceiling in every office area. ".repeat(20)}One fire damper.\n`,
    });
    const base = kb.create(p.id, "R");
    await kb.addSources(base.id, ["."]);
    await kb.idle();
    expect(kb.search(p.id, "fire damper").map((h) => h.path)).toEqual(["a.md", "b.md"]);
    // No chunk holds both words: any word is enough.
    expect(kb.search(p.id, "damper zebra").length).toBe(2);
    expect(kb.search(p.id, "damper", { limit: 1 })).toHaveLength(1);
    expect(kb.search(p.id, "damper", { path: "b.md" }).map((h) => h.path)).toEqual(["b.md"]);
  });

  it("skips unchanged files by hash, re-reads changed ones, and removes gone ones", async () => {
    const { kb, project: p, root, db } = setup({ "docs/a.txt": "Alpha concrete C30.", "docs/b.txt": "Bravo steel S355." });
    const base = kb.create(p.id, "Docs");
    await kb.addSources(base.id, ["docs"]);
    await kb.idle();
    const first = kb.get(base.id).documents;
    const at = (path: string) => kb.get(base.id).documents.find((d) => d.path === path);

    // Touch a.txt without changing it, change b.txt, add c.txt.
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(root, "docs/a.txt"), later, later);
    writeFileSync(join(root, "docs/b.txt"), "Bravo steel S460 now.");
    writeFileSync(join(root, "docs/c.txt"), "Charlie timber GL24h.");
    await kb.reindex(base.id);
    await kb.idle();
    expect(at("docs/a.txt")!.indexedAt).toBe(first.find((d) => d.path === "docs/a.txt")!.indexedAt);
    expect(kb.search(p.id, "S460")[0]!.path).toBe("docs/b.txt");
    expect(kb.search(p.id, "S355")).toEqual([]);
    expect(kb.search(p.id, "GL24h")[0]!.path).toBe("docs/c.txt");

    // A forced re-index reads every file again.
    await kb.reindex(base.id, true);
    await kb.idle();
    expect(at("docs/a.txt")!.indexedAt).not.toBeNull();

    const { rmSync } = await import("node:fs");
    rmSync(join(root, "docs/c.txt"));
    await kb.reindex(base.id);
    await kb.idle();
    expect(at("docs/c.txt")).toBeUndefined();
    expect(kb.search(p.id, "GL24h")).toEqual([]);

    // Removing a document leaves it out of later runs; its chunks leave the index.
    const docA = at("docs/a.txt")!;
    kb.removeDocument(base.id, docA.id);
    await kb.reindex(base.id);
    await kb.idle();
    expect(at("docs/a.txt")).toBeUndefined();
    expect(kb.search(p.id, "Alpha")).toEqual([]);

    kb.delete(base.id);
    expect(kb.list(p.id)).toEqual([]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM kb_chunk_fts").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM kb_chunk").get() as { n: number }).n).toBe(0);
  });

  it("reports errors per document and refuses paths outside the project folder", async () => {
    const { kb, project: p, root } = setup({ "bad.pdf": "not a pdf", "bin.txt": Buffer.from([1, 0, 2, 3]), "ok.md": "# Ok\n\nFine." });
    const base = kb.create(p.id, "E");
    await expect(kb.addSources(base.id, ["../x"])).rejects.toThrow(/outside/);
    await expect(kb.addSources(base.id, ["missing.txt"])).rejects.toThrow(/Not found/);
    writeFileSync(join(root, "model.rvt"), "x");
    await expect(kb.addSources(base.id, ["model.rvt"])).rejects.toThrow(/not a PDF, Word, Excel, DXF, IFC or text file/);
    await kb.addSources(base.id, ["bad.pdf", "bin.txt", "ok.md"]);
    await kb.idle();
    const docs = kb.get(base.id).documents;
    expect(docs.find((d) => d.path === "bad.pdf")).toMatchObject({ status: "error" });
    expect(docs.find((d) => d.path === "bin.txt")).toMatchObject({ status: "error", error: expect.stringMatching(/binary/) });
    expect(docs.find((d) => d.path === "ok.md")).toMatchObject({ status: "indexed", chunks: 1 });
  });

  it("lists the files a knowledge base can read", async () => {
    const { kb, project: p } = setup({ "Specs/a.pdf": specPdf(), "Specs/b.md": "x", "Specs/c.dwg": "x", ".git/x.txt": "x" });
    expect(await kb.files(p.id)).toEqual([
      { path: "Specs", kind: "folder" },
      { path: "Specs/a.pdf", kind: "pdf", size: expect.any(Number) },
      { path: "Specs/b.md", kind: "text", size: 1 },
    ]);
  });
});

describe("knowledge.search tool", () => {
  it("returns passages with citations and sheet refs for PDF hits", async () => {
    const { kb, store, project: p, root } = setup({ "Specs/fire.pdf": specPdf(), "spec.md": VN_SPEC });
    const tool = new KnowledgeServer(kb, store);
    const conv = store.createConversation("c", p.id);
    const ctx = { conversationId: conv.id, rootFolder: root };
    expect((await tool.call("search", { query: "fire" }, ctx)).text).toMatch(/no knowledge base/);

    const base = kb.create(p.id, "Specs");
    await kb.addSources(base.id, ["Specs", "spec.md"]);
    await kb.idle();
    expect(tool.listTools()[0]).toMatchObject({ name: "search", risk: "read" });
    const out = await tool.call("search", { query: "fire wall EI 60" }, ctx);
    expect(out.isError).toBe(false);
    expect(out.text).toContain("[1] fire.pdf, p. 1, 3 Fire safety (Specs/fire.pdf)");
    // The glossary's synonym "fire wall" → "tường ngăn cháy" also finds the Vietnamese spec.
    expect(out.knowledge?.queries).toEqual(["fire wall EI 60", "tường ngăn cháy EI 60"]);
    expect(out.knowledge?.citations.map((c) => [c.n, c.path])).toEqual([[1, "Specs/fire.pdf"], [2, "spec.md"]]);
    expect(out.text).toContain("Fire walls between fire compartments");
    expect(out.refs![0]).toMatchObject({ path: "Specs/fire.pdf", page: 1, label: "fire.pdf, p. 1" });

    const vn = await tool.call("search", { query: "tuong ngan chay", max: 1 }, ctx);
    expect(vn.text).toMatch(/\[\d\] spec\.md, line 7/);
    expect(vn.refs).toBeUndefined();

    expect((await tool.call("search", { query: "zebra" }, ctx)).text).toMatch(/No passages found/);
    expect((await tool.call("search", {}, ctx)).isError).toBe(true);
    const lone = store.createConversation("no project", null);
    expect((await tool.call("search", { query: "fire" }, { conversationId: lone.id, rootFolder: null })).isError).toBe(true);
  });
});

describe("knowledge RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("creates, fills, searches and removes a knowledge base over the API; the CLI token cannot change it", async () => {
    const root = project({ "Specs/fire.pdf": specPdf(), "Specs/vn.md": VN_SPEC });
    const { ProviderRegistry } = await import("../src/providers/registry.js");
    const { ToolHost } = await import("../src/tools/host.js");
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: new ToolHost() });
    const rpc = async (token: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${core!.port}/ws?token=${token}`);
      await new Promise((r) => ws.once("open", r));
      let id = 0;
      const call = <T>(method: string, params: unknown = {}) =>
        new Promise<T>((resolve, reject) => {
          const my = ++id;
          const on = (d: WebSocket.RawData) => {
            const m = JSON.parse(String(d)) as ServerMessage;
            if (!("id" in m) || m.id !== my) return;
            ws.off("message", on);
            "error" in m ? reject(new Error(m.error.message)) : resolve(m.result as T);
          };
          ws.on("message", on);
          ws.send(JSON.stringify({ id: my, method, params }));
        });
      return { ws, call };
    };
    const ui = await rpc("ui");
    const [proj] = await ui.call<{ id: string }[]>("project.list");
    await expect(ui.call("knowledge.files", { projectId: proj!.id })).rejects.toThrow(/no folder/);
    await ui.call("project.update", { id: proj!.id, rootFolder: root });
    expect((await ui.call<{ path: string }[]>("knowledge.files", { projectId: proj!.id })).map((f) => f.path)).toEqual(["Specs", "Specs/fire.pdf", "Specs/vn.md"]);
    const base = await ui.call<{ id: string }>("knowledge.create", { projectId: proj!.id, name: "Specs" });
    await ui.call("knowledge.addSources", { kbId: base.id, paths: ["Specs"] });
    let list: { documents: { status: string; id: string }[] }[] = [];
    for (let i = 0; i < 100; i++) {
      list = await ui.call("knowledge.list", { projectId: proj!.id });
      if (list[0]!.documents.every((d) => d.status === "indexed")) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(list[0]!.documents.map((d) => d.status)).toEqual(["indexed", "indexed"]);
    const hits = await ui.call<{ path: string; ref?: unknown }[]>("knowledge.search", { projectId: proj!.id, query: "duong ong" });
    expect(hits[0]!.path).toBe("Specs/vn.md");
    expect((await ui.call<{ ref?: { page: number } }[]>("knowledge.search", { projectId: proj!.id, query: "damper" }))[0]!.ref!.page).toBe(2);
    await expect(ui.call("knowledge.addSources", { kbId: base.id, paths: ["../etc"] })).rejects.toThrow(/outside/);
    await expect(ui.call("knowledge.reindex", { kbId: "nope" })).rejects.toThrow(/not found/);

    const cli = await rpc("cli");
    for (const m of ["knowledge.create", "knowledge.addSources", "knowledge.delete", "knowledge.search", "knowledge.retrieve", "knowledge.setSettings", "knowledge.addUrl", "knowledge.refreshUrl", "knowledge.installLocalModel", "knowledge.localModel", "knowledge.network"]) await expect(cli.call(m, { projectId: proj!.id, kbId: base.id, name: "x", paths: ["."], query: "x" })).rejects.toThrow(/CLI token cannot/);

    const after = await ui.call<{ documents: unknown[] }>("knowledge.removeDocument", { kbId: base.id, documentId: list[0]!.documents[0]!.id });
    expect(after.documents).toHaveLength(1);
    expect(await ui.call("knowledge.delete", { kbId: base.id })).toEqual({ ok: true });
    expect(await ui.call("knowledge.list", { projectId: proj!.id })).toEqual([]);
    ui.ws.close();
    cli.ws.close();
  });
});
