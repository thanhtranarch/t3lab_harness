/**
 * The hold-out (roadmap/q-local-model.md LM11): no item of the offline BIM eval set (evals/bim) may be in
 * the training data, or a fine-tuned model could score well by memory. The set lives in the repo, not in
 * the installed app, so the app carries only fingerprints of it (holdout.json): hashes of every run of
 * HOLDOUT_WORDS words of each item's prompt, data and reference answer, and of each whole short text.
 * An example that shares one of them is left out of the export. `pnpm --filter @t3lab/core holdout`
 * writes the file again after the set changes; a test checks that it is up to date.
 */
import { createHash } from "node:crypto";
import holdoutFile from "./holdout.json" with { type: "json" };
import type { BimSet } from "./bim.js";

/** Words per fingerprint: long enough that ordinary phrases do not match, short enough to catch a copied question. */
export const HOLDOUT_WORDS = 8;

export interface HoldoutFile {
  set: { name: string; version: number };
  words: number;
  hashes: string[];
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

const words = (text: string): string[] => text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The fingerprints of a text: each run of HOLDOUT_WORDS words, and the whole text when it is shorter. */
export function fingerprints(text: string): string[] {
  const w = words(text);
  if (!w.length) return [];
  if (w.length <= HOLDOUT_WORDS) return [hash(w.join(" "))];
  const out: string[] = [];
  for (let i = 0; i + HOLDOUT_WORDS <= w.length; i++) out.push(hash(w.slice(i, i + HOLDOUT_WORDS).join(" ")));
  return out;
}

/** The texts of an item a trainer must not see: prompt, data and the reference answer or call. */
function itemTexts(i: BimSet["groups"][number]["items"][number]): string[] {
  const ref = typeof i.reference === "string" ? i.reference : JSON.stringify(i.reference.toolCall.args);
  return [i.prompt, i.context ?? "", ref].filter((t) => t.trim());
}

export function buildHoldout(set: BimSet): HoldoutFile {
  const all = new Set<string>();
  for (const g of set.groups) for (const it of g.items) for (const t of itemTexts(it)) for (const f of fingerprints(t)) all.add(f);
  return { set: { name: set.name, version: set.version }, words: HOLDOUT_WORDS, hashes: [...all].sort() };
}

/** The fingerprints shipped with the app. */
export const HOLDOUT: HoldoutFile = holdoutFile as HoldoutFile;
let shipped: Set<string> | undefined;

/** True when any of the texts shares a fingerprint with the eval set (the shipped one by default). */
export function inHoldout(texts: string[], hashes: ReadonlySet<string> = (shipped ??= new Set(HOLDOUT.hashes))): boolean {
  return texts.some((t) => fingerprints(t).some((f) => hashes.has(f)));
}
