import { generateKeyPairSync, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createServer as createHttp2Server, type Http2ServerRequest, type ServerHttp2Session } from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { CloudProviderSettingsSchema, cloudCredentialName, type ChatRequest, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { AzureAdapter } from "../src/providers/azure.js";
import { BedrockAdapter } from "../src/providers/bedrock.js";
import { CloudProviders, takeCloudSecrets } from "../src/providers/cloudProviders.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { VertexAdapter, vertexOrigin } from "../src/providers/vertex.js";

type Request = IncomingMessage | Http2ServerRequest;
interface Reply {
  readonly headersSent: boolean;
  writeHead(status: number, headers?: Record<string, string>): Reply;
  write(chunk: string | Buffer): boolean;
  end(): void;
  end(chunk: string | Buffer): void;
}
const closeServers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closeServers.splice(0).map((close) => close())); });
async function serve(handler: (req: Request, res: Reply) => void | Promise<void>, http2 = false) {
  const errors: unknown[] = [];
  const handle = (req: Request, res: Reply) => {
    void Promise.resolve().then(() => handler(req, res)).catch((error: unknown) => {
      errors.push(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };
  const server = http2 ? createHttp2Server(handle) : createServer(handle);
  const sessions = new Set<ServerHttp2Session>();
  if (http2) server.on("session", (session: ServerHttp2Session) => {
    sessions.add(session);
    session.once("close", () => sessions.delete(session));
  });
  closeServers.push(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    if ("closeAllConnections" in server) server.closeAllConnections();
    for (const session of sessions) session.destroy();
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test address");
  return { url: `http://127.0.0.1:${address.port}`, errors };
}
async function body(req: Request) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString();
}
function json(res: Reply, value: unknown) {
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
}
function sse(res: Reply, events: object[]) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end();
}
const request = (model: string): ChatRequest => ({
  model,
  messages: [{ role: "user", parts: [{ type: "text", text: "Find a sheet" }] }],
  tools: [{ name: "find_sheet", description: "Find a drawing", inputSchema: { type: "object", properties: { sheet: { type: "number" } } } }],
  maxOutputTokens: 256,
});
async function stream(adapter: ProviderAdapter, req: ChatRequest) {
  const events: StreamEvent[] = [];
  for await (const event of adapter.chat(req)) events.push(event);
  return events;
}
const toolEnd = { type: "tool_call_end", id: "call_1", args: { sheet: 42 } };

/** AWS binary event-stream message with both CRCs. */
function frame(eventType: string, data: unknown) {
  const headers = Buffer.concat(Object.entries({ ":message-type": "event", ":event-type": eventType, ":content-type": "application/json" }).map(([key, value]) =>
    Buffer.concat([Buffer.from([key.length]), Buffer.from(key), Buffer.from([7, 0, value.length]), Buffer.from(value)])));
  const payload = Buffer.from(JSON.stringify(data));
  const result = Buffer.alloc(16 + headers.length + payload.length);
  result.writeUInt32BE(result.length, 0);
  result.writeUInt32BE(headers.length, 4);
  result.writeUInt32BE(crc32(result.subarray(0, 8)), 8);
  headers.copy(result, 12);
  payload.copy(result, 12 + headers.length);
  result.writeUInt32BE(crc32(result.subarray(0, -4)), result.length - 4);
  return result;
}

describe("enterprise providers over loopback HTTP", () => {
  it("discovers and streams Bedrock models and profiles using signed AWS requests", async () => {
    const model = "anthropic.fixture-model";
    const profile = "test.anthropic.fixture-model";
    const local = await serve(async (req, res) => {
      expect(req.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=testAccess\/\d+\/us-east-1\/bedrock\/aws4_request,/);
      expect(req.headers["x-amz-security-token"]).toBe("test-session");
      if (req.url?.startsWith("/foundation-models?")) {
        expect(req.url).toContain("byProvider=Anthropic");
        return json(res, { modelSummaries: [{ modelId: model, modelName: "Fixture model", inputModalities: ["TEXT", "IMAGE"], outputModalities: ["TEXT"], responseStreamingSupported: true, inferenceTypesSupported: ["ON_DEMAND"] }] });
      }
      if (req.url?.startsWith("/inference-profiles")) {
        if (req.url.includes("nextToken=next")) return json(res, { inferenceProfileSummaries: [] });
        return json(res, { nextToken: "next", inferenceProfileSummaries: [{ inferenceProfileId: profile, inferenceProfileName: "Profile", status: "ACTIVE", models: [{ modelArn: `arn:aws:bedrock:us-east-1::foundation-model/${model}` }] }] });
      }
      res.writeHead(404).end();
    });
    const runtime = await serve(async (req, res) => {
      expect(req.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=testAccess\/\d+\/us-east-1\/bedrock\/aws4_request,/);
      expect(req.headers["x-amz-security-token"]).toBe("test-session");
      expect(req.url).toBe(`/model/${profile}/converse-stream`);
      // Prompt-cache points close the tools and the history.
      const cachePoint = { cachePoint: { type: "default" } };
      expect(JSON.parse(await body(req))).toMatchObject({ messages: [{ role: "user", content: [{ text: "Find a sheet" }, cachePoint] }], inferenceConfig: { maxTokens: 256 }, toolConfig: { tools: [{ toolSpec: { name: "find_sheet" } }, cachePoint] } });
      res.writeHead(200, { "content-type": "application/vnd.amazon.eventstream" });
      res.write(frame("messageStart", { role: "assistant" }));
      res.write(frame("contentBlockDelta", { contentBlockIndex: 0, delta: { text: "Looking" } }));
      res.write(frame("contentBlockStart", { contentBlockIndex: 1, start: { toolUse: { toolUseId: "call_1", name: "find_sheet" } } }));
      res.write(frame("contentBlockDelta", { contentBlockIndex: 1, delta: { toolUse: { input: '{"sheet":42}' } } }));
      res.write(frame("contentBlockStop", { contentBlockIndex: 1 }));
      res.write(frame("messageStop", { stopReason: "tool_use" }));
      res.end(frame("metadata", { usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 }, metrics: { latencyMs: 1 } }));
    }, true);
    const adapter = new BedrockAdapter({ region: "us-east-1", credentials: { accessKeyId: "testAccess", secretAccessKey: "testSecret", sessionToken: "test-session" }, endpoint: local.url, runtimeEndpoint: runtime.url });
    const models = await adapter.listModels();
    expect(models.map((m) => m.id)).toEqual([model, profile]);
    expect(models[1]?.caps.vision).toBe(true);
    expect(await stream(adapter, request(profile))).toEqual(expect.arrayContaining([
      { type: "text_delta", text: "Looking" }, toolEnd, { type: "usage", inputTokens: 12, outputTokens: 6 }, { type: "finish", reason: "tool_calls" },
    ]));
    expect(local.errors).toEqual([]);
    expect(runtime.errors).toEqual([]);
  });

  it("exchanges a signed Vertex assertion, paginates the catalog and streams Claude", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const model = "fixture-sonnet@20261101";
    let tokenRequests = 0;
    const local = await serve(async (req, res) => {
      if (req.url === "/token") {
        tokenRequests++;
        const assertion = new URLSearchParams(await body(req)).get("assertion") ?? "";
        const [header, claims, signature] = assertion.split(".");
        expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({ iss: "svc@example.test", scope: "https://www.googleapis.com/auth/cloud-platform", aud: local.url + "/token" });
        expect(verify("RSA-SHA256", Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
        return json(res, { access_token: "google-token", expires_in: 3600 });
      }
      expect(req.headers.authorization).toBe("Bearer google-token");
      if (req.url?.startsWith("/v1beta1/publishers/anthropic/models?")) {
        expect(req.headers["x-goog-user-project"]).toBe("team");
        if (req.url.includes("pageToken=more")) return json(res, { publisherModels: [{ name: `publishers/anthropic/models/${model}` }] });
        return json(res, { publisherModels: [{ name: "publishers/anthropic/models/preview", versionState: "VERSION_STATE_UNSTABLE" }], nextPageToken: "more" });
      }
      expect(req.url).toBe(`/v1/projects/team/locations/us-east5/publishers/anthropic/models/${encodeURIComponent(model)}:streamRawPredict`);
      const payload = JSON.parse(await body(req));
      expect(payload).toMatchObject({ anthropic_version: "vertex-2023-10-16", stream: true, max_tokens: 256, tools: [{ name: "find_sheet" }] });
      expect(payload).not.toHaveProperty("model");
      expect(payload.tools[0]).not.toHaveProperty("eager_input_streaming");
      const events = [
        { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Looking" } },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "call_1", name: "find_sheet", input: {} } },
        { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"sheet":42}' } },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 6 } },
        { type: "message_stop" },
      ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
    });
    const adapter = new VertexAdapter({ project: "team", location: "us-east5", serviceAccount: "svc@example.test",
      privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString(), endpoint: local.url, catalogEndpoint: local.url, tokenEndpoint: local.url + "/token" });
    expect((await adapter.listModels()).map((m) => m.id)).toEqual([model]);
    expect(await stream(adapter, request(model))).toEqual(expect.arrayContaining([
      { type: "text_delta", text: "Looking" }, toolEnd, { type: "usage", inputTokens: 12, outputTokens: 6 }, { type: "finish", reason: "tool_calls" },
    ]));
    expect(tokenRequests).toBe(1);
    expect(local.errors).toEqual([]);
  });

  it("lists Azure deployments and uses a separate OAuth audience for inference", async () => {
    const deployment = "office-model";
    const scopes: string[] = [];
    const local = await serve(async (req, res) => {
      if (req.url === "/token") {
        const params = new URLSearchParams(await body(req));
        expect(params.get("client_secret")).toBe("test-secret");
        expect(params.get("grant_type")).toBe("client_credentials");
        expect(params.get("client_id")).toBe("test-client");
        const scope = params.get("scope") ?? "";
        scopes.push(scope);
        return json(res, { access_token: scope.includes("management") ? "arm-token" : "inference-token", expires_in: 3600 });
      }
      if (req.url?.startsWith("/subscriptions") || req.url === "/next") {
        expect(req.headers.authorization).toBe("Bearer arm-token");
        if (req.url !== "/next") {
          expect(req.url).toBe("/subscriptions/sub/resourceGroups/office/providers/Microsoft.CognitiveServices/accounts/team/deployments?api-version=2024-10-01");
          return json(res, { value: [{ name: "embedding", properties: { model: { format: "OpenAI" }, capabilities: { embeddings: "true" } } }], nextLink: local.url + "/next" });
        }
        return json(res, { value: [{ name: deployment, properties: { model: { format: "OpenAI", name: "underlying-model" }, provisioningState: "Succeeded", capabilities: { chatCompletion: "true" } } }] });
      }
      expect(req.url).toBe("/openai/v1/chat/completions");
      expect(req.headers.authorization).toBe("Bearer inference-token");
      expect(JSON.parse(await body(req))).toMatchObject({ model: deployment, max_completion_tokens: 256, stream: true, tools: [{ function: { name: "find_sheet" } }] });
      return sse(res, [
        { id: "response", choices: [{ delta: { content: "Looking" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "find_sheet", arguments: '{"sheet":42}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 6 } },
      ]);
    });
    const adapter = new AzureAdapter({ tenant: "tenant", client: "test-client", clientSecret: "test-secret", subscription: "sub",
      resourceGroup: "office", resource: "team", managementEndpoint: local.url, endpoint: local.url, tokenEndpoint: local.url + "/token" });
    expect((await adapter.listModels()).map((m) => m.id)).toEqual([deployment]);
    expect(await stream(adapter, request(deployment))).toEqual(expect.arrayContaining([
      { type: "text_delta", text: "Looking" }, toolEnd, { type: "usage", inputTokens: 12, outputTokens: 6 }, { type: "finish", reason: "tool_calls" },
    ]));
    expect(scopes).toEqual(["https://management.azure.com/.default", "https://cognitiveservices.azure.com/.default"]);
    expect(local.errors).toEqual([]);
  });

  it("resolves sparse Azure deployment capabilities by model version and rejects a truncated turn", async () => {
    const catalogPath = "/subscriptions/sub/resourceGroups/office/providers/Microsoft.CognitiveServices/accounts/team";
    const local = await serve((req, res) => {
      if (req.url === "/token") return json(res, { access_token: "test-token", expires_in: 3600 });
      if (req.url === catalogPath + "/deployments?api-version=2024-10-01") {
        return json(res, { value: [
          { name: "embedding-only", properties: { model: { format: "OpenAI", name: "embed-fixture", version: "1" } } },
          { name: "chat", properties: { model: { format: "OpenAI", name: "model-fixture", version: "2" } } },
          { name: "chat-default-version", properties: { model: { format: "OpenAI", name: "model-fixture" } } },
          { name: "other-version", properties: { model: { format: "OpenAI", name: "model-fixture", version: "1" } } },
        ] });
      }
      if (req.url === catalogPath + "/models?api-version=2024-10-01") {
        expect(req.headers.authorization).toBe("Bearer test-token");
        return json(res, { value: [
          { format: "OpenAI", name: "embed-fixture", version: "1", capabilities: { embeddings: "true" } },
          { format: "OpenAI", name: "model-fixture", version: "2", isDefaultVersion: true, capabilities: { chatCompletion: "true" } },
        ] });
      }
      expect(req.url).toBe("/openai/v1/chat/completions");
      return sse(res, [
        { choices: [{ delta: { content: "Partial response" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "find_sheet", arguments: '{"sheet":42}' } }] } }] },
      ]);
    });
    const adapter = new AzureAdapter({ tenant: "tenant", client: "test-client", clientSecret: "test-secret", subscription: "sub",
      resourceGroup: "office", resource: "team", managementEndpoint: local.url, endpoint: local.url, tokenEndpoint: local.url + "/token" });
    expect((await adapter.listModels()).map(({ id }) => id)).toEqual(["chat", "chat-default-version"]);
    const result = await stream(adapter, request("chat"));
    expect(result.at(-1)).toMatchObject({ type: "error", code: "incomplete_stream", retryable: true });
    expect(result.some((event) => event.type === "tool_call_end" || event.type === "finish")).toBe(false);
    expect(local.errors).toEqual([]);
  });

  it("redacts failed token responses and cancels an in-flight request", async () => {
    let requestReceived!: () => void;
    const received = new Promise<void>((resolve) => { requestReceived = resolve; });
    const local = await serve((req, res) => {
      if (req.url === "/failed") {
        res.writeHead(401).end("private-content");
      } else {
        requestReceived();
      }
    });
    const options = { tenant: "tenant", client: "client", clientSecret: "test-secret", subscription: "sub", resourceGroup: "office", resource: "team", endpoint: local.url };
    const failed = new AzureAdapter({ ...options, tokenEndpoint: local.url + "/failed" });
    expect(await stream(failed, request("deployment"))).toEqual([{ type: "error", code: "http_401", message: "Azure authentication failed (HTTP 401).", retryable: false }]);
    const delayed = new AzureAdapter({ ...options, tokenEndpoint: local.url + "/delayed" });
    const controller = new AbortController();
    const events = stream(delayed, { ...request("deployment"), signal: controller.signal });
    await received;
    controller.abort();
    expect(await events).toEqual([{ type: "finish", reason: "error" }]);
  });
});


it("isolates separate installs and overlapping saves with distinct credential references", () => {
  const dir = mkdtempSync(join(tmpdir(), "t3-cloud-refs-"));
  const otherDir = join(dir, "portable");
  mkdirSync(otherDir);
  const file = join(dir, "cloud-providers.json");
  const otherFile = join(otherDir, "cloud-providers.json");
  const first = "A".repeat(32);
  const second = "B".repeat(32);
  const third = "C".repeat(32);
  const setting = CloudProviderSettingsSchema.parse({ kind: "bedrock", region: "us-east-1" });
  const names = ["T3_BEDROCK_ACCESS_KEY_ID", "T3_BEDROCK_SECRET_ACCESS_KEY"] as const;
  const vault = new Map<string, string>();
  const read: string[] = [];
  const secrets = { get: (name: string) => {
    read.push(name);
    return vault.get(name);
  } };
  const reload = (path: string, env: NodeJS.ProcessEnv = {}) => {
    read.length = 0;
    const registry = new ProviderRegistry();
    new CloudProviders(registry, secrets, path, true).load(env);
    return registry;
  };

  try {
    const desktop = new CloudProviders(new ProviderRegistry(), secrets, file, true);
    const portable = new CloudProviders(new ProviderRegistry(), secrets, otherFile, true);
    for (const name of names) vault.set(cloudCredentialName(name, first), "desktop-fixture");
    desktop.save(setting, first);
    const firstScope = reload(file).consentKey("bedrock");
    expect(firstScope).toMatch(/^cloud:/);
    for (const name of names) vault.set(cloudCredentialName(name, second), "portable-fixture");
    portable.save(setting, second);
    expect(reload(otherFile).consentKey("bedrock")).not.toBe(firstScope);
    expect(reload(file).consentKey("bedrock")).toBe(firstScope);
    expect(read.every((name) => name.includes(first))).toBe(true);

    // A partly staged edit cannot change which credentials the running settings reference.
    vault.set(cloudCredentialName(names[0], third), "staged");
    expect(reload(file).consentKey("bedrock")).toBe(firstScope);
    vault.set(cloudCredentialName(names[1], third), "staged");
    desktop.save(setting, third);
    expect(reload(file).consentKey("bedrock")).not.toBe(firstScope);
    expect(read.every((name) => name.includes(third))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "cloud-providers.bedrock.json"), "utf8"))).toEqual({ ...setting, credentialRef: third });
    const shellSnapshot = JSON.stringify([{ ...setting, credentialRef: first }]);
    expect(reload(file, { T3_CLOUD_SETTINGS: shellSnapshot }).consentKey("bedrock")).toBe(firstScope);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("reads legacy slots and captures only keys in memory", () => {
  const dir = mkdtempSync(join(tmpdir(), "t3-cloud-legacy-"));
  const file = join(dir, "cloud-providers.json");
  try {
    writeFileSync(file, JSON.stringify([{ kind: "bedrock", region: "us-east-1", credentialSlot: 1 }]));
    const ref = "A".repeat(32);
    const staged = cloudCredentialName("T3_BEDROCK_SECRET_ACCESS_KEY", ref);
    process.env.T3_BEDROCK_ACCESS_KEY_ID_ALT = "fixture";
    process.env.T3_BEDROCK_SECRET_ACCESS_KEY_ALT = "fixture";
    process.env[staged] = "staged";
    const secrets = takeCloudSecrets();
    expect(process.env.T3_BEDROCK_SECRET_ACCESS_KEY_ALT).toBeUndefined();
    expect(process.env[staged]).toBeUndefined();
    expect(secrets.get(staged)).toBe("staged");
    const registry = new ProviderRegistry();
    const cloud = new CloudProviders(registry, secrets, file, true);
    cloud.load({});
    expect(registry.account("bedrock")).toMatchObject({ kind: "bedrock", where: "cloud", credential: "keychain" });
    cloud.remove("bedrock");
    expect(cloud.list()).toEqual([]);
    const restarted = new ProviderRegistry();
    new CloudProviders(restarted, secrets, file, true).load({});
    expect(restarted.account("bedrock")).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["us", "eu"])("routes Vertex residency location %s to its endpoint", (location) => {
  expect(CloudProviderSettingsSchema.safeParse({
    kind: "vertex", project: "test-project", location, serviceAccount: "service@example.test",
  }).success).toBe(true);
  expect(vertexOrigin(location)).toBe(`https://aiplatform.${location}.rep.googleapis.com`);
});
