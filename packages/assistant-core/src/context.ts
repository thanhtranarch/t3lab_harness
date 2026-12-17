/**
 * Context finder (roadmap/ab-bim-assistant.md AB.2.7, card BA39). Pure: the caller gathers the
 * candidates (folder files, RFIs, mail and Teams threads, model changes, saved links) and this ranks
 * them for a task. Read-only, links only, no file copies.
 *
 * Order: same zone and discipline first, then exact ids (RFI-031, sheet M-12-101, grid C–D), then
 * shared words, then newest. Every item says why it was picked.
 */
import type { Card } from "./cards.js";
import { hintsFromPath, hintsFromText } from "./hints.js";
import { fold } from "./text.js";
import { isInDiscipline, isWithinZone, type ZoneIndex } from "./zones.js";

export type ContextKind = "folder" | "file" | "rfi" | "thread" | "model" | "link";

export interface ContextCandidate {
  kind: ContextKind;
  /** A path, a URL or a signal id: what opens it. */
  ref: string;
  title: string;
  /** Extra words to match (a mail excerpt, an RFI subject). */
  text?: string;
  zone?: string;
  discipline?: string;
  /** ISO time of the item (newest first among equals). */
  time?: string;
}

export interface ContextItem extends ContextCandidate {
  score: number;
  why: string[];
}

const STOP = new Set(["the", "and", "for", "with", "at", "of", "to", "in", "on", "a", "an", "by", "check", "please", "va", "cua", "cho", "tai", "o", "kiem", "tra", "lai", "giup", "nhe", "rfi", "ncr", "grid", "truc", "sheet", "pdf", "dwg", "rvt"]);

/** Ids in a text: RFI-031, NCR-12, sheet numbers like M-12-101, grids "grid C–D" / "trục C–D". Upper case, dash form. */
export function idsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(RFI|NCR|SI|TQ|CR|VO|SUB)[- ]?0*(\d{1,4})\b/gi)) out.add(`${m[1]!.toUpperCase()}-${m[2]!.padStart(3, "0")}`);
  for (const m of text.matchAll(/\b([A-Z]{1,3}-\d{2,3}-\d{2,4})\b/g)) out.add(m[1]!);
  for (const m of text.matchAll(/\b(?:grid|trục|truc)\s+([A-Z]{1,2})\s*[–-]\s*([A-Z]{1,2})\b/giu)) out.add(`GRID ${m[1]!.toUpperCase()}–${m[2]!.toUpperCase()}`);
  return [...out];
}

/** The words of a text worth matching (folded, 3 letters or more, no small words). */
export function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of fold(text).split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    // "pods" and "pod", "drains" and "drain": one word.
    out.add(w.length >= 4 && w.endsWith("s") && !/(?:ss|is|us)$/.test(w) ? w.slice(0, -1) : w);
  }
  return out;
}

/** Zone and discipline of a candidate, from its own fields or from its path / title. */
function placeOf(c: ContextCandidate, zones?: ZoneIndex): { zone?: string; discipline?: string } {
  if (c.zone || c.discipline) return { ...(c.zone ? { zone: c.zone } : {}), ...(c.discipline ? { discipline: c.discipline } : {}) };
  const h = c.kind === "folder" || c.kind === "file" ? hintsFromPath(c.ref, zones ? { zones } : {}) : hintsFromText(`${c.title} ${c.text ?? ""}`, zones ? { zones } : {});
  return { ...(h.zones[0] ? { zone: h.zones[0].value } : {}), ...(h.disciplines[0] ? { discipline: h.disciplines[0].value } : {}) };
}

const sameZone = (a: string, b: string, zones?: ZoneIndex) => a === b || (!!zones && (isWithinZone(zones, a, b) || isWithinZone(zones, b, a)));
const sameDiscipline = (a: string, b: string) => isInDiscipline(a, b) || isInDiscipline(b, a);

/** Ranks the candidates for a card. `pinned` refs come first; `removed` refs are left out. */
export function findContext(card: Card, candidates: readonly ContextCandidate[], o: { zones?: ZoneIndex; limit?: number; pinned?: readonly string[]; removed?: readonly string[] } = {}): ContextItem[] {
  const text = `${card.title} ${card.summary.map((s) => s.text).join(" ")} ${card.timeline.map((l) => l.text).join(" ")}`;
  const ids = new Set(idsIn(text));
  const words = wordsOf(text);
  const zone = card.zone?.value;
  const disc = card.discipline?.value;
  const removed = new Set(o.removed ?? []);
  const pinned = new Set(o.pinned ?? []);
  const out: ContextItem[] = [];
  for (const c of candidates) {
    if (removed.has(c.ref)) continue;
    const place = placeOf(c, o.zones);
    const why: string[] = [];
    let score = 0;
    if (pinned.has(c.ref)) {
      score += 1000;
      why.push("pinned");
    }
    const z = !!zone && !!place.zone && sameZone(zone, place.zone, o.zones);
    const d = !!disc && !!place.discipline && sameDiscipline(disc, place.discipline);
    if (z && d) {
      score += 100;
      why.push("same zone and discipline");
    } else if (z) {
      score += 60;
      why.push("same zone");
    } else if (d && !place.zone) {
      score += 20;
      why.push("same discipline");
    }
    const theirIds = idsIn(`${c.title} ${c.ref} ${c.text ?? ""}`).filter((x) => ids.has(x));
    if (theirIds.length) {
      score += 80 * theirIds.length;
      why.push(`mentions ${theirIds.join(", ")}`);
    }
    const theirWords = wordsOf(`${c.title} ${c.text ?? ""} ${c.kind === "folder" || c.kind === "file" ? c.ref : ""}`);
    const shared = [...words].filter((w) => theirWords.has(w));
    if (shared.length) {
      score += Math.min(30, 6 * shared.length);
      why.push(`words: ${shared.slice(0, 3).join(", ")}`);
    }
    if (score <= 0) continue;
    out.push({ ...c, ...place, score, why });
  }
  return out
    .sort((a, b) => b.score - a.score || (b.time ?? "").localeCompare(a.time ?? "") || a.ref.localeCompare(b.ref))
    .slice(0, o.limit ?? 10);
}
