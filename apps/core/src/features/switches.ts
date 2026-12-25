import {
  FEATURES, featureById, featureOffMessage, featureRefusing, resolveFeature,
  type FeatureContext, type FeatureId, type FeaturesState, type FeatureState, type ItPolicy, type RpcError,
} from "@t3lab/protocol";
import type { FeatureAudit, FeatureStore } from "./store.js";

/** The existing setting of a feature with `store: "own"`: the only place its switch is kept. */
export interface OwnSwitch {
  get(): boolean;
  /** Throws when the feature refuses (a notice to accept, no network address, …). */
  set(on: boolean): void | Promise<void>;
}

/** A switch that cannot be changed now. The server sends the code and the text. */
export class FeatureSwitchError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface FeatureChange {
  /** The features that went on or off. Empty when only a lock changed. */
  changed: FeatureId[];
  state: FeaturesState;
}

export interface FeatureSwitchesDeps {
  store: FeatureStore;
  audit?: Pick<FeatureAudit, "add" | "auditBetween">;
  policy: () => ItPolicy;
  /** The person's role and the Owner's team-wide off list (FT12); empty without a roles file in force. */
  role?: (id: FeatureId) => Pick<FeatureContext, "role" | "team">;
  /** The features that keep their own setting; one that this Core does not have counts as undecided. */
  own?: Partial<Record<FeatureId, OwnSwitch>>;
}

/**
 * Under the IT policy these two keep the answers the IT guide documents (docs/it-deployment.md section 5):
 * schedules can still be listed and edited and Run now is recorded as skipped; a Teams post answers
 * `reason: "policy"`. Their services refuse the work itself. The user's switch goes through the gate as for the others.
 */
const POLICY_ANSWERS_ITSELF: ReadonlySet<FeatureId> = new Set<FeatureId>(["schedules", "teamsPosts"]);

const CODES: ReadonlySet<string> = new Set<RpcError["code"]>(["forbidden", "bad_request", "not_found"]);

/**
 * The feature switches of this Core: what is on now, the gate of handle() and the user's changes.
 * The project layer (FT11) is not asked here: these switches are for the whole PC.
 */
export class FeatureSwitches {
  private readonly listeners = new Set<(c: FeatureChange) => void | Promise<void>>();
  private last: FeaturesState | undefined;

  constructor(private readonly d: FeatureSwitchesDeps) {}

  private user(id: FeatureId): boolean | undefined {
    return featureById(id).store === "own" ? this.d.own?.[id]?.get() : this.d.store.get(id);
  }

  private resolve(id: FeatureId): FeatureState {
    const user: Partial<Record<FeatureId, boolean>> = {};
    // The feature and every parent above it.
    for (let x: FeatureId | undefined = id; x; x = featureById(x).needs) {
      const v = this.user(x);
      if (v !== undefined) user[x] = v;
    }
    return resolveFeature(id, { policy: this.d.policy(), ...this.d.role?.(id), user });
  }

  on(id: FeatureId): boolean {
    return this.resolve(id).on;
  }

  /**
   * The state the Core acts on. The same as `resolve`, but for the four Labs features (off by default,
   * kept here) while nobody decided: an install updated from a version that kept their switch in the
   * browser goes on as before until the app has moved that switch here (FT09), which it does at its
   * first start. A decided switch, and every lock, count as they are.
   */
  private acted(id: FeatureId): FeatureState {
    const s = this.resolve(id);
    const f = featureById(id);
    return !s.on && !s.lockedBy && !f.defaultOn && f.store === "features" && this.d.store.get(id) === undefined ? { on: true } : s;
  }

  /** Whether the Core does a feature's work now (the gate's answer; see `acted`). */
  active(id: FeatureId): boolean {
    return this.acted(id).on;
  }

  state(): FeaturesState {
    return {
      features: FEATURES.map((f) => {
        const user = this.user(f.id);
        return { id: f.id, ...this.resolve(f.id), ...(user !== undefined ? { user } : {}) };
      }),
    };
  }

  /** The error text when a switch refuses this method now; undefined when it may run. */
  refusal(method: string): string | undefined {
    const r = featureRefusing(method, (id) => this.acted(id));
    if (!r || (r.state.lockedBy === "policy" && POLICY_ANSWERS_ITSELF.has(r.id))) return undefined;
    return featureOffMessage(r.state);
  }

  /** The user's switch. Refused while a higher layer locks it; one audit row when the feature went on or off. */
  async set(id: FeatureId, on: boolean): Promise<FeaturesState> {
    const before = this.resolve(id);
    if (before.lockedBy) throw new FeatureSwitchError("forbidden", featureOffMessage(before));
    this.last ??= this.state();
    if (featureById(id).store === "own") await this.setOwn(id, on);
    else this.d.store.set(id, on);
    const after = this.on(id);
    if (after !== before.on) this.d.audit?.add(id, before.on, after);
    await this.refresh();
    return this.state();
  }

  private async setOwn(id: FeatureId, on: boolean): Promise<void> {
    const own = this.d.own?.[id];
    if (!own) throw new FeatureSwitchError("not_found", "This feature is not available in this Core");
    if (own.get() === on) return;
    try {
      await own.set(on);
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      throw new FeatureSwitchError(typeof code === "string" && CODES.has(code) ? (code as RpcError["code"]) : "internal", err instanceof Error ? err.message : String(err));
    }
  }

  /** Called after each change of a feature or its lock, in the order added; awaited one after the other. */
  onChange(listener: (c: FeatureChange) => void | Promise<void>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Compares with the last known state and tells the listeners. Called after the IT policy or a
   * feature's own setting changed; the first call only notes the state.
   */
  async refresh(): Promise<void> {
    const prev = this.last;
    const state = this.state();
    this.last = state;
    if (!prev || JSON.stringify(prev) === JSON.stringify(state)) return;
    const was = new Map(prev.features.map((f) => [f.id, f.on]));
    const changed = state.features.filter((f) => was.get(f.id) !== f.on).map((f) => f.id);
    for (const l of [...this.listeners]) {
      try {
        await l({ changed, state });
      } catch (err) {
        console.error(`[core] Applying a feature switch failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** The trail of changes for audit.list. */
  get auditTrail(): Pick<FeatureAudit, "auditBetween"> | undefined {
    return this.d.audit;
  }
}
