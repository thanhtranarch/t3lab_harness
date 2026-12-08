/**
 * Built-in tool server `artifacts` (roadmap/e-artifacts.md 3.1, 3.2): the native agent creates,
 * updates, reads and lists the artifacts of its own chat.
 *
 * - create and update: risk "write" with selfApproval. No approval card in any mode and they run
 *   in Read-only too; a deny rule the user wrote still stops them. An artifact writes no file,
 *   no model and no memory; the safety is the sandboxed frame that shows it.
 * - read and list: risk "read". They return only text runs wrote, so no externalContent.
 * - The tool descriptions are the only instruction to the model.
 */
import { ARTIFACT_MAX_BYTES, ARTIFACT_MAX_BYTES_MERMAID, ARTIFACT_MAX_VERSIONS, ARTIFACT_TITLE_MAX, ARTIFACT_TYPES, ArtifactReadArgsSchema, type Actor, type ToolServerInfo } from "@t3lab/protocol";
import { ArtifactError, type ArtifactService, type ArtifactWho } from "../artifacts/service.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

const id = { type: "string", description: "Artifact id (art_…), from artifacts.create or artifacts.list" };
const kb = (n: number) => `${n / 1024} KB`;

export const ARTIFACT_TOOL_DEFS: ToolDef[] = [
  {
    name: "create",
    title: "Create an artifact",
    description:
      `Makes a standalone piece of content the user sees in a panel next to the chat, with versions: a report (markdown), a table that pastes into Excel (csv with a header row), a chart (one <svg> element), a diagram (mermaid), a small page or calculator (html with inline CSS and JS, no network), or a script (code, with language). ` +
      `Use it for content the user will keep, copy or reuse; answer short things in the chat. The page runs sandboxed and cannot call tools or reach the network; images only as data: URLs. ` +
      `Limits: ${kb(ARTIFACT_MAX_BYTES)} of text (mermaid ${kb(ARTIFACT_MAX_BYTES_MERMAID)}), title ${ARTIFACT_TITLE_MAX} characters on one line. Never put keys, tokens or passwords in it. ` +
      "To change it later, call artifacts.update with its id instead of making a new one.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: ARTIFACT_TITLE_MAX, description: "Short title, one line" },
        type: { type: "string", enum: [...ARTIFACT_TYPES] },
        text: { type: "string", description: "The whole content" },
        language: { type: "string", description: "For type code: the language (python, csharp, javascript …)" },
      },
      required: ["title", "type", "text"],
      additionalProperties: false,
    },
    risk: "write",
    selfApproval: true,
  },
  {
    name: "update",
    title: "Update an artifact",
    description:
      "Makes a new version of an artifact of this chat. Give either `text` (the whole new content) or `replace`: edits applied in order to the latest text, where each `old` must occur exactly once (add surrounding lines to make it unique). " +
      "If an edit does not match, nothing changes and the error names it. Prefer `replace` for small changes. `title` renames it. `baseVersion`: fail if the latest version is another one. " +
      `The last ${ARTIFACT_MAX_VERSIONS} versions are kept.`,
    inputSchema: {
      type: "object",
      properties: {
        id,
        text: { type: "string", description: "The whole new content (instead of replace)" },
        replace: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: { type: "object", properties: { old: { type: "string" }, new: { type: "string" } }, required: ["old", "new"], additionalProperties: false },
          description: "Edits to the latest text (instead of text)",
        },
        title: { type: "string", maxLength: ARTIFACT_TITLE_MAX },
        baseVersion: { type: "integer", minimum: 1 },
      },
      required: ["id"],
      additionalProperties: false,
    },
    risk: "write",
    selfApproval: true,
  },
  {
    name: "read",
    title: "Read an artifact",
    description: "The text of an artifact of this chat, with its version. Without `version`, the latest.",
    inputSchema: { type: "object", properties: { id, version: { type: "integer", minimum: 1 } }, required: ["id"], additionalProperties: false },
    risk: "read",
  },
  {
    name: "list",
    title: "List artifacts",
    description: "The artifacts of this chat: id, type, latest version and title.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    risk: "read",
  },
];

export class ArtifactsServer implements ToolServer {
  readonly id = "artifacts";
  readonly label = "Artifacts";
  readonly kind = "builtin" as const;

  constructor(
    private readonly service: ArtifactService,
    /** The actor of the call's tool.call event (the model or agent); the label is used when missing. */
    private readonly actorOf?: (ctx: CallContext) => Actor | undefined,
  ) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Reports, tables, charts, diagrams and small pages shown next to the chat", toolCount: ARTIFACT_TOOL_DEFS.length };
  }

  listTools(): ToolDef[] {
    return ARTIFACT_TOOL_DEFS;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    try {
      switch (name) {
        case "create": {
          const { artifact, version } = this.service.create(ctx.conversationId, args, this.who(ctx));
          return ok(`Created artifact ${artifact.id} v${version.version} "${artifact.title}"`);
        }
        case "update": {
          const { artifact, version } = this.service.update(ctx.conversationId, args, this.who(ctx));
          return ok(`Updated ${artifact.id} to v${version.version}`);
        }
        case "read": {
          const p = ArtifactReadArgsSchema.safeParse(args);
          if (!p.success) return fail(p.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; "));
          const r = this.service.get(p.data.id, { conversationId: ctx.conversationId, ...(p.data.version ? { version: p.data.version } : {}) });
          const a = r.artifact;
          if (a.deletedAt) return fail(`${a.id} was deleted by the user; its text is gone.`);
          const lang = a.language ? `, ${a.language}` : "";
          return ok(`${a.id} v${r.version} of ${a.latestVersion} (${a.type}${lang}) "${a.title}"\n\n${r.text}`);
        }
        case "list": {
          const all = this.service.list(ctx.conversationId).filter((a) => !a.deletedAt);
          if (!all.length) return ok("No artifacts in this chat.");
          return ok(all.map((a) => `${a.id} ${a.type}${a.language ? ` (${a.language})` : ""} v${a.latestVersion} "${a.title}"`).join("\n"));
        }
        default:
          return fail(`Unknown tool: ${name}`);
      }
    } catch (err) {
      if (err instanceof ArtifactError) return fail(err.message);
      throw err;
    }
  }

  private who(ctx: CallContext): ArtifactWho {
    const author = this.actorOf?.(ctx) ?? { kind: "agent" as const, id: ctx.actorLabel ?? "agent", ...(ctx.actorLabel ? { label: ctx.actorLabel } : {}) };
    return { author, ...(ctx.runId ? { runId: ctx.runId } : {}), ...(ctx.callEventId ? { causedBy: ctx.callEventId } : {}) };
  }
}
