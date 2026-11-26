import { EventBus } from "./bus/bus.js";
import { Store } from "./bus/store.js";
import type { CoreConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { Runner } from "./orchestrator/runner.js";
import { ProviderRegistry, envSecrets, type SecretSource } from "./providers/registry.js";
import { startServer, type RunningServer } from "./api/server.js";
import { loadMcpConfig } from "./tools/config.js";
import { FilesServer } from "./tools/files.js";
import { ToolHost } from "./tools/host.js";
import { McpStdioServer } from "./tools/mcp.js";
import { PermissionEngine } from "./tools/permissions.js";

export const VERSION = "0.2.0";

export interface Core {
  port: number;
  token: string;
  store: Store;
  providers: ProviderRegistry;
  tools: ToolHost;
  close(): Promise<void>;
}

export interface CoreOptions {
  db?: ":memory:";
  providers?: ProviderRegistry;
  secrets?: SecretSource;
  tools?: ToolHost;
  maxSteps?: number;
}

/** Wires the Core together. Tests pass ":memory:" and their own providers and tools. */
export async function startCore(cfg: CoreConfig, opts: CoreOptions = {}): Promise<Core> {
  const db = openDatabase(opts.db ?? cfg.dataDir);
  const store = new Store(db);
  if (store.listProjects().length === 0) store.createProject("General", "");
  const bus = new EventBus(store);
  const providers = opts.providers ?? ProviderRegistry.fromConfig(cfg, opts.secrets ?? envSecrets());

  let tools = opts.tools;
  const mcpConfig: { path: string; error?: string } = { path: cfg.mcpConfigPath };
  if (!tools) {
    tools = new ToolHost();
    tools.add(new FilesServer());
    const mcp = loadMcpConfig(cfg.mcpConfigPath);
    if (mcp.error) {
      mcpConfig.error = mcp.error;
      console.error(`[core] MCP config not loaded: ${mcp.error}`);
    }
    for (const s of mcp.servers) tools.add(new McpStdioServer(s));
    await tools.startAll();
  }

  const permissions = new PermissionEngine();
  const runner = new Runner(store, bus, providers, tools, permissions, opts.maxSteps ? { maxSteps: opts.maxSteps } : {});
  const server: RunningServer = await startServer({ host: cfg.host, port: cfg.port, token: cfg.token, version: VERSION, dataDir: cfg.dataDir, mcpConfig, store, bus, runner, providers, tools, permissions });
  return {
    port: server.port,
    token: cfg.token,
    store,
    providers,
    tools,
    close: async () => {
      await server.close();
      await tools.stopAll();
      db.close();
    },
  };
}
