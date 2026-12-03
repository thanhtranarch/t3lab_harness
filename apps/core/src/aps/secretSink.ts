/**
 * Where the APS refresh token is kept between runs (docs/architecture.md 9.1).
 *
 * In the desktop app the Shell starts the Core with T3_SHELL_SECRETS=1. The Core then sends
 * `T3_SECRET_SET {"name":"APS_REFRESH_TOKEN","value":"…"}` (value null to delete) on its stdout,
 * which only the Shell reads; the Shell writes it to the OS keychain (secrets.rs) and passes it
 * back as the APS_REFRESH_TOKEN environment variable at the next start. The Core never touches
 * the keychain itself. Without the Shell (browser / dev mode) the token lives in memory only.
 */
import type { SecretSource } from "../providers/registry.js";

export const APS_REFRESH_SECRET = "APS_REFRESH_TOKEN";
export const SECRET_LINE = "T3_SECRET_SET ";

export interface SecretSink {
  readonly persistence: "keychain" | "memory";
  /** The value saved by an earlier run, if any. */
  initial(name: string): string | undefined;
  save(name: string, value: string | null): void;
}

/**
 * `source`: where the values saved by an earlier run are read. The Core takes its secrets out of
 * the environment at start (security/secrets.ts) and passes that store; without one, `env`.
 */
export function shellSecretSink(env: NodeJS.ProcessEnv = process.env, write: (line: string) => void = (l) => void process.stdout.write(l), source?: SecretSource): SecretSink {
  if (env.T3_SHELL_SECRETS !== "1") return memorySink();
  return {
    persistence: "keychain",
    initial: (name) => (source ? source.get(name) : env[name]) || undefined,
    save: (name, value) => write(`${SECRET_LINE}${JSON.stringify({ name, value })}\n`),
  };
}

export function memorySink(): SecretSink {
  return { persistence: "memory", initial: () => undefined, save: () => {} };
}
