/**
 * The tool list of a known add-in release (the fallback in addins.lock.json), from the copy of its
 * tools_snapshot.json in apps/core/test/fixtures/addins (the lock names the file). For the BIM eval
 * set and the contract test only: users get the newest release, and the app takes the list from the
 * running add-in. Not in the bundled Core.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOST_ADDIN_LOCK, HOST_ADDINS, type HostAddinId } from "@t3lab/protocol";
import type { WireTool } from "./client.js";
import { HostToolServer, type HostConnection } from "./tools.js";

export function pinnedSnapshot(id: HostAddinId): WireTool[] {
  const file = fileURLToPath(new URL(`../../test/fixtures/addins/${HOST_ADDIN_LOCK[id].snapshotFixture}`, import.meta.url));
  return (JSON.parse(readFileSync(file, "utf8")) as { tools: WireTool[] }).tools;
}

/** A tool server with the known release's tools and no running add-in (calls say it is not running). */
export function pinnedSnapshotServer(id: HostAddinId): HostToolServer {
  const offline = {
    id,
    spec: HOST_ADDINS[id],
    scan: async () => [],
    listTools: async () => [],
    callTool: async () => {
      throw new Error(`${HOST_ADDINS[id].app} is not running (eval snapshot).`);
    },
  } as unknown as HostConnection;
  const s = new HostToolServer(offline);
  s.setTools(pinnedSnapshot(id));
  return s;
}
