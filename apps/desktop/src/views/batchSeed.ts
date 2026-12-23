import type { BatchRule, BatchRun } from "@t3lab/protocol";

/** What "Run again" reads from an earlier batch to fill the new-batch form (BatchView). */

type Value = Extract<BatchRule, { kind: "setParameter" }>["value"];

export type RuleDraft =
  | { kind: "setParameter"; category: string; parameter: string; value: string; /** The earlier value with its type, used while the text is unchanged. */ raw?: Value; whereParameter: string; whereEquals: string }
  | { kind: "rename"; what: "sheets" | "views"; field: "number" | "name"; find: string; replace: string };

const asText = (v: Value) => (v === null ? "" : String(v));

export function ruleDraft(r?: BatchRule): RuleDraft {
  if (!r) return { kind: "setParameter", category: "", parameter: "", value: "", whereParameter: "", whereEquals: "" };
  if (r.kind === "rename") return { ...r };
  return { kind: "setParameter", category: r.category, parameter: r.parameter, value: asText(r.value), raw: r.value, whereParameter: r.where?.parameter ?? "", whereEquals: r.where?.equals ?? "" };
}

export function toRule(d: RuleDraft): BatchRule {
  if (d.kind === "rename") return { kind: "rename", what: d.what, field: d.what === "views" ? "name" : d.field, find: d.find, replace: d.replace };
  const value = d.raw !== undefined && asText(d.raw) === d.value ? d.raw : d.value;
  return { kind: "setParameter", category: d.category.trim(), parameter: d.parameter.trim(), value, ...(d.whereParameter.trim() ? { where: { parameter: d.whereParameter.trim(), equals: d.whereEquals } } : {}) };
}

/** Windows paths: either slash, any case. */
const norm = (p: string) => p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
export const samePath = (a: string, b: string) => norm(a) === norm(b);

export function dirOf(path: string): string {
  const dir = path.replace(/[\\/][^\\/]*$/, "");
  return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
}

export interface Seed {
  /** Undefined when the batch named files from several folders and no folder. */
  folder?: string;
  recursive: boolean;
}

export function seedOf(b: BatchRun): Seed {
  const first = b.files[0] ? dirOf(b.files[0].path) : undefined;
  const folder = b.folder ?? (first && b.files.every((f) => samePath(dirOf(f.path), first)) ? first : undefined);
  return { ...(folder ? { folder } : {}), recursive: !!folder && b.files.some((f) => !samePath(dirOf(f.path), folder)) };
}
