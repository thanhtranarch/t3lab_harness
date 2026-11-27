import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLI_DISCOVERY_FILE } from "@t3lab/protocol";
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
import { HostBridge } from "./bridge/hostBridge.js";
import { RevitServer } from "./tools/revit.js";
import { DrawingIndex } from "./drawings/index.js";
import { DrawingsServer } from "./tools/drawings.js";
import { KnowledgeWorker } from "./worker/knowledge.js";
import { ImproveService } from "./improve/service.js";
import { AcpAgent } from "./agents/acp.js";
import { loadAgentsConfig, type AcpAgentConfig } from "./agents/config.js";
import { AgentRegistry } from "./agents/runtime.js";
import { PermissionEngine } from "./tools/permissions.js";

export const VERSION = "0.2.0";

export interface Core {
  port: number;
  token: string;
  cliToken: string;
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
  drawings?: DrawingIndex;
  knowledge?: KnowledgeWorker;
  /** External agents; tests pass their own. Otherwise read from agents.json (not with db ":memory:"). */
  agents?: AgentRegistry;
  maxSteps?: number;
}

/** Wires the Core together. Tests pass ":memory:" and their own providers and tools. */
export async function startCore(cfg: CoreConfig, opts: CoreOptions = {}): Promise<Core> {
  const db = openDatabase(opts.db ?? cfg.dataDir);
  const store = new Store(db);
  if (store.listProjects().length === 0) store.createProject("General", "");
  const bus = new EventBus(store);
  const providers = opts.providers ?? ProviderRegistry.fromConfig(cfg, opts.secrets ?? envSecrets());

  const knowledge = opts.knowledge ?? new KnowledgeWorker({ projectDir: cfg.knowledgeDir, uv: cfg.uvPath, runtimesDir: join(cfg.dataDir, "runtimes") });
  const drawings = opts.drawings ?? new DrawingIndex({ ocr: knowledge, ...(opts.db ? {} : { ocrDir: join(cfg.dataDir, "ocr") }) });
  let tools = opts.tools;
  let bridge: HostBridge | undefined;
  const mcpConfig: { path: string; error?: string } = { path: cfg.mcpConfigPath };
  if (!tools) {
    tools = new ToolHost();
    tools.add(new FilesServer());
    tools.add(new DrawingsServer(drawings));
    bridge = new HostBridge(cfg.bridgePath);
    await bridge.start();
    if (bridge.error) console.error(`[core] Revit bridge not started: ${bridge.error}`);
    tools.add(new RevitServer(bridge));
    const mcp = loadMcpConfig(cfg.mcpConfigPath);
    if (mcp.error) {
      mcpConfig.error = mcp.error;
      console.error(`[core] MCP config not loaded: ${mcp.error}`);
    }
    for (const s of mcp.servers) tools.add(new McpStdioServer(s));
    await tools.startAll();
  }

  const permissions = new PermissionEngine();
  const cli: { enabled: boolean; discoveryFile?: string } = { enabled: false };
  const improve = new ImproveService(providers, store, opts.db ? {} : { dataDir: cfg.dataDir });
  // External agents from agents.json: one generic ACP client, no code per vendor (5.5).
  const agents = opts.agents ?? new AgentRegistry();
  const agentsConfig: { path: string; error?: string } = { path: cfg.agentsConfigPath };
  const loadedAgents: { agents: AcpAgentConfig[]; error?: string } = opts.agents || opts.db ? { agents: [] } : loadAgentsConfig(cfg.agentsConfigPath);
  if (loadedAgents.error) {
    agentsConfig.error = loadedAgents.error;
    console.error(`[core] agents.json not loaded: ${loadedAgents.error}`);
  }
  for (const a of loadedAgents.agents) agents.add(new AcpAgent(a, { clientVersion: VERSION, ...(cfg.acpRecordDir ? { recordDir: cfg.acpRecordDir } : {}) }));
  const runner = new Runner(store, bus, providers, tools, permissions, { ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), nativeSettings: improve.nativeSettings, agents });
  const server: RunningServer = await startServer({ host: cfg.host, port: cfg.port, token: cfg.token, cliToken: cfg.cliToken, version: VERSION, dataDir: cfg.dataDir, mcpConfig, agentsConfig, cli, store, bus, runner, providers, tools, permissions, drawings, knowledge, improve });

  // Opt-in: let the `t3lab` CLI find this Core. The file holds the token, so it is
  // readable by this user only and removed on exit. Agents the harness starts get
  // T3_CORE_PORT / T3_CORE_TOKEN in their environment instead and need no file.
  let discoveryFile: string | undefined;
  if (cfg.cliAccess && !opts.db) {
    mkdirSync(cfg.dataDir, { recursive: true });
    discoveryFile = join(cfg.dataDir, CLI_DISCOVERY_FILE);
    writeFileSync(discoveryFile, JSON.stringify({ port: server.port, token: cfg.cliToken, pid: process.pid }), { mode: 0o600 });
    chmodSync(discoveryFile, 0o600);
  }
  cli.enabled = cfg.cliAccess;
  if (discoveryFile) cli.discoveryFile = discoveryFile;

  return {
    port: server.port,
    token: cfg.token,
    cliToken: cfg.cliToken,
    store,
    providers,
    tools,
    close: async () => {
      if (discoveryFile) rmSync(discoveryFile, { force: true });
      await server.close();
      await runner.closeSessions();
      await tools.stopAll();
      await bridge?.stop();
      await knowledge.stop();
      db.close();
    },
  };
}
