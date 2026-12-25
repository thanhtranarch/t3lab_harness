import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APS_CLIENT_ID_ENV, CHATGPT_CLIENT_FILE, CHATGPT_CLIENT_ID_ENV, CORE_PORT_FIRST, MS_CLIENT_ID_ENV, SIGN_IN_APPS_FILE, clientIdFromFile, dataDirFor, resolveChatgptClientId, signInAppsFrom, type SignInApps } from "@t3lab/protocol";
import { machinePolicyPath } from "./policy/policy.js";
import { systemProxyEnv, type SystemProxyEnv } from "./net/proxy.js";

export interface CoreConfig {
  host: "127.0.0.1";
  /** 0 = pick a free port. */
  port: number;
  token: string;
  /**
   * Second token for agents using the CLI. It can list and call tools only, so an
   * agent cannot answer its own approval requests or drive the chat.
   */
  cliToken: string;
  dataDir: string;
  /** Show the offline mock provider (dev and tests). */
  enableMock: boolean;
  ollamaUrl: string;
  /**
   * The model pack list (roadmap/q-local-model.md LM03, LM16): an asset of the newest Harness release, fetched
   * only when the person asks. It names the packs, their files, SHA-256 and licences; the app has none built in.
   */
  modelPacksUrl: string;
  /** JSON file listing MCP servers to start (section 6). */
  mcpConfigPath: string;
  /** Write core.json so the `t3lab` CLI can find the Core (opt-in, T3_CLI_ACCESS=1). */
  cliAccess: boolean;
  /** The Python knowledge worker project (OCR); undefined when not shipped. */
  knowledgeDir: string | undefined;
  /** The uv program that installs the worker; undefined when none was found. */
  uvPath: string | undefined;
  /** JSON file listing external agents ("Local ACP command", section 5.5). */
  agentsConfigPath: string;
  /** Folder to record ACP traffic into, for replay fixtures (T3_ACP_RECORD); off when unset. */
  acpRecordDir: string | undefined;
  /** The bundled t3lab CLI (resources/cli), put on external agents' PATH; undefined in development. */
  cliDir: string | undefined;
  /**
   * Port tried first when `port` is 0, so the web app installed from this PC and `tailscale serve`
   * keep their address after a restart. Taken → any free port. Undefined → any free port.
   */
  preferredPort?: number;
  /** The built web app (apps/desktop/dist, resources/ui in the installed app), served at `/`. */
  uiDir?: string | undefined;
  /** How external agents start the Hub's stdio MCP server (`t3lab hub`, 5.4); undefined when no CLI is found. */
  hubRelay: { command: string; args: string[] } | undefined;
  /** APS host for tests and the browser check (T3_APS_BASE_URL); default Autodesk's. */
  apsBaseUrl?: string | undefined;
  /** Where the Viewer script comes from, for tests (T3_APS_VIEWER_BASE); default Autodesk's CDN. */
  apsViewerBase?: string | undefined;
  /** The Microsoft and Autodesk sign-in apps this build ships with (sign-in-apps.json); empty when it has none. */
  signInApps?: SignInApps;
  /** The machine-wide IT policy file (T3_POLICY_FILE, else %ProgramData%\T3Lab\policy.json on Windows). */
  policyFile?: string | undefined;
  /** HTTPS_PROXY / HTTP_PROXY / NO_PROXY of the environment the Core started with: the "system" proxy (Settings → Network). */
  systemProxy?: SystemProxyEnv;
  /**
   * The OpenAI client id for "Sign in with ChatGPT" (T50). Undefined keeps it switched off (QX4).
   * No client id is in the repository: chatgptClientId() reads it.
   */
  chatgptClientId?: string | undefined;
}

/**
 * `t3lab hub` for agents' session/new: the bundled CLI next to the Core, else the CLI
 * of this repo (built, or its source through tsx in development).
 */
export function findHubRelay(cliDir: string | undefined): { command: string; args: string[] } | undefined {
  if (cliDir && existsSync(join(cliDir, "t3lab.mjs"))) return { command: process.execPath, args: [join(cliDir, "t3lab.mjs"), "hub"] };
  const here = dirname(fileURLToPath(import.meta.url));
  const repoCli = join(here, "..", "..", "cli");
  if (existsSync(join(repoCli, "dist", "main.js"))) return { command: process.execPath, args: [join(repoCli, "dist", "main.js"), "hub"] };
  const tsx = join(here, "..", "node_modules", "tsx", "dist", "loader.mjs");
  if (existsSync(join(repoCli, "src", "main.ts")) && existsSync(tsx)) return { command: process.execPath, args: ["--conditions=development", "--import", pathToFileURL(tsx).href, join(repoCli, "src", "main.ts"), "hub"] };
  return undefined;
}

/** The Core's preferred loopback port (docs/architecture.md 9.2, 9.7). */
export const DEFAULT_CORE_PORT = CORE_PORT_FIRST;

/**
 * Where the installer puts files next to the Core: resources/core/main.mjs, so
 * resources/ is one level up. In development the repo layout is used instead.
 */
function resourcesDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

