import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

export interface CoreConfig {
  host: "127.0.0.1";
  /** 0 = pick a free port. */
  port: number;
  token: string;
  dataDir: string;
  /** Show the offline mock provider (dev and tests). */
  enableMock: boolean;
  ollamaUrl: string;
  /** JSON file listing MCP servers to start (section 6). */
  mcpConfigPath: string;
}

/** %LOCALAPPDATA%\T3Lab\Harness\data on Windows (docs/architecture.md section 3.4). */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  if (platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "T3Lab", "Harness", "data");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "T3Lab Harness", "data");
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "t3lab-harness", "data");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoreConfig {
  const port = Number(env.T3_CORE_PORT ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`T3_CORE_PORT is not a valid port: ${env.T3_CORE_PORT}`);
  return {
    host: "127.0.0.1",
    port,
    token: env.T3_CORE_TOKEN || randomBytes(24).toString("base64url"),
    dataDir: env.T3_DATA_DIR || defaultDataDir(env),
    enableMock: env.T3_ENABLE_MOCK !== "0",
    ollamaUrl: env.T3_OLLAMA_URL || "http://127.0.0.1:11434/v1",
    mcpConfigPath: env.T3_MCP_CONFIG || join(env.T3_DATA_DIR || defaultDataDir(env), "mcp.json"),
  };
}
