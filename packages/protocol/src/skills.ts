/**
 * Skills in the composer (`$`, docs/architecture.md 11, screen 2). A skill is a Markdown file
 * with front matter in the project's `.t3lab/skills/` folder or in the user's data folder
 * (`<data>/skills/`); a few BIM examples ship with the app. Picking one with `$` attaches its
 * instructions, with the arguments filled in, as a tagged block that goes through context
 * assembly like any other attachment, so the Context Inspector shows it.
 *
 *   ---
 *   name: Check sheet naming
 *   description: Checks sheet numbers and names against the office standard.
 *   arguments:
 *     - name: pattern
 *       description: Regular expression for sheet numbers
 *       default: "^[A-Z]{1,2}-\\d{3}$"
 *   agent: native            (optional: the agent the skill is meant for)
 *   ---
 *   Instructions… {{pattern}} …
 */
import { z } from "zod";

/** Where a skill file lives. Built-in skills cannot be edited (copy them to edit). */
export type SkillSource = "built-in" | "user" | "project";

export interface SkillArgument {
  name: string;
  description?: string;
  default?: string;
  required?: boolean;
}

export interface Skill {
  /** "<source>:<slug>", e.g. "project:check-sheet-naming". */
  id: string;
  slug: string;
  source: SkillSource;
  name: string;
  description: string;
  arguments: SkillArgument[];
  /** The agent the skill is written for (an agent id), when it names one. */
  agent?: string;
  /** The instructions (Markdown after the front matter), with {{argument}} placeholders. */
  body: string;
  /** File path, for user and project skills. */
  path?: string;
  /** Why the file could not be read fully; the skill is still listed when it has a body. */
  warning?: string;
  /** A Claude-style folder skill (<name>/SKILL.md): the other files in its folder, relative to it. */
  files?: string[];
  /** Read from a Claude Code skills folder (.claude/skills or ~/.claude/skills): edit it there, not here. */
  claude?: boolean;
  /**
   * A command file (commands/<name>.md, as in Claude Code): started with /name, and $ARGUMENTS,
   * $1 … $9 in its text take what follows /name (whole, and word by word).
   */
  command?: boolean;
}

/** Most characters of one skill's instructions. */
export const MAX_SKILL_CHARS = 20_000;
export const SKILL_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const SkillArgumentSchema = z.object({
  name: z.string().trim().regex(/^[A-Za-z_][\w-]{0,40}$/, "letters, digits, _ and -"),
  description: z.string().trim().max(300).optional(),
  default: z.string().max(2000).optional(),
  required: z.boolean().optional(),
});

/** What the Skills screen saves. */
export const SkillInputSchema = z.object({
  slug: z.string().regex(SKILL_SLUG, "lower-case letters, digits and -"),
  source: z.enum(["user", "project"]),
  projectId: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(""),
  arguments: z.array(SkillArgumentSchema).max(10).default([]),
  agent: z.string().trim().max(100).optional(),
  body: z.string().min(1).max(MAX_SKILL_CHARS),
});
export type SkillInput = z.input<typeof SkillInputSchema>;

/** Placeholders in a skill body: {{name}}. */
export const SKILL_PLACEHOLDER = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g;

/**
 * The instructions with the arguments filled in. A missing argument takes its default;
 * a required one with no value throws, as does a placeholder no argument declares.
 */
export function renderSkill(skill: Pick<Skill, "name" | "body" | "arguments"> & { command?: boolean }, args: Record<string, string> = {}): string {
  const declared = new Map(skill.arguments.map((a) => [a.name, a]));
  for (const a of skill.arguments) {
    const v = args[a.name] ?? a.default;
    if (a.required && !v?.trim()) throw new Error(`The skill "${skill.name}" needs a value for ${a.name}.`);
  }
  const text = skill.body.replace(SKILL_PLACEHOLDER, (_m, name: string) => {
    const a = declared.get(name);
    if (!a) throw new Error(`The skill "${skill.name}" uses {{${name}}}, but declares no argument with that name.`);
    return args[name] ?? a.default ?? "";
  });
  return skill.command ? fillCommandArguments(text, args[COMMAND_ARGUMENTS] ?? "") : text;
}

/** The argument a command gets: the text after /name. */
export const COMMAND_ARGUMENTS = "ARGUMENTS";

/** Claude Code's command placeholders: $ARGUMENTS is the whole text after /name, $1 … $9 its words. */
export function fillCommandArguments(body: string, rest: string): string {
  const words = rest.trim() ? rest.trim().split(/\s+/) : [];
  return body.replace(/\$ARGUMENTS\b/g, rest.trim()).replace(/\$([1-9])(?!\d)/g, (_m, n: string) => words[Number(n) - 1] ?? "");
}

/** `$` in the composer: what the text before the caret opens. */
export function skillTrigger(text: string, caret: number): { query: string; start: number; end: number } | undefined {
  const m = /(^|\s)\$([\w-]*)$/.exec(text.slice(0, caret));
  if (!m) return undefined;
  return { query: m[2]!.toLowerCase(), start: caret - m[2]!.length - 1, end: caret };
}
