/**
 * O06: one folder walker. The reference functions below are the walkers as they were before the change
 * (readdir + stat per entry, own depth and count limits); the callers must find the same files.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listProjectFiles } from "../src/clash/service.js";
import { openDatabase } from "../src/db/database.js";
import { Store } from "../src/bus/store.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { HASH_STREAM_ABOVE, sha256File, sha256Stream, walkDir } from "../src/util/walk.js";

const slash = (p: string) => p.split(sep).join("/");
const base = mkdtempSync(join(tmpdir(), "t3-walk-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

let links = true;
function link(target: string, path: string, type: "file" | "dir") {
  try {
    symlinkSync(target, path, type);
  } catch {
    links = false; // no symlink right on this machine
  }
}

function put(root: string, rel: string, body = "x") {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), body);
}

/** Hidden folders, node_modules, links of every kind, nesting 15 deep, several file types. */
function tree(name: string): string {
  const root = join(base, name);
  const outside = join(base, `${name}-outside`);
  mkdirSync(root, { recursive: true });
  put(outside, "secret.pdf");
  put(outside, "dir/inner.md");
  for (const f of ["a.pdf", "b.md", "c.ifc", "d.xml", "e.txt", "f.bin", ".hidden.pdf", "Z.PDF"]) put(root, f);
  for (const f of ["Specs/s1.pdf", "Specs/s2.md", "Specs/Sub/s3.pdf", "Specs/Sub/s4.ifc", ".git/g.pdf", ".hid/in/h.pdf", "node_modules/m/m.pdf", "Specs/node_modules/n.pdf", "Specs/.cache/c.md"]) put(root, f);
  put(root, "rollout-1.jsonl");
  put(root, "2026/05/01/rollout-2.jsonl");
  put(root, "2026/05/01/other.jsonl");
  // Nesting: a pdf at every level of 15.
  let d = "deep";
  for (let i = 1; i <= 15; i++) {
    put(root, `${d}/L${i}.pdf`);
    put(root, `${d}/L${i}.md`);
    d += `/n${i}`;
  }
  link(join(root, "a.pdf"), join(root, "link-file.pdf"), "file");
  link(join(root, "Specs"), join(root, "link-dir"), "dir");
  link(outside, join(root, "link-out"), "dir");
  link(join(outside, "secret.pdf"), join(root, "link-out.pdf"), "file");
  link(join(root, "missing"), join(root, "dangling.pdf"), "file");
  return root;
}

// ---- the walkers as they were -------------------------------------------------------------------------------

const MAX_LISTED = 2000;
const kindOf = (n: string) => (/\.(pdf|md|txt|xml|ifc|dxf|docx|xlsx)$/i.test(n) ? (/\.(md|txt|xml)$/i.test(n) ? "text" : n.split(".").pop()!.toLowerCase()) : undefined);
const isPdf = (n: string) => /\.pdf$/i.test(n);

async function oldKnowledgeFiles(root: string, max = MAX_LISTED) {
  const out: { path: string; kind: string; size?: number }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= max || depth > 10) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      const path = slash(relative(root, full));
      if (e.isDirectory()) {
        out.push({ path, kind: "folder" });
        await walk(full, depth + 1);
      } else if (e.isFile() && kindOf(e.name)) {
        const s = await stat(full).catch(() => undefined);
        out.push({ path, kind: kindOf(e.name)!, ...(s ? { size: s.size } : {}) });
      }
      if (out.length >= max) return;
    }
  };
  await walk(root, 0);
  return out;
}

