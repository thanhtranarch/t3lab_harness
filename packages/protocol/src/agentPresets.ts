/**
 * Agent presets (roadmap v2, "agent wizard", docs/architecture.md 11 screen 15): named native
 * agents the user builds in Builder → Agents. A preset fixes the provider account and model
 * (picked from the provider's live list), the reasoning level, the harness instructions, which
 * harness tools it may use, which knowledge bases its knowledge search may read, and optionally
 * its own model turn limit. Each preset is an agent of kind "native" with caps.choosesModel
 * false: the chat, the Hub, pipelines, parallel runs and the router pick it like an external
 * agent, and it always runs with its own model. The Core enforces the tool and knowledge lists
 * (the Runner offers and runs only allowed tools; knowledge search reads only the chosen bases).
 */
import { z } from "zod";
import { ModelPoolSchema, MODEL_MODES } from "./autoModel.js";

/** Agent ids of presets start with this, so they never clash with external or process agents. */
export const PRESET_ID_PREFIX = "preset-";

export const AgentPresetToolsSchema = z.object({
  /** all: every harness tool (the default). only: the servers and tool ids below. */
  mode: z.enum(["all", "only"]).default("all"),
  /** Tool servers whose tools are all allowed ("files", "drawings", "revit", "knowledge", "hub", an MCP server id). */
  servers: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
  /** Single tools by model-facing id ("revit__get_elements"). */
  tools: z.array(z.string().trim().min(1).max(64)).max(500).default([]),
  /** Only tools of risk class "read", on top of the list ("all Revit read tools"). */
  readOnly: z.boolean().default(false),
});
export type AgentPresetTools = z.infer<typeof AgentPresetToolsSchema>;

export const AgentPresetKnowledgeSchema = z.object({
  /** all: every knowledge base of the chat's project (the default). only: the bases below. */
  mode: z.enum(["all", "only"]).default("all"),
  kbIds: z.array(z.string().min(1).max(100)).max(200).default([]),
});
export type AgentPresetKnowledge = z.infer<typeof AgentPresetKnowledgeSchema>;

export const AgentPresetBaseSchema = z.object({
  /** Made by the Core on the first save ("preset-<slug>"); kept after that. */
  id: z.string().regex(/^preset-[a-z0-9][a-z0-9_-]{0,47}$/, "preset- and lower-case letters, digits, - and _").optional(),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).default(""),
  /**
   * Auto (the default for new presets): the Core picks a model of `pool` per message and moves up
   * to a stronger one when the cheap one struggles. Fixed: always `accountId` + `model`. Presets
   * saved before Auto existed have no mode and stay Fixed.
   */
  modelMode: z.enum(MODEL_MODES).optional(),
  /** Fixed: provider account and a model id from that provider's live list (never a list in the code). */
  accountId: z.string().min(1).optional(),
  model: z.string().min(1).max(300).optional(),
  /** Auto: the models it may use, the capabilities they need and the quality floor. */
  pool: ModelPoolSchema.optional(),
  reasoning: z.enum(["off", "low", "medium", "high"]).default("off"),
  /** Harness instructions: they replace the Assistant's profile instructions for this agent. */
  instructions: z.string().max(20_000).default(""),
  tools: AgentPresetToolsSchema.default({}),
  knowledge: AgentPresetKnowledgeSchema.default({}),
  /** Run guard override: model turns per run. Unset: the Assistant's profile value. */
  maxSteps: z.number().int().min(1).max(64).optional(),
  /** The discipline profile id this preset was made from (disciplines.ts); unset for other presets. */
  discipline: z.string().max(24).optional(),
});

/** A preset's model mode: Fixed for presets saved before Auto existed. */
export const presetModelMode = (p: { modelMode?: "auto" | "fixed" | undefined }): "auto" | "fixed" => p.modelMode ?? "fixed";

export const AgentPresetSchema = AgentPresetBaseSchema.superRefine((p, ctx) => {
  if (presetModelMode(p) === "fixed") {
    if (!p.accountId || !p.model) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["model"], message: "A Fixed preset needs a provider account and a model" });
  } else if (!p.pool?.models.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pool"], message: "An Auto preset needs at least one model in its pool" });
  }
});
export type AgentPresetInput = z.input<typeof AgentPresetSchema>;
/** A saved preset always has its id. */
export type AgentPreset = z.infer<typeof AgentPresetSchema> & { id: string; updatedAt?: string };

/** The tool fields the allow check reads. */
export interface PresetToolRef {
  id: string;
  server: string;
  risk: string;
}

/** Whether a preset may use a tool: offered to its model and run by the Runner. */
export function presetAllowsTool(t: AgentPresetTools, tool: PresetToolRef): boolean {
  if (t.readOnly && tool.risk !== "read") return false;
  if (t.mode === "all") return true;
  return t.servers.includes(tool.server) || t.tools.includes(tool.id);
}

/** The knowledge bases a preset's search may read; undefined means all of the chat's project. */
export function presetKnowledgeBases(k: AgentPresetKnowledge): string[] | undefined {
  return k.mode === "all" ? undefined : [...k.kbIds];
}

/** A preset id from its name: "preset-" and a slug, with a number when it is taken. */
export function presetIdFor(name: string, taken: (id: string) => boolean): string {
  const slug =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "agent";
  let id = `${PRESET_ID_PREFIX}${slug}`;
  for (let n = 2; taken(id); n++) id = `${PRESET_ID_PREFIX}${slug}-${n}`;
  return id;
}

/** What a wizard test run (agentPresets.test) reports. */
export interface AgentPresetTestResult {
  conversationId: string;
  runId: string;
  status: "finished" | "failed" | "cancelled";
  /** The agent's last answer. */
  answer: string;
  /** Tools the agent called, in order (model-facing ids). */
  toolsUsed: string[];
  error?: string;
}
