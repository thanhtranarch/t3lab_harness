/**
 * `pnpm eval:assistant`: scores the project assistant's rules on evals/bim/assistant.json and writes the block in RESULTS.md (card BA26).
 *
 * `pnpm eval:assistant -- --helper-url http://localhost:11434 --helper-model <name>` also scores the helper (BA16) on what the
 * rules leave unsorted, with a local server that speaks the OpenAI chat API (Ollama, llama.cpp, LM Studio). It only prints.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assistantResultsBlock, loadAssistantEval, scoreAssistant, scoreHelperSort, withAssistantBlock } from "../src/evals/assistantEval.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "evals", "bim");
const set = loadAssistantEval(join(dir, "assistant.json"));
const s = scoreAssistant(set);
const block = assistantResultsBlock(set, s);
console.log(block);
if (s.misses.length) console.log(`\nMisses:\n${s.misses.join("\n")}`);
const file = join(dir, "RESULTS.md");
writeFileSync(file, withAssistantBlock(readFileSync(file, "utf8"), block));
console.log(`\nWritten to ${file}`);

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const url = arg("--helper-url");
const model = arg("--helper-model");
if (url && model) {
  const base = url.replace(/\/+$/, "").replace(/\/v1$/, "");
  const h = await scoreHelperSort(set, async (system, user) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, temperature: 0, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return j.choices?.[0]?.message?.content ?? "";
  });
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  console.log(`\nHelper ${model}: unsorted ${pct(h.rulesUnsortedShare)} rules only → ${pct(h.helperUnsortedShare)} with the helper (${h.rulesUnsorted} → ${h.helperUnsorted} of ${h.expected}); helper precision ${pct(h.helperPrecision)}.`);
  if (h.misses.length) console.log(`Helper misses:\n${h.misses.join("\n")}`);
}
