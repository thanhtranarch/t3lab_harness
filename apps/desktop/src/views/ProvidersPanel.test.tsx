import type { HealthResult, ProviderAccount } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { CHECK_ALL_LIMIT, ProvidersPanel, checkAccount, checkedLabel, providerGroups, runLimited } from "./ProvidersPanel";

const acct = (over: Partial<ProviderAccount> & { id: string }): ProviderAccount => ({ kind: "openai-compatible", label: over.id, credential: "none", ...over }) as ProviderAccount;
const accounts: ProviderAccount[] = [
  acct({ id: "openai", kind: "openai", label: "OpenAI", credential: "env", where: "cloud", baseUrl: "https://api.openai.com/v1" }),
  acct({ id: "ollama", kind: "ollama", label: "Ollama (this PC)", credential: "local", where: "this-pc", baseUrl: "http://127.0.0.1:11434" }),
  acct({ id: "srv1", label: "Office server", credential: "env", keyRef: "T3_SRV_KEY", custom: true, where: "lan", baseUrl: "http://192.168.1.20:8000/v1" }),
  acct({ id: "azure", kind: "azure" as ProviderAccount["kind"], label: "Azure OpenAI", credential: "keychain", where: "cloud" }),
];

/** A Core that has not answered yet: every call waits. */
const waiting = { call: () => new Promise(() => {}), subscribe: () => () => {} } as unknown as CoreClient;
const render = (list: ProviderAccount[], hostName = "BIM-PC-07") =>
  renderToStaticMarkup(
    <CoreContext.Provider value={waiting}>
      <ProvidersPanel accounts={list} setAccounts={() => {}} info={{ hostName }} />
    </CoreContext.Provider>,
  );

