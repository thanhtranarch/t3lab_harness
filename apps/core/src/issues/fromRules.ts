/**
 * Issues from rule results (card BK09). A failed rule (outcome "fail") becomes one grouped issue:
 * the rule id and title, what is wrong, the element ids of the failures, the rule's fix text. The
 * issue's source is `{ kind: "rule", pack, packVersion, ruleId }`, so a re-run finds it again:
 * - the rule still fails: the issue is updated (elements, message, pack version), never copied;
 * - the rule failed before and passes now (a whole-document run): an open issue is set to "resolved";
 * - an issue the user closed stays closed, a resolved one that fails again is opened again.
 * The issue shows in the Issues board and in the CSV, PDF and BCF exports like any other.
 */
import { ulid } from "ulid";
import type { CheckResult, Issue, IssueElement, IssuePriority, Rule, RuleSeverity } from "@t3lab/protocol";
import type { IssueStore } from "./store.js";

const PRIORITY: Record<RuleSeverity, IssuePriority> = { blocker: "critical", major: "high", minor: "normal", info: "low" };
/** Most element ids one issue carries. */
const MAX_ELEMENTS = 500;

export interface RuleIssueOptions {
  /** Who files them, as the UI names them. */
  by: string;
  conversationId?: string;
  runId?: string;
  /** The rule, for its fix and source text. */
  rule?: (pack: string, ruleId: string) => Rule | undefined;
  /** The results cover the whole document: a rule that passes now resolves its open issue. */
  resolvePassed?: boolean;
  /** The model file the elements are in. */
  file?: string;
}

export interface RuleIssueResult {
  created: Issue[];
  updated: Issue[];
  resolved: Issue[];
  /** Failed rules that got no issue (warn band, or a closed issue). */
  skipped: string[];
}

interface RuleSourceOf {
  kind: "rule";
  pack: string;
  packVersion: string;
  ruleId: string;
  conversationId?: string;
  runId?: string;
}

const ruleSource = (i: Issue): RuleSourceOf | undefined => {
  const s = i.source as Partial<RuleSourceOf>;
  return s.kind === "rule" && typeof s.pack === "string" && typeof s.ruleId === "string" ? (s as RuleSourceOf) : undefined;
};

const key = (pack: string, ruleId: string) => `${pack}\n${ruleId}`;

function elementsOf(r: CheckResult, file?: string): IssueElement[] {
  const seen = new Set<string>();
  const out: IssueElement[] = [];
  for (const f of r.failures) {
    if (f.elementId === undefined && !f.ifcGuid) continue;
    const k = f.elementId !== undefined ? `id:${f.elementId}` : `guid:${f.ifcGuid}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...(f.elementId !== undefined ? { elementId: f.elementId } : {}), ...(f.ifcGuid ? { guid: f.ifcGuid } : {}), ...(file ? { file } : {}), ...(f.name ? { name: f.name } : {}) });
    if (out.length >= MAX_ELEMENTS) break;
  }
  return out;
}

function descriptionOf(r: CheckResult, rule?: Rule): string {
  const ref = r.rule!;
  const lines = [r.message, `${r.failed} of ${r.checked} failed.`];
  const shown = r.failures.slice(0, 20).filter((f) => f.message).map((f) => `- ${f.elementId !== undefined ? `[${f.elementId}] ` : ""}${f.name ? `${f.name}: ` : ""}${f.message}`);
  if (shown.length) lines.push("", ...shown);
  if (rule?.why) lines.push("", `Why: ${rule.why}`);
  if (rule?.fix) lines.push(`Fix: ${rule.fix}`);
  lines.push("", `Rule ${ref.ruleId}, pack ${ref.pack} ${ref.version}${rule ? `, source ${rule.source.kind}: ${rule.source.ref}` : ""}.`);
  return lines.join("\n");
}

/** Files, updates and resolves the issues of one run's rule results. Results without a rule are ignored. */
export function fileRuleIssues(store: IssueStore, projectId: string, results: readonly CheckResult[], o: RuleIssueOptions): RuleIssueResult {
  const out: RuleIssueResult = { created: [], updated: [], resolved: [], skipped: [] };
  const ruled = results.filter((r) => r.rule);
  if (!ruled.length) return out;
  const now = new Date().toISOString();
  store.mutate(projectId, (issues) => {
    const byKey = new Map<string, Issue>();
    for (const i of issues) {
      const s = ruleSource(i);
      if (s) byKey.set(key(s.pack, s.ruleId), i);
    }
    for (const r of ruled) {
      const ref = r.rule!;
      const existing = byKey.get(key(ref.pack, ref.ruleId));
      if (ref.outcome !== "fail") {
        if (existing && o.resolvePassed && r.status === "passed" && (existing.status === "open" || existing.status === "in_progress")) {
          existing.status = "resolved";
          existing.updatedAt = now;
          out.resolved.push(existing);
        } else if (r.status === "failed") out.skipped.push(`${ref.ruleId} (warning only)`);
        continue;
      }
      const rule = o.rule?.(ref.pack, ref.ruleId);
      const elements = elementsOf(r, o.file);
      const description = descriptionOf(r, rule);
      const source: Issue["source"] = { kind: "rule", pack: ref.pack, packVersion: ref.version, ruleId: ref.ruleId, ...(o.conversationId ? { conversationId: o.conversationId } : {}), ...(o.runId ? { runId: o.runId } : {}) };
      const discipline = rule?.disciplines?.length === 1 && /^[a-z0-9][a-z0-9-]{0,23}$/.test(rule.disciplines[0]!) ? rule.disciplines[0] : undefined;
      if (!existing) {
        const made: Issue = {
          id: `iss_${ulid()}`,
          projectId,
          title: r.name,
          description,
          status: "open",
          priority: PRIORITY[ref.severity],
          labels: ["rule", ref.pack, ref.ruleId],
          elements,
          ...(discipline ? { discipline } : {}),
          source,
          createdAt: now,
          createdBy: o.by,
        };
        issues.push(made);
        byKey.set(key(ref.pack, ref.ruleId), made);
        out.created.push(made);
        continue;
      }
      if (existing.status === "closed") {
        out.skipped.push(`${ref.ruleId} (issue closed)`);
        continue;
      }
      const same = existing.description === description && existing.status !== "resolved" && JSON.stringify(existing.elements) === JSON.stringify(elements) && ruleSource(existing)!.packVersion === ref.version && existing.priority === PRIORITY[ref.severity];
      if (same) continue;
      existing.description = description;
      existing.elements = elements;
      existing.priority = PRIORITY[ref.severity];
      existing.title = r.name;
      if (existing.status === "resolved") existing.status = "open";
      existing.source = { ...existing.source, pack: ref.pack, packVersion: ref.version, ruleId: ref.ruleId };
      existing.updatedAt = now;
      out.updated.push(existing);
    }
    return out.created.length + out.updated.length + out.resolved.length > 0;
  });
  return out;
}
