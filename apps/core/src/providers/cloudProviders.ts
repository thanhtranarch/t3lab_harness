import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { CLOUD_KEY_PREFIX, CLOUD_PROVIDER_KINDS, CLOUD_PROVIDER_SECRETS as KEYS, CloudCredentialRefSchema, CloudCredentialSlotSchema, CloudProviderSettingsSchema, cloudCredentialName, type CloudProviderConnection, type CloudProviderKind, type CloudProviderSettings, type ProviderAdapter } from "@t3lab/protocol";
import { AzureAdapter } from "./azure.js";
import { BedrockAdapter } from "./bedrock.js";
import type { ProviderRegistry, SecretSource } from "./registry.js";
import { VertexAdapter, vertexOrigin } from "./vertex.js";

const LABELS = { bedrock: "Amazon Bedrock", vertex: "Google Vertex AI", azure: "Azure OpenAI" };
const legacyKeys = new Set(Object.values(KEYS).flatMap((group) =>
  Object.values(group).flatMap((names: readonly string[]) => names.flatMap((key) => [key, `${key}_ALT`]))));

/** Keep provider secrets in the Core and out of the environment inherited by tools and agents. */
export function takeCloudSecrets(): SecretSource {
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(process.env)) {
    if (!legacyKeys.has(name) && !name.startsWith(CLOUD_KEY_PREFIX)) continue;
    if (value) values.set(name, value);
    delete process.env[name];
  }
  return { get: (name) => values.get(name) };
}

function devSettings(env: NodeJS.ProcessEnv): unknown[] {
  return [
    { kind: "bedrock", region: env.T3_BEDROCK_REGION },
    { kind: "vertex", project: env.T3_VERTEX_PROJECT, location: env.T3_VERTEX_LOCATION, serviceAccount: env.T3_VERTEX_SERVICE_ACCOUNT },
    { kind: "azure", tenant: env.T3_AZURE_TENANT, client: env.T3_AZURE_CLIENT, subscription: env.T3_AZURE_SUBSCRIPTION,
      resourceGroup: env.T3_AZURE_RESOURCE_GROUP, resource: env.T3_AZURE_RESOURCE },
  ];
}

function parseConnection(input: unknown): CloudProviderConnection | undefined {
  const setting = CloudProviderSettingsSchema.safeParse(input);
  if (!setting.success) return undefined;
  const { credentialRef, credentialSlot } = input as { credentialRef?: unknown; credentialSlot?: unknown };
  const ref = CloudCredentialRefSchema.optional().safeParse(credentialRef);
  const slot = CloudCredentialSlotSchema.optional().safeParse(credentialSlot);
  if (!ref.success || !slot.success) return undefined;
  return { ...setting.data, ...(ref.data ? { credentialRef: ref.data } : slot.data === 1 ? { credentialSlot: 1 } : {}) };
}

