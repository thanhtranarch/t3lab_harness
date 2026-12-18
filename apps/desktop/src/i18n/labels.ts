import {
  isLocalWhere,
  type CheckKind,
  type DeviceRoute,
  type DeviceScope,
  type FallbackReason,
  type InferencePriority,
  type ModelFallbackPayload,
  type ModelSwitchReason,
  type ModelSwitchedPayload,
  type PermissionEffect,
  type PermissionMode,
  type RamGuardPayload,
  type RuleScope,
  type ServerWhere,
  type ToolRisk,
} from "@t3lab/protocol";
import { t, type MessageKey } from "./index";

/**
 * UI labels for the protocol's enums. The protocol keeps its English `*_LABEL` maps (the Core and
 * the CLI use them); the UI shows these, in the current language.
 */
const WHERE: Record<ServerWhere, MessageKey> = { "this-pc": "labels.whereThisPc", lan: "labels.whereLan", cloud: "labels.whereCloud" };
const RISK: Record<ToolRisk, MessageKey> = { read: "labels.riskRead", write: "labels.riskWrite", destructive: "labels.riskDestructive", execute: "labels.riskExecute", network: "labels.riskNetwork" };
const SCOPE: Record<DeviceScope, MessageKey> = { read: "labels.scopeRead", approve: "labels.scopeApprove", send: "labels.scopeSend" };
const SCOPE_HINT: Record<DeviceScope, MessageKey> = { read: "labels.scopeHintRead", approve: "labels.scopeHintApprove", send: "labels.scopeHintSend" };
const ROUTE: Record<DeviceRoute, MessageKey> = { "this-pc": "labels.routeThisPc", lan: "labels.routeLan", tailscale: "labels.routeTailscale" };
const REASON: Record<FallbackReason, MessageKey> = { unreachable: "labels.reasonUnreachable", error: "labels.reasonError", queue_wait: "labels.reasonQueue" };
const CHECK: Record<CheckKind, MessageKey> = {
  revit_warnings: "labels.checkRevitWarnings",
  revit_naming: "labels.checkRevitNaming",
  revit_parameters: "labels.checkRevitParameters",
  json_parse: "labels.checkJson",
  yaml_parse: "labels.checkYaml",
  markdown_links: "labels.checkMarkdown",
  rule_pack: "labels.checkRulePack",
};
/** Permission modes: Accept edits and Auto, which a user picks, and Ask and Read-only, which only an IT policy sets. */
const MODE: Record<PermissionMode, MessageKey> = { "accept-edits": "labels.modeAcceptEdits", auto: "labels.modeAuto", ask: "labels.modeAsk", "read-only": "labels.modeReadOnly" };
const MODE_HINT: Record<PermissionMode, MessageKey> = { "accept-edits": "labels.modeHintAcceptEdits", auto: "labels.modeHintAuto", ask: "labels.modeHintAsk", "read-only": "labels.modeHintReadOnly" };
const RULE_SCOPE: Record<RuleScope, MessageKey> = { global: "labels.ruleGlobal", project: "labels.ruleProject", chat: "labels.ruleChat" };
const EFFECT: Record<PermissionEffect, MessageKey> = { allow: "labels.effectAllow", ask: "labels.effectAsk", deny: "labels.effectDeny" };
const PRIORITY: Record<InferencePriority, MessageKey> = { chat: "labels.prioChat", agent: "labels.prioAgent", background: "labels.prioBackground" };

const of = <K extends string>(map: Record<K, MessageKey>) => (k: K): string => (map[k] ? t(map[k]) : k);

export const whereLabel = of(WHERE);
export const riskLabel = of(RISK);
export const scopeLabel = of(SCOPE);
export const scopeHint = of(SCOPE_HINT);
export const routeLabel = of(ROUTE);
export const fallbackReasonLabel = of(REASON);
export const checkKindLabel = of(CHECK);
export const modeLabel = of(MODE);
export const modeHint = of(MODE_HINT);
export const ruleScopeLabel = of(RULE_SCOPE);
export const effectLabel = of(EFFECT);
export const priorityLabel = of(PRIORITY);

/** The protocol's fallbackNote, in the UI language. */
export function fallbackNoteText(p: ModelFallbackPayload): string {
  const why = fallbackReasonLabel(p.reason);
  if (p.toLocal) return t("labels.fallbackLocal", { from: p.from.label, why, to: p.to.label, where: p.to.where === "lan" ? t("labels.fallbackOfficeNet") : t("labels.fallbackThisPc") });
  if (isLocalWhere(p.from.where) && !isLocalWhere(p.to.where)) return t("labels.fallbackLocalDown", { to: p.to.label });
  return t("labels.fallbackOther", { from: p.from.label, why, to: p.to.label });
}

/** Why Auto moved to another model, in the UI language. */
const SWITCH_REASON: Record<ModelSwitchReason, MessageKey> = { pick: "auto.reasonPick", tool_errors: "auto.reasonToolErrors", invalid_output: "auto.reasonInvalidOutput", loop: "auto.reasonLoop", no_progress: "auto.reasonNoProgress", provider_error: "auto.reasonProviderError", too_slow: "auto.reasonTooSlow" };
export const switchReasonLabel = (r: ModelSwitchReason): string => t(SWITCH_REASON[r]);

/** "Switched to X: tool errors" (Auto model), in the UI language. */
export function switchNoteText(p: ModelSwitchedPayload): string {
  if (p.reason === "pick") return t("auto.picked", { model: p.to.label });
  return p.summarised ? t("auto.switchedSummary", { model: p.to.label, why: switchReasonLabel(p.reason) }) : t("auto.switched", { model: p.to.label, why: switchReasonLabel(p.reason) });
}

/** The note of the RAM guard (LM06) in a run: why a local model was not loaded, was switched or was unloaded, in the UI language. */
export function ramGuardNoteText(p: RamGuardPayload): string {
  const v = { model: p.model, need: Math.round(p.needMb), free: Math.round(p.freeMb), margin: p.marginMb, revit: p.revitMb === null ? 0 : Math.round(p.revitMb), to: p.to ?? "", unloaded: (p.unloaded ?? []).join(", ") };
  switch (p.kind) {
    case "refused": return t("labels.ramNoteRefused", v);
    case "switched": return t("labels.ramNoteSwitched", v);
    case "unloaded": return t("labels.ramNoteUnloaded", v);
    default: return t("labels.ramNoteWarning", v);
  }
}