async function oldReindex(root: string, sources: string[], excluded = new Set<string>(), max = 5000) {
  const found = new Map<string, string>();
  const walk = async (abs: string, depth: number): Promise<void> => {
    if (found.size >= max || depth > 12) return;
    const s = await stat(abs).catch(() => undefined);
    if (!s) return;
    const rel = slash(relative(root, abs)) || ".";
    if (excluded.has(rel)) return;
    if (s.isFile()) {
      const k = kindOf(rel);
      if (k) found.set(rel, k);
      return;
    }
    if (!s.isDirectory()) return;
    for (const e of await readdir(abs, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      await walk(join(abs, e.name), depth + 1);
    }
  };
  for (const src of sources) await walk(join(root, src), 0);
  return found;
}

async function oldDrawings(rootFolder: string, max = 500) {
  const root = resolve(rootFolder);
  const out: { path: string; size: number; modified: string }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= max || depth > 12) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && isPdf(e.name)) {
        const s = await stat(full).catch(() => undefined);
        if (s) out.push({ path: slash(relative(root, full)), size: s.size, modified: s.mtime.toISOString() });
      }
      if (out.length >= max) return;
    }
  };
  await walk(root, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

async function oldClash(rootFolder: string, exts: readonly string[], max = 500) {
  const root = resolve(rootFolder);
  const out: { path: string; size: number; modified: string }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= max || depth > 12) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && exts.some((x) => e.name.toLowerCase().endsWith(x))) {
        const s = await stat(full).catch(() => undefined);
        if (s) out.push({ path: relative(root, full).split(sep).join("/"), size: s.size, modified: s.mtime.toISOString() });
      }
      if (out.length >= max) return;
    }
  };
  await walk(root, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** projects/discover.ts codexFiles, with the folder listing and stat it used. */
async function oldCodex(root: string) {
  const out: { path: string; mtimeMs: number }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && e.name.startsWith("rollout-") && e.name.endsWith(".jsonl")) {
        const s = await stat(p).catch(() => undefined);
        if (s) out.push({ path: p, mtimeMs: s.mtimeMs });
      }
    }
  };
  await walk(root, 0);
  return out;
}

async function newCodex(root: string) {
  const out: { path: string; mtimeMs: number }[] = [];
  await walkDir(
    root,
    async (e) => {
      if (e.kind === "file" && e.name.startsWith("rollout-") && e.name.endsWith(".jsonl")) {
        const t = await e.stat();
        if (t) out.push({ path: e.path, mtimeMs: t.mtimeMs });
      }
    },
    { maxDepth: 4, ignore: () => false },
  );
  return out;
}

const byPath = <T extends { path: string }>(a: T[]) => [...a].sort((x, y) => x.path.localeCompare(y.path));

// ---- tests ----------------------------------------------------------------------------------------------------

