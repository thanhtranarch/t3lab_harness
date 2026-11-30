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
import { AgentPresetSchema, presetAllowsTool, presetKnowledgeBases, type AgentDescriptor, type AgentPreset, type ToolSpec } from "@t3lab/protocol";
import type { FallbackStore } from "../providers/fallback.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { NativeAgent, type NativeSettings } from "./native.js";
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
}

export class PresetAgent implements AgentRuntime {
  readonly scope: AgentScope;
  readonly fixedModel: { accountId: string; model: string };
  private readonly inner: NativeAgent;

  constructor(readonly preset: AgentPreset, private readonly deps: PresetAgentDeps) {
    const tools = preset.tools;
    const kb = presetKnowledgeBases(preset.knowledge);
    this.scope = { allowsTool: (t) => presetAllowsTool(tools, t), ...(kb ? { knowledgeBases: kb } : {}) };
    this.fixedModel = { accountId: preset.accountId, model: preset.model };
    this.inner = new NativeAgent(deps.providers, deps.tools, {
      settings: () => this.settings(),
      fixedModel: this.fixedModel,
      ...(deps.fallback ? { fallback: deps.fallback } : {}),
      ...(deps.answerLanguage ? { answerLanguage: deps.answerLanguage } : {}),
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
    const account = this.deps.providers.account(p.accountId);
    const missing = !account || !this.deps.providers.get(p.accountId);
    return {
      id: p.id,
      name: p.name,
      kind: "native",
      description: p.description || `${p.model}${account ? ` · ${account.label}` : ""}`,
      caps: { choosesModel: false, tools: true, images: true, reasoning: p.reasoning !== "off" },
      status: missing ? "unavailable" : "ready",
      ...(missing ? { detail: `The provider account "${p.accountId}" is not connected. Pick another in Builder → Agents.` } : {}),
      source: "preset",
    };
  }

  start(): Promise<AgentSession> {
    return this.inner.start();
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