describe("ProvidersPanel markup", () => {
  it("groups the entries by vendor: the API key first, then the vendor's cloud platform; servers under Local", () => {
    const html = render(accounts);
    const at = (s: string) => html.indexOf(s);
    for (const g of ["Claude", "OpenAI", "Google", "DeepSeek", "Amazon", "Local and own servers"]) expect(html).toMatch(new RegExp(`rl-group-label"[^>]*>${g}<`));
    expect(at("Claude API")).toBeLessThan(at("OpenAI API"));
    expect(at("OpenAI API")).toBeLessThan(at("Azure OpenAI"));
    expect(at("Azure OpenAI")).toBeLessThan(at("Gemini API"));
    expect(at("Gemini API")).toBeLessThan(at("Google Vertex AI"));
    expect(at("Amazon Bedrock")).toBeLessThan(at("Office server"));
    expect(html).toContain('<span class="rl-kind t3-faint">API key</span>');
    expect(html).toContain("Google Vertex AI");
    // One row per entry, each with its vendor's logo (the owner, 2026-12-18); a kind icon where there is none.
    expect(html.match(/<li data-rl-id="[^"]*" class="rl-item"/g)).toHaveLength(4 + 2 + 3);
    // Claude, OpenAI, Gemini, DeepSeek keys, Azure, Vertex, Bedrock and Ollama have logos; the office server has the server icon.
    expect(html.match(/class="rl-icon rl-icon--logo"/g)).toHaveLength(4 + 3 + 1);
    expect(html).toContain("codicon-server");
    expect(html).not.toContain("codicon-key");
  });

  it("a key row without a key shows No key on the right; its settings stay closed until opened; no switch on any row", () => {
    const html = render(accounts);
    expect(html).toMatch(/Claude API<span class="rl-kind[^"]*">API key<\/span><\/span><span class="rl-status"><span class="t3-status t3-status--ring"[^>]*>No key</);
    // One line per entry: the settings (the key field among them) open on double-click, Enter or the arrow.
    expect(html).not.toContain('type="password"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Double-click for its settings");
    expect(html).not.toContain('role="switch"');
  });

  it("an account that was not checked says Not checked, and the page starts no check", () => {
    const html = render(accounts);
    expect(html).toMatch(/OpenAI API<span class="rl-kind[^"]*">API key<\/span><\/span><span class="rl-status"><span class="t3-status t3-status--ring"[^>]*>Not checked</);
    expect(html).not.toContain("Checking");
    expect(html).not.toContain("Checked just now");
  });

  it("the lead names this PC (as its tooltip) and Check all is a button", () => {
    const html = render(accounts);
    expect(html).toContain("These settings are for this PC: BIM-PC-07");
    expect(html).toMatch(/<button[^>]*>Check all<\/button>/);
  });

  it("the + Add button is under the list", () => {
    const html = render(accounts);
    expect(html.indexOf("<\/i> Add<")).toBeGreaterThan(html.indexOf("Azure OpenAI"));
  });
});

describe("providerGroups", () => {
  it("keeps key and cloud kinds out of the servers", () => {
    const g = providerGroups(accounts);
    expect(g.keys).toEqual(["anthropic", "openai", "gemini", "deepseek"]);
    expect(g.cloud).toEqual(["bedrock", "vertex", "azure"]);
    expect(g.servers.map((a) => a.id)).toEqual(["ollama", "srv1"]);
  });
});

describe("checkedLabel", () => {
  const t = (k: "prov.checkedNow" | "prov.checkedAt", p?: Record<string, string>) => (k === "prov.checkedNow" ? "Checked just now" : `Checked ${p?.time}`);
  it("says just now for a minute, then the time", () => {
    const at = new Date(2026, 11, 7, 14, 32, 5).getTime();
    expect(checkedLabel(at, at + 30_000, t)).toBe("Checked just now");
    expect(checkedLabel(at, at + 61_000, t)).toBe("Checked 14:32");
  });
});

/** A Core that answers provider calls and records them. */
function fake(health: Record<string, HealthResult>) {
  const calls: string[] = [];
  let live = 0;
  let peak = 0;
  const core = {
    async call(method: string, args: { accountId: string }) {
      calls.push(`${method}:${args.accountId}`);
      if (method === "provider.health") {
        live++;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, 5));
        live--;
        return health[args.accountId] ?? { ok: true };
      }
      if (method === "provider.models") return [{ id: "test-model", displayName: "Test" }, { id: "test-two", displayName: "Two" }];
      throw new Error("unexpected " + method);
    },
  } as unknown as CoreClient;
  return { core, calls, peak: () => peak };
}

describe("Check", () => {
  it("checking sets Checking…, then the answer and the model count", async () => {
    const { core, calls } = fake({});
    const seen: unknown[] = [];
    let models = 0;
    await checkAccount(core, "srv1", { health: (r) => seen.push(r), models: (m) => (models = m.length) });
    expect(seen).toEqual(["checking", { ok: true }]);
    expect(models).toBe(2);
    expect(calls).toEqual(["provider.health:srv1", "provider.models:srv1"]);
  });

  it("a failed check keeps the Core's text and asks for no models", async () => {
    const { core, calls } = fake({ srv1: { ok: false, detail: "401 bad key" } });
    const seen: unknown[] = [];
    await checkAccount(core, "srv1", { health: (r) => seen.push(r), models: () => {} });
    expect(seen.at(-1)).toEqual({ ok: false, detail: "401 bad key" });
    expect(calls).toEqual(["provider.health:srv1"]);
  });

  it("Check all calls provider.health once per account, at most 4 at a time", async () => {
    const f = fake({});
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    await runLimited(ids, CHECK_ALL_LIMIT, (id) => checkAccount(f.core, id, { health: () => {}, models: () => {} }));
    expect(f.calls.filter((c) => c.startsWith("provider.health:")).sort()).toEqual(ids.map((i) => `provider.health:${i}`));
    expect(f.peak()).toBeLessThanOrEqual(4);
    expect(f.peak()).toBeGreaterThan(1);
  });
});
