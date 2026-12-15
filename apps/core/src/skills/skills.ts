/**
 * Skills (`/name` or `$name` in the composer, and skills.use for the model). A skill is a Markdown
 * file with front matter; see packages/protocol/src/skills.ts for the format. It is either a file
 * (<slug>.md) or, as in Claude Code, a folder with a SKILL.md and any files it needs
 * (<slug>/SKILL.md, scripts/, references/). Places, listed in this order (the first of a slug wins):
 *   project: <project folder>/.t3lab/skills/   then <project folder>/.claude/skills/ (Claude Code's)
 *   user:    <data>/skills/                     then ~/.claude/skills/ (the user's Claude Code skills)
 * then command files (<name>.md, as in Claude Code), started with /name: <project>/.t3lab/commands/,
 * <project>/.claude/commands/, <data>/commands/, ~/.claude/commands/. $ARGUMENTS and $1 … $9 take
 * the text after /name.
 *   built-in: BUILTIN_SKILLS below (examples; copy one to change it)
 * Skills in a .claude folder are read only here: they are edited in Claude Code (or copied).
 * Only the person at the desktop creates, edits and deletes skills (`skills.save` / `skills.delete`
 * are UI-token only). Devices and agents only use them, by sending a message with a skill
 * attachment that the Core resolves here.
 */
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { MAX_SKILL_CHARS, SKILL_SLUG, SkillInputSchema, renderSkill, type Skill, type SkillArgument, type SkillInput, type SkillSource } from "@t3lab/protocol";
import { BUILTIN_SKILLS } from "./builtin.js";

export class SkillError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "forbidden", message: string) {
    super(message);
  }
}

const MAX_FILE = 64 * 1024;

/** Files of a skill folder, relative, for the model to read with the files tools (at most 50, two levels). */
function listFiles(dir: string, prefix = "", depth = 0): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    if (n.startsWith(".") || out.length >= 50) continue;
    const full = join(dir, n);
    const st = statSync(full);
    if (st.isDirectory() && depth < 1) out.push(...listFiles(full, `${prefix}${n}/`, depth + 1));
    else if (st.isFile()) out.push(`${prefix}${n}`);
  }
  return out.slice(0, 50);
}
const MAX_SKILLS = 200;

function unquote(v: string): string {
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return t.slice(1, -1);
    }
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

/**
 * Splits a skill file into front matter and body. The front matter is a small YAML subset:
 * `key: value` lines and an `arguments:` list of `- name: …` maps. Anything else is ignored
 * with a warning, so a hand-edited file still loads.
 */
export function parseSkill(text: string, slug: string, source: SkillSource, path?: string): Skill {
  const src = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  const meta: Record<string, string> = {};
  const args: SkillArgument[] = [];
  const warnings: string[] = [];
  let body = src;
  if (m) {
    body = m[2]!;
    let inArgs = false;
    let cur: Record<string, string> | undefined;
    const flush = () => {
      if (cur?.name) args.push({ name: cur.name, ...(cur.description ? { description: cur.description } : {}), ...(cur.default !== undefined ? { default: cur.default } : {}), ...(cur.required === "true" ? { required: true } : {}) });
      cur = undefined;
    };
    /** A YAML block scalar (`description: >` or `|`, as Claude Code skills often have): its indented lines. */
    let block: { key: string; fold: boolean; lines: string[] } | undefined;
    const endBlock = () => {
      if (block) meta[block.key] = block.fold ? block.lines.join(" ").replace(/\s+/g, " ").trim() : block.lines.join("\n").trim();
      block = undefined;
    };
    for (const line of m[1]!.split("\n")) {
      if (block && (/^\s+\S/.test(line) || !line.trim())) {
        block.lines.push(line.trim());
        continue;
      }
      endBlock();
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      if (top) {
        flush();
        inArgs = top[1] === "arguments";
        if (!inArgs && /^[>|][+-]?$/.test(top[2]!.trim())) block = { key: top[1]!, fold: top[2]!.trim().startsWith(">"), lines: [] };
        else if (!inArgs) meta[top[1]!] = unquote(top[2]!);
        continue;
      }
      const item = /^\s*-\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      const field = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      if (inArgs && item) {
        flush();
        cur = { [item[1]!]: unquote(item[2]!) };
      } else if (inArgs && field && cur) cur[field[1]!] = unquote(field[2]!);
      else if (!/^\s/.test(line) || !inArgs) {
        // Claude Code keys with list values (allowed-tools:, metadata:) are not used here; skip them quietly.
        if (!/^\s/.test(line)) warnings.push(`line not understood: ${line.trim().slice(0, 60)}`);
      }
    }
    endBlock();
    flush();
  } else warnings.push("no front matter (--- name: … ---)");
  const trimmed = body.trim();
  return {
    id: `${source}:${slug}`,
    slug,
    source,
    name: meta.name || slug,
    description: meta.description ?? "",
    arguments: args.filter((a) => /^[A-Za-z_][\w-]{0,40}$/.test(a.name)),
    ...(meta.agent ? { agent: meta.agent } : {}),
    body: trimmed.length > MAX_SKILL_CHARS ? trimmed.slice(0, MAX_SKILL_CHARS) : trimmed,
    ...(path ? { path } : {}),
    ...(warnings.length || trimmed.length > MAX_SKILL_CHARS ? { warning: [...warnings, ...(trimmed.length > MAX_SKILL_CHARS ? [`cut at ${MAX_SKILL_CHARS} characters`] : [])].join("; ") } : {}),
  };
}

