/**
 * Recipes (roadmap/y-bim-harness.md BH03–BH05): saved Code Mode scripts with typed inputs, kept as
 * one JSON file each in the project folder's .t3lab/recipes, so a team shares them with the project.
 * Only the user saves one ("Save as recipe" in the run summary; the RPC is UI only), from a
 * harness__code_run call that ran to its end. Running one calls no model: Runner.runRecipe.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CODE_RUN_TOOL,
  RECIPE_DIR,
  RECIPE_ID,
  RECIPE_PREVIEW_FIRST_RUN,
  RECIPE_SCHEMA,
  RecipeSchema,
  literalCandidates,
  parseRecipe,
  parameterize,
  recipeIdFrom,
  recipeInfo,
  recipeRisk,
  resolveRecipeInputs,
  scriptToolRefs,
  type MessageCreatedPayload,
  type Recipe,
  type RecipeDraft,
  type RecipeInfo,
  type RecipeInputValue,
  type RecipeParam,
  type RunStartedPayload,
  type ToolCallPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import type { ToolHost } from "../tools/host.js";
import { SendError, type Runner } from "../orchestrator/runner.js";
import { schemaPin } from "./pin.js";

/** Tools a script may not call (the harness's own and the Hub's): never part of a recipe. */
const NOT_FROM_SCRIPTS = /^(harness|hub)__/;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => unknown;

/** The harness__code_run call a recipe is saved from, as the chat's events have it. */
interface ScriptSource {
  conversationId: string;
  projectId: string | null;
  runId: string;
  callId: string;
  script: string;
  /** Tools the script called, in order of first call. */
  called: string[];
  model?: string;
  /** The user's message of that run. */
  userText: string;
}

export interface SaveRecipeInput {
  conversationId: string;
  callId: string;
  title: string;
  description?: string;
  id?: string;
  params: RecipeParam[];
  replace?: boolean;
}

