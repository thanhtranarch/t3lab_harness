/**
 * Secrets out of the environment (P2). The Shell hands the Core its keys as environment variables
 * (provider keys, custom server keys, A2A and Builder tool keys, cloud credentials, the APS refresh
 * token, the proxy password). At start the Core moves every one of them into memory and deletes it
 * from `process.env`, so no child process inherits a key it was not given on purpose (childEnv.ts).
 */
import { CLOUD_KEY_PREFIX, CLOUD_PROVIDER_SECRETS } from "@t3lab/protocol";
import type { SecretSource } from "../providers/registry.js";
import { SECRET_ENV } from "./childEnv.js";

/** The older cloud credential names (and their `_ALT` copies), some of which do not look like secrets. */
const CLOUD_NAMES = new Set(Object.values(CLOUD_PROVIDER_SECRETS).flatMap((group) =>
  Object.values(group).flatMap((names: readonly string[]) => names.flatMap((name) => [name, `${name}_ALT`]))));

/** A cloud credential: an older name or a staged `T3_CLOUD_KEY_…` one. */
export const isCloudSecretName = (name: string): boolean => CLOUD_NAMES.has(name) || name.startsWith(CLOUD_KEY_PREFIX);

/**
 * Names that match SECRET_ENV but hold no secret and are read from process.env after start: the
 * Shell's cloud settings snapshot (CloudProviders.load). Children still do not get it (childEnv).
 */
const KEPT = new Set(["T3_CLOUD_SETTINGS"]);

/** A variable that holds a key, a token or a password. */
export const isSecretName = (name: string): boolean => !KEPT.has(name) && (SECRET_ENV.test(name) || isCloudSecretName(name));

/** Secrets read at start, kept in memory. A forgotten one reads as unset from then on. */
export interface SecretStore extends SecretSource {
  forget(name: string): void;
  names(): string[];
}

function storeOf(values: Map<string, string>): SecretStore {
  return {
    get: (name) => values.get(name),
    forget: (name) => void values.delete(name),
    names: () => [...values.keys()],
  };
}

/** Moves every variable `match` calls a secret from `env` into a new store (empty values are dropped). */
export function takeSecrets(env: NodeJS.ProcessEnv = process.env, match: (name: string) => boolean = isSecretName): SecretStore {
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(env)) {
    if (!match(name)) continue;
    if (value) values.set(name, value);
    delete env[name];
  }
  return storeOf(values);
}

/** Everything taken from `process.env` in this process so far. */
const held = new Map<string, string>();

/**
 * The secrets of this process: takes any new ones out of `process.env` (a second Core in the
 * same process, in tests, still sees the keys the first one took) and returns the shared store.
 */
export function processSecrets(): SecretStore {
  const fresh = takeSecrets(process.env);
  for (const name of fresh.names()) held.set(name, fresh.get(name)!);
  return storeOf(held);
}
