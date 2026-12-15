import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalModels, type LocalModelManifest } from "./localEmbed.js";

const a = Buffer.from("hello model file");
const b = Buffer.from("tokenizer bytes");
const sha = (x: Buffer) => createHash("sha256").update(x).digest("hex");
const manifest = (badHash = false): LocalModelManifest => ({
  model: "m",
  repo: "o/m",
  revision: "r1",
  licence: "MIT",
  host: "example.test",
  onnx: "a.onnx",
  spm: "b.model",
  dims: 4,
  files: [
    { path: "onnx/a.onnx", sha256: badHash ? "0".repeat(64) : sha(a), size: a.length },
    { path: "onnx/b.model", sha256: sha(b), size: b.length },
  ],
});
const worker = { status: () => ({ state: "ready" as const }), request: async () => ({}) as never };
const fetchImpl = (async (url: string) => {
  const body = String(url).endsWith("a.onnx") ? a : b;
  return new Response(body, { status: 200 });
}) as unknown as typeof fetch;

let dir = "";
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "le-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("LocalModels install (shared downloader)", () => {
  it("downloads and verifies every file", async () => {
    const lm = new LocalModels({ dir, worker, manifest: manifest(), fetchImpl });
    await lm.install();
    const s = await lm.settled();
    expect(s.state).toBe("installed");
    expect(readFileSync(join(lm.folder, "a.onnx")).equals(a)).toBe(true);
  });

  it("keeps nothing when the hash does not match", async () => {
    const lm = new LocalModels({ dir, worker, manifest: manifest(true), fetchImpl });
    await lm.install();
    const s = await lm.settled();
    expect(s.state).toBe("not-installed");
    expect(s.error).toMatch(/SHA-256/);
    expect(existsSync(join(lm.folder, "a.onnx.part"))).toBe(false);
    expect(existsSync(join(lm.folder, "a.onnx"))).toBe(false);
  });
});