export class RecipeService {
  /** Recipes (project:id) with a run that ended without an error since the Core started: RECIPE_PREVIEW_FIRST_RUN. */
  private readonly ranOk = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly runner: Runner,
    private readonly tools: ToolHost | undefined,
  ) {}

  /** The folder a project keeps its recipes in. */
  private folder(projectId: string): string {
    const project = this.store.getProject(projectId);
    if (!project) throw new SendError("not_found", `Unknown project: ${projectId}`);
    if (!project.rootFolder) throw new SendError("bad_request", "This project has no folder, so it has no recipes. Recipes are kept in the project folder's .t3lab/recipes.");
    return join(project.rootFolder, ...RECIPE_DIR.split("/"));
  }

  private file(projectId: string, id: string): string {
    // The id is also the file name: the schema allows lower-case letters, digits and hyphens only.
    if (!RECIPE_ID.test(id)) throw new SendError("bad_request", `Not a recipe id: ${id}`);
    return join(this.folder(projectId), `${id}.json`);
  }

  async list(projectId: string): Promise<RecipeInfo[]> {
    const dir = this.folder(projectId);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const out: RecipeInfo[] = [];
    for (const name of names) {
      if (!name.endsWith(".json") || !RECIPE_ID.test(name.slice(0, -5))) continue;
      const r = await this.read(join(dir, name));
      // A file that is not a recipe (or one a person broke by hand) is left out of the list, not deleted.
      if (r.ok && r.recipe.id === name.slice(0, -5)) out.push(recipeInfo(r.recipe));
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  async get(projectId: string, id: string): Promise<Recipe> {
    const r = await this.read(this.file(projectId, id));
    if (r.ok && r.recipe.id !== id) throw new SendError("bad_request", `The file of recipe "${id}" holds the recipe "${r.recipe.id}": rename the file or fix its id.`);
    if (!r.ok) throw new SendError(r.missing ? "not_found" : "bad_request", r.missing ? `No recipe "${id}" in this project.` : `The file of recipe "${id}" is not a valid ${RECIPE_SCHEMA} recipe: ${r.error}`);
    return r.recipe;
  }

  /** A recipe file, parsed and checked (parseRecipe); `missing` when there is no such file. */
  private async read(path: string): Promise<{ ok: true; recipe: Recipe } | { ok: false; error: string; missing?: boolean }> {
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch {
      return { ok: false, error: "no such file", missing: true };
    }
    return parseRecipe(text);
  }

  /** What "Save as recipe" offers for one harness__code_run call. Reads only. */
  draft(conversationId: string, callId: string): RecipeDraft {
    const src = this.source(conversationId, callId);
    const { tools, missing } = this.toolsOf(src);
    return {
      script: src.script,
      candidates: literalCandidates(src.script),
      tools,
      risk: recipeRisk(tools.map((t) => this.tools?.find(t)?.risk)),
      title: src.userText.split("\n")[0]!.trim().slice(0, 80),
      missing,
    };
  }

  /** Saves a recipe from a harness__code_run call: the user's action (UI only). */
  async save(q: SaveRecipeInput): Promise<Recipe> {
    const src = this.source(q.conversationId, q.callId);
    if (!src.projectId) throw new SendError("bad_request", "Only a chat in a project can save recipes: they are kept in the project folder.");
    const { tools, missing } = this.toolsOf(src);
    if (missing.length) throw new SendError("bad_request", `Not saved: these tools of the script are no longer connected: ${missing.join(", ")}.`);
    let made: { script: string; inputs: Recipe["inputs"] };
    try {
      made = parameterize(src.script, q.params);
    } catch (err) {
      throw new SendError("bad_request", err instanceof Error ? err.message : String(err));
    }
    // Compiled, never run: the inputs must leave a script that still parses.
    try {
      new AsyncFunction("input", "tools", "call", "print", "console", made.script);
    } catch (err) {
      throw new SendError("bad_request", `Not saved: the script does not compile with these inputs (${err instanceof Error ? err.message : String(err)}).`);
    }
    const base = q.id ?? recipeIdFrom(q.title);
    let id = base;
    if (!q.replace) {
      const taken = new Set((await this.list(src.projectId)).map((r) => r.id));
      for (let k = 2; taken.has(id); k++) id = `${base.slice(0, 60)}-${k}`;
    }
    const pins: Record<string, string> = {};
    for (const t of tools) pins[t] = schemaPin(this.tools!.find(t)!.inputSchema);
    const recipe = RecipeSchema.parse({
      schema: RECIPE_SCHEMA,
      id,
      title: q.title.trim(),
      ...(q.description?.trim() ? { description: q.description.trim() } : {}),
      risk: recipeRisk(tools.map((t) => this.tools?.find(t)?.risk)),
      inputs: made.inputs,
      script: made.script,
      pins,
      provenance: { conversationId: src.conversationId, runId: src.runId, callId: src.callId, ...(src.model ? { model: src.model } : {}), savedAt: new Date().toISOString() },
    } satisfies Recipe);
    const dir = this.folder(src.projectId);
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${id}.json`);
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(recipe, null, 2)}\n`, "utf8");
    await rename(tmp, path);
    this.ranOk.delete(`${src.projectId}:${id}`);
    return recipe;
  }

  async delete(projectId: string, id: string): Promise<boolean> {
    const path = this.file(projectId, id);
    try {
      await rm(path);
      this.ranOk.delete(`${projectId}:${id}`);
      return true;
    } catch {
      return false;
    }
  }

  /** Runs a recipe in a chat, without a model. */
  async run(q: { conversationId: string; id: string; inputs: Record<string, RecipeInputValue>; clientRequestId?: string }): Promise<{ runId: string; messageId: string }> {
    const conv = this.store.getConversation(q.conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${q.conversationId}`);
    if (!conv.projectId) throw new SendError("bad_request", "Recipes run in a chat of the project that keeps them.");
    const recipe = await this.get(conv.projectId, q.id);
    const inputs = resolveRecipeInputs(recipe.inputs, q.inputs);
    if (!inputs.ok) throw new SendError("bad_request", inputs.errors.join(" "));
    const shown = Object.entries(inputs.values).map(([k, v]) => `${recipe.inputs.properties[k]?.title ?? k} = ${String(v)}`);
    const text = `Run recipe: ${recipe.title}${shown.length ? ` (${shown.join(", ")})` : ""}`;
    const key = `${conv.projectId}:${recipe.id}`;
    const r = this.runner.runRecipe({
      conversationId: q.conversationId, recipe, values: inputs.values, text,
      ...(q.clientRequestId ? { clientRequestId: q.clientRequestId } : {}),
      ...(RECIPE_PREVIEW_FIRST_RUN && !this.ranOk.has(key) ? { previewFirst: true } : {}),
      onOk: () => this.ranOk.add(key),
    });
    return { runId: r.runId, messageId: r.messageId };
  }

  /** The tools a recipe from this script pins: those it called and those its text names, if connected. */
  private toolsOf(src: ScriptSource): { tools: string[]; missing: string[] } {
    const named = scriptToolRefs(src.script).filter((t) => !NOT_FROM_SCRIPTS.test(t) && !!this.tools?.find(t));
    const tools = [...new Set([...src.called, ...named])].filter((t) => !NOT_FROM_SCRIPTS.test(t));
    const missing = tools.filter((t) => !this.tools?.find(t));
    return { tools: tools.filter((t) => !missing.includes(t)), missing };
  }

  private source(conversationId: string, callId: string): ScriptSource {
    const conv = this.store.getConversation(conversationId);
    if (!conv) throw new SendError("not_found", `Unknown conversation: ${conversationId}`);
    const events = this.store.events(conversationId, 0, ["tool.call", "tool.result", "tool.error", "run.started", "message.created"]);
    const call = events.find((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).callId === callId && (e.payload as ToolCallPayload).toolId === CODE_RUN_TOOL);
    if (!call?.runId) throw new SendError("not_found", "That script is not in this chat.");
    const started = events.find((e) => e.type === "run.started" && e.runId === call.runId)?.payload as RunStartedPayload | undefined;
    if (started?.recipe) throw new SendError("bad_request", `This script is already the recipe "${started.recipe.title}".`);
    const result = events.find((e) => (e.type === "tool.result" || e.type === "tool.error") && (e.payload as ToolResultPayload).callId === callId);
    const rp = result?.payload as ToolResultPayload | undefined;
    if (!rp || rp.isError || rp.script?.error) throw new SendError("bad_request", "Only a script that ran to its end without an error can be saved as a recipe.");
    const code = (call.payload as ToolCallPayload).args as { code?: unknown } | null;
    if (typeof code?.code !== "string" || !code.code.trim()) throw new SendError("bad_request", "That call has no script.");
    const called: string[] = [];
    for (const e of events) {
      if (e.type !== "tool.call") continue;
      const p = e.payload as ToolCallPayload;
      if (p.parentCallId === callId && !called.includes(p.toolId)) called.push(p.toolId);
    }
    const user = events.find((e) => e.type === "message.created" && e.runId === call.runId && (e.payload as MessageCreatedPayload).role === "user")?.payload as MessageCreatedPayload | undefined;
    return {
      conversationId, projectId: conv.projectId, runId: call.runId, callId, script: code.code, called,
      ...(started?.model ? { model: started.model } : {}),
      userText: user?.text ?? "",
    };
  }
}