const q = (s: string) => JSON.stringify(s);

/** The file text of a skill, in the format parseSkill reads. */
export function formatSkill(s: Pick<Skill, "name" | "description" | "arguments" | "agent" | "body">): string {
  const lines = ["---", `name: ${q(s.name)}`, `description: ${q(s.description)}`];
  if (s.agent) lines.push(`agent: ${q(s.agent)}`);
  if (s.arguments.length) {
    lines.push("arguments:");
    for (const a of s.arguments) {
      lines.push(`  - name: ${a.name}`);
      if (a.description) lines.push(`    description: ${q(a.description)}`);
      if (a.default !== undefined) lines.push(`    default: ${q(a.default)}`);
      if (a.required) lines.push("    required: true");
    }
  }
  lines.push("---", "", s.body.trim(), "");
  return lines.join("\n");
}

export interface SkillStoreOptions {
  /** <data>/skills; null keeps user skills off (tests may pass a temp folder). */
  userDir: string | null;
  /** The user's Claude Code skills (~/.claude/skills), read only; null or missing: not read. */
  claudeUserDir?: string | null;
  /** The project folder of a project id. */
  projectFolder: (projectId: string) => string | null | undefined;
}

export class SkillStore {
  /**
   * True for a user skill shared from the Team sync folder that is read-only here (TeamSync.readOnly);
   * set once team sync exists. Such skills are listed with `team: true` (LM24).
   */
  teamReadOnly?: (slug: string) => boolean;

  constructor(private readonly o: SkillStoreOptions) {}

  private projectRoot(projectId?: string): string | undefined {
    return (projectId ? this.o.projectFolder(projectId) : undefined) ?? undefined;
  }

  private projectDir(projectId?: string): string | undefined {
    const root = this.projectRoot(projectId);
    return root ? join(root, ".t3lab", "skills") : undefined;
  }

