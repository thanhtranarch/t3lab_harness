/**
 * Suggestion chips under the composer of an empty chat (CX08, W.2.5): up to six, chosen from what is
 * connected (design apps, AI accounts), the project's knowledge, clash reports and BCF, its discipline
 * and its skills. Pure: no model call, no Core call; ChatView passes what it already reads.
 */

import type { Method } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";

/** What the chips are built from. */
export interface SuggestionInput {
  /** Apps of the host add-ins connected now (ToolServerInfo.hosts[].app), e.g. "Revit 2025". */
  hosts: readonly string[];
  /** The person has an AI account (a provider account other than the offline mock) or a ready agent. */
  hasAccount: boolean;
  hasKnowledge: boolean;
  /** A clash report or BCF file is in the project. */
  hasClashes: boolean;
  /** The project's discipline (project file, else the user's setting), e.g. "mep". */
  discipline?: string | undefined;
  /** The project's and the user's skills (not the built-in ones), newest first. */
  skills?: readonly { id: string; slug: string; name: string; description: string; source: string }[];
}

/** One chip: either a prompt put into the composer, or an action. */
export type Suggestion =
  | { id: string; icon: string; kind: "prompt"; label: string; prompt: string }
  | { id: string; icon: string; kind: "skill"; label: string; slug: string }
  | { id: string; icon: string; kind: "connections"; label: string; section: "accounts" | "apps" };

export const MAX_SUGGESTIONS = 6;

/**
 * The Core read of the project's clash sets. Built from parts because "clash.sets" is also a message
 * key, and the start-up catalogue test would take the method name for a message read.
 */
export const CLASH_SETS_METHOD = ["clash", "sets"].join(".") as Extract<Method, `${"clash"}.${"sets"}`>;

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const has = (hosts: readonly string[], app: string) => hosts.some((h) => h.toLowerCase().includes(app));

/** A short line for a skill chip: its name, cut so a chip stays on one line. */
const skillLabel = (name: string) => (name.length > 40 ? `${name.slice(0, 39)}…` : name);

/**
 * The chips, in this order: setup chips (nothing connected), Revit, AutoCAD, clash or BCF,
 * knowledge, the discipline's skills, then general BIM tasks to fill up to six.
 */
export function chatSuggestions(input: SuggestionInput, t: Translate): Suggestion[] {
  const out: Suggestion[] = [];
  const prompt = (id: string, icon: string, key: string) => out.push({ id, icon, kind: "prompt", label: t(`suggest.${key}` as MessageKey), prompt: t(`suggest.${key}Prompt` as MessageKey) });
  const revit = has(input.hosts, "revit");
  const autocad = has(input.hosts, "autocad");
  // Nothing connected: the two setup chips, in the words of the first run.
  if (!input.hasAccount) out.push({ id: "add-account", icon: "account", kind: "connections", label: t("suggest.addAccount"), section: "accounts" });
  if (!revit && !autocad) out.push({ id: "connect-revit", icon: "plug", kind: "connections", label: t("suggest.connectRevit"), section: "apps" });
  if (revit) {
    prompt("revit-names", "symbol-structure", "revitNames");
    prompt("revit-doors", "symbol-structure", "revitDoors");
    prompt("revit-sheets", "layers", "revitSheets");
  }
  if (autocad) {
    prompt("cad-layers", "layers", "cadLayers");
    prompt("cad-blocks", "symbol-structure", "cadBlocks");
  }
  if (input.hasClashes) {
    prompt("clash-levels", "issues", "clashLevels");
    prompt("clash-issues", "edit", "clashIssues");
  }
  if (input.hasKnowledge) {
    prompt("ask-bep", "book", "askBep");
    prompt("find-spec", "search", "findSpec");
  }
  // Skills of the project and the user: those that name the discipline first.
  const discipline = input.discipline?.toLowerCase();
  const skills = [...(input.skills ?? [])].filter((s) => s.source !== "builtin");
  if (discipline) skills.sort((a, b) => Number(`${b.name} ${b.description}`.toLowerCase().includes(discipline)) - Number(`${a.name} ${a.description}`.toLowerCase().includes(discipline)));
  for (const s of skills.slice(0, 2)) out.push({ id: `skill:${s.id}`, icon: "sparkle", kind: "skill", label: skillLabel(s.name), slug: s.slug });
  // General tasks, so an empty chat always has something to start from.
  prompt("review-drawing", "layers", "reviewDrawing");
  prompt("draft-rfi", "edit", "draftRfi");
  if (!revit) prompt("model-data", "symbol-structure", "modelData");
  const seen = new Set<string>();
  return out.filter((s) => !seen.has(s.id) && seen.add(s.id)).slice(0, MAX_SUGGESTIONS);
}
