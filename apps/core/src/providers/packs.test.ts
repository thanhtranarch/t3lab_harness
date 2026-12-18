import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelPack } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InsufficientDiskError, PackBusyError, PackManager } from "./packs.js";

const data = Buffer.alloc(100_000);
for (let i = 0; i < data.length; i++) data[i] = (i * 31 + 7) & 255;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

let server: Server;
let base = "";
let dir = "";
let cutAfter: number | undefined; // close the connection after this many body bytes (first request only)
let served: string[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "packs-"));
  cutAfter = undefined;
  served = [];
  server = createServer((req, res) => {
    const m = /bytes=(\d+)-(\d+)?/.exec(String(req.headers.range ?? ""));
    const start = m ? Number(m[1]) : 0;
    const end = m ? Math.min(Number(m[2] ?? data.length - 1), data.length - 1) : data.length - 1;
    served.push(`${start}-${end}`);
    const body = data.subarray(start, end + 1);
    res.writeHead(m ? 206 : 200, { "Content-Length": body.length });
    if (cutAfter !== undefined) {
      const n = cutAfter;
      cutAfter = undefined;
      res.write(body.subarray(0, n));
      setTimeout(() => res.destroy(), 20);
      return;
    }
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const pack = (over: Partial<ModelPack["files"][0]> = {}): ModelPack => ({
  id: "p1",
  title: "P",
  runtime: "rt",
  license: { name: "L" },
  minRamGb: 1,
  files: [{ path: "a/model.bin", url: `${base}/f`, sha256: sha(data), size: data.length, ...over }],
});

describe("PackManager", () => {
  it("downloads in chunks and verifies", async () => {
    const m = new PackManager({ dir, chunkSize: 30_000, freeBytes: () => 1e12 });
    const p = pack();
    await m.install(p);
    await m.settled();
    expect(m.status(p).state).toBe("installed");
    expect(readFileSync(join(dir, "p1", "a/model.bin")).equals(data)).toBe(true);
    expect(served.length).toBe(4);
    expect(existsSync(join(dir, "p1", "t3lab-runtime.json"))).toBe(false);
  });

  it("writes the pack's runtime settings next to the model (O18)", async () => {
    const m = new PackManager({ dir, freeBytes: () => 1e12 });
    const p: ModelPack = { ...pack(), settings: { threads: 6, contextTokens: 8192 } };
    await m.install(p);
    await m.settled();
    expect(JSON.parse(readFileSync(join(dir, "p1", "t3lab-runtime.json"), "utf8"))).toEqual({ threads: 6, contextTokens: 8192 });
  });

  it("resumes a broken download from where it stopped", async () => {
    const m = new PackManager({ dir, chunkSize: 60_000, freeBytes: () => 1e12 });
    const p = pack();
    cutAfter = 20_000;
    await m.install(p);
    await m.settled();
    expect(m.status(p).state).toBe("partial");
    expect(m.status(p).error).toBeTruthy();
    served = [];
    await m.install(p);
    await m.settled();
    expect(m.status(p).state).toBe("installed");
    expect(served[0]!.startsWith("20000-")).toBe(true);
    expect(readFileSync(join(dir, "p1", "a/model.bin")).equals(data)).toBe(true);
  });

  it("rejects a bad hash and removes the partial file", async () => {
    const m = new PackManager({ dir, chunkSize: 50_000, freeBytes: () => 1e12 });
    const p = pack({ sha256: "0".repeat(64) });
    await m.install(p);
    await m.settled();
    const s = m.status(p);
    expect(s.state).toBe("not-installed");
    expect(s.error).toMatch(/SHA-256/);
    expect(existsSync(join(dir, "p1", "a/model.bin.part"))).toBe(false);
    expect(existsSync(join(dir, "p1", "a/model.bin"))).toBe(false);
  });

  it("removes a pack", async () => {
    const m = new PackManager({ dir, freeBytes: () => 1e12 });
    const p = pack();
    await m.install(p);
    await m.settled();
    expect(m.status(p).state).toBe("installed");
    expect(m.remove(p).state).toBe("not-installed");
    expect(existsSync(join(dir, "p1"))).toBe(false);
  });

  it("refuses when the disk is too small", async () => {
    const m = new PackManager({ dir, freeBytes: () => 1000 });
    await expect(m.install(pack())).rejects.toBeInstanceOf(InsufficientDiskError);
    expect(served.length).toBe(0);
  });

  it("pauses on a metered network and resumes when allowed", async () => {
    const m = new PackManager({ dir, isMetered: () => true, freeBytes: () => 1e12 });
    const p = pack();
    await m.install(p);
    await m.settled();
    expect(m.status(p).state).toBe("paused");
    expect(served.length).toBe(0);
    await m.install(p, { allowMetered: true });
    await m.settled();
    expect(m.status(p).state).toBe("installed");
  });

  it("runs one pack at a time", async () => {
    const m = new PackManager({ dir, freeBytes: () => 1e12 });
    await m.install(pack());
    await expect(m.install({ ...pack(), id: "p2" })).rejects.toBeInstanceOf(PackBusyError);
    await m.settled();
  });

  it("limits bandwidth", async () => {
    const m = new PackManager({ dir, maxBytesPerSec: 400_000, chunkSize: 50_000, freeBytes: () => 1e12 });
    const t = Date.now();
    await m.install(pack());
    await m.settled();
    expect(Date.now() - t).toBeGreaterThan(180);
    expect(m.status(pack()).state).toBe("installed");
  });
});
