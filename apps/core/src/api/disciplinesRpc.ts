/**
 * The discipline RPCs (BIM focus plan, T08): list, save, remove and reset the profiles in
 * disciplines.json, and "make agents": one agent preset `preset-disc-<id>` per profile, with the
 * account and model the user picked from the provider's live list. Every method but
 * disciplines.list is the person at the desktop's (USER_ONLY_METHODS); a paired device may list.
 */
import { AgentPresetSchema, DisciplinesRequestSchemas, disciplinePreset, disciplinePresetId, type AgentPreset, type DisciplinesResults, type RpcError } from "@t3lab/protocol";
import type { z } from "zod";
import { DisciplineError, type DisciplineStore } from "../disciplines/store.js";

export const isDisciplinesRpc = (m: string) => m.startsWith("disciplines.");

/** What the RPCs work with (server.ts fills it from the preset store and the provider registry). */
export interface DisciplinesService {
  store: DisciplineStore;
  /** The model ids of the account's live list; undefined when there is no such account. */
  models(accountId: string): Promise<string[] | undefined>;
  /** A saved agent preset, for an update that keeps the user's other settings. */
  getPreset(id: string): AgentPreset | undefined;
  /** Saves (adds or updates) a preset with its id through the preset store, with the checks of agentPresets.save. */
  savePreset(preset: AgentPreset): Promise<AgentPreset>;
}

export class DisciplinesRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

type P<M extends keyof typeof DisciplinesRequestSchemas> = z.infer<(typeof DisciplinesRequestSchemas)[M]>;

async function makeAgents(s: DisciplinesService, q: P<"disciplines.makeAgents">): Promise<AgentPreset[]> {
  const ids = [...new Set(q.ids)];
  const profiles = ids.map((id) => {
    const p = s.store.get(id);
    if (!p) throw new DisciplinesRpcError("not_found", `Unknown discipline: ${id}`);
    return p;
  });
  // The model must be one the account offers now (its live list), never a guess.
  const models = await s.models(q.accountId);
  if (!models) throw new DisciplinesRpcError("not_found", `Unknown provider account: ${q.accountId}`);
  if (!models.includes(q.model)) throw new DisciplinesRpcError("bad_request", `The model "${q.model}" is not in the model list of this account. Pick one from the list.`);
  const out: AgentPreset[] = [];
  for (const profile of profiles) {
    const made = disciplinePreset(profile, { accountId: q.accountId, model: q.model });
    const have = s.getPreset(disciplinePresetId(profile.id));
    // An update keeps what the user set on the agent (reasoning, knowledge, turn limit); the
    // profile sets name, text, model and tools.
    const { updatedAt: _u, ...kept } = have ?? ({} as Partial<AgentPreset>);
    const parsed = AgentPresetSchema.safeParse({ ...kept, ...made });
    if (!parsed.success) throw new DisciplinesRpcError("bad_request", `${profile.code}: ${parsed.error.issues[0]?.message ?? "invalid agent"}`);
    out.push(await s.savePreset({ ...parsed.data, id: made.id }));
  }
  return out;
}

export async function disciplinesRpc(d: { disciplines?: DisciplinesService }, method: string, raw: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  const s = d.disciplines;
  if (!s) throw new DisciplinesRpcError("internal", "Discipline profiles are not available in this setup");
  const schema = (DisciplinesRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new DisciplinesRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new DisciplinesRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const p = parsed.data as Record<string, unknown>;
  try {
    switch (method) {
      case "disciplines.list":
        return s.store.list() satisfies DisciplinesResults["disciplines.list"];
      case "disciplines.save":
        return s.store.save((p as P<"disciplines.save">).profile) satisfies DisciplinesResults["disciplines.save"];
      case "disciplines.remove": {
        const id = (p as P<"disciplines.remove">).id;
        if (!s.store.remove(id)) throw new DisciplinesRpcError("not_found", `Unknown discipline: ${id}`);
        return { ok: true } satisfies DisciplinesResults["disciplines.remove"];
      }
      case "disciplines.reset":
        return s.store.reset() satisfies DisciplinesResults["disciplines.reset"];
      case "disciplines.makeAgents":
        return (await makeAgents(s, p as P<"disciplines.makeAgents">)) satisfies DisciplinesResults["disciplines.makeAgents"];
      default:
        throw new DisciplinesRpcError("unknown_method", `Unknown method: ${method}`);
    }
  } catch (err) {
    if (err instanceof DisciplineError) throw new DisciplinesRpcError(err.code, err.message);
    throw err;
  }
}
