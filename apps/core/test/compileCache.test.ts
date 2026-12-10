import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileCacheDir, enableCompileCache } from "../src/compileCache.js";

describe("V8 compile cache folder", () => {
  it("lives under the data folder, so a portable copy keeps it next to the exe and clearing the data removes it", () => {
    expect(compileCacheDir(join("/x", "data"))).toBe(join("/x", "data", "cache", "v8"));
    expect(compileCacheDir(join("/exe", "data"))).toBe(join("/exe", "data", "cache", "v8"));
  });

  it("is off without a data folder or with T3_NO_COMPILE_CACHE=1", () => {
    expect(enableCompileCache(undefined, {})).toBeUndefined();
    expect(enableCompileCache("/nowhere", { T3_NO_COMPILE_CACHE: "1" })).toBeUndefined();
  });

  it("is written by a Node process that enables it, and deleted with the data folder", () => {
    const data = mkdtempSync(join(tmpdir(), "t3cc-"));
    try {
      // A file:// URL: on Windows, import() refuses a drive path such as D:\...
      const mod = new URL("../src/compileCache.ts", import.meta.url).href;
      const code = `import(${JSON.stringify(mod)}).then(m => { const d = m.enableCompileCache(${JSON.stringify(data)}, {}); process.stdout.write(String(d)); })`;
      const r = spawnSync(process.execPath, ["--import", "tsx", "-e", code], { encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)) });
      expect(r.stdout).toBe(compileCacheDir(data));
      expect(existsSync(compileCacheDir(data))).toBe(true);
      expect(readdirSync(compileCacheDir(data)).length).toBeGreaterThan(0); // one folder per Node version and architecture
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
    expect(existsSync(compileCacheDir(data))).toBe(false);
  });
});
