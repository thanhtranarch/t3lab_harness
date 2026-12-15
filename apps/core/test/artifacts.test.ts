import { createHash } from "node:crypto";
import {
  ARTIFACT_MAX_BYTES_MERMAID, ARTIFACT_MAX_VERSIONS, ARTIFACTS_PER_CHAT,
  type Actor, type ArtifactEventPayload, type BusEvent, type ChatRequest, type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { startCore, type Core } from "../src/app.js";
import { ArtifactError, ArtifactService } from "../src/artifacts/service.js";
import { ArtifactStore } from "../src/artifacts/store.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ArtifactsServer } from "../src/tools/artifacts.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext } from "../src/tools/types.js";

const MODEL: Actor = { kind: "model", id: "p:test-model", label: "test-model" };
const who = { author: MODEL, runId: "run_1", causedBy: "ev_call" };
const KEY = `sk-ant-${"a1B2c3D4e5".repeat(4)}`;

function setup() {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const service = new ArtifactService(new ArtifactStore(db), bus);
  const project = store.createProject("P");
  const conv = store.createConversation("C", project.id);
  const other = store.createConversation("Other", project.id);
  const events: BusEvent[] = [];
  bus.subscribeAll((e) => events.push(e));
  const art = () => events.filter((e) => e.type.startsWith("artifact."));
  return { db, store, bus, service, project, conv, other, events, art };
}

const err = (fn: () => unknown): ArtifactError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ArtifactError) return e;
    throw e;
  }
  throw new Error("did not throw");
};

