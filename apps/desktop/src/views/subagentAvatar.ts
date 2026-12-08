import type { ThreadPart } from "../core/thread";

/** Colours a subagent's avatar can take: the data colours without red (errors and clashes only). */
const AVATAR_COLOURS = [1, 2, 3, 4, 5, 6, 7].map((n) => `var(--t3-data-${n})`);
/**
 * Fixed colours for the makers seen most, so the agents of one row differ (a vendor and the
 * provider kind of a native agent on its API share one: "Google" and "gemini"). Others: a hash.
 */
const VENDOR_COLOUR: Record<string, number> = { anthropic: 5, openai: 4, google: 7, gemini: 7, vertex: 7, meta: 1, mistral: 3, "mistral ai": 3, ollama: 6, lmstudio: 6, github: 2 };

/** One letter and a colour for an agent: from who makes it (vendor or provider), else its name. Same input, same colour. */
export function subagentAvatar(p: Pick<ThreadPart, "label" | "vendor">): { letter: string; colour: string } {
  const key = (p.vendor ?? p.label).trim() || "?";
  const known = VENDOR_COLOUR[key.toLowerCase()];
  let h = 0;
  for (const ch of key.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return { letter: key.charAt(0).toUpperCase(), colour: known ? `var(--t3-data-${known})` : AVATAR_COLOURS[h % AVATAR_COLOURS.length]! };
}