describe("walkDir finds what the old walkers found", () => {
  const root = tree("t1");

  it("sanity: the tree has what the test needs", async () => {
    const all = await oldKnowledgeFiles(root);
    const paths = all.map((f) => f.path);
    expect(paths).toContain("Specs/Sub/s3.pdf");
    expect(paths).not.toContain(".git/g.pdf");
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
    expect(paths.some((p) => p.startsWith("deep/n1/n2/n3/n4/n5/n6/n7/n8/n9/n10/n11"))).toBe(false); // limit 10 holds
  });

  it("knowledge.files: same list in the same order, links skipped", async () => {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const p = store.createProject("W", "", root);
    const kb = new KnowledgeService(db, store, new DrawingIndex());
    const now = await kb.files(p.id);
    expect(now).toEqual(await oldKnowledgeFiles(resolve(root)));
    expect(now.some((f) => f.path.startsWith("link-"))).toBe(false);
  });

  it("knowledge reindex: same files, links followed, depth 12 on files, excluded folders pruned", async () => {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const p = store.createProject("W", "", root);
    const kb = new KnowledgeService(db, store, new DrawingIndex());
    for (const [sources, excluded] of [[["."], []], [["Specs", "a.pdf", "deep"], ["Specs/Sub"]], [["link-dir", "link-file.pdf"], []]] as [string[], string[]][]) {
      const k = kb.create(p.id, `K${sources.join("+")}`);
      const row = db.prepare("SELECT * FROM kb WHERE id = ?").get(k.id) as { id: string };
      db.prepare("UPDATE kb SET sources_json = ?, excluded_json = ? WHERE id = ?").run(JSON.stringify(sources), JSON.stringify(excluded), row.id);
      await kb.reindex(k.id);
      const got = (db.prepare("SELECT path, kind FROM kb_document WHERE kb_id = ?").all(k.id) as { path: string; kind: string }[]).map((d) => `${d.path}:${d.kind}`).sort();
      const want = [...(await oldReindex(resolve(root), sources, new Set(excluded))).entries()].map(([path, kind]) => `${path}:${kind}`).sort();
      expect(got).toEqual(want);
      if (links || !sources[0]!.startsWith("link-")) expect(got.length).toBeGreaterThan(0); // the link sources are empty without symlink rights
      await kb.idle();
    }
    if (links) {
      const found = await oldReindex(resolve(root), ["."]);
      expect([...found.keys()]).toContain("link-file.pdf"); // links are followed here, as before
      expect([...found.keys()]).toContain("link-dir/s1.pdf");
    }
    // 13 levels: the file in a folder of depth 12 is not found, the one above it is.
    const deep = [...(await oldReindex(resolve(root), ["deep"])).keys()];
    expect(deep).toContain("deep/n1/n2/n3/n4/n5/n6/n7/n8/n9/n10/n11/L12.pdf");
    expect(deep).not.toContain("deep/n1/n2/n3/n4/n5/n6/n7/n8/n9/n10/n11/n12/L13.pdf");
  });

  it("a link that loops back is followed to depth 12 and stops, as before", async () => {
    const small = join(base, "loop");
    put(small, "d/x.md");
    link(join(small, "d"), join(small, "d", "again"), "dir");
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const p = store.createProject("L", "", small);
    const kb = new KnowledgeService(db, store, new DrawingIndex());
    const k = kb.create(p.id, "Loop");
    db.prepare("UPDATE kb SET sources_json = ? WHERE id = ?").run(JSON.stringify(["d"]), k.id);
    await kb.reindex(k.id);
    const got = (db.prepare("SELECT path FROM kb_document WHERE kb_id = ?").all(k.id) as { path: string }[]).map((d) => d.path).sort();
    expect(got).toEqual([...(await oldReindex(small, ["d"])).keys()].sort());
    if (links) expect(got).toHaveLength(12); // x.md at depth 1 up to 12; a file at depth 13 is not read
    await kb.idle();
  });

  it("drawings.list and clash listProjectFiles: same files, size and date", async () => {
    expect(await new DrawingIndex().list(root)).toEqual(await oldDrawings(root));
    for (const exts of [[".pdf"], [".ifc", ".xml"], [".md"]]) expect(await listProjectFiles(root, exts)).toEqual(await oldClash(root, exts));
    expect((await listProjectFiles(root, [".pdf"])).map((f) => f.path)).not.toContain("link-file.pdf");
  });

  it("the file count limit stops at the same file", async () => {
    expect(await listProjectFiles(root, [".pdf", ".md"], 7)).toHaveLength(7);
    expect(await listProjectFiles(root, [".pdf"], 0)).toEqual([]);
    const limited = await listProjectFiles(root, [".pdf", ".md"], 7);
    const old = await oldClash(root, [".pdf", ".md"], 7);
    expect(limited).toEqual(old);
  });

  it("codex session walk (depth 4, no hidden rule)", async () => {
    expect(byPath(await newCodex(root))).toEqual(byPath(await oldCodex(root)));
    expect((await newCodex(root)).length).toBeGreaterThanOrEqual(2);
  });

  it("an aborted signal stops the walk; a missing folder is empty", async () => {
    const c = new AbortController();
    c.abort();
    expect(await new DrawingIndex().list(root, c.signal)).toEqual([]);
    expect(await new DrawingIndex().list(join(base, "nope"))).toEqual([]);
  });

  it("stat is made only when asked", async () => {
    let seen = 0;
    await walkDir(root, (e) => { seen++; return e.kind === "dir" && e.name === "deep" ? "skip" : undefined; });
    expect(seen).toBeGreaterThan(15);
    const names: string[] = [];
    await walkDir(root, (e) => { names.push(e.name); return e.name === "Specs" ? "skip" : undefined; });
    expect(names).toContain("Specs");
    expect(names).not.toContain("s1.pdf");
    const stopAt: string[] = [];
    await walkDir(root, (e) => { stopAt.push(e.name); if (stopAt.length === 3) return "stop"; });
    expect(stopAt).toHaveLength(3);
  });
});

describe("sha256File", () => {
  const sizes = [0, 1, 4096, 1024 * 1024, 1024 * 1024 + 1, HASH_STREAM_ABOVE, HASH_STREAM_ABOVE + 1, HASH_STREAM_ABOVE + 3 * 1024 * 1024 + 7];
  it.each(sizes)("equals the whole-file hash at %i bytes", async (n) => {
    const file = join(base, `h-${n}.bin`);
    const buf = Buffer.alloc(n);
    for (let i = 0; i < n; i += 7) buf[i] = (i * 31 + 5) & 255;
    writeFileSync(file, buf);
    const whole = createHash("sha256").update(await readFile(file)).digest("hex");
    expect(await sha256File(file)).toBe(whole);
    expect(await sha256Stream(file)).toBe(whole);
  });

  it("fails like a read on a missing file", async () => {
    await expect(sha256File(join(base, "missing.bin"))).rejects.toThrow(/ENOENT/);
  });
});
