import type { McpClientInfo, ProviderAccount } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { localServers, sortApps } from "./OtherApps";

const app = (id: string, connected: boolean, found: boolean) => ({ id, name: id, connected, found, configPath: "" }) as McpClientInfo;

describe("Use T3Lab in other apps", () => {
  it("lists connected apps first, then apps found on this PC, keeping the catalogue's order", () => {
    const list = [app("a", false, false), app("b", false, true), app("c", true, true), app("d", false, true)];
    expect(sortApps(list).map((x) => x.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("shows Ollama and local or office model servers under Local models, never cloud accounts or the mock", () => {
    const acc = (id: string, kind: string, where?: string) => ({ id, kind, label: id, credential: "local", ...(where ? { where } : {}) }) as ProviderAccount;
    const out = localServers([acc("ollama", "ollama"), acc("lms", "openai-compatible", "this-pc"), acc("office", "openai-compatible", "lan"), acc("claude", "anthropic", "cloud"), acc("mock", "mock")]);
    expect(out.map((a) => a.id)).toEqual(["ollama", "lms", "office"]);
  });
});
