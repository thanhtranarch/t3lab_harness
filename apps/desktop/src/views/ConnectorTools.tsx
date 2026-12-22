import type { PermissionRule, PermissionVerdict, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { riskLabel } from "../i18n/labels";
import { Segmented } from "./Segmented";
import { SkeletonRows } from "./ViewSkeleton";
import {
  ALWAYS_ASKS_WHY, CHOICE_LABEL, TOOL_CHOICES, alwaysAllowBlocked, choiceOf, currentChoice, groupAllows, groupChoice, planChoice, splitTools,
  type ToolChoice, type ToolSide,
} from "./connectorCatalog";
import { Info } from "./Sections";

type Tool = Pick<ToolInfo, "id" | "name" | "risk" | "description" | "hostScope" | "unannotated">;

/** Always allow / Ask / Block. Always allow is shown but cannot be pressed where `allowWhy` says why. */
function ChoiceSeg({ label, value, allowWhy, onPick }: { label: string; value: ToolChoice | undefined; allowWhy?: string; onPick: (c: ToolChoice) => void }) {
  const t = useT();
  return (
    <Segmented label={label} className="tool-rule-seg">
      {TOOL_CHOICES.map((c) => {
        const off = c === "allow" && !!allowWhy;
        return (
          <button key={c} type="button" aria-pressed={value === c} disabled={off} title={off ? allowWhy : undefined} onClick={() => value !== c && onPick(c)}>
            {t(CHOICE_LABEL[c])}
          </button>
        );
      })}
    </Segmented>
  );
}

const SIDE_LABEL = { read: "connector.groupRead", write: "connector.groupWrite" } as const;

export interface ToolRulesViewProps {
  tools: Tool[];
  /** The stored permission rules (permissions.get). */
  rules: PermissionRule[];
  /** What the Permission Engine decides for each tool now, by tool id (permissions.explain). */
  verdicts?: Record<string, PermissionVerdict>;
  error?: string;
  onSet: (tools: Tool[], choice: ToolChoice) => void;
}

/**
 * A connector's tools in two groups, Read and Write and delete. Each group and each tool has
 * Always allow / Ask / Block. Defaults: reads Always allow, writes Ask, delete Ask (it can never be
 * set to Always allow, like the approval card never offers to remember it). When something else
 * decides now (the chat mode, the IT policy, another rule), the tool says so.
 */
export function ToolRulesView({ tools, rules, verdicts = {}, error, onSet }: ToolRulesViewProps) {
  const t = useT();
  const groups = splitTools(tools);
  return (
    <div className="tool-rules">
      {(["read", "write"] as ToolSide[]).map((side) => {
        const list = groups[side];
        if (!list.length) return null;
        const name = t(SIDE_LABEL[side]);
        const keepsAsking = side === "write" && list.some((x) => !!alwaysAllowBlocked(x));
        return (
          <section key={side} className="tool-rules-group" aria-label={name} data-side={side}>
            <div className="tool-rules-head">
              <span className="t3-label">{name} <span className="t3-data seg-count">{list.length}</span></span>
              <span className="grow" />
              <ChoiceSeg label={t("connector.groupFor", { group: name })} value={groupChoice(list, rules)}
                {...(groupAllows(list) ? {} : { allowWhy: t("connector.groupKeepsAsking") })} onPick={(c) => onSet(list, c)} />
            </div>
            {keepsAsking && <p className="t3-faint hint">{t("connector.groupKeepsAsking")}</p>}
            <ul>
              {list.map((x) => {
                const why = alwaysAllowBlocked(x);
                const cur = currentChoice(x, rules);
                const v = verdicts[x.id];
                const other = v && choiceOf(v.decision) !== cur ? v.reason : undefined;
                return (
                  <li key={x.id} className="tool-rule" data-tool={x.id}>
                    <span className="tool-rule-name">
                      <span className="t3-data" title={x.description}>{x.name}</span>
                      {side === "write" && <span className="t3-tag">{riskLabel(x.risk)}</span>}
                    </span>
                    <ChoiceSeg label={t("connector.choiceFor", { name: x.name })} value={cur} {...(why ? { allowWhy: t(ALWAYS_ASKS_WHY[why]) } : {})} onPick={(c) => onSet([x], c)} />
                    {why && <p className="t3-faint hint">{t(ALWAYS_ASKS_WHY[why])}</p>}
                    {other && <p className="t3-faint hint tool-rule-now">{t("connector.nowDecides", { reason: other })}</p>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {error && <p className="hint err" role="alert">{error}</p>}
      <Info text={t("connector.savedAs")} />
    </div>
  );
}

/**
 * Tools and permissions on a connector's page. The choices are the Permission Engine's own rules
 * (one rule for every chat that names the tool exactly; a default needs none), so Settings →
 * Permissions lists them too and the Core enforces them: Block refuses the call, Always allow
 * skips the approval card, Ask is the approval card. The chat's mode and the IT policy come first.
 */
export function ConnectorTools({ tools }: { tools: Tool[] }) {
  const t = useT();
  const core = useCore();
  const [rules, setRules] = useState<PermissionRule[]>();
  const [verdicts, setVerdicts] = useState<Record<string, PermissionVerdict>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    void core.call("permissions.get", {}).then((s) => setRules(s.rules)).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    void core.call("permissions.explain", {}).then((rows) => setVerdicts(Object.fromEntries(rows.map((r) => [r.toolId, r.verdict])))).catch(() => {});
  }, [core]);
  useEffect(load, [load]);

  const set = async (list: Tool[], choice: ToolChoice) => {
    if (busy || !rules) return;
    setBusy(true);
    setError(undefined);
    let now = rules;
    try {
      for (const x of list) {
        const plan = planChoice(x, now, choice);
        if (!plan) continue;
        for (const id of plan.remove) await core.call("permissions.deleteRule", { id });
        const added = plan.add ? await core.call("permissions.addRule", { rule: plan.add }) : undefined;
        now = [...now.filter((r) => !plan.remove.includes(r.id)), ...(added ? [added] : [])];
        setRules(now);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      load();
    }
  };

  if (!tools.length) {
    return (
      <>
        <p className="t3-faint hint">{t("mcp.noTools")}</p>
        <p className="t3-faint hint">{t("connector.defaults")}</p>
      </>
    );
  }
  if (!rules) return error ? <p className="hint err" role="alert">{error}</p> : <SkeletonRows rows={2} />;
  return <ToolRulesView tools={tools} rules={rules} verdicts={verdicts} {...(error ? { error } : {})} onSet={(list, c) => void set(list, c)} />;
}
