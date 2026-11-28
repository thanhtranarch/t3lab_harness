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

interface Deployment {
  name?: string;
  properties?: {
    provisioningState?: string;
    model?: { format?: string; name?: string };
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

  async listModels(): Promise<ModelInfo[]> {
    const o = this.options;
    const [subscription, group, account] = [o.subscription, o.resourceGroup, o.resource].map(encodeURIComponent);
    const origin = new URL(o.managementEndpoint ?? "https://management.azure.com");
    let url: URL | undefined = new URL(`/subscriptions/${subscription}/resourceGroups/${group}/providers/Microsoft.CognitiveServices/accounts/${account}/deployments?api-version=2024-10-01`, origin);
    const headers = bearer(await this.managementToken());
    const models = new Map<string, ModelInfo>();
    const pages = new Set<string>();
    while (url) {
      if (url.origin !== origin.origin || pages.has(url.href)) throw new Error("Azure returned an invalid deployment page.");
      pages.add(url.href);
      const page: { value?: Deployment[]; nextLink?: string } = await cloudJson(fetch, url.href, { headers }, "Azure deployment discovery");
      for (const d of page.value ?? []) {
        const props = d.properties;
        if (!d.name || !props || props.model?.format?.toLowerCase() !== "openai") continue;
        if (props.provisioningState && props.provisioningState !== "Succeeded") continue;
        const caps = props.capabilities;
        if (caps?.chatCompletion === "false" || caps?.chatCompletion === false) continue;
        if ((caps?.embeddings === "true" || caps?.embeddings === true) && !(caps.chatCompletion === "true" || caps.chatCompletion === true)) continue;
        const info = toOpenAIModelInfo("azure", { id: d.name, ...(caps ? { capabilities: { ...caps, vision: caps.vision === true || caps.vision === "true" } } : {}) });
        models.set(d.name, { ...info, source: "api", caps: { ...info.caps, streaming: true } });
      }
      url = page.nextLink ? new URL(page.nextLink, url) : undefined;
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
