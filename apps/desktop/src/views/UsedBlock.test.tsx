import type { AgentDescriptor, PerfRow, ProviderAccount } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { AgentDetail } from "./AgentsPanel";
import { DisplayName, renameAccount } from "./DisplayName";
import { UsedBlock, ownModels, usedFor } from "./UsedBlock";

const row = (key: string, over: Partial<PerfRow> = {}): PerfRow => ({ key, runs: 2, avgMs: 10, p95Ms: 20, tokensIn: 1000, tokensOut: 500, errors: 0, ...over });
const account = { id: "srv1", kind: "openai", label: "Office server", credential: "none" } as unknown as ProviderAccount;
const fakeCore = (call: (m: string, a: unknown) => unknown) => ({ call: async (m: string, a: unknown) => call(m, a) }) as unknown as CoreClient;
const render = (node: React.ReactNode, core = fakeCore(() => ({}))) => renderToStaticMarkup(<CoreContext.Provider value={core}>{node}</CoreContext.Provider>);

describe("use numbers", () => {
  it("adds the rows of the account's own models and shows nothing without runs", () => {
    const rows = [row("test-model"), row("test-two", { runs: 3, errors: 1, tokensIn: 2000 }), row("other")];
    expect(usedFor(rows, ["test-model", "test-two"])).toEqual({ runs: 5, tokensIn: 3000, tokensOut: 1000, errors: 1 });
    expect(usedFor(rows, ["none"])).toBeUndefined();
    expect(usedFor(undefined, ["x"])).toBeUndefined();
    expect(usedFor([row("x", { runs: 0 })], ["x"])).toBeUndefined();
  });

  it("leaves out a model id that two accounts both list", () => {
    const by = { a: [{ id: "m1" }, { id: "shared" }], b: [{ id: "shared" }, { id: "m2" }] };
    expect(ownModels("a", by)).toEqual(["m1"]);
    expect(ownModels("c", by)).toEqual([]);
  });

  it("renders runs, tokens, errors, a link to Improve and the plan-limits note, and no cost", () => {
    const html = render(<UsedBlock used={{ runs: 214, tokensIn: 1_200_000, tokensOut: 90_000, errors: 1 }} onOpenImprove={() => {}} />);
    expect(html).toContain("Used in 30 days");
    expect(html).toContain("214 runs · 1.2M in · 90K out · 1 error");
    expect(html).toContain("See in Improve");
    expect(html).toContain("your plan in the vendor&#x27;s own program");
    expect(html).not.toMatch(/\$|₫|cost/i);
    expect(render(<UsedBlock used={undefined} />)).toBe("");
  });

  it("an agent pane shows the block only when its rows have runs", () => {
    const a = { id: "fake", name: "Fake", kind: "acp", status: "ready", caps: {} } as unknown as AgentDescriptor;
    const noop = () => {};
    expect(render(<AgentDetail a={a} used={usedFor([row("fake")], ["fake"])} onToggle={noop} onCheck={noop} onDelegatable={noop} />)).toContain("Used in 30 days");
    expect(render(<AgentDetail a={a} used={usedFor([row("other")], ["fake"])} onToggle={noop} onCheck={noop} onDelegatable={noop} />)).not.toContain("Used in 30 days");
  });
});

describe("Display name", () => {
  it("shows the current name with Save and Reset", () => {
    const html = render(<DisplayName account={account} onRenamed={() => {}} />);
    expect(html).toContain("Display name");
    expect(html).toContain('value="Office server"');
    expect(html).toContain(">Reset<");
  });

  it("renames with a trimmed name, and Reset sends an empty one", async () => {
    const calls: unknown[] = [];
    const core = fakeCore((m, a) => (calls.push([m, a]), { ...account, label: "Default" }));
    await renameAccount(core, "srv1", "  Office  ");
    await renameAccount(core, "srv1", "");
    expect(calls).toEqual([["provider.rename", { accountId: "srv1", label: "Office" }], ["provider.rename", { accountId: "srv1", label: "" }]]);
  });

  it("a refusal keeps the Core's text", async () => {
    const core = fakeCore(() => { throw new Error("The name has at most 80 characters"); });
    await expect(renameAccount(core, "srv1", "x")).rejects.toThrow("at most 80");
  });
});
