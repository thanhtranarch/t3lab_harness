/**
 * skills.use: how the model loads a skill, as in Claude. The context lists every skill in one line
 * (SkillStore.index); when a request matches one, the model calls skills.use with its name and gets
 * the instructions (arguments filled in) and the files of its folder; with `file` it reads one of
 * those files (a reference, a template, a script to show). Reading only, inside the skill's folder.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { renderSkill, type ToolServerInfo } from "@t3lab/protocol";
import type { SkillStore } from "../skills/skills.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const MAX_FILE_CHARS = 100_000;
const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

export class SkillsToolServer implements ToolServer {
  readonly id = "skills";
  readonly label = "Skills";
  readonly kind = "builtin" as const;

  constructor(private readonly skills: SkillStore, private readonly projectOf: (conversationId: string) => string | undefined) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Loads a skill's instructions and files when a request matches it", toolCount: 1 };
  }

  listTools(): ToolDef[] {
    return [{
      name: "use",
      title: "Use a skill",
      description: "Loads a skill listed under \"Skills you can use\": its instructions with the arguments filled in, and the files of its folder. Call it before doing a task a skill covers, then follow the instructions. With `file`, returns one file of the skill's folder.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "The skill's name from the list, e.g. check-sheet-naming" },
          args: { type: "object", additionalProperties: { type: "string" }, description: "Values for the skill's arguments, when it has any" },
          file: { type: "string", description: "A file of the skill's folder to read, as listed by an earlier call" },
        },
        required: ["name"],
        additionalProperties: false,
      },
      risk: "read",
    }];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "use") return fail(`Unknown tool: skills.${name}`);
    const a = (raw ?? {}) as { name?: unknown; args?: unknown; file?: unknown };
    const slug = typeof a.name === "string" ? a.name.trim().replace(/^[/$]/, "").toLowerCase() : "";
    if (!slug) return fail("Give the skill's name.");
    const projectId = this.projectOf(ctx.conversationId);
    const skill = this.skills.list(projectId).find((s) => s.slug === slug);
    if (!skill) return fail(`No skill "${slug}". Skills: ${this.skills.list(projectId).map((s) => s.slug).join(", ") || "none"}.`);

    if (typeof a.file === "string" && a.file.trim()) {
      if (!skill.path || !skill.files?.length) return fail(`${slug} has no files besides its instructions.`);
      const dir = dirname(skill.path);
      const target = resolve(dir, a.file.trim());
      const rel = relative(dir, target);
      if (rel.startsWith("..") || rel.startsWith(sep) || !skill.files.includes(rel.split(sep).join("/"))) return fail(`${a.file} is not a file of ${slug}. Files: ${skill.files.join(", ")}.`);
      try {
        if (!realpathSync(target).startsWith(realpathSync(dir))) return fail("The file is outside the skill's folder.");
        if (statSync(target).size > MAX_FILE_CHARS * 4) return fail("The file is too large to read here.");
        const text = readFileSync(target, "utf8");
        return ok(text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n… cut at ${MAX_FILE_CHARS} characters` : text);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    }

    const args = a.args && typeof a.args === "object" ? Object.fromEntries(Object.entries(a.args as Record<string, unknown>).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, (v as string).trim()]).filter(([, v]) => v)) : {};
    let text: string;
    try {
      text = renderSkill(skill, args);
    } catch (err) {
      const need = skill.arguments.map((x) => `${x.name}${x.required ? " (required)" : ""}${x.description ? `: ${x.description}` : ""}`).join("; ");
      return fail(`${err instanceof Error ? err.message : String(err)} Arguments: ${need}. Ask the user for missing values.`);
    }
    const files = skill.files?.length ? `\n\nFiles of this skill (read one with skills.use and "file"): ${skill.files.join(", ")}` : "";
    return ok(`Skill ${skill.slug} (${skill.name}):\n\n${text}${files}`);
  }
}