describe("ArtifactService", () => {
  it("create stores v1 and publishes artifact.created without the text", () => {
    const { service, conv, project, art } = setup();
    const text = "# Doors\n\nNo fire rating: 12";
    const { artifact, version } = service.create(conv.id, { title: "  Door report ", type: "markdown", text }, who);
    expect(artifact).toMatchObject({ conversationId: conv.id, projectId: project.id, title: "Door report", type: "markdown", latestVersion: 1 });
    expect(artifact.id).toMatch(/^art_[0-9A-Z]{26}$/);
    const sha = createHash("sha256").update(text).digest("hex");
    expect(version).toMatchObject({ version: 1, bytes: Buffer.byteLength(text), sha256: sha, author: MODEL, runId: "run_1", eventId: "ev_call" });
    const [ev] = art();
    expect(ev).toMatchObject({ type: "artifact.created", conversationId: conv.id, runId: "run_1", causedBy: "ev_call", from: MODEL });
    expect(ev!.payload).toEqual({ artifactId: artifact.id, title: "Door report", type: "markdown", version: 1, bytes: Buffer.byteLength(text), sha256: sha } satisfies ArtifactEventPayload);
    expect(JSON.stringify(ev)).not.toContain("No fire rating");
    expect(service.get(artifact.id)).toMatchObject({ version: 1, text, versions: [{ version: 1 }] });
    // language is kept for code only
    expect(service.create(conv.id, { title: "S", type: "code", text: "print(1)", language: "python" }, who).artifact.language).toBe("python");
    expect(service.create(conv.id, { title: "T", type: "csv", text: "a,b", language: "python" }, who).artifact.language).toBeUndefined();
  });

  it("update by patch makes v2; a bad patch changes nothing", () => {
    const { service, conv, art } = setup();
    const { artifact } = service.create(conv.id, { title: "R", type: "markdown", text: "alpha beta gamma" }, who);
    const r = service.update(conv.id, { id: artifact.id, replace: [{ old: "beta", new: "BETA" }, { old: "gamma", new: "delta" }], title: "R2" }, who);
    expect(r.version.version).toBe(2);
    expect(r.artifact).toMatchObject({ latestVersion: 2, title: "R2" });
    expect(service.get(artifact.id)).toMatchObject({ version: 2, text: "alpha BETA delta" });
    expect(service.get(artifact.id, { version: 1 }).text).toBe("alpha beta gamma");
    expect(art().map((e) => [e.type, (e.payload as ArtifactEventPayload).version])).toEqual([["artifact.created", 1], ["artifact.updated", 2]]);

    // The second edit matches twice: the first one is not applied either.
    const e1 = err(() => service.update(conv.id, { id: artifact.id, replace: [{ old: "BETA", new: "aa" }, { old: "a", new: "y" }] }, who));
    expect(e1.code).toBe("patch");
    expect(e1.message).toMatch(/replace\[1\].*more than once/);
    expect(err(() => service.update(conv.id, { id: artifact.id, replace: [{ old: "nope", new: "x" }] }, who)).message).toMatch(/replace\[0\].*not found/);
    expect(service.get(artifact.id)).toMatchObject({ version: 2, text: "alpha BETA delta", versions: [{ version: 1 }, { version: 2 }] });
    expect(art()).toHaveLength(2);

    // Full text; text and replace together are refused; no change is refused.
    expect(service.update(conv.id, { id: artifact.id, text: "new" }, who).version.version).toBe(3);
    expect(err(() => service.update(conv.id, { id: artifact.id, text: "a", replace: [{ old: "n", new: "m" }] }, who)).code).toBe("invalid");
    expect(err(() => service.update(conv.id, { id: artifact.id, text: "new" }, who)).code).toBe("unchanged");
  });

  it("baseVersion must be the latest", () => {
    const { service, conv } = setup();
    const { artifact } = service.create(conv.id, { title: "R", type: "markdown", text: "a" }, who);
    service.update(conv.id, { id: artifact.id, text: "b" }, who);
    const e = err(() => service.update(conv.id, { id: artifact.id, text: "c", baseVersion: 1 }, who));
    expect(e.code).toBe("conflict");
    expect(e.message).toMatch(/at v2, not v1/);
    expect(service.update(conv.id, { id: artifact.id, text: "c", baseVersion: 2 }, who).version.version).toBe(3);
  });

  it("refuses key-like text and keeps nothing", () => {
    const { service, conv, art } = setup();
    const e = err(() => service.create(conv.id, { title: "Config", type: "code", text: `API_KEY = "${KEY}"` }, who));
    expect(e.code).toBe("credential");
    expect(e.message).toMatch(/looks like a key/);
    expect(e.message).not.toContain(KEY);
    expect(service.list(conv.id)).toEqual([]);
    const { artifact } = service.create(conv.id, { title: "Config", type: "html", text: "<!-- note --><script>1</script>" }, who);
    expect(err(() => service.update(conv.id, { id: artifact.id, replace: [{ old: "1", new: KEY }] }, who)).code).toBe("credential");
    expect(service.get(artifact.id).version).toBe(1);
    expect(art()).toHaveLength(1);
  });

  it("another chat cannot read, update or list the artifact", () => {
    const { service, conv, other } = setup();
    const { artifact } = service.create(conv.id, { title: "R", type: "markdown", text: "secret plan" }, who);
    expect(err(() => service.get(artifact.id, { conversationId: other.id })).code).toBe("not_found");
    expect(err(() => service.update(other.id, { id: artifact.id, text: "x" }, who)).code).toBe("not_found");
    expect(service.list(other.id)).toEqual([]);
    expect(err(() => service.get("art_nope", { conversationId: conv.id })).code).toBe("not_found");
  });

  it("limits: type size, title, versions kept, artifacts per chat", () => {
    const { service, conv, db } = setup();
    expect(err(() => service.create(conv.id, { title: "M", type: "mermaid", text: "x".repeat(ARTIFACT_MAX_BYTES_MERMAID + 1) }, who)).code).toBe("invalid");
    expect(err(() => service.create(conv.id, { title: "a\nb", type: "markdown", text: "x" }, who)).code).toBe("invalid");
    const { artifact } = service.create(conv.id, { title: "M", type: "mermaid", text: "graph TD; A-->B" }, who);
    expect(err(() => service.update(conv.id, { id: artifact.id, replace: [{ old: "A-->B", new: "x".repeat(ARTIFACT_MAX_BYTES_MERMAID) }] }, who)).code).toBe("limit");

    for (let i = 2; i <= ARTIFACT_MAX_VERSIONS + 2; i++) service.update(conv.id, { id: artifact.id, text: `graph TD; A-->B${i}` }, who);
    const got = service.get(artifact.id);
    expect(got.version).toBe(ARTIFACT_MAX_VERSIONS + 2);
    expect(got.versions).toHaveLength(ARTIFACT_MAX_VERSIONS);
    expect(got.versions[0]!.version).toBe(3);
    expect(err(() => service.get(artifact.id, { version: 2 })).message).toMatch(/no longer kept.*oldest kept is v3/);
    expect(err(() => service.get(artifact.id, { version: 99 })).message).toMatch(/has no v99/);

    const ins = db.prepare("INSERT INTO artifact (id, conversation_id, title, type, latest_version, created_at, updated_at) VALUES (?, ?, 't', 'markdown', 1, 'x', 'x')");
    for (let i = 1; i < ARTIFACTS_PER_CHAT; i++) ins.run(`art_${String(i).padStart(26, "0")}`, conv.id);
    expect(service.list(conv.id)).toHaveLength(ARTIFACTS_PER_CHAT);
    expect(err(() => service.create(conv.id, { title: "one more", type: "markdown", text: "x" }, who)).code).toBe("limit");
    expect(service.list(conv.id)).toHaveLength(ARTIFACTS_PER_CHAT);
  });

  it("remove empties the text, keeps the rows and publishes artifact.deleted; deleting the chat removes the rows", () => {
    const { service, conv, art, db, store } = setup();
    const { artifact } = service.create(conv.id, { title: "R", type: "markdown", text: "one" }, who);
    service.update(conv.id, { id: artifact.id, text: "two" }, who);
    const user: Actor = { kind: "user", id: "local", label: "You" };
    const gone = service.remove(artifact.id, { author: user });
    expect(gone.deletedAt).toBeTruthy();
    expect(art().at(-1)).toMatchObject({ type: "artifact.deleted", from: user, payload: { artifactId: artifact.id, version: 2 } });
    expect(service.get(artifact.id)).toMatchObject({ text: "", version: 2, artifact: { deletedAt: gone.deletedAt } });
    expect((db.prepare("SELECT text FROM artifact_version WHERE artifact_id = ?").all(artifact.id) as { text: string }[]).map((r) => r.text)).toEqual(["", ""]);
    expect(err(() => service.update(conv.id, { id: artifact.id, text: "three" }, who)).code).toBe("deleted");
    expect(err(() => service.remove(artifact.id, { author: user })).code).toBe("deleted");
    expect(service.list(conv.id)).toHaveLength(1);
    db.prepare("DELETE FROM conversation WHERE id = ?").run(conv.id);
    expect(store.getConversation(conv.id)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM artifact_version").get()).toEqual({ n: 0 });
  });
});

describe("artifacts tool server", () => {
  it("offers the five tools with the risk flags of 3.2 and 4.4", () => {
    const { service } = setup();
    const host = new ToolHost();
    host.add(new ArtifactsServer(service));
    const tools = Object.fromEntries(host.list().map((t) => [t.id, t]));
    expect(Object.keys(tools).sort()).toEqual(["artifacts__create", "artifacts__export", "artifacts__list", "artifacts__read", "artifacts__update"]);
    expect(tools.artifacts__create).toMatchObject({ risk: "write", selfApproval: true });
    expect(tools.artifacts__update).toMatchObject({ risk: "write", selfApproval: true });
    expect(tools.artifacts__read!.risk).toBe("read");
    expect(tools.artifacts__list!.risk).toBe("read");
    // export (A17): the same path as files.write, so it lands in the change set.
    expect(tools.artifacts__export).toMatchObject({ risk: "write", staged: true, fileWrite: { args: ["path"], undo: true } });
    expect(tools.artifacts__export!.selfApproval).toBeUndefined();
    for (const t of Object.values(tools)) expect(t.externalContent).toBeUndefined();
  });

  it("create, update, read and list through the tools, scoped to the call's chat", async () => {
    const { service, conv, other } = setup();
    const host = new ToolHost();
    host.add(new ArtifactsServer(service));
    const ctx: CallContext = { conversationId: conv.id, rootFolder: null, actorLabel: "test-model", runId: "run_9", callEventId: "ev_9" };
    const c = await host.call("artifacts__create", { title: "Riser calc", type: "html", text: "<p>h = 0.17</p>" }, ctx);
    expect(c.isError).toBe(false);
    const id = c.text.match(/art_\w+/)![0];
    expect(c.text).toBe(`Created artifact ${id} v1 "Riser calc"`);
    expect((await host.call("artifacts__update", { id, replace: [{ old: "0.17", new: "0.18" }] }, ctx)).text).toBe(`Updated ${id} to v2`);
    const r = await host.call("artifacts__read", { id }, ctx);
    expect(r.text).toBe(`${id} v2 of 2 (html) "Riser calc"\n\n<p>h = 0.18</p>`);
    expect((await host.call("artifacts__read", { id, version: 1 }, ctx)).text).toContain("h = 0.17");
    expect((await host.call("artifacts__list", {}, ctx)).text).toBe(`${id} html v2 "Riser calc"`);
    const bad = await host.call("artifacts__update", { id, replace: [{ old: "zzz", new: "y" }] }, ctx);
    expect(bad).toMatchObject({ isError: true });
    expect(bad.text).toMatch(/Nothing was changed/);
    const elsewhere = { ...ctx, conversationId: other.id };
    expect(await host.call("artifacts__read", { id }, elsewhere)).toMatchObject({ isError: true, text: `No artifact ${id} in this chat.` });
    expect((await host.call("artifacts__list", {}, elsewhere)).text).toBe("No artifacts in this chat.");
    expect(service.get(id).versions[1]!.author).toEqual({ kind: "agent", id: "test-model", label: "test-model" });
    service.remove(id, { author: { kind: "user", id: "local" } });
    expect((await host.call("artifacts__read", { id }, ctx)).text).toMatch(/deleted by the user/);
    expect((await host.call("artifacts__list", {}, ctx)).text).toBe("No artifacts in this chat.");
  });
});

/** A model that calls one tool per turn from `calls`, then says done. */
function scripted(calls: { name: string; args: unknown }[]): ProviderAdapter {
  let n = 0;
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(_req: ChatRequest) {
      const c = calls[n++];
      if (!c) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      yield { type: "tool_call_start", id: `t${n}`, name: c.name };
      yield { type: "tool_call_end", id: `t${n}`, args: c.args };
      yield { type: "finish", reason: "tool_calls" };
    },
  };
}

