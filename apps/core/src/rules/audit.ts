/**
 * Rule runs for the audit log (card BK13): the results of one run, grouped per rule pack, as
 * `rules.run` event payloads (protocol packs.ts RulesRunPayload). The audit builder turns them into
 * `rules_run` rows that carry the pack and its version, so an old report can be explained.
 */
import { RULES_SCHEMA_HASH, type CheckResult, type PackLayer, type RulesRunPayload } from "@t3lab/protocol";

export interface RulesRunAuditOptions {
  trigger: RulesRunPayload["trigger"];
  target?: string;
  /** Where a rule pack came from, by id. */
  origin?: (pack: string) => { knowledgePack?: string; layer?: PackLayer | "data" } | undefined;
  /** Rules whose limits or severity a project override changed, by pack id. */
  overridden?: (pack: string) => number;
  /** Issues filed from the run (BK09). */
  issues?: RulesRunPayload["issues"];
}

/** One payload per rule pack and version in the results; results that are not rule results are ignored. */
export function rulesRunPayloads(results: readonly CheckResult[], o: RulesRunAuditOptions): RulesRunPayload[] {
  const by = new Map<string, RulesRunPayload>();
  for (const r of results) {
    if (!r.rule) continue;
    const k = `${r.rule.pack}@${r.rule.version}`;
    let p = by.get(k);
    if (!p) {
      const from = o.origin?.(r.rule.pack);
      const overridden = o.overridden?.(r.rule.pack) ?? 0;
      p = {
        pack: r.rule.pack,
        packVersion: r.rule.version,
        ...(from?.knowledgePack ? { knowledgePack: from.knowledgePack } : {}),
        ...(from?.layer ? { layer: from.layer } : {}),
        trigger: o.trigger,
        ...(o.target ? { target: o.target } : {}),
        rules: 0, passed: 0, warned: 0, failed: 0, errors: 0, skipped: 0,
        ...(overridden ? { overridden } : {}),
        schemaHash: RULES_SCHEMA_HASH,
      };
      by.set(k, p);
    }
    p.rules++;
    if (r.status === "error") p.errors++;
    else if (r.status === "skipped") p.skipped++;
    else if (r.rule.outcome === "fail") p.failed++;
    else if (r.rule.outcome === "warn") p.warned++;
    else p.passed++;
  }
  const list = [...by.values()];
  // The filed issues belong to the run, not to one pack: they go on the first row.
  if (o.issues && list[0]) list[0].issues = o.issues;
  return list;
}
