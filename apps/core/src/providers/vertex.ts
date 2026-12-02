import { sign } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { NO_CAPS, type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { AnthropicAdapter } from "./anthropic.js";
import { accessToken, bearer, cloudError, cloudJson, form } from "./cloudAuth.js";

interface Options {
  project: string;
  location: string;
  serviceAccount: string;
  privateKey: string;
  endpoint?: string;
  catalogEndpoint?: string;
  tokenEndpoint?: string;
}

interface PublisherModel {
  name?: string;
  versionState?: string;
}

export function vertexOrigin(location: string): string {
  if (location === "global") return "https://aiplatform.googleapis.com";
  if (location === "us" || location === "eu") return `https://aiplatform.${location}.rep.googleapis.com`;
  return `https://${location}-aiplatform.googleapis.com`;
}

/** Claude via Vertex AI's Publisher catalog and streaming raw prediction. */
export class VertexAdapter implements ProviderAdapter {
  readonly kind = "vertex";
  private readonly endpoint: string;
  private readonly catalog: string;
  private readonly token: ReturnType<typeof accessToken>;
  /** Output limits the API named per model, and models that refused cache breakpoints (learned at run time). */
  private readonly outputLimits = new Map<string, number>();
  private readonly noCache = new Set<string>();

  constructor(private readonly options: Options) {
    const { location, tokenEndpoint = "https://oauth2.googleapis.com/token" } = options;
    this.endpoint = options.endpoint ?? vertexOrigin(location);
    this.catalog = options.catalogEndpoint ?? "https://aiplatform.googleapis.com";
    this.token = accessToken(async (signal) => {
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const iat = Math.floor(Date.now() / 1000);
      const claims = encode({ iss: options.serviceAccount, scope: "https://www.googleapis.com/auth/cloud-platform", aud: tokenEndpoint, iat, exp: iat + 3600 });
      const assertion = `${encode({ alg: "RS256", typ: "JWT" })}.${claims}`;
      const signature = sign("RSA-SHA256", Buffer.from(assertion), options.privateKey).toString("base64url");
      return cloudJson(fetch, tokenEndpoint, form({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${assertion}.${signature}` }, signal), "Vertex authentication");
    });
  }

  async listModels(): Promise<ModelInfo[]> {
    const headers = { ...bearer(await this.token()), "x-goog-user-project": this.options.project };
    const models = new Map<string, ModelInfo>();
    const seenTokens = new Set<string>();
    let pageToken: string | undefined;
    do {
      const url = new URL("/v1beta1/publishers/anthropic/models", this.catalog);
      url.searchParams.set("listAllVersions", "true");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const page: { publisherModels?: PublisherModel[]; nextPageToken?: string } = await cloudJson(fetch, url.href, { headers }, "Vertex model discovery");
      for (const model of page.publisherModels ?? []) {
        const name = /^publishers\/anthropic\/models\/([\w.@-]+)$/.exec(model.name ?? "")?.[1];
        if (!name || model.versionState === "VERSION_STATE_UNSTABLE") continue;
        models.set(name, {
          id: name, displayName: name,
          source: "api", caps: { ...NO_CAPS, streaming: true, tools: true, parallelTools: true },
        });
      }
      pageToken = page.nextPageToken;
      if (pageToken && seenTokens.has(pageToken)) throw new Error("Vertex repeated a catalog page.");
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken);
    return [...models.values()];
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} models available`, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    try {
      const token = await this.token(req.signal);
      const path = [this.options.project, this.options.location, req.model].map(encodeURIComponent);
      const url = new URL(`/v1/projects/${path[0]}/locations/${path[1]}/publishers/anthropic/models/${path[2]}:streamRawPredict`, this.endpoint);
      const client = new Anthropic({
        apiKey: null, authToken: token,
        maxRetries: 0,
        // Vertex uses the Messages stream on a different route with the model in the URL.
        fetch: async (_input, init) => {
          const { model, betas, fallbacks, ...body } = JSON.parse(String(init?.body));
          return fetch(url, {
            method: "POST", redirect: "error", signal: init?.signal ?? null,
            headers: { ...bearer(token), "content-type": "application/json" },
            body: JSON.stringify({ ...body, anthropic_version: "vertex-2023-10-16" }),
          });
        },
      });
      // The catalog lists no output limits: a provider default, lowered per model by what the API says (kept across requests).
      yield* new AnthropicAdapter({ client, refusalFallback: "off", messagesOnly: true, outputLimits: this.outputLimits, noCache: this.noCache }).chat(req);
    } catch (err) {
      yield cloudError(err, req.signal);
    }
  }
}
