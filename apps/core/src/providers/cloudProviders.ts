import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { CLOUD_PROVIDER_SECRETS as KEYS, CloudCredentialSlotSchema, CloudProviderSettingsSchema, cloudCredentialName, type CloudCredentialSlot, type CloudProviderConnection, type CloudProviderKind, type CloudProviderSettings, type ProviderAdapter } from "@t3lab/protocol";
import { AzureAdapter } from "./azure.js";
import { BedrockAdapter } from "./bedrock.js";
import type { ProviderRegistry, SecretSource } from "./registry.js";
import { VertexAdapter } from "./vertex.js";

const LABELS = { bedrock: "Amazon Bedrock", vertex: "Google Vertex AI", azure: "Azure OpenAI" };

/** Keep provider secrets in the Core and out of the environment inherited by tools and agents. */
export function takeCloudSecrets(): SecretSource {
  const values = new Map<string, string>();
  for (const keys of Object.values(KEYS)) {
    for (const names of Object.values(keys)) {
      for (const name of names.flatMap((base: string) => [base, cloudCredentialName(base, 1)])) {
        const value = process.env[name];
        if (value) values.set(name, value);
        delete process.env[name];
      }
    }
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

/** Persists only non-secret settings. Credentials arrive at startup from dev or from the Shell. */
export class CloudProviders {
  private settings = new Map<CloudProviderKind, CloudProviderConnection>();
  private overrides = new Set<CloudProviderKind>();

  constructor(private readonly registry: ProviderRegistry, private readonly secrets: SecretSource, private readonly file: string | null, private readonly inShell: boolean) {}

  load(env: NodeJS.ProcessEnv = process.env): void {
    if (this.inShell && this.file) {
      try {
        const stored: unknown = JSON.parse(readFileSync(this.file, "utf8"));
        if (!Array.isArray(stored)) throw new Error("Expected a list of provider settings");
        for (const item of stored) {
          const parsed = CloudProviderSettingsSchema.safeParse(item);
          if (!parsed.success) continue;
          const slot = CloudCredentialSlotSchema.optional().safeParse(item.credentialSlot);
          if (slot.success) this.settings.set(parsed.data.kind, { ...parsed.data, ...(slot.data === 1 ? { credentialSlot: 1 as const } : {}) });
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          console.error("[core] cloud-providers.json could not be read");
        }
      }
    }
    for (const item of devSettings(env)) {
      const parsed = CloudProviderSettingsSchema.safeParse(item);
      if (!parsed.success || this.settings.has(parsed.data.kind)) continue;
      this.settings.set(parsed.data.kind, parsed.data);
      this.overrides.add(parsed.data.kind);
    }
    for (const setting of this.settings.values()) this.register(setting);
  }

  list(): CloudProviderConnection[] {
    return [...this.settings.values()];
  }

  save(setting: CloudProviderSettings, credentialSlot: CloudCredentialSlot = 0): void {
    if (!this.inShell) throw new Error("Use environment variables to configure providers in the browser.");
    const next = new Map(this.settings);
    next.set(setting.kind, { ...setting, ...(credentialSlot === 1 ? { credentialSlot } : {}) });
    this.persist(next, setting.kind);
  }

  remove(kind: CloudProviderKind): void {
    if (!this.inShell) throw new Error("Remove the provider from your development environment.");
    const next = new Map(this.settings);
    next.delete(kind);
    this.persist(next, kind);
    this.registry.remove(kind);
  }

  private persist(next: Map<CloudProviderKind, CloudProviderConnection>, changed: CloudProviderKind): void {
    if (this.file) {
      const stored = [...next.values()].filter((entry) => entry.kind === changed || !this.overrides.has(entry.kind));
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(stored, null, 2), { mode: 0o600 });
      renameSync(temp, this.file);
    }
    this.settings = next;
    this.overrides.delete(changed);
  }

  private register(setting: CloudProviderConnection): void {
    const read = (names: readonly string[]): string => names.map((name) => this.secrets.get(cloudCredentialName(name, setting.credentialSlot ?? 0)) ?? "").join("");
    let adapter: ProviderAdapter;
    let baseUrl: string;
    switch (setting.kind) {
      case "bedrock": {
        const accessKeyId = read(KEYS.bedrock.accessKey);
        const secretAccessKey = read(KEYS.bedrock.secretKey);
        const sessionToken = read(KEYS.bedrock.sessionToken);
        if (!accessKeyId || !secretAccessKey) return;
        adapter = new BedrockAdapter({ ...setting, credentials: { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) } });
        baseUrl = `https://bedrock-runtime.${setting.region}.amazonaws.com`;
        break;
      }
      case "vertex": {
        const privateKey = read(KEYS.vertex.privateKey).replace(/\\n/g, "\n");
        if (!privateKey) return;
        adapter = new VertexAdapter({ ...setting, privateKey });
        const region = setting.location === "global" ? "" : `${setting.location}-`;
        baseUrl = `https://${region}aiplatform.googleapis.com`;
        break;
      }
      case "azure": {
        const clientSecret = read(KEYS.azure.clientSecret);
        if (!clientSecret) return;
        adapter = new AzureAdapter({ ...setting, clientSecret });
        baseUrl = `https://${setting.resource}.openai.azure.com`;
        break;
      }
    }
    this.registry.add({ id: setting.kind, kind: setting.kind, label: LABELS[setting.kind], baseUrl, credential: this.inShell && !this.overrides.has(setting.kind) ? "keychain" : "env", where: "cloud" }, adapter);
  }
}
