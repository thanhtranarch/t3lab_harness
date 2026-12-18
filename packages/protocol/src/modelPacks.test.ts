import { describe, expect, it } from "vitest";
import { modelPackSize, validateModelPackManifest } from "./modelPacks.js";

const sha = "a".repeat(64);
const good = {
  version: 1,
  packs: [
    {
      id: "pack-a",
      title: "Pack A",
      runtime: "rt",
      license: { name: "L", url: "https://example.test/l" },
      minRamGb: 8,
      files: [{ path: "m/x.bin", url: "https://example.test/x.bin", sha256: sha, size: 10 }],
    },
  ],
};

describe("validateModelPackManifest", () => {
  it("accepts a valid manifest", () => {
    const r = validateModelPackManifest(good);
    expect(r.ok).toBe(true);
    if (r.ok) expect(modelPackSize(r.manifest.packs[0]!)).toBe(10);
  });
  it("rejects bad hash, traversal, duplicates and missing fields", () => {
    const bad = structuredClone(good) as any;
    bad.packs[0].files[0].sha256 = "xyz";
    bad.packs[0].files.push({ path: "../evil", url: "ftp://x", sha256: sha, size: 0 });
    bad.packs.push({ ...bad.packs[0] });
    delete bad.packs[0].license;
    const r = validateModelPackManifest(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const t = r.errors.join("\n");
      expect(t).toMatch(/sha256/);
      expect(t).toMatch(/\.\./);
      expect(t).toMatch(/url/);
      expect(t).toMatch(/size/);
      expect(t).toMatch(/used twice/);
      expect(t).toMatch(/license/);
    }
  });
  it("rejects non-objects and wrong version", () => {
    expect(validateModelPackManifest(null).ok).toBe(false);
    expect(validateModelPackManifest({ version: 2, packs: [] }).ok).toBe(false);
  });
});

describe("pack kind, stage and runtime settings (LM15, O18)", () => {
  it("accepts them and defaults to a chat pack fetched on click", async () => {
    const { packKind, packStage } = await import("./modelPacks.js");
    const m = structuredClone(good) as any;
    m.packs[0].kind = "rerank";
    m.packs[0].stage = "starter";
    m.packs[0].settings = { threads: 4, provider: "dml", contextTokens: 8192, reusePrefix: true };
    const r = validateModelPackManifest(m);
    expect(r.ok).toBe(true);
    if (r.ok) expect([packKind(r.manifest.packs[0]!), packStage(r.manifest.packs[0]!)]).toEqual(["rerank", "starter"]);
    expect([packKind({}), packStage({})]).toEqual(["chat", "optional"]);
  });
  it("rejects bad values", () => {
    const m = structuredClone(good) as any;
    m.packs[0].kind = "music";
    m.packs[0].stage = "now";
    m.packs[0].settings = { threads: 0, provider: "a b", contextTokens: 10, reusePrefix: "yes" };
    const r = validateModelPackManifest(m);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBe(6);
  });
});
