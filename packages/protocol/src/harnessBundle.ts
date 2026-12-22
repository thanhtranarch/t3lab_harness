/**
 * The editable part of the harness around a frozen model (roadmap/ac-harness2.md): what the Improve
 * view may change besides the model settings. In phase 1 that is the instructions and the guidance per
 * tool. Permissions, the IT policy and review before apply are code and are never part of a bundle.
 */
import type { AgentProfile } from "./improve.js";

export interface HarnessBundle {
  instructions: string;
  /** Extra guidance, keyed by a tool ("drawings__find") or a whole server ("drawings"). */
  toolGuidance: Record<string, string>;
}

/** "instructions", or "tool:<tool or server>". */
export type HarnessComponent = "instructions" | `tool:${string}`;

export interface BundleDiff {
  component: HarnessComponent;
  before: string;
  after: string;
}

/** The bundle of a profile. Profiles saved before bundles existed have no tool guidance. */
export function bundleOf(p: Pick<AgentProfile, "instructions" | "toolGuidance">): HarnessBundle {
  return { instructions: p.instructions, toolGuidance: { ...p.toolGuidance } };
}

/** The profile with another bundle; its model settings stay. */
export function withBundle(p: AgentProfile, b: HarnessBundle): AgentProfile {
  const { toolGuidance: _, ...rest } = p;
  const guidance = Object.fromEntries(Object.entries(b.toolGuidance).filter(([, v]) => v.trim()));
  return { ...rest, instructions: b.instructions, ...(Object.keys(guidance).length ? { toolGuidance: guidance } : {}) };
}

export function componentText(b: HarnessBundle, c: HarnessComponent): string {
  return c === "instructions" ? b.instructions : (b.toolGuidance[c.slice(5)] ?? "");
}

/** What differs, component by component: the instructions first, then the tools by name. */
export function diffBundles(a: HarnessBundle, b: HarnessBundle): BundleDiff[] {
  const tools = [...new Set([...Object.keys(a.toolGuidance), ...Object.keys(b.toolGuidance)])].sort();
  return (["instructions", ...tools.map((t) => `tool:${t}` as const)] as HarnessComponent[])
    .map((component) => ({ component, before: componentText(a, component).trim(), after: componentText(b, component).trim() }))
    .filter((d) => d.before !== d.after);
}

/** The guidance for the tools a run has, as text for the instructions; "" when none applies. */
export function toolGuidanceText(guidance: Record<string, string> | undefined, toolNames: readonly string[]): string {
  const lines = Object.entries(guidance ?? {})
    .filter(([key, text]) => text.trim() && toolNames.some((n) => n === key || n.startsWith(`${key}__`)))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, text]) => `- ${key}: ${text.trim()}`);
  return lines.length ? `How to use the tools:\n${lines.join("\n")}` : "";
}

/** The harness text of a profile for a run with these tools: the instructions, then the tool guidance. */
export function harnessText(p: Pick<AgentProfile, "instructions" | "toolGuidance">, toolNames: readonly string[]): string {
  const guidance = toolGuidanceText(p.toolGuidance, toolNames);
  return guidance ? [p.instructions.trim(), guidance].filter(Boolean).join("\n\n") : p.instructions;
}

/** How a run changed against the reference run of the same case, for one fault. */
export interface HarnessEvidence {
  id: string;
  caseId: string;
  /** The fault, in words: "drawings__find failed", "asked twice for the same thing". */
  fault: string;
  /** better: only the reference had it; worse: only the probe has it. */
  verdict: "better" | "same" | "worse";
  /** The line of the run that shows it. */
  line: string;
}

/** One edit proposed to a component, and what became of it. */
export interface HarnessChange {
  id: string;
  /** Who proposed it: how the agent works, or what a BIM practitioner knows. */
  scope: "workflow" | "bim";
  component: HarnessComponent;
  /** Text added to the component, or put in place of `replaces`. */
  text: string;
  /** Exact text of the component that goes. */
  replaces?: string;
  reason: string;
  decision?: "kept" | "revised" | "dropped";
  /** Why the composer decided so. */
  why?: string;
  evidence?: HarnessEvidence[];
}

/** The extra part of an ImproveProposal made by Propose, Probe and Compose. */
export interface HarnessProposal {
  writer: { accountId: string; model: string };
  changes: HarnessChange[];
  spentTokens: number;
  /** The run stops here: tokens in and out, probes and writer together. */
  maxTokens: number;
  /** Base against bundle on the hidden check part, several runs each (HX11). */
  measure?: HarnessMeasure;
}

export interface HarnessMeasure {
  status: "running" | "done" | "failed" | "cancelled";
  /** Runs of each side. */
  runs: number;
  /** Accuracy per finished run, 0..1. */
  base: number[];
  bundle: number[];
  spentTokens: number;
  error?: string;
}

/** What an improvement of the harness will cost, before it starts. */
export interface HarnessEstimate {
  /** Case runs and requests to the writer model. */
  runs: number;
  writerRequests: number;
  /** Case runs of a measurement of HARNESS_MEASURE_RUNS runs each. */
  measureRuns: number;
  /** From the last eval run with this profile's model; null: that model has not run the set since the Core started. */
  tokens: number | null;
  /** null: no price in the price table, or the tokens are not known. */
  cost: { value: number; currency: string } | null;
  /** The runs and the writer stay on this PC or the office network. */
  local: boolean;
  /** A token limit to start from. */
  maxTokens: number;
}

export const HARNESS_MEASURE_RUNS = 3;
