/**
 * Issues tools for the agent (built in): `issues.list` reads the project's issues (read), and
 * `issues.add` files findings as issues (write: the Permission Engine asks the user before it runs,
 * one approval card for the whole call). Filed issues are the same issues the Issues board, the
 * exports (CSV / PDF / BCF) and the Clashes view show.
 */
import {
  ISSUE_DESCRIPTION_MAX,
  ISSUE_DISCIPLINE_RE,
  ISSUE_LABEL_MAX,
  ISSUE_LABELS_MAX,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  ISSUE_TITLE_MAX,
  ISSUES_ADD_MAX,
  type Issue,
  type IssueDraft,
  type IssueElement,
  type ToolServerInfo,
} from "@t3lab/protocol";
import { z } from "zod";
import type { IssueStore } from "../issues/store.js";
import type { CallContext, IssueStaging, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

/** Rows one list returns when `limit` is not given, and at most. */
const DEFAULT_LIST = 100;
const MAX_LIST = 500;

/** The name of an outside issue tracker an issue mirrors (`revizto`, `acc`, …); also the issue's source kind. */
const EXTERNAL_SYSTEM_RE = /^(?!(?:clash|manual|bcf|agent)$)[a-z][a-z0-9-]{1,23}$/;

/** The outside issue an issue mirrors, if any. */
function externalOf(i: Pick<Issue, "source">): string | undefined {
  const src = i.source as { kind: string; externalId?: unknown };
  return typeof src.externalId === "string" ? `${src.kind}:${src.externalId}` : undefined;
}

const ElementSchema = z
  .object({
    element_id: z.number().int().positive().optional(),
    guid: z.string().trim().min(1).max(64).optional(),
    file: z.string().trim().max(260).optional(),
    name: z.string().trim().max(200).optional(),
  })
  .strict()
  .refine((e) => e.element_id !== undefined || !!e.guid, "each element needs element_id (Revit ElementId) or guid (IFC GlobalId)");

const DraftSchema = z
  .object({
    title: z.string().trim().min(1).max(ISSUE_TITLE_MAX),
    description: z.string().max(ISSUE_DESCRIPTION_MAX).optional(),
    priority: z.enum(ISSUE_PRIORITIES).optional(),
    labels: z.array(z.string().trim().min(1).max(ISSUE_LABEL_MAX)).max(ISSUE_LABELS_MAX).optional(),
    discipline: z.string().regex(ISSUE_DISCIPLINE_RE, "a discipline id: lower-case letters, digits and -").optional(),
    elements: z.array(ElementSchema).max(500).optional(),
    external: z
      .object({
        system: z.string().regex(EXTERNAL_SYSTEM_RE, "a lower-case system name such as revizto"),
        id: z.string().trim().min(1).max(200),
        url: z.string().url().startsWith("https://").max(2000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const AddSchema = z.object({ issues: z.array(DraftSchema).min(1) }).strict();

const ListSchema = z
  .object({
    status: z.enum(ISSUE_STATUSES).optional(),
    discipline: z.string().optional(),
    limit: z.number().int().min(1).max(MAX_LIST).optional(),
  })
  .strict();

type Draft = z.infer<typeof DraftSchema>;

const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
const elementKey = (e: IssueElement) => (e.elementId !== undefined ? `id:${e.elementId}` : e.guid ? `guid:${e.guid}` : "");

/** The same finding: the same title (case and spaces aside) and the same element ids. */
export function findingKey(title: string, elements: IssueElement[]): string {
  return `${norm(title)}\n${[...new Set(elements.map(elementKey).filter(Boolean))].sort().join(",")}`;
}

const toElement = (e: z.infer<typeof ElementSchema>): IssueElement => ({
  ...(e.element_id !== undefined ? { elementId: e.element_id } : {}),
  ...(e.guid ? { guid: e.guid } : {}),
  ...(e.file ? { file: e.file } : {}),
  ...(e.name ? { name: e.name } : {}),
});

const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/");
const elementsText = (els: IssueElement[]) => {
  const ids = els.map((e) => (e.elementId !== undefined ? String(e.elementId) : e.guid ?? "")).filter(Boolean);
  return ids.length > 5 ? `${ids.slice(0, 5).join(", ")} +${ids.length - 5}` : ids.join(", ");
};

/** `issues.list` and `issues.add`: the issues of the chat's project. */
export class IssuesToolServer implements ToolServer {
  readonly id = "issues";
  readonly label = "Issues";
  readonly kind = "builtin" as const;

  constructor(private readonly issues: IssueStore, private readonly projectOf: (conversationId: string) => string | null) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Issues of the chat's project (the Issues board)", toolCount: 2 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "list",
        title: "List issues",
        description:
          "Issues of this project (clashes made into issues, findings of checks, review notes): id, title, status, priority, discipline, assignee, due date and the element ids. Filter by status and discipline (a discipline profile id such as \"arc\" or \"mep\").",
        inputSchema: {
          type: "object",
          properties: {
            status: { type: "string", enum: [...ISSUE_STATUSES] },
            discipline: { type: "string", description: "Discipline profile id" },
            limit: { type: "integer", minimum: 1, maximum: MAX_LIST, description: `Most issues to return, default ${DEFAULT_LIST}` },
          },
          additionalProperties: false,
        },
        risk: "read",
        // Issue text can come from imported clash reports and other agents: outside content (9.5).
        externalContent: true,
      },
      {
        name: "add",
        title: "File issues",
        description:
          `File findings as issues in this project, so a check ends in tasks the team can track (the Issues board). Up to ${ISSUES_ADD_MAX} issues per call; the user approves the whole call once. ` +
          "Each issue: a short title, a description that says what is wrong, where and the suggested fix, a priority, labels, the discipline profile id, and the elements it is about by Revit ElementId (element_id) or IFC GlobalId (guid). " +
          "An issue with the same title and the same elements as one already filed is skipped. List the issues first when you are not sure what is filed. " +
          "When the issue mirrors one in an outside tracker (a Revizto issue or clash read with the revizto tools), give external { system: \"revizto\", id, url }: the board then shows Revizto as its source, and the same outside id is never filed twice.",
        inputSchema: {
          type: "object",
          properties: {
            issues: {
              type: "array",
              minItems: 1,
              maxItems: ISSUES_ADD_MAX,
              items: {
                type: "object",
                properties: {
                  title: { type: "string", maxLength: ISSUE_TITLE_MAX },
                  description: { type: "string" },
                  priority: { type: "string", enum: [...ISSUE_PRIORITIES], description: "Default normal" },
                  labels: { type: "array", items: { type: "string" } },
                  discipline: { type: "string", description: "Discipline profile id, lower-case (\"arc\", \"str\", \"mep\")" },
                  external: {
                    type: "object",
                    description: "The outside issue this mirrors, e.g. { system: \"revizto\", id: \"1234\", url }",
                    properties: {
                      system: { type: "string", description: "Lower-case tracker name, e.g. revizto" },
                      id: { type: "string", description: "The issue or clash id in that tracker" },
                      url: { type: "string", description: "https link to it, if the tracker gave one" },
                    },
                    required: ["system", "id"],
                    additionalProperties: false,
                  },
                  elements: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        element_id: { type: "integer", description: "Revit ElementId" },
                        guid: { type: "string", description: "IFC GlobalId" },
                        file: { type: "string", description: "Model file the element is in" },
                        name: { type: "string" },
                      },
                      additionalProperties: false,
                    },
                  },
                },
                required: ["title"],
                additionalProperties: false,
              },
            },
          },
          required: ["issues"],
          additionalProperties: false,
        },
        risk: "write",
        // A website (web connector, mode Ask) only stages it: the issues wait in the chat's change set for Apply.
        webStaged: true,
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "list" && name !== "add") return fail(`Unknown tool: issues.${name}`);
    const projectId = this.projectOf(ctx.conversationId);
    if (!projectId) return fail("This chat has no project. Issues belong to a project.");
    return name === "list" ? this.list(projectId, raw) : this.add(projectId, raw, ctx);
  }

  private list(projectId: string, raw: unknown): ToolOutput {
    const parsed = ListSchema.safeParse(raw ?? {});
    if (!parsed.success) return fail(zodText(parsed.error));
    const a = parsed.data;
    const all = this.issues.list(projectId);
    const hit = all.filter((i) => (!a.status || i.status === a.status) && (!a.discipline || i.discipline === a.discipline.trim().toLowerCase()));
    if (!all.length) return ok("This project has no issues yet.");
    const limit = a.limit ?? DEFAULT_LIST;
    const rows = hit.slice(0, limit).map((i) => `| ${i.id} | ${cell(i.title)} | ${i.status} | ${i.priority} | ${i.discipline ?? ""} | ${cell(i.assignee)} | ${i.dueDate ?? ""} | ${elementsText(i.elements)} |`);
    return ok([
      `${hit.length} of ${all.length} issue(s) match${hit.length > limit ? `, first ${limit} shown` : ""}.`,
      "",
      "| id | title | status | priority | discipline | assignee | due | elements |",
      "|---|---|---|---|---|---|---|---|",
      ...rows,
    ].join("\n"));
  }

  private async stage(staging: IssueStaging, drafts: Draft[]): Promise<ToolOutput> {
    const { staged, skipped } = await staging.stage(
      drafts.map((d) => ({
        title: d.title,
        description: d.description ?? "",
        priority: d.priority ?? "normal",
        labels: [...new Set(d.labels ?? [])],
        elements: (d.elements ?? []).map(toElement),
        ...(d.discipline ? { discipline: d.discipline } : {}),
      })),
    );
    const lines = [
      staged.length ? `Staged ${staged.length} issue(s) for review (not filed yet):` : "No new issue was staged.",
      ...staged.map((i) => `- ${i.draft.title}`),
      skipped.length ? `Skipped ${skipped.length} already filed or staged (same title and elements): ${skipped.map((t) => `"${t}"`).join(", ")}.` : "",
    ].filter(Boolean);
    return ok(lines.join("\n"));
  }

  private add(projectId: string, raw: unknown, ctx: CallContext): ToolOutput | Promise<ToolOutput> {
    const count = (raw as { issues?: unknown } | null)?.issues;
    if (Array.isArray(count) && count.length > ISSUES_ADD_MAX) return fail(`${count.length} issues in one call; at most ${ISSUES_ADD_MAX}. Nothing was filed. Split them over several calls.`);
    const parsed = AddSchema.safeParse(raw ?? {});
    if (!parsed.success) return fail(`Nothing was filed: ${zodText(parsed.error)}`);
    // A website's call (web connector, mode Ask) is only staged: the issues are filed when the user presses Apply.
    if (ctx.issueStaging) return this.stage(ctx.issueStaging, parsed.data.issues);
    const existing = this.issues.list(projectId);
    const seen = new Set(existing.map((i) => findingKey(i.title, i.elements)));
    const seenExternal = new Set(existing.map(externalOf).filter((x): x is string => !!x));
    const fresh: Omit<Issue, "id" | "createdAt" | "projectId">[] = [];
    const skipped: string[] = [];
    for (const d of parsed.data.issues) {
      const elements = (d.elements ?? []).map(toElement);
      const key = findingKey(d.title, elements);
      const ext = d.external ? `${d.external.system}:${d.external.id}` : undefined;
      if (seen.has(key) || (ext && seenExternal.has(ext))) {
        skipped.push(d.title);
        continue;
      }
      seen.add(key);
      if (ext) seenExternal.add(ext);
      fresh.push(draft(d, elements, ctx));
    }
    const made = fresh.length ? this.issues.add(projectId, fresh) : [];
    const lines = [
      made.length ? `Filed ${made.length} issue(s):` : "No new issue was filed.",
      ...made.map((i) => `- ${i.id}: ${i.title}`),
      skipped.length ? `Skipped ${skipped.length} already filed (same title and elements, or the same outside id): ${skipped.map((t) => `"${t}"`).join(", ")}.` : "",
    ].filter(Boolean);
    return ok(lines.join("\n"));
  }
}

/** The text of a staged draft, as the review shows it. */
export function draftText(d: IssueDraft): string {
  const els = elementsText(d.elements);
  return [`Title: ${d.title}`, `Priority: ${d.priority}`, d.discipline ? `Discipline: ${d.discipline}` : "", d.labels.length ? `Labels: ${d.labels.join(", ")}` : "", els ? `Elements: ${els}` : "", "", d.description].filter((l, i) => l || i === 5).join("\n").trimEnd();
}

function draft(d: Draft, elements: IssueElement[], ctx: CallContext): Omit<Issue, "id" | "createdAt" | "projectId"> {
  return {
    title: d.title,
    description: d.description ?? "",
    status: "open",
    priority: d.priority ?? "normal",
    labels: [...new Set(d.labels ?? [])],
    elements,
    ...(d.discipline ? { discipline: d.discipline } : {}),
    source: d.external
      ? { kind: d.external.system, externalId: d.external.id, ...(d.external.url ? { url: d.external.url } : {}), conversationId: ctx.conversationId, ...(ctx.runId ? { runId: ctx.runId } : {}) }
      : { kind: "agent", conversationId: ctx.conversationId, ...(ctx.runId ? { runId: ctx.runId } : {}) },
    createdBy: ctx.actorLabel?.trim() || "Agent",
  };
}

function zodText(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; ");
}