  /** <slug>.md files and <slug>/SKILL.md folders (Claude Code's layout) of one skills folder. */
  private readDir(dir: string | undefined | null, source: SkillSource, claude = false, command = false): Skill[] {
    if (!dir || !existsSync(dir)) return [];
    const out: Skill[] = [];
    let names: string[];
    try {
      names = readdirSync(dir).sort().slice(0, MAX_SKILLS);
    } catch {
      return [];
    }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      const full = join(dir, n);
      try {
        const st = statSync(full);
        if (st.isFile() && n.toLowerCase().endsWith(".md")) {
          const slug = n.slice(0, -3).toLowerCase();
          if (!SKILL_SLUG.test(slug) || st.size > MAX_FILE) continue;
          out.push({ ...parseSkill(readFileSync(full, "utf8"), slug, source, full), ...(claude ? { claude: true } : {}), ...(command ? { command: true } : {}) });
        } else if (st.isDirectory() && !command) {
          const main = readdirSync(full).find((x) => x.toLowerCase() === "skill.md");
          const slug = n.toLowerCase();
          if (!main || !SKILL_SLUG.test(slug)) continue;
          const file = join(full, main);
          if (statSync(file).size > MAX_FILE) continue;
          const files = listFiles(full).filter((f) => f !== main);
          out.push({ ...parseSkill(readFileSync(file, "utf8"), slug, source, file), ...(files.length ? { files } : {}), ...(claude ? { claude: true } : {}) });
        }
      } catch {
        // unreadable entry skipped
      }
    }
    return out;
  }

  /** Project skills, then the user's, then the built-in ones; the first of a slug wins. */
  list(projectId?: string): Skill[] {
    const root = this.projectRoot(projectId);
    const builtin = BUILTIN_SKILLS.map((b) => parseSkill(b.text, b.slug, "built-in"));
    const all = [
      ...this.readDir(this.projectDir(projectId), "project"),
      ...this.readDir(root ? join(root, ".claude", "skills") : undefined, "project", true),
      ...this.readDir(this.o.userDir, "user"),
      ...this.readDir(this.o.claudeUserDir, "user", true),
      // Command files (commands/<name>.md, as in Claude Code): a skill of the same name wins.
      ...this.readDir(root ? join(root, ".t3lab", "commands") : undefined, "project", false, true),
      ...this.readDir(root ? join(root, ".claude", "commands") : undefined, "project", true, true),
      ...this.readDir(this.o.userDir ? join(dirname(this.o.userDir), "commands") : undefined, "user", false, true),
      ...this.readDir(this.o.claudeUserDir ? join(dirname(this.o.claudeUserDir), "commands") : undefined, "user", true, true),
      ...builtin,
    ];
    const seen = new Set<string>();
    const team = this.teamReadOnly;
    return all
      .filter((s) => (seen.has(s.slug) ? false : (seen.add(s.slug), true)))
      .map((s) => (team && s.source === "user" && !s.claude && !s.command && team(s.slug) ? { ...s, team: true } : s));
  }

  /** One line per skill, for the model: what skills.use can load (Claude-style: the body only when used). */
  index(projectId?: string): string | undefined {
    const list = this.list(projectId).filter((s) => s.body.trim());
    if (!list.length) return undefined;
    const lines = list.slice(0, 60).map((s) => `- ${s.slug}: ${(s.description || s.name).replace(/\s+/g, " ").slice(0, 200)}`);
    return `Skills you can use. When a request matches one, call skills.use with its name first and follow what it returns; the user can also start one with /name.\n${lines.join("\n")}`;
  }

  get(id: string, projectId?: string): Skill {
    const s = this.list(projectId).find((x) => x.id === id);
    if (!s) throw new SkillError("not_found", `No skill ${id}${id.startsWith("project:") ? " in this chat's project" : ""}.`);
    return s;
  }

  /** The text a skill attachment gives the model: the instructions with the arguments filled in. */
  render(id: string, args: Record<string, string>, projectId?: string): { skill: Skill; text: string } {
    const skill = this.get(id, projectId);
    try {
      return { skill, text: renderSkill(skill, args) };
    } catch (err) {
      throw new SkillError("bad_request", err instanceof Error ? err.message : String(err));
    }
  }

  save(input: SkillInput, createOnly = false): Skill {
    const s = SkillInputSchema.parse(input);
    const dir = s.source === "project" ? this.projectDir(s.projectId) : this.o.userDir;
    // A folder skill (<slug>/SKILL.md) of the same folder is saved in place, keeping its other files.
    const folderFile = dir && !createOnly ? (() => {
      const d = join(dir, s.slug);
      const main = existsSync(d) && statSync(d).isDirectory() ? readdirSync(d).find((x) => x.toLowerCase() === "skill.md") : undefined;
      return main ? join(d, main) : undefined;
    })() : undefined;
    if (folderFile) {
      renderSkill({ name: s.name, body: s.body, arguments: s.arguments.map((a) => ({ ...a, required: false })) }, {});
      writeFileSync(folderFile, formatSkill(s));
      return this.get(`${s.source}:${s.slug}`, s.projectId);
    }
    if (!dir) throw new SkillError("bad_request", s.source === "project" ? "The project has no folder. Set one in the project settings." : "User skills are not available here.");
    // Check the body renders with its declared arguments before saving.
    renderSkill({ name: s.name, body: s.body, arguments: s.arguments.map((a) => ({ ...a, required: false })) }, {});
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${s.slug}.md`);
    const collision = () => new SkillError("bad_request", "A skill with this shortcut already exists. Choose a different shortcut.");
    if (createOnly && readdirSync(dir).some((name) => name.toLowerCase() === `${s.slug}.md`)) throw collision();
    const tmp = join(dir, `.${randomUUID()}.tmp`);
    try {
      writeFileSync(tmp, formatSkill(s), { flag: "wx" });
      if (createOnly) linkSync(tmp, file);
      else renameSync(tmp, file);
    } catch (err) {
      if (createOnly && (err as NodeJS.ErrnoException).code === "EEXIST") throw collision();
      throw err;
    } finally {
      rmSync(tmp, { force: true });
    }
    return this.get(`${s.source}:${s.slug}`, s.projectId);
  }

  delete(id: string, projectId?: string): { ok: true } {
    const s = this.get(id, projectId);
    if (s.source === "built-in" || !s.path) throw new SkillError("bad_request", "Built-in skills cannot be deleted.");
    if (s.claude) throw new SkillError("bad_request", "This skill is in a Claude Code skills folder: change or delete it there.");
    // A folder skill: only its SKILL.md goes, so the folder stops being a skill and nothing else is lost.
    rmSync(s.path, { force: true });
    return { ok: true };
  }
}
