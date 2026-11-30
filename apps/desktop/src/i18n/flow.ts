import type { SequenceModel, SeqItem } from "@t3lab/protocol";
import { getLang, t } from "./index";

/**
 * Labels that the protocol builds in English for the run summary timeline, the live agent graph
 * and the sequence diagram (`summarizeRun`, `buildGraph`, `buildSequence`). The protocol is shared
 * with the Core, so it keeps one fixed English form; the UI maps each known form to the current
 * language here. A label that matches nothing (a tool name, an agent's own text) is shown as is.
 */
type Rule = [RegExp, (m: RegExpMatchArray) => string];

/** Why a group chat ended, as `buildSequence` says it. */
const GROUP_WHY: Record<string, () => string> = {
  "the moderator said DONE": () => t("run.groupDone"),
  "no turns left": () => t("run.groupMax"),
  "a guard stopped it": () => t("run.groupGuard"),
  "a turn failed": () => t("run.groupFailed"),
  stopped: () => t("run.stopped"),
};

const RULES: Rule[] = [
  [/^Turn (\d+)$/, (m) => t("flow.turn", { n: m[1]! })],
  // Group chat (v2): the timeline, the graph and the sequence notes.
  [/^Turn (\d+): (.+) \(picked by the moderator\)$/, (m) => t("flow.turnPicked", { n: m[1]!, agent: m[2]! })],
  [/^Turn (\d+): (.+) \(round-robin: ([\s\S]+)\)$/, (m) => t("flow.turnFallback", { n: m[1]!, agent: m[2]!, note: m[3]! })],
  [/^Turn (\d+): (.+)$/, (m) => t("flow.turnOf", { n: m[1]!, agent: m[2]! })],
  [/^Moderator: turn (\d+)$/, (m) => t("flow.moderatorTurn", { n: m[1]! })],
  [/^Moderator: done$/, () => t("flow.moderatorDone")],
  [/^Moderator$/, () => t("run.laneModerator")],
  [/^(.+) \(moderator\)$/, (m) => t("flow.moderatorOf", { agent: m[1]! })],
  [/^Group chat$/, () => t("run.group")],
  [/^Group chat, (\d+) agents, moderator: (.+), at most (\d+) turns$/, (m) => t("flow.groupStarted", { agents: t("run.agents", { count: Number(m[1]) }), moderator: m[2] === "round-robin" ? t("hub.roundRobin") : m[2]!, max: m[3]! })],
  [/^Group chat ended after (\d+) turns?: (.+)$/, (m) => t("flow.groupEnded", { turns: t("run.groupTurns", { count: Number(m[1]) }), why: GROUP_WHY[m[2]!]?.() ?? m[2]! })],
  [/^Asked (.+)$/, (m) => t("flow.asked", { agent: m[1]! })],
  [/^Step (\d+): (.+)$/, (m) => t("flow.stepOf", { n: m[1]!, agent: m[2]! })],
  [/^Step (\d+)$/, (m) => t("flow.step", { n: m[1]! })],
  [/^Judge: no choice\. ([\s\S]*)$/, (m) => t("flow.judgeNoChoice", { reason: m[1]! })],
  [/^Judge chose ([A-Z]) \(merged\)\. ([\s\S]*)$/, (m) => t("flow.judgeMerged", { letter: m[1]!, reason: m[2]! })],
  [/^Judge chose ([A-Z])\. ([\s\S]*)$/, (m) => t("flow.judgeChose", { letter: m[1]!, reason: m[2]! })],
  [/^Judge: (.+)$/, (m) => t("flow.judgeOf", { agent: m[1]! })],
  [/^Judge$/, () => t("run.laneJudge")],
  [/^Fallback: (.+) to (.+)$/, (m) => t("flow.fallback", { from: m[1]!, to: m[2]! })],
  [/^Delegated to (.+)$/, (m) => t("flow.delegatedTo", { agent: m[1]! })],
  [/^Pipeline "(.+)", (\d+) steps$/, (m) => t("flow.pipelineSteps", { name: m[1]!, steps: t("run.steps", { count: Number(m[2]) }) })],
  [/^Pipeline: (.+)$/, (m) => t("flow.pipelineOf", { name: m[1]! })],
  [/^Parallel$/, () => t("run.parallel")],
  [/^Answer ([A-Z]): (.+)$/, (m) => t("flow.answerOf", { letter: m[1]!, agent: m[2]! })],
  [/^Answer ([A-Z])$/, (m) => t("flow.answer", { letter: m[1]! })],
  [/^Assistant \((.+)\)$/, (m) => t("flow.assistantOf", { model: m[1]! })],
  [/^Assistant$/, () => t("common.assistant")],
  [/^Agent$/, () => t("common.agent")],
  [/^Allow (.+)\?$/, (m) => t("flow.allowQ", { tool: m[1]! })],
  [/^Allow once$/, () => t("chat.allowOnce")],
  [/^Allow for this chat$/, () => t("chat.allowChat")],
  [/^Allowed once$/, () => t("flow.allowedOnce")],
  [/^Allowed for this chat$/, () => t("flow.allowedChat")],
  [/^Denied$/, () => t("chat.permDenied")],
  [/^Deny$/, () => t("common.deny")],
  [/^Done$/, () => t("common.done")],
  [/^(?:Error|error): ([\s\S]*)$/, (m) => t("flow.error", { text: m[1]! })],
  [/^request \(waited ([\d.]+) s\)$/, (m) => t("flow.requestWaited", { s: m[1]! })],
  [/^request$/, () => t("flow.request")],
  [/^(\d+) in, (\d+) out(?:, (.+))?$/, (m) => t("chat.tokensInOut", { in: m[1]!, out: m[2]! }) + (m[3] ? `, ${m[3]}` : "")],
  [/^Consent: send this chat to a cloud account\?$/, () => t("flow.consent")],
  [/^\(nothing yet\)$/, () => t("flow.nothingYet")],
  [/^\(no children\)$/, () => t("flow.noChildren")],
  [/^You$/, () => t("common.you")],
  [/^User$/, () => t("common.you")],
];

/** A protocol label in the UI language. English stays as built. */
export function localSpanLabel(label: string): string {
  if (getLang() === "en") return label;
  for (const [re, fn] of RULES) {
    const m = label.match(re);
    if (m) return fn(m);
  }
  return label;
}

function localItem(it: SeqItem): SeqItem {
  switch (it.kind) {
    case "message":
    case "note":
      return { ...it, text: localSpanLabel(it.text) };
    case "par":
      return { ...it, label: localSpanLabel(it.label), branches: it.branches.map((b) => ({ ...b, label: localSpanLabel(b.label), items: b.items.map(localItem) })) };
  }
}

/** The sequence model with its texts in the UI language (for the SVG and the Mermaid export). */
export function localSequence(model: SequenceModel): SequenceModel {
  if (getLang() === "en") return model;
  return { ...model, participants: model.participants.map((p) => ({ ...p, label: localSpanLabel(p.label) })), items: model.items.map(localItem) };
}
