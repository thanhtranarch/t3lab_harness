import { describe, expect, it } from "vitest";
import { BedrockAdapter, bedrockSdkLoaded } from "../src/providers/bedrock.js";
import { CloudProviders } from "../src/providers/cloudProviders.js";
import { ProviderRegistry } from "../src/providers/registry.js";

// Roadmap O04: the AWS SDK is loaded when Bedrock is first used, not at Core start.
// This file runs alone in its own module graph, so the SDK has not been loaded by any other test.
describe("Bedrock SDK loads on first use", () => {
  it("selects the Bedrock adapter without loading the SDK, and loads it on the first request", async () => {
    expect(bedrockSdkLoaded()).toBe(false);
    const registry = new ProviderRegistry();
    const secrets = { get: (name: string) => ({ T3_BEDROCK_ACCESS_KEY_ID: "a", T3_BEDROCK_SECRET_ACCESS_KEY: "b" } as Record<string, string>)[name] };
    new CloudProviders(registry, secrets, null, false).load({ T3_BEDROCK_REGION: "us-east-1" });
    expect(registry.account("bedrock")).toMatchObject({ kind: "bedrock", where: "cloud" });
    const adapter = registry.get("bedrock");
    expect(adapter).toBeInstanceOf(BedrockAdapter);
    expect(bedrockSdkLoaded()).toBe(false);
    // Nothing listens on port 9: the request fails, but only after the SDK has been loaded.
    const unreachable = new BedrockAdapter({ region: "us-east-1", credentials: { accessKeyId: "a", secretAccessKey: "b" }, endpoint: "http://127.0.0.1:9" });
    await expect(unreachable.listModels()).rejects.toThrow();
    expect(bedrockSdkLoaded()).toBe(true);
  });
});
