/**
 * Agent presets (roadmap v2 "agent wizard", Builder → Agents): named native agents with a fixed
 * account and model, reasoning level, harness instructions, tool list, knowledge bases and turn
 * limit. Stored in agent-presets.json in the data folder (memory only in tests).
 *
 * A preset is a native agent with `caps.choosesModel` false: the chat, the Hub, pipelines,
 * parallel runs and the router pick it like an external agent, and it always runs with its own
 * model (the user changes the model in the wizard, not per message). Its `scope` is enforced by
 * the Runner, not by the UI: only allowed tools are offered and run, and knowledge search reads
 * only the chosen bases.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AgentPresetSchema, presetAllowsTool, presetKnowledgeBases, presetModelMode, type AgentDescriptor, type AgentPreset, type ModelPool, type ToolSpec } from "@t3lab/protocol";
import type { AutoPlanner } from "./autoModel.js";
import type { FallbackStore } from "../providers/fallback.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { NativeAgent, type NativeAgentOptions, type NativeSettings } from "./native.js";
import type { AgentRuntime, AgentScope, AgentSession } from "./runtime.js";

/** Turns and tool-result length when neither the preset nor the Assistant's profile sets them. */
const DEFAULT_MAX_STEPS = 16;
const DEFAULT_TOOL_RESULT_CHARS = 50_000;

export interface PresetAgentDeps {
  providers: ProviderRegistry;
  /** Every harness tool; the Runner narrows it to the preset's list for each run. */
  tools: () => ToolSpec[];
  /** The Assistant's profile: the turn limit and tool-result length a preset does not set. */
  base?: () => NativeSettings | undefined;
  fallback?: FallbackStore;
  answerLanguage?: () => string | undefined;
  /** Auto model: picks an Auto preset's model per message. */
  planner?: AutoPlanner;
  /** CLI mode may run tools from scripts (Code Mode): the setting and the IT policy. */
  codeMode?: () => boolean;
  /** LM08: the chat's project is "local only". */
  localOnly?: (conversationId: string) => boolean;
  /** LM08: Auto leaves a local model that sends nothing for this long. */
  slowFirstTokenMs?: () => number;
  /** LM09: small-model profile and worked examples. */
  smallModel?: NativeAgentOptions["smallModel"];
  fewShot?: NativeAgentOptions["fewShot"];
}

export class PresetAgent implements AgentRuntime {
  readonly scope: AgentScope;
  /** Fixed presets: the account and model every turn uses. */
  readonly fixedModel?: { accountId: string; model: string };
  /** Auto presets: the pool the model is picked from per message. */
  readonly autoPool?: ModelPool;
  /** The discipline profile the preset was made from, if any. */
  readonly discipline?: string;
  private readonly inner: NativeAgent;

  constructor(readonly preset: AgentPreset, private readonly deps: PresetAgentDeps) {
    const tools = preset.tools;
    const kb = presetKnowledgeBases(preset.knowledge);
    this.scope = { allowsTool: (t) => presetAllowsTool(tools, t), ...(kb ? { knowledgeBases: kb } : {}) };
    if (presetModelMode(preset) === "auto") this.autoPool = preset.pool;
    else this.fixedModel = { accountId: preset.accountId!, model: preset.model! };
    if (preset.discipline) this.discipline = preset.discipline;
    this.inner = new NativeAgent(deps.providers, deps.tools, {
      settings: () => this.settings(),
      ...(this.fixedModel ? { fixedModel: this.fixedModel } : {}),
      ...(this.autoPool ? { autoPool: this.autoPool } : {}),
      ...(deps.planner ? { planner: deps.planner } : {}),
      ...(deps.fallback ? { fallback: deps.fallback } : {}),
      ...(deps.answerLanguage ? { answerLanguage: deps.answerLanguage } : {}),
      ...(deps.codeMode ? { codeMode: deps.codeMode } : {}),
      ...(deps.localOnly ? { localOnly: deps.localOnly } : {}),
      ...(deps.slowFirstTokenMs ? { slowFirstTokenMs: deps.slowFirstTokenMs } : {}),
      ...(deps.smallModel ? { smallModel: deps.smallModel } : {}),
      ...(deps.fewShot ? { fewShot: deps.fewShot } : {}),
    });
  }

  /** The preset's own instructions and reasoning; its turn limit, else the Assistant's. */
  settings(): NativeSettings {
    const base = this.deps.base?.();
    return {
      instructions: this.preset.instructions,
      reasoning: this.preset.reasoning,
      maxSteps: this.preset.maxSteps ?? base?.maxSteps ?? DEFAULT_MAX_STEPS,
      toolResultChars: base?.toolResultChars ?? DEFAULT_TOOL_RESULT_CHARS,
    };
  }

  get descriptor(): AgentDescriptor {
    const p = this.preset;
    const base = { id: p.id, name: p.name, kind: "native" as const, caps: { choosesModel: false, tools: true, images: true, reasoning: p.reasoning !== "off" }, source: "preset" as const, ...(p.discipline ? { discipline: p.discipline } : {}) };
    if (this.autoPool) {
      // Auto: ready while at least one pool model's account is connected.
      const ready = this.autoPool.models.some((m) => !!this.deps.providers.get(m.accountId));
      return {
        ...base,
        description: p.description || `Auto · ${this.autoPool.models.length} model${this.autoPool.models.length === 1 ? "" : "s"}`,
        status: ready ? "ready" : "unavailable",
        ...(ready ? {} : { detail: "No account of this agent's Auto pool is connected. Pick other models in Builder → Agents." }),
      };
    }
    const accountId = p.accountId ?? "";
    const account = this.deps.providers.account(accountId);
    const missing = !account || !this.deps.providers.get(accountId);
    return {
      ...base,
      description: p.description || `${p.model}${account ? ` · ${account.label}` : ""}`,
      status: missing ? "unavailable" : "ready",
      ...(missing ? { detail: `The provider account "${accountId}" is not connected. Pick another in Builder → Agents.` } : {}),
    };
  }

  async start(): Promise<AgentSession> {
    const s = await this.inner.start();
    if (!this.autoPool) return s;
    // An Auto preset keeps its own reasoning level, like a Fixed one.
    return { ...s, prompt: (input, ctx) => s.prompt({ ...input, reasoning: undefined }, ctx) };
  }
}

/** Presets made in the app, in agent-presets.json. */
export class AgentPresetStore {
  private list: AgentPreset[] = [];
  loadError: string | undefined;

  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { presets?: unknown[] };
      for (const raw of body.presets ?? []) {
        const ok = AgentPresetSchema.safeParse(raw);
        if (ok.success && ok.data.id) this.list.push({ ...ok.data, id: ok.data.id, ...(typeof (raw as { updatedAt?: unknown }).updatedAt === "string" ? { updatedAt: (raw as { updatedAt: string }).updatedAt } : {}) });
      }
    } catch (err) {
      this.loadError = `agent-presets.json could not be read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  all(): AgentPreset[] {
    return [...this.list];
  }

  get(id: string): AgentPreset | undefined {
    return this.list.find((p) => p.id === id);
  }

  save(p: AgentPreset): AgentPreset {
    const saved = { ...p, updatedAt: new Date().toISOString() };
    const i = this.list.findIndex((x) => x.id === p.id);
    if (i >= 0) this.list[i] = saved;
    else this.list.push(saved);
    this.write();
    return saved;
  }

  remove(id: string): boolean {
    const n = this.list.length;
    this.list = this.list.filter((p) => p.id !== id);
    if (this.list.length === n) return false;
    this.write();
    return true;
  }

  private write(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, presets: this.list }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}
