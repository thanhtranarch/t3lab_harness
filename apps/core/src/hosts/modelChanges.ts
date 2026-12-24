/**
 * What a write in the design app changed (t3lab_mcp hosts/revit/docs/review-before-apply.md, "After every write";
 * Monday list question 8–9).
 *
 * An add-in whose health lists `write_verify` answers every direct write with
 * model_changes: {effects {created, modified, deleted}, deleted_other, changes, changes_total, verify}.
 * verify is what it read back after the commit: verified, partial (with the values that did not land)
 * or not_checked. The Harness turns it into ModelChangesSummary for the chat's "Model changes" card,
 * and into a short text after the tool's answer, so the agent sees the counts and says a write is
 * done only when the read-back matched.
 *
 * read_back is the add-in's read tool for the values of elements by uniqueId: Apply uses it when the
 * apply timed out, to find which rows of a change set landed.
 */
import type { HostVerify, ModelChangesSummary } from "@t3lab/protocol";
import { resultText, type WireCallResult } from "./client.js";
import { parseVerify } from "./preview.js";

/** The health capability of an add-in that answers model_changes and verify, and has read_back. */
export const WRITE_VERIFY = "write_verify";
/** The add-in's read tool for current values by uniqueId (or element id). */
export const READ_BACK_TOOL = "read_back";
/** Mismatches the agent's text lists; the card lists them all (the add-in sends at most 200). */
const TEXT_MISMATCHES = 10;

const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

/** The model_changes block of a successful write, or undefined when the answer has none. */
export function modelChangesOf(r: WireCallResult): ModelChangesSummary | undefined {
  if (r.isError) return undefined;
  let j: unknown;
  try {
    j = JSON.parse(resultText(r));
  } catch {
    return undefined;
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return undefined;
  const m = (j as Record<string, unknown>).model_changes;
  if (!m || typeof m !== "object" || Array.isArray(m)) return undefined;
  const o = m as Record<string, unknown>;
  const e = o.effects && typeof o.effects === "object" && !Array.isArray(o.effects) ? (o.effects as Record<string, unknown>) : {};
  const changes = Array.isArray(o.changes) ? o.changes.length : 0;
  return {
    created: count(e.created),
    modified: count(e.modified),
    deleted: count(e.deleted),
    deletedOther: count(o.deleted_other),
    changesTotal: count(o.changes_total) || changes,
    verify: parseVerify(o.verify),
  };
}

/** A read-back value as the agent and the card show it: "nothing" for null, text as is, anything else as JSON. */
export function shownValue(v: unknown): string {
  if (v === null || v === undefined) return "nothing";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

/** How many values did not land (the list may be cut; checked − matched counts them all). */
export function mismatchCount(v: HostVerify): number {
  return Math.max(v.mismatched.length, v.checked - v.matched);
}

/**
 * The text after a write's answer: the counts, then what the agent may say. It is added after the
 * answer is cut to size, so the agent always sees it.
 */
export function modelChangesText(s: ModelChangesSummary, app: string): string {
  const counts = [`${s.created} created`, `${s.modified} modified`, `${s.deleted} deleted`];
  const lines = [`Model changes in ${app}: ${counts.join(", ")}.`];
  if (s.deletedOther > 0) lines.push(`${app} also deleted ${s.deletedOther} element${s.deletedOther === 1 ? "" : "s"} the call did not name (joins, hosted elements or helpers). Tell the user.`);
  const v = s.verify;
  if (v.outcome === "verified") {
    lines.push(`Read back after the write: ${v.checked === 1 ? "the 1 value matches" : `all ${v.checked} values match`}. You can tell the user it is done.`);
  } else if (v.outcome === "partial") {
    const bad = mismatchCount(v);
    lines.push(`Read back after the write: ${bad} of ${v.checked} values did not land:`);
    for (const m of v.mismatched.slice(0, TEXT_MISMATCHES)) lines.push(`- element ${m.id}, ${m.field}: expected ${shownValue(m.expected)}, found ${shownValue(m.actual)}`);
    if (v.mismatched.length > TEXT_MISMATCHES) lines.push(`- and ${v.mismatched.length - TEXT_MISMATCHES} more`);
    lines.push(`Do not say it is done. Tell the user exactly which values did not land, and check the model in ${app} before you try again.`);
  } else {
    lines.push(`${app} did not read this write back (not_checked). Do not call it verified: say what you changed and ask the user to check it in ${app}.`);
  }
  return lines.join("\n");
}
