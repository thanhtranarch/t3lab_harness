import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makePdf } from "../src/drawings/makePdf.js";
import { writeXlsx } from "../src/reports/xlsx.js";

const script = fileURLToPath(new URL("../bench/cold-start.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "t3-coldstart-test-"));
// A stand-in Core: says it is ready, then waits for its stdin to close.
const fake = join(dir, "fake.mjs");
writeFileSync(fake, 'console.log("T3_CORE_READY {}"); process.stdin.resume(); process.stdin.on("end", () => process.exit(0));\n');
const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("bench/cold-start.mjs", () => {
  it("keeps the one JSON line that bench/perf.ts reads", () => {
    const out = JSON.parse(run(fake, "warm", "2"));
    expect(out).toMatchObject({ data: "warm", runs: 2 });
    expect(out.readyMsMedian).toBeGreaterThan(0);
  });

  it("--o11 prints one table with the starts and the real files, without their names", () => {
    writeFileSync(join(dir, "secret-schedule.xlsx"), writeXlsx([{ name: "Doors", header: ["Mark"], rows: [["D-1"], ["D-2"]] }]));
    writeFileSync(join(dir, "secret-set.pdf"), makePdf([{ width: 600, height: 400, draw: "", texts: [{ x: 10, y: 10, size: 8, text: "A-100" }] }]));
    writeFileSync(join(dir, "secret-clash.csv"), "Clash Name,Status\nClash1,New\n");
    const out = run("--o11", "--entry", fake, "--idle-min", "0", "--excel", join(dir, "secret-schedule.xlsx"), "--drawings", join(dir, "secret-set.pdf"), "--clash", join(dir, "secret-clash.csv"));
    const [head, , row] = out.split("\n");
    expect(out.split("\n")).toHaveLength(3);
    expect(row!.split("|")).toHaveLength(head!.split("|").length);
    expect(row).toMatch(/read [\d.]+ s, chunk [\d.]+ s \(3 rows/);
    expect(row).toMatch(/open [\d.]+ s, again [\d.]+ s \(1 sheets/);
    expect(row).toMatch(/parse [\d.]+ s \(1 clashes/);
    expect(row).toMatch(/\| \d+ ms \| \d+ ms \|/);
    expect(out).not.toContain("secret");
  }, 60_000);
});
