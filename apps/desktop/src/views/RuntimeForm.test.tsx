import type { AgentDescriptor } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { AgentDetail } from "./AgentsPanel";
import { RuntimeForm, initialDraft, resetRuntime, runtimeRequest, saveRuntime } from "./RuntimeForm";

const SECRET = "/very/private/value-123";
const agent = (over: Partial<AgentDescriptor> = {}): AgentDescriptor => ({ id: "fake", name: "Fake agent", kind: "acp", status: "ready", caps: { choosesModel: false, tools: true, images: true, reasoning: true }, program: "/usr/bin/fake", enabled: true, ...over });
const withEnv = agent({ runtime: { program: "/opt/fake", env: { MY_HOME: SECRET, OTHER_DIR: "keep-me" } } });

function fakeCore(answer: (method: string, args: unknown) => unknown) {
  const calls: { method: string; args: unknown }[] = [];
  const core = { call: async (method: string, args: unknown) => (calls.push({ method, args }), answer(method, args)) } as unknown as CoreClient;
  return { core, calls };
}
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore(() => ({})).core}>{node}</CoreContext.Provider>);

describe("Runtime form", () => {
  it("shows the program found as the placeholder and the names of stored variables, never their values", () => {
    const html = render(<RuntimeForm agent={withEnv} onSaved={() => {}} />);
    expect(html).toContain("Runtime");
    expect(html).toContain('value="MY_HOME"');
    expect(html).toContain('value="OTHER_DIR"');
    expect(html).toContain("Saved. Type to replace.");
    expect(html).toContain('value="/opt/fake"');
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain("keep-me");
    expect(html).toContain("CODEX_HOME");
    expect(html).toContain("do not put keys here");
    const none = render(<RuntimeForm agent={agent()} onSaved={() => {}} />);
    expect(none).toContain('placeholder="/usr/bin/fake"');
  });

  it("offers Reset only when something is stored", () => {
    expect(render(<RuntimeForm agent={agent()} onSaved={() => {}} />)).not.toContain(">Reset<");
    expect(render(<RuntimeForm agent={withEnv} onSaved={() => {}} />)).toContain(">Reset<");
  });

  it("a stored variable that is not retyped is sent with the value the Core holds; a typed one replaces it", () => {
    const draft = initialDraft(withEnv);
    expect(runtimeRequest(withEnv, draft)).toEqual({ id: "fake", program: "/opt/fake", env: { MY_HOME: SECRET, OTHER_DIR: "keep-me" } });
    draft.rows[0]!.value = "/new";
    draft.rows.push({ name: " NEW_ONE ", value: "1", stored: false }, { name: "  ", value: "dropped", stored: false });
    draft.program = "  ";
    expect(runtimeRequest(withEnv, draft)).toEqual({ id: "fake", env: { MY_HOME: "/new", OTHER_DIR: "keep-me", NEW_ONE: "1" } });
  });

  it("Save calls agents.setRuntime and Reset clears it", async () => {
    const { core, calls } = fakeCore(() => agent());
    await saveRuntime(core, withEnv, initialDraft(withEnv));
    await resetRuntime(core, "fake");
    expect(calls.map((c) => c.method)).toEqual(["agents.setRuntime", "agents.setRuntime"]);
    expect(calls[1]!.args).toEqual({ id: "fake" });
  });

  it("a refusal rejects with the Core's own text (bad name, IT policy)", async () => {
    const { core } = fakeCore(() => { throw new Error('"my-var" is not a valid variable name: use capital letters, digits and _'); });
    await expect(saveRuntime(core, agent(), { program: "", rows: [{ name: "my-var", value: "1", stored: false }] })).rejects.toThrow("not a valid variable name");
  });
});

describe("Runtime group in the agent's pane", () => {
  const noop = () => {};
  const pane = (a: AgentDescriptor, onRuntime?: (a: AgentDescriptor) => void) =>
    render(<AgentDetail a={a} onToggle={noop} onCheck={noop} onDelegatable={noop} {...(onRuntime ? { onRuntime } : {})} />);
  it("shows for an external command agent only", () => {
    expect(pane(agent(), noop)).toContain('data-testid="runtime-form"');
    expect(pane(agent({ kind: "remote" }), noop)).not.toContain("runtime-form");
    expect(pane(agent({ kind: "native" }), noop)).not.toContain("runtime-form");
  });
  it("shows no use block when there are no runs", () => {
    expect(pane(agent(), noop)).not.toContain("Used in 30 days");
  });
});