/** The knowledge worker: T3_KNOWLEDGE_DIR, the copy next to the bundled Core, or apps/knowledge-py in the repo. */
export function findKnowledgeDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [env.T3_KNOWLEDGE_DIR, join(resourcesDir(), "knowledge-py"), join(here, "..", "..", "knowledge-py"), join(here, "..", "..", "..", "knowledge-py")];
  return candidates.find((c) => c && existsSync(join(c, "pyproject.toml")));
}

/** uv: T3_UV, the bundled copy, or the first one on PATH. */
export function findUv(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | undefined {
  const exe = platform === "win32" ? "uv.exe" : "uv";
  if (env.T3_UV) return env.T3_UV;
  const bundled = join(resourcesDir(), "uv", exe);
  if (existsSync(bundled)) return bundled;
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (dir && existsSync(join(dir, exe))) return join(dir, exe);
  }
  return undefined;
}

/** The built web app: T3_UI_DIR, resources/ui next to the bundled Core, or apps/desktop/dist in the repo. */
export function findUiDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [env.T3_UI_DIR, join(resourcesDir(), "ui"), join(here, "..", "..", "desktop", "dist")];
  return candidates.find((c) => c && existsSync(join(c, "index.html")));
}

/**
 * The configured "Sign in with ChatGPT" client id: `resources/chatgpt-client.json` next to the
 * bundled Core (what a release build ships once the owner registered with OpenAI), or the
 * T3_CHATGPT_CLIENT_ID variable in development. The installed app (T3_PACKAGED=1) ignores the
 * variable, so only the owner's build switches the feature on. Undefined: off.
 */
export function chatgptClientId(env: NodeJS.ProcessEnv = process.env, file = join(resourcesDir(), CHATGPT_CLIENT_FILE)): string | undefined {
  let text: string | undefined;
  try {
    text = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  } catch {
    text = undefined;
  }
  return resolveChatgptClientId({ env: env.T3_PACKAGED === "1" ? undefined : env[CHATGPT_CLIENT_ID_ENV], file: clientIdFromFile(text) });
}

/**
 * The sign-in apps of this build: `sign-in-apps.json` next to the bundled Core, or the
 * T3_MS_CLIENT_ID and T3_APS_CLIENT_ID variables in development. The installed app
 * (T3_PACKAGED=1) ignores the variables, so nothing on the PC can point a sign-in at another app.
 */
export function signInApps(env: NodeJS.ProcessEnv = process.env, file = join(dirname(fileURLToPath(import.meta.url)), SIGN_IN_APPS_FILE)): SignInApps {
  let shipped: SignInApps = {};
  try {
    if (existsSync(file)) shipped = signInAppsFrom(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    // an unreadable file ships no app
  }
  if (env.T3_PACKAGED === "1") return shipped;
  return { ...shipped, ...signInAppsFrom({ microsoftClientId: env[MS_CLIENT_ID_ENV], apsClientId: env[APS_CLIENT_ID_ENV] }) };
}

/** %LOCALAPPDATA%\T3Lab\Harness\data on Windows (docs/architecture.md section 3.4). */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  return dataDirFor({ ...env, T3_DATA_DIR: undefined }, platform, homedir());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoreConfig {
  const port = Number(env.T3_CORE_PORT ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`T3_CORE_PORT is not a valid port: ${env.T3_CORE_PORT}`);
  return {
    host: "127.0.0.1",
    port,
    token: env.T3_CORE_TOKEN || randomBytes(24).toString("base64url"),
    cliToken: env.T3_CLI_TOKEN || randomBytes(24).toString("base64url"),
    dataDir: env.T3_DATA_DIR || defaultDataDir(env),
    enableMock: env.T3_ENABLE_MOCK !== "0",
    ollamaUrl: env.T3_OLLAMA_URL || "http://127.0.0.1:11434/v1",
    modelPacksUrl: env.T3_MODEL_PACKS_URL || "https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/model-packs.json",
    cliAccess: env.T3_CLI_ACCESS === "1",
    mcpConfigPath: env.T3_MCP_CONFIG || join(env.T3_DATA_DIR || defaultDataDir(env), "mcp.json"),
    agentsConfigPath: env.T3_AGENTS_CONFIG || join(env.T3_DATA_DIR || defaultDataDir(env), "agents.json"),
    acpRecordDir: env.T3_ACP_RECORD || undefined,
    cliDir: env.T3_CLI_DIR || (existsSync(join(resourcesDir(), "cli", "t3lab.mjs")) ? join(resourcesDir(), "cli") : undefined),
    hubRelay: findHubRelay(env.T3_CLI_DIR || (existsSync(join(resourcesDir(), "cli", "t3lab.mjs")) ? join(resourcesDir(), "cli") : undefined)),
    knowledgeDir: findKnowledgeDir(env),
    uvPath: findUv(env),
    ...(port === 0 && env.T3_CORE_PORT_RANDOM !== "1" ? { preferredPort: DEFAULT_CORE_PORT } : {}),
    uiDir: findUiDir(env),
    apsBaseUrl: env.T3_APS_BASE_URL || undefined,
    apsViewerBase: env.T3_APS_VIEWER_BASE || undefined,
    policyFile: machinePolicyPath(env),
    systemProxy: systemProxyEnv(env),
    chatgptClientId: chatgptClientId(env),
    signInApps: signInApps(env),
  };
}
