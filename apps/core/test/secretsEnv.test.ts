// Secrets leave the environment at start (P2): the Core keeps them in memory, and no child
// process (an agent, an MCP server, the knowledge worker, a user tool) inherits them.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startCore, type Core } from "../src/app.js";
import { shellSecretSink } from "../src/aps/secretSink.js";
import { loadConfig } from "../src/config.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { isSecretName, processSecrets, takeSecrets } from "../src/security/secrets.js";
import { KnowledgeWorker } from "../src/worker/knowledge.js";

/** Names the Shell puts in the Core's environment, one of each kind. */
const SECRETS = {
  ANTHROPIC_API_KEY: "sk-ant-fixture-0001",
  OPENAI_API_KEY: "sk-openai-fixture-0002",
  T3_SERVER_KEY_LAB: "server-key-fixture",
  T3_A2A_KEY_AGENT1: "a2a-key-fixture",
  T3_TOOL_KEY_ECHO__API_KEY: "tool-key-fixture",
  T3_CLOUD_KEY_AAAA_T3_AZURE_CLIENT_SECRET: "cloud-key-fixture",
  T3_BEDROCK_ACCESS_KEY_ID: "bedrock-id-fixture",
  T3_BEDROCK_SESSION_TOKEN_2: "bedrock-token-part-fixture",
  T3_VERTEX_PRIVATE_KEY_ALT: "vertex-pem-fixture",
  APS_REFRESH_TOKEN: "aps-refresh-fixture",
  T3_PROXY_PASSWORD: "proxy-password-fixture",
};

const set: string[] = [];
function setEnv(values: Record<string, string>) {
  for (const [k, v] of Object.entries(values)) {
    process.env[k] = v;
    set.push(k);
  }
}
afterEach(() => {
  for (const k of set.splice(0)) delete process.env[k];
});

describe("takeSecrets", () => {
  it("takes every secret out of the environment and keeps it in memory", () => {
    const env: NodeJS.ProcessEnv = { PATH: "/bin", HOME: "/home/u", T3_SHELL_SECRETS: "1", T3_DATA_DIR: "/data", ...SECRETS };
    const source = takeSecrets(env);
    expect(Object.keys(env).sort()).toEqual(["HOME", "PATH", "T3_DATA_DIR", "T3_SHELL_SECRETS"]);
    for (const [name, value] of Object.entries(SECRETS)) expect(source.get(name)).toBe(value);
    expect(source.get("PATH")).toBeUndefined();
    source.forget("T3_A2A_KEY_AGENT1");
    expect(source.get("T3_A2A_KEY_AGENT1")).toBeUndefined();
  });

  it("knows secret names, including the cloud names that do not end in _KEY", () => {
    for (const name of Object.keys(SECRETS)) expect(isSecretName(name), name).toBe(true);
    // T3_CLOUD_SETTINGS is the Shell's settings snapshot (no keys): CloudProviders.load reads it from process.env.
    for (const name of ["PATH", "T3_DATA_DIR", "T3_SHELL_SECRETS", "T3_BEDROCK_REGION", "HTTPS_PROXY", "T3_CLOUD_SETTINGS"]) expect(isSecretName(name), name).toBe(false);
  });

  it("the process store keeps what it took when called again", () => {
    setEnv({ T3_SERVER_KEY_FIRST: "first" });
    const a = processSecrets();
    expect(process.env.T3_SERVER_KEY_FIRST).toBeUndefined();
    setEnv({ T3_SERVER_KEY_SECOND: "second" });
    const b = processSecrets();
    expect(b.get("T3_SERVER_KEY_FIRST")).toBe("first");
    expect(a.get("T3_SERVER_KEY_SECOND")).toBe("second");
    b.forget("T3_SERVER_KEY_FIRST");
    b.forget("T3_SERVER_KEY_SECOND");
  });

  it("providers are still built from the keys taken", () => {
    const source = takeSecrets({ ANTHROPIC_API_KEY: SECRETS.ANTHROPIC_API_KEY });
    const registry = ProviderRegistry.fromConfig({ ...loadConfig({}), enableMock: false }, source);
    expect(registry.account("anthropic")).toMatchObject({ kind: "anthropic", credential: "env" });
    expect(registry.get("anthropic")).toBeDefined();
  });
});

describe("startCore", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("leaves no provider key, server key, APS token or proxy password in process.env", async () => {
    setEnv(SECRETS);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" });
    for (const name of Object.keys(SECRETS)) expect(process.env[name], name).toBeUndefined();
    // The Core still has the key: the Claude account was built from it.
    expect(core.providers.account("anthropic")).toMatchObject({ kind: "anthropic" });
    for (const name of Object.keys(SECRETS)) processSecrets().forget(name);
  });
});

describe("child processes", () => {
  it("the knowledge worker does not inherit a key that is in the Core's environment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-secrets-worker-"));
    const script = join(dir, "env-worker.mjs");
    writeFileSync(script, [
      'import { createInterface } from "node:readline";',
      'console.log(JSON.stringify({ ready: true, worker: "env" }));',
      'createInterface({ input: process.stdin }).on("line", (line) => {',
      "  const { id } = JSON.parse(line);",
      "  console.log(JSON.stringify({ id, result: Object.keys(process.env) }));",
      "});",
    ].join("\n"));
    // Set after any takeSecrets: the worker must still not see it.
    setEnv({ LEAKED_API_KEY: "should-not-leak", T3_CORE_TOKEN: "ui-token-should-not-leak", T3_P2_PLAIN: "plain" });
    const worker = new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: join(dir, "rt"), command: { program: process.execPath, args: [script] } });
    try {
      const names = await worker.request<string[]>("env", {});
      expect(names).toContain("T3_P2_PLAIN");
      expect(names).not.toContain("LEAKED_API_KEY");
      expect(names).not.toContain("T3_CORE_TOKEN");
      expect(names).toContain("PYTHONUNBUFFERED");
    } finally {
      await worker.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the Shell's sink", () => {
  it("reads values saved by an earlier run from the store the Core took, not the environment", () => {
    const store = takeSecrets({ APS_REFRESH_TOKEN: "saved", T3_PROXY_PASSWORD: "pw" });
    const sink = shellSecretSink({ T3_SHELL_SECRETS: "1" }, () => {}, store);
    expect(sink.initial("APS_REFRESH_TOKEN")).toBe("saved");
    expect(sink.initial("T3_PROXY_PASSWORD")).toBe("pw");
    expect(sink.initial("OTHER_TOKEN")).toBeUndefined();
  });
});
