/**
 * The Revit add-in's delete guard (t3lab_mcp-revit docs/delete-guard.md; Monday list question 6–7).
 *
 * A write that would also delete elements it did not name (a wall's doors, a level's views …) is rolled
 * back by the add-in and refused with error_code delete_needs_consent, with what would go:
 * deleted_total, by_category [{category, count}] and deleted [{id, uniqueId, category, name}]. Nothing
 * changed. The same call with allow_delete: true runs and may delete them.
 *
 * The Harness owns allow_delete like dry_run / preview_token: the agent is never offered it, an
 * allow_delete in the agent's arguments is dropped, and the tool sends it only when the runner says the
 * user pressed Allow on the delete card (CallContext.allowDelete). The card asks in every mode,
 * Auto-approve included.
 */
import { ALLOW_DELETE_ARG, DELETE_NEEDS_CONSENT, type DeleteConsentSummary } from "@t3lab/protocol";
import { resultText, type WireCallResult } from "./client.js";

export { ALLOW_DELETE_ARG, DELETE_NEEDS_CONSENT };

const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);

/** What a delete_needs_consent refusal lists, or undefined for any other result. */
export function deleteConsentOf(r: WireCallResult): DeleteConsentSummary | undefined {
  if (!r.isError) return undefined;
  let j: { error_code?: unknown; deleted_total?: unknown; by_category?: unknown; deleted?: unknown };
  try {
    j = JSON.parse(resultText(r)) as typeof j;
  } catch {
    return undefined;
  }
  if (j.error_code !== DELETE_NEEDS_CONSENT) return undefined;
  const byCategory = (Array.isArray(j.by_category) ? j.by_category : []).flatMap((c) => {
    if (!c || typeof c !== "object") return [];
    const o = c as { category?: unknown; count?: unknown };
    const n = count(o.count);
    if (!n) return [];
    return [{ category: typeof o.category === "string" && o.category.trim() ? o.category.trim() : "(no category)", count: n }];
  });
  const listed = Array.isArray(j.deleted) ? j.deleted.length : 0;
  const total = count(j.deleted_total) ?? (byCategory.reduce((a, c) => a + c.count, 0) || listed);
  return { total, byCategory };
}

/** "4 elements (2 Doors, 1 Windows, 1 (no category))". */
export function deleteSummaryText(s: DeleteConsentSummary): string {
  const head = `${s.total} ${s.total === 1 ? "element" : "elements"}`;
  return s.byCategory.length ? `${head} (${s.byCategory.map((c) => `${c.count} ${c.category}`).join(", ")})` : head;
}

/** The arguments without allow_delete (the agent may never send it). */
export function withoutAllowDelete(args: Record<string, unknown>): Record<string, unknown> {
  if (!(ALLOW_DELETE_ARG in args)) return args;
  const out = { ...args };
  delete out[ALLOW_DELETE_ARG];
  return out;
}
