import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_MODEL_ADVICE, validateModelAdviceFile, type AdviceHardware } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { adviceFilePath, adviseModel, loadModelAdvice } from "./modelAdvice.js";

const GB = 1024 ** 3;
const hw = (total: number, free: number, gpus: AdviceHardware["gpus"] = []): AdviceHardware => ({ totalRamBytes: total * GB, freeRamBytes: free * GB, gpus });
const arc = { name: "Intel(R) Arc(TM) Graphics", dedicatedVramBytes: 128 * 1024 * 1024, integrated: true };

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe("shipped advice file", () => {
  it("is valid and its tiers end with a catch-all", () => {
    expect(validateModelAdviceFile(DEFAULT_MODEL_ADVICE).ok).toBe(true);
    expect(DEFAULT_MODEL_ADVICE.tiers.at(-1)!.match).toEqual({});
  });
  it("rejects a broken file with every problem", () => {
    const r = validateModelAdviceFile({ version: 2, updated: "x", overheadGb: -1, tiers: [{ id: "a", title: "t", match: {}, models: [{ tag: "" }] }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(4);
  });
});

describe("adviseModel", () => {
  it("32 GB + Intel Arc iGPU with 128 MB VRAM: tier by RAM, the iGPU is not graphics memory", () => {
    const r = adviseModel(hw(31.6, 24, [arc]));
    expect(r.vramGb).toBe(0);
    expect(r.tierId).toBe("ram-32");
    expect(r.advised?.pool).toBe("ram");
    expect(r.advised?.sizeGb).toBeGreaterThan(10);
    expect(r.alternatives.length).toBeGreaterThan(0);
  });
  it("same PC with Revit open (10 GB free): steps down to a smaller model", () => {
    const big = adviseModel(hw(31.6, 24, [arc])).advised!;
    const r = adviseModel(hw(31.6, 10, [arc]));
    expect(r.advised!.sizeGb).toBeLessThan(big.sizeGb);
    expect(r.tooBig.some((t) => t.model.tag === big.tag)).toBe(true);
    expect(r.cloudAdvised).toBe(false);
  });
  it("16 GB, no GPU", () => {
    const r = adviseModel(hw(16, 9));
    expect(r.tierId).toBe("ram-16");
    expect(r.advised!.sizeGb).toBeLessThan(5);
    const roomy = adviseModel(hw(16, 12));
    expect(roomy.advised!.sizeGb).toBeGreaterThan(r.advised!.sizeGb);
  });
  it("64 GB + 12 GB VRAM: the large-RAM tier with the big MoE model", () => {
    const r = adviseModel(hw(64, 48, [{ name: "NVIDIA RTX", dedicatedVramBytes: 12 * GB, integrated: false }]));
    expect(r.vramGb).toBe(12);
    expect(r.tierId).toBe("ram-large");
    expect(r.advised!.params).toMatch(/MoE/);
  });
  it("32 GB + 8 GB VRAM: a model that fits the graphics memory", () => {
    const r = adviseModel(hw(32, 20, [{ name: "NVIDIA RTX", dedicatedVramBytes: 8 * GB, integrated: false }]));
    expect(r.tierId).toBe("gpu-small");
    expect(r.advised!.pool).toBe("vram");
  });
  it("a discrete card reported as integrated=false with 128 MB does not count", () => {
    expect(adviseModel(hw(32, 20, [{ name: "x", dedicatedVramBytes: 128 * 1024 * 1024, integrated: false }])).vramGb).toBe(0);
  });
  it("4 GB RAM: cloud advised", () => {
    const r = adviseModel(hw(4, 1.2));
    expect(r.tierId).toBe("ram-low");
    expect(r.advised).toBeNull();
    expect(r.cloudAdvised).toBe(true);
  });
  it("uses the file it is given, with no tag in code", () => {
    const file = { ...DEFAULT_MODEL_ADVICE, tiers: [{ id: "only", title: "t", match: {}, models: [{ tag: "x:1", name: "X", params: "1B", quant: "Q4", sizeGb: 1, pool: "ram" as const, contextTokens: 2048, license: "MIT", toolCalling: "native" as const }] }] };
    expect(adviseModel(hw(8, 8), file).advised?.tag).toBe("x:1");
  });
});

describe("loadModelAdvice", () => {
  const tmp = () => { const d = mkdtempSync(join(tmpdir(), "advice-")); dirs.push(d); return d; };
  it("falls back to the shipped file", () => {
    expect(loadModelAdvice(tmp()).fromDataDir).toBe(false);
    expect(loadModelAdvice().file).toBe(DEFAULT_MODEL_ADVICE);
  });
  it("a valid file in the data folder replaces it", () => {
    const d = tmp();
    mkdirSync(dirname(adviceFilePath(d)), { recursive: true });
    writeFileSync(adviceFilePath(d), JSON.stringify({ ...DEFAULT_MODEL_ADVICE, updated: "2027-01-01" }));
    const r = loadModelAdvice(d);
    expect(r.fromDataDir).toBe(true);
    expect(r.file.updated).toBe("2027-01-01");
  });
  it("an invalid file is skipped and reported", () => {
    const d = tmp();
    mkdirSync(dirname(adviceFilePath(d)), { recursive: true });
    writeFileSync(adviceFilePath(d), "{ nope");
    const r = loadModelAdvice(d);
    expect(r.fromDataDir).toBe(false);
    expect(r.problems.length).toBe(1);
  });
});