function parseList(input: unknown): Map<CloudProviderKind, CloudProviderConnection> {
  const out = new Map<CloudProviderKind, CloudProviderConnection>();
  for (const item of Array.isArray(input) ? input : []) {
    const conn = parseConnection(item);
    if (conn) out.set(conn.kind, conn);
  }
  return out;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** A provider's settings file points to a complete credential set saved by the desktop. */
export class CloudProviders {
  private readonly dev = new Map<CloudProviderKind, CloudProviderConnection>();
  private readonly memory = new Map<CloudProviderKind, CloudProviderConnection>();

  constructor(private readonly registry: ProviderRegistry, private readonly secrets: SecretSource, private readonly file: string | null, private readonly inShell: boolean) {}

  private kindFile(base: string, kind: CloudProviderKind): string {
    return base.replace(/\.json$/, "") + `.${kind}.json`;
  }

  private persisted(): Map<CloudProviderKind, CloudProviderConnection> {
    if (!this.inShell || !this.file) return new Map(this.memory);
    const stored = parseList(readJson(this.file));
    for (const kind of CLOUD_PROVIDER_KINDS) {
      const raw = readJson(this.kindFile(this.file, kind));
      if (raw === undefined) continue;
      const conn = parseConnection(raw);
      if (conn?.kind === kind) stored.set(kind, conn);
      else stored.delete(kind);
    }
    return stored;
  }

  load(env: NodeJS.ProcessEnv = process.env): void {
    for (const item of devSettings(env)) {
      const parsed = CloudProviderSettingsSchema.safeParse(item);
      if (parsed.success) this.dev.set(parsed.data.kind, parsed.data);
    }
    let stored = new Map<CloudProviderKind, CloudProviderConnection>();
    try {
      // The Shell passes the same settings snapshot it used to read the keychain.
      stored = this.inShell && env.T3_CLOUD_SETTINGS !== undefined
        ? parseList(JSON.parse(env.T3_CLOUD_SETTINGS))
        : this.persisted();
    } catch {
      console.error("[core] Cloud provider settings could not be read");
    }
    for (const [kind, setting] of new Map([...this.dev, ...stored])) this.register(setting, stored.has(kind));
  }

  list(): CloudProviderConnection[] {
    return [...new Map([...this.dev, ...this.persisted()]).values()];
  }

  save(setting: CloudProviderSettings, credentialRef: string): void {
    if (!this.inShell) throw new Error("Use environment variables to configure providers in the browser.");
    this.persist(setting.kind, { ...setting, credentialRef: CloudCredentialRefSchema.parse(credentialRef) });
  }

  remove(kind: CloudProviderKind): void {
    if (!this.inShell) throw new Error("Remove the provider from your development environment.");
    this.persist(kind, null);
    this.registry.remove(kind);
  }

  private persist(kind: CloudProviderKind, connection: CloudProviderConnection | null): void {
    if (!this.file) {
      if (connection) this.memory.set(kind, connection);
      else this.memory.delete(kind);
      return;
    }
    const file = this.kindFile(this.file, kind);
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(connection, null, 2), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  private register(setting: CloudProviderConnection, saved: boolean): void {
    const read = (names: readonly string[]): string => names.map((name) => this.secrets.get(
      setting.credentialRef ? cloudCredentialName(name, setting.credentialRef) : setting.credentialSlot === 1 ? `${name}_ALT` : name,
    ) ?? "").join("");
    let adapter: ProviderAdapter;
    let baseUrl: string;
    let accountIdentity: string;
    switch (setting.kind) {
      case "bedrock": {
        const accessKeyId = read(KEYS.bedrock.accessKey);
        const secretAccessKey = read(KEYS.bedrock.secretKey);
        const sessionToken = read(KEYS.bedrock.sessionToken);
        if (!accessKeyId || !secretAccessKey) return;
        adapter = new BedrockAdapter({ ...setting, credentials: { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) } });
        baseUrl = `https://bedrock-runtime.${setting.region}.amazonaws.com`;
        accountIdentity = accessKeyId;
        break;
      }
      case "vertex": {
        const privateKey = read(KEYS.vertex.privateKey).replace(/\\n/g, "\n");
        if (!privateKey) return;
        adapter = new VertexAdapter({ ...setting, privateKey });
        baseUrl = vertexOrigin(setting.location);
        accountIdentity = setting.serviceAccount;
        break;
      }
      case "azure": {
        const clientSecret = read(KEYS.azure.clientSecret);
        if (!clientSecret) return;
        adapter = new AzureAdapter({ ...setting, clientSecret });
        baseUrl = `https://${setting.resource}.openai.azure.com`;
        accountIdentity = setting.client;
        break;
      }
    }
    const consentKey = `cloud:${createHash("sha256").update(JSON.stringify([setting, baseUrl, accountIdentity])).digest("hex")}`;
    this.registry.add({ id: setting.kind, kind: setting.kind, label: LABELS[setting.kind], baseUrl, credential: saved ? "keychain" : "env", where: "cloud" }, adapter, consentKey);
  }
}
