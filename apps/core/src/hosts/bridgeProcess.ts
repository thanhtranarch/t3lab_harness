/**
 * Starts a host's MCP bridge (bridge.py in %APPDATA%\<dataDir>) as a child process and connects to it
 * over stdio: the HostMcpClientFactory of an MCP host (Archicad). The bridge reads its lane and agent
 * from the environment variables the descriptor names (hostBridgeEnv).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";
import type { HostDescriptor } from "@t3lab/protocol";
import type { HostMcpClient, HostMcpClientFactory } from "./adapter.js";

export interface PythonCommand {
  command: string;
  args: string[];
}

/** Where Python is looked for, in order. */
export const DEFAULT_PYTHONS: PythonCommand[] = process.platform === "win32"
  ? [
      { command: "py", args: ["-3"] },
      { command: "python", args: [] },
      // the embeddable one the T3Lab MCP installer sets up on a PC without Python
      ...(process.env.LOCALAPPDATA ? [{ command: join(process.env.LOCALAPPDATA, "T3LabMCP", "python", "python.exe"), args: [] }] : []),
    ]
  : [{ command: "python3", args: [] }, { command: "python", args: [] }];

export function bridgeFactory(d: HostDescriptor, o: { appData: string; pythons?: PythonCommand[]; version?: string }): HostMcpClientFactory {
  const bridge = join(o.appData, d.dataDir, d.mcp.bridge);
  return async (env) => {
    let last: unknown;
    for (const py of o.pythons ?? DEFAULT_PYTHONS) {
      const transport = new StdioClientTransport({ command: py.command, args: [...py.args, bridge], env: { ...getDefaultEnvironment(), ...env }, stderr: "ignore" });
      const client = new Client({ name: "t3lab-harness", version: o.version ?? "0.0.0" });
      try {
        await client.connect(transport);
        const c: HostMcpClient = {
          listTools: async () => (await client.listTools()) as never,
          callTool: async (p, opt) => (await client.callTool(p, undefined, opt?.timeout !== undefined ? { timeout: opt.timeout } : undefined)) as never,
          close: () => client.close(),
        };
        return c;
      } catch (e) {
        last = e;
        await client.close().catch(() => {});
      }
    }
    throw new Error(`The ${d.app} bridge could not be started: ${last instanceof Error ? last.message : String(last)}`);
  };
}
