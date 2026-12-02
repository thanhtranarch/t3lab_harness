import { mkdtempSync, symlinkSync, writeFileSync, existsSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilesServer, insideRootReal } from "../src/tools/files.js";

function junction(): { root: string; outside: string } | null {
  const root = mkdtempSync(join(tmpdir(), "t3-files-root-"));
  const outside = mkdtempSync(join(tmpdir(), "t3-files-out-"));
  writeFileSync(join(outside, "secret.txt"), "secret");
  try {
    symlinkSync(outside, join(root, "link"), "junction");
  } catch {
    return null;
  }
  return { root, outside };
}

describe("files tools and real paths", () => {
  it("refuses write and read through a junction that points outside the project", async () => {
    const j = junction();
    if (!j) return;
    const files = new FilesServer();
    const w = await files.call("write", { path: "link/new.txt", text: "x" }, { rootFolder: j.root } as never);
    expect(w.isError).toBe(true);
    expect(w.text).toMatch(/outside the project folder/);
    expect(existsSync(join(j.outside, "new.txt"))).toBe(false);
    const r = await files.call("read", { path: "link/secret.txt" }, { rootFolder: j.root } as never);
    expect(r.isError).toBe(true);
    const l = await files.call("list", { path: "link" }, { rootFolder: j.root } as never);
    expect(l.isError).toBe(true);
  });

  it("allows a new file in a folder that does not exist yet", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-files-ok-"));
    await expect(insideRootReal(root, "a/b/c.txt")).resolves.toContain("c.txt");
    await expect(insideRootReal(root, "../x.txt")).rejects.toThrow(/outside/);
  });

  it("reads the start of a 50 MB file without loading it", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-files-big-"));
    const f = join(root, "big.txt");
    writeFileSync(f, "hello big\n");
    truncateSync(f, 50 * 1024 * 1024);
    // a sparse file reads as zero bytes: write real text bytes through the first 8000 instead
    writeFileSync(f, Buffer.concat([Buffer.from("hello big\n".repeat(30000)), Buffer.alloc(0)]));
    truncateSync(f, 50 * 1024 * 1024);
    const files = new FilesServer();
    global.gc?.();
    const before = process.memoryUsage().rss;
    const r = await files.call("read", { path: "big.txt" }, { rootFolder: root } as never);
    const grown = process.memoryUsage().rss - before;
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^hello big/);
    expect(r.text).toMatch(/cut at 200000 characters/);
    expect(grown).toBeLessThan(20 * 1024 * 1024);
  });
});
