/**
 * The models a native subagent can run on (subagents_run): every provider account with the model
 * ids from its own live list. Never a list in the code. Kept for a minute, because agents_list and
 * subagents_run may ask several times in one run; an account whose list fails or is slow is still
 * offered, with no models, so a model named for it is not checked against a list.
 */
import type { HubModelChoice } from "@t3lab/protocol";
import type { ProviderRegistry } from "../providers/registry.js";

const CACHE_MS = 60_000;
const LIST_TIMEOUT_MS = 5_000;

function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

export function hubModelChoices(providers: ProviderRegistry, o: { cacheMs?: number; timeoutMs?: number } = {}): () => Promise<HubModelChoice[]> {
  let cache: { at: number; value: Promise<HubModelChoice[]> } | undefined;
  return () => {
    if (cache && Date.now() - cache.at < (o.cacheMs ?? CACHE_MS)) return cache.value;
    const value = Promise.all(
      providers.list().map(async (a): Promise<HubModelChoice> => {
        const adapter = providers.get(a.id);
        const models = adapter ? await within(adapter.listModels(), o.timeoutMs ?? LIST_TIMEOUT_MS) : undefined;
        return { accountId: a.id, provider: a.kind, label: a.label, models: (models ?? []).map((m) => m.id) };
      }),
    );
    cache = { at: Date.now(), value };
    return value;
  };
}
