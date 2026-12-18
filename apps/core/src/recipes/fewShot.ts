/**
 * LM09: worked examples for a small local model, from the project's saved recipes (the files in
 * <project folder>/.t3lab/recipes). Only recipes whose first tool call is plain enough to show as a
 * call (recipeExample) give one. Never from the eval sets: they must stay unseen (LM11).
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { RECIPE_DIR, parseRecipe, recipeExample, type FewShotExample } from "@t3lab/protocol";

/** Recipe files read per call (the first in name order). */
const MAX_FILES = 20;

export async function recipeExamples(rootFolder: string | null | undefined): Promise<FewShotExample[]> {
  if (!rootFolder) return [];
  const dir = join(rootFolder, ...RECIPE_DIR.split("/"));
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort().slice(0, MAX_FILES);
  } catch {
    return [];
  }
  const out: FewShotExample[] = [];
  for (const name of names) {
    try {
      const r = parseRecipe(await readFile(join(dir, name), "utf8"));
      const ex = r.ok ? recipeExample(r.recipe) : undefined;
      if (ex) out.push(ex);
    } catch {
      // an unreadable file gives no example
    }
  }
  return out;
}
