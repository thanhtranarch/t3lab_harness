/** `pnpm eval:assistant`: scores the project assistant's rules on evals/bim/assistant.json and writes the block in RESULTS.md (card BA26). */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assistantResultsBlock, loadAssistantEval, scoreAssistant, withAssistantBlock } from "../src/evals/assistantEval.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "evals", "bim");
const set = loadAssistantEval(join(dir, "assistant.json"));
const s = scoreAssistant(set);
const block = assistantResultsBlock(set, s);
console.log(block);
if (s.misses.length) console.log(`\nMisses:\n${s.misses.join("\n")}`);
const file = join(dir, "RESULTS.md");
writeFileSync(file, withAssistantBlock(readFileSync(file, "utf8"), block));
console.log(`\nWritten to ${file}`);
