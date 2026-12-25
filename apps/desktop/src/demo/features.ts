/**
 * The demo's feature switches (FT04): a new install with no IT policy, computed by the same rule as
 * the Core. A switch changes in memory (gone on reload), so the page, the rail and the tabs can be tried.
 */
import { FEATURES, featureById, featureOffMessage, featureRefusing, isFeatureId, resolveFeature, type FeatureId, type FeaturesState } from "@t3lab/protocol";

export const demoFeatures = (user: Partial<Record<FeatureId, boolean>> = {}): FeaturesState => ({
  features: FEATURES.map((f) => ({ id: f.id, ...resolveFeature(f.id, { policy: {}, user }), ...(user[f.id] !== undefined ? { user: user[f.id]! } : {}) })),
});

export interface DemoFeatureSwitches {
  /** The answers to features.get and features.set. `changed`: the list to push after a set, as the Core does. */
  answer(method: string, params: unknown): { result: FeaturesState; changed?: true } | undefined;
  /** A recorded answer made to agree with the switches: the assistant's own on/off setting is the same switch. */
  adjust(method: string, result: unknown): unknown;
  /** The Core's refusal of a method whose function was turned off here; undefined when it may answer. */
  refusal(method: string): { code: "forbidden"; message: string } | undefined;
}

/** The switches of one demo page. */
export function demoFeatureSwitches(): DemoFeatureSwitches {
  const user: Partial<Record<FeatureId, boolean>> = {};
  return {
    answer(method, params) {
      if (method === "features.get") return { result: demoFeatures(user) };
      if (method !== "features.set") return undefined;
      const p = params as { id?: string; on?: boolean };
      if (!p.id || !isFeatureId(p.id) || typeof p.on !== "boolean" || resolveFeature(p.id, { policy: {}, user }).lockedBy) return undefined;
      user[p.id] = p.on;
      return { result: demoFeatures(user), changed: true };
    },
    adjust(method, result) {
      // A source switched off here shows "off" in Settings → Assistant, as the Core's rows do (FT07).
      if (method === "assistant.sources" && Array.isArray(result))
        return (result as { family: string }[]).map((r) => (user[`assistant.source.${r.family}` as FeatureId] === false ? { ...r, off: true } : r));
      return method === "assistant.settings.get" && result && typeof result === "object" && user.assistant !== undefined ? { ...result, enabled: user.assistant } : result;
    },
    refusal(method) {
      // As the Core: a function that is off by default answers until its switch is decided here.
      const r = featureRefusing(method, (id) => (user[id] === undefined && !featureById(id).defaultOn ? { on: true } : resolveFeature(id, { policy: {}, user })));
      return r ? { code: "forbidden", message: featureOffMessage(r.state) } : undefined;
    },
  };
}
