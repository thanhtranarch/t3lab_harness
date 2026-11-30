/**
 * Skills (`$` in the composer). A skill is a Markdown file with front matter; see
 * packages/protocol/src/skills.ts for the format. Three places, listed in this order:
 *   project: <project folder>/.t3lab/skills/<slug>.md   (shared with the team through the folder)
 *   user:    <data>/skills/<slug>.md
 *   built-in: BUILTIN_SKILLS below (examples; copy one to change it)
 * Only the person at the desktop creates, edits and deletes skills (`skills.save` / `skills.delete`
 * are UI-token only). Devices and agents only use them, by sending a message with a skill
 * attachment that the Core resolves here.
 */
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { MAX_SKILL_CHARS, SKILL_SLUG, SkillInputSchema, renderSkill, type Skill, type SkillArgument, type SkillInput, type SkillSource } from "@t3lab/protocol";
import { BUILTIN_SKILLS } from "./builtin.js";

export class SkillError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "forbidden", message: string) {
    super(message);
  }
}

const MAX_FILE = 64 * 1024;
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
    for (const line of m[1]!.split("\n")) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      if (top) {
        flush();
        inArgs = top[1] === "arguments";
        if (!inArgs) meta[top[1]!] = unquote(top[2]!);
        continue;
      }
      const item = /^\s*-\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      const field = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      if (inArgs && item) {
        flush();
        cur = { [item[1]!]: unquote(item[2]!) };
      } else if (inArgs && field && cur) cur[field[1]!] = unquote(field[2]!);
      else warnings.push(`line not understood: ${line.trim().slice(0, 60)}`);
    }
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
  /** The project folder of a project id. */
  projectFolder: (projectId: string) => string | null | undefined;
}

export class SkillStore {
  constructor(private readonly o: SkillStoreOptions) {}

  private projectDir(projectId?: string): string | undefined {
    const root = projectId ? this.o.projectFolder(projectId) : undefined;
    return root ? join(root, ".t3lab", "skills") : undefined;
  }

  private readDir(dir: string | undefined | null, source: SkillSource): Skill[] {
    if (!dir || !existsSync(dir)) return [];
    const out: Skill[] = [];
    for (const f of readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".md")).sort().slice(0, MAX_SKILLS)) {
      const slug = f.slice(0, -3).toLowerCase();
      if (!SKILL_SLUG.test(slug)) continue;
      const file = join(dir, f);
      try {
        if (statSync(file).size > MAX_FILE) continue;
        out.push(parseSkill(readFileSync(file, "utf8"), slug, source, file));
      } catch {
        // unreadable file skipped
      }
    }
    return out;
  }

  /** Project skills, then the user's, then the built-in ones. */
  list(projectId?: string): Skill[] {
    const builtin = BUILTIN_SKILLS.map((b) => parseSkill(b.text, b.slug, "built-in"));
    return [...this.readDir(this.projectDir(projectId), "project"), ...this.readDir(this.o.userDir, "user"), ...builtin];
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
    rmSync(s.path, { force: true });
    return { ok: true };
  }
}
