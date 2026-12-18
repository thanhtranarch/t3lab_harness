/**
 * Writes apps/core/src/evals/holdout.json from evals/bim (LM11): the fingerprints of the eval set that
 * the training export leaves out. Run after the set changes: pnpm --filter @t3lab/core holdout
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { loadBimSet } from "../src/evals/bim.js";
import { buildHoldout } from "../src/evals/holdout.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const h = buildHoldout(loadBimSet(join(root, "evals", "bim")));
const out = fileURLToPath(new URL("../src/evals/holdout.json", import.meta.url));
writeFileSync(out, `${JSON.stringify(h)}\n`);
console.log(`Wrote ${h.hashes.length} fingerprints of ${h.set.name} v${h.set.version} to ${out}`);
