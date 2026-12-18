/**
 * `pnpm eval:bim ... --skill <SKILL.md> --group <group> --optimizer-model <id>` (card LM27): the
 * optimizer model rewrites one skill's text and each text is measured on an eval group of
 * evals/bim. The table goes to the terminal; the winner, if any, is written next to the skill as
 * `<file>.proposed.md` for the user to review. The skill file itself is never changed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { ToolSpec } from "@t3lab/protocol";
import { runBimItem, type BimSet } from "../src/evals/bim.js";
import { optimizeSkill, skillResultLines } from "../src/improve/skillOptimizer.js";
import type { ProviderRegistry } from "../src/providers/registry.js";
import { parseSkill } from "../src/skills/skills.js";

interface SkillArgs {
  o: { skill?: string; group?: string; "optimizer-account"?: string; "optimizer-model"?: string; candidates?: string; "guard-set"?: boolean; timeout?: string };
  set: BimSet;
  providers: ProviderRegistry;
  accountId: string;
  model: string;
  specs: ToolSpec[];
}

export async function skillCommand(a: SkillArgs): Promise<number> {
  const { o } = a;
  if (!o.group || o.group.includes(",")) {
    console.error("Give one eval group with --group (the skill is measured on it).");
    return 2;
  }
  const optimizerModel = o["optimizer-model"];
  if (!optimizerModel) {
    console.error("Give --optimizer-model (and --optimizer-account when it is not the run's account).");
    return 2;
  }
  const optimizerAccount = o["optimizer-account"] ?? a.accountId;
  if (!a.providers.account(optimizerAccount)) {
    console.error(`No account ${optimizerAccount}.`);
    return 2;
  }
  const file = o.skill!;
  const parsed = parseSkill(readFileSync(file, "utf8"), basename(file).replace(/\.md$/i, "").toLowerCase(), "user", file);
  const skill = { name: parsed.name, text: parsed.body };
  const n = Math.min(8, Math.max(1, Number(o.candidates ?? 3) || 3));
  const timeoutMs = Number(o.timeout ?? 300) * 1000;
  const result = await optimizeSkill({
    skill,
    set: a.set,
    group: o.group,
    candidates: n,
    guardSet: !!o["guard-set"],
    log: (l) => console.log(l),
    run: async (set, group, items) => {
      const out = [];
      for (const item of items) out.push(await runBimItem(a.providers, a.accountId, a.model, set, group, item, a.specs, { timeoutMs }));
      return out;
    },
    ask: async (prompt) => {
      let text = "";
      for await (const ev of a.providers.chat(optimizerAccount, { model: optimizerModel, messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }] }, { priority: "background" })) {
        if (ev.type === "text_delta") text += ev.text;
        else if (ev.type === "error") throw new Error(`Optimizer model: ${ev.message}`);
      }
      return text;
    },
  });
  console.log(`\n${skillResultLines(result).join("\n")}`);
  if (result.best === undefined) {
    console.log("\nNo candidate beat the current text; nothing written.");
    return 0;
  }
  const out = file.replace(/(\.md)?$/i, ".proposed.md");
  writeFileSync(out, result.candidates[result.best]!.text + "\n");
  console.log(`\nThe best text is in ${out}. Review it, then paste it into the skill (Skills → edit) if you agree.`);
  return 0;
}
