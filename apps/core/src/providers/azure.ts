import { type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { accessToken, bearer, cloudError, cloudJson, form } from "./cloudAuth.js";
import { OpenAICompatibleAdapter, toOpenAIModelInfo } from "./openaiCompatible.js";

interface Options {
  tenant: string;
  client: string;
  clientSecret: string;
  subscription: string;
  resourceGroup: string;
  resource: string;
  managementEndpoint?: string;
  endpoint?: string;
  tokenEndpoint?: string;
}

interface AccountModel {
  format?: string;
  name?: string;
  version?: string;
  isDefaultVersion?: boolean;
  capabilities?: Record<string, unknown>;
}

const isTrue = (value: unknown): boolean => value === true || value === "true";
const modelKey = ({ format, name, version }: AccountModel) => JSON.stringify([format?.toLowerCase(), name, version]);

interface Deployment {
  name?: string;
  properties?: {
    provisioningState?: string;
    model?: AccountModel;
    capabilities?: Record<string, unknown>;
  };
}

export class AzureAdapter implements ProviderAdapter {
  readonly kind = "azure";
  private readonly managementToken: ReturnType<typeof accessToken>;
  private readonly runtimeToken: ReturnType<typeof accessToken>;

  constructor(private readonly options: Options) {
    const url = options.tokenEndpoint ?? `https://login.microsoftonline.com/${encodeURIComponent(options.tenant)}/oauth2/v2.0/token`;
    const tokenFor = (scope: string) => accessToken((signal) => cloudJson(fetch, url, form({
      scope, grant_type: "client_credentials", client_id: options.client, client_secret: options.clientSecret,
    }, signal), "Azure authentication"));
    this.managementToken = tokenFor("https://management.azure.com/.default");
    this.runtimeToken = tokenFor("https://cognitiveservices.azure.com/.default");
  }

  private async *pages<T>(origin: URL, path: string, headers: Record<string, string>): AsyncGenerator<T> {
    let url: URL | undefined = new URL(`${path}?api-version=2024-10-01`, origin);
    const visited = new Set<string>();
    while (url) {
      if (url.origin !== origin.origin || visited.has(url.href)) throw new Error("Azure returned an invalid catalog page.");
      visited.add(url.href);
      const page: { value?: T[]; nextLink?: string } = await cloudJson(fetch, url.href, { headers }, "Azure model discovery");
      yield* page.value ?? [];
      url = page.nextLink ? new URL(page.nextLink, url) : undefined;
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const o = this.options;
    const [subscription, group, account] = [o.subscription, o.resourceGroup, o.resource].map(encodeURIComponent);
    const origin = new URL(o.managementEndpoint ?? "https://management.azure.com");
    const path = `/subscriptions/${subscription}/resourceGroups/${group}/providers/Microsoft.CognitiveServices/accounts/${account}`;
    const headers = bearer(await this.managementToken());
    const models = new Map<string, ModelInfo>();
    let catalog: Map<string, Record<string, unknown>> | undefined;
    for await (const d of this.pages<Deployment>(origin, `${path}/deployments`, headers)) {
      const props = d.properties;
      if (!d.name || !props || props.model?.format?.toLowerCase() !== "openai") continue;
      if (props.provisioningState && props.provisioningState !== "Succeeded") continue;
      let caps = props.capabilities;
      if (caps?.chatCompletion === "false" || caps?.chatCompletion === false) continue;
      if (!isTrue(caps?.chatCompletion)) {
        if (isTrue(caps?.embeddings)) continue;
        if (!catalog) {
          catalog = new Map();
          for await (const model of this.pages<AccountModel>(origin, `${path}/models`, headers)) {
            if (!model.capabilities) continue;
            catalog.set(modelKey(model), model.capabilities);
            if (model.isDefaultVersion && model.name) {
              catalog.set(modelKey({ format: model.format ?? "", name: model.name }), model.capabilities);
            }
          }
        }
        caps = { ...catalog.get(modelKey(props.model)), ...caps };
      }
      if (!isTrue(caps?.chatCompletion)) continue;
      const info = toOpenAIModelInfo("azure", { id: d.name, capabilities: { ...caps, vision: isTrue(caps?.vision) } });
      models.set(d.name, { ...info, source: "api", caps: { ...info.caps, streaming: true } });
    }
    return [...models.values()];
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} deployments available`, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    try {
      const token = await this.runtimeToken(req.signal);
      yield* new OpenAICompatibleAdapter({
        kind: "azure", apiKey: token,
        baseUrl: `${this.options.endpoint ?? `https://${this.options.resource}.openai.azure.com`}/openai/v1`,
        fetchImpl: (input, init) => fetch(input, { ...init, redirect: "error" }),
      }).chat(req);
    } catch (err) {
      yield cloudError(err, req.signal);
    }
  }
}
