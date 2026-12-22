import { join } from "node:path";
import type { CoreConfig } from "../config.js";
import { findNpmCli } from "../tools/mcpCatalog.js";
import { OwnTools } from "./ownTools.js";

/** The npm and uv that ship with the app, installing agents into the data folder; none without a data folder (tests). */
export function agentOwnTools(cfg: Pick<CoreConfig, "dataDir" | "uvPath">): OwnTools | undefined {
  if (cfg.dataDir === ":memory:") return undefined;
  return new OwnTools({ dir: join(cfg.dataDir, "agent-tools"), node: process.execPath, npmCli: findNpmCli(process.execPath), uv: cfg.uvPath });
}