describe("a run with the mock provider", () => {
  function runSetup(calls: { name: string; args: unknown }[]) {
    const s = setup();
    const reg = new ProviderRegistry();
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted(calls));
    const tools = new ToolHost();
    tools.add(new ArtifactsServer(s.service, (ctx) => (ctx.runId && ctx.callEventId ? s.store.runEvents(ctx.runId).find((e) => e.id === ctx.callEventId)?.from : undefined)));
    const permissions = new PermissionEngine();
    const runner = new Runner(s.store, s.bus, reg, tools, permissions, {});
    return { ...s, permissions, runner };
  }

  it("Read-only mode: create runs without an approval event", async () => {
    const r = runSetup([{ name: "artifacts__create", args: { title: "Doors", type: "csv", text: "Mark,Level\nD1,L2" } }]);
    r.permissions.setPolicy({ maxMode: "read-only" });
    await r.runner.send({ conversationId: r.conv.id, accountId: "p", model: "test-model", text: "go" }).done;
    expect(r.events.some((e) => e.type === "permission.requested")).toBe(false);
    const call = r.events.find((e) => e.type === "tool.call")!;
    expect((call.payload as ToolCallPayload).permission?.decision).toBe("allow");
    const [a] = r.service.list(r.conv.id);
    expect(a).toMatchObject({ title: "Doors", type: "csv", latestVersion: 1 });
    const created = r.events.find((e) => e.type === "artifact.created")!;
    expect(created).toMatchObject({ causedBy: call.id, runId: call.runId, from: call.from });
    expect(r.service.get(a!.id).versions[0]).toMatchObject({ eventId: call.id, runId: call.runId, author: call.from });
    const result = r.events.find((e) => e.type === "tool.result")!.payload as ToolResultPayload;
    expect(result.text).toBe(`Created artifact ${a!.id} v1 "Doors"`);
  });

  it("a deny rule written by the user stops it", async () => {
    const r = runSetup([{ name: "artifacts__create", args: { title: "Doors", type: "csv", text: "Mark\nD1" } }]);
    r.permissions.addRule({ effect: "deny", scope: "global", tool: "artifacts__create" });
    await r.runner.send({ conversationId: r.conv.id, accountId: "p", model: "test-model", text: "go" }).done;
    expect((r.events.find((e) => e.type === "tool.call")!.payload as ToolCallPayload).permission?.decision).toBe("deny");
    expect(r.service.list(r.conv.id)).toEqual([]);
    expect(r.events.some((e) => e.type === "artifact.created")).toBe(false);
  });
});

describe("Core wiring", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("the Core has the service and the artifacts tools", async () => {
    const providers = new ProviderRegistry();
    core = await startCore(
      { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
      { db: ":memory:", providers, tools: new ToolHost(), artifactTools: true },
    );
    expect(core.tools.find("artifacts__create")).toMatchObject({ risk: "write", selfApproval: true });
    const conv = core.store.createConversation("C");
    const { artifact } = core.artifacts.create(conv.id, { title: "R", type: "markdown", text: "x" }, { author: MODEL });
    expect(core.artifacts.list(conv.id).map((a) => a.id)).toEqual([artifact.id]);
  });
});
