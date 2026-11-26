import { EventBus } from "./bus/bus.js";
import { Store } from "./bus/store.js";
import type { CoreConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { Runner } from "./orchestrator/runner.js";
import { ProviderRegistry, envSecrets, type SecretSource } from "./providers/registry.js";
import { startServer, type RunningServer } from "./api/server.js";

export const VERSION = "0.1.0";

export interface Core {
  port: number;
  token: string;
  store: Store;
  providers: ProviderRegistry;
  close(): Promise<void>;
}

/** Wires the Core together. Tests pass ":memory:" and their own providers. */
export async function startCore(cfg: CoreConfig, opts: { db?: ":memory:"; providers?: ProviderRegistry; secrets?: SecretSource } = {}): Promise<Core> {
  const db = openDatabase(opts.db ?? cfg.dataDir);
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = opts.providers ?? ProviderRegistry.fromConfig(cfg, opts.secrets ?? envSecrets());
  const runner = new Runner(store, bus, providers);
  const server: RunningServer = await startServer({ host: cfg.host, port: cfg.port, token: cfg.token, version: VERSION, dataDir: cfg.dataDir, store, bus, runner, providers });
  return {
    port: server.port,
    token: cfg.token,
    store,
    providers,
    close: async () => {
      await server.close();
      db.close();
    },
  };
}
