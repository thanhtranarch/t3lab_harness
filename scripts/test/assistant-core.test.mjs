// packages/assistant-core must stay pure (roadmap AB.2.2, BA27): it runs in the Core and in a PWA,
// so it imports nothing but its own files (tests may also import vitest) and uses no Node-only API.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = join(root, "packages", "assistant-core", "src");

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
}

const NODE_ONLY = [/\bprocess\./, /\bBuffer\b/, /\brequire\(/, /\b__dirname\b/, /\b__filename\b/, /\bsetImmediate\b/];

test("assistant-core imports only its own files and uses no Node-only API", () => {
  const problems = [];
  for (const f of files(src)) {
    const text = readFileSync(f, "utf8");
    const rel = relative(root, f).replace(/\\/g, "/");
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)[^"';]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1] ?? m[2];
      const ok = spec.startsWith("./") || spec.startsWith("../") || (f.endsWith(".test.ts") && spec === "vitest");
      if (!ok) problems.push(`${rel}: imports "${spec}"`);
    }
    for (const re of NODE_ONLY) if (re.test(text)) problems.push(`${rel}: uses ${re.source}`);
  }
  assert.deepEqual(problems, []);
});

test("assistant-core has no runtime dependencies", () => {
  const pkg = JSON.parse(readFileSync(join(root, "packages", "assistant-core", "package.json"), "utf8"));
  assert.deepEqual(pkg.dependencies ?? {}, {});
});
