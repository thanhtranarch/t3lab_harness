import { request } from "node:http";
import {
  ARTIFACT_FRAME_CANARY_ROUTE, ARTIFACT_FRAME_ROUTE, DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, deviceMayCall,
  type Actor, type Artifact, type ArtifactResults, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { ArtifactRpcError, artifactsRpc, isArtifactRpc } from "../src/api/artifactsRpc.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { ARTIFACT_CANARY_KEEP, ARTIFACT_FRAME_HEADERS, ARTIFACT_FRAME_SCRIPT_ROUTE, ArtifactFrameCanary, artifactFrameCsp, noteArtifactFrameRequest } from "../src/artifacts/framePage.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const MODEL: Actor = { kind: "model", id: "p:test-model", label: "test-model" };
const TEXT = "# Door report\n\nSECRET-BODY-TEXT: 12 doors without a fire rating";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
  const project = core.store.createProject("P");
  const conv = core.store.createConversation("C", project.id);
  const made = core.artifacts.create(conv.id, { title: "Door report", type: "markdown", text: TEXT }, { author: MODEL });
  core.artifacts.update(conv.id, { id: made.artifact.id, replace: [{ old: "12 doors", new: "13 doors" }] }, { author: MODEL });
  return { c: core, conv, id: made.artifact.id };
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = (method: string, params: unknown = {}) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: unknown }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

function http(port: number, path: string, method: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method, headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function pairDevice(c: Core, ui: ReturnType<typeof connect>, scopes?: string[]) {
  const { code } = (await ui.call("devices.pairStart")) as { code: string };
  const paired = await http(c.port, "/api/pair", "POST", {}, { code, name: "Phone" });
  const { token, device } = JSON.parse(paired.body) as { token: string; device: { id: string } };
  if (scopes) await ui.call("devices.update", { id: device.id, scopes });
  const t = await http(c.port, "/api/ticket", "POST", { authorization: `Bearer ${token}` });
  const { ticket } = JSON.parse(t.body) as { ticket: string };
  const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
  await dev.open;
  return dev;
}

describe("artifact RPCs from the desktop (A07)", () => {
  it("lists, reads a version and deletes; delete empties the text and publishes artifact.deleted", async () => {
    const { c, conv, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;

    const list = (await ui.call("artifact.list", { conversationId: conv.id })) as ArtifactResults["artifact.list"];
    expect(list).toMatchObject([{ id, title: "Door report", type: "markdown", latestVersion: 2 }]);

    const latest = (await ui.call("artifact.get", { id })) as ArtifactResults["artifact.get"];
    expect(latest).toMatchObject({ version: 2, text: TEXT.replace("12 doors", "13 doors") });
    expect(latest.versions.map((v) => v.version)).toEqual([1, 2]);
    const v1 = (await ui.call("artifact.get", { id, version: 1 })) as ArtifactResults["artifact.get"];
    expect(v1).toMatchObject({ version: 1, text: TEXT });

    // Bad params and missing artifacts.
    await expect(ui.call("artifact.get", { id: "nope" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.get", { id, version: 9 })).rejects.toMatchObject({ code: "not_found" });
    await expect(ui.call("artifact.get", { id: "art_00000000000000000000000000" })).rejects.toMatchObject({ code: "not_found" });

    const gone = (await ui.call("artifact.delete", { id })) as Artifact;
    expect(gone.deletedAt).toBeTruthy();
    const after = (await ui.call("artifact.get", { id })) as ArtifactResults["artifact.get"];
    expect(after.text).toBe("");
    expect(((await ui.call("artifact.get", { id, version: 1 })) as ArtifactResults["artifact.get"]).text).toBe("");
    // The listing keeps the deleted one, marked.
    expect(((await ui.call("artifact.list", { conversationId: conv.id })) as Artifact[])[0]!.deletedAt).toBe(gone.deletedAt);
    const del = c.store.events(conv.id, 0, ["artifact.deleted"])[0];
    expect(del).toMatchObject({ conversationId: conv.id, from: { kind: "user" } });
    expect(JSON.stringify(del!.payload)).not.toContain("SECRET-BODY-TEXT");
    // A second delete is refused.
    await expect(ui.call("artifact.delete", { id })).rejects.toMatchObject({ code: "bad_request" });
    ui.ws.close();
  });
});

describe("artifact.restore (A10)", () => {
  it("makes a new version with the old text, written by the user, and publishes artifact.updated", async () => {
    const { c, conv, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const out = (await ui.call("artifact.restore", { id, version: 1 })) as ArtifactResults["artifact.restore"];
    expect(out.artifact.latestVersion).toBe(3);
    expect(out.version).toMatchObject({ version: 3, author: { kind: "user" } });
    expect(((await ui.call("artifact.get", { id })) as ArtifactResults["artifact.get"]).text).toBe(TEXT);
    const ev = c.store.events(conv.id, 0, ["artifact.updated"]).at(-1);
    expect(ev).toMatchObject({ from: { kind: "user" }, payload: { artifactId: id, version: 3 } });
    expect(JSON.stringify(ev!.payload)).not.toContain("SECRET-BODY-TEXT");
    // The latest text again: nothing changes, refused.
    await expect(ui.call("artifact.restore", { id, version: 3 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.restore", { id, version: 9 })).rejects.toMatchObject({ code: "not_found" });
    // A deleted artifact has nothing to restore.
    await ui.call("artifact.delete", { id });
    await expect(ui.call("artifact.restore", { id, version: 1 })).rejects.toMatchObject({ code: "bad_request" });
    expect(c.artifacts.get(id).artifact.latestVersion).toBe(3);
    ui.ws.close();
  });
});

describe("artifact.edit (BH07, the form of a family artifact)", () => {
  const spec = (width: number) => ({
    schema: "t3lab.familyspec/1", name: "Box", category: "GenericModels", template: null,
    parameters: [
      { name: "Width", kind: "length", scope: "type", value_mm: width, source: width === 600 ? { assumed: true } : { user: true } },
      { name: "Depth", kind: "length", scope: "type", value_mm: 400, source: { assumed: true } },
      { name: "Height", kind: "length", scope: "type", value_mm: 300, source: { assumed: true } },
    ],
    planes: [{ name: "Left", axis: "x", at: 0 }, { name: "Right", axis: "x", at: "Width" }, { name: "Front", axis: "y", at: 0 }, { name: "Back", axis: "y", at: "Depth" }],
    solids: [{ kind: "extrusion", profile: ["Left", "Right", "Front", "Back"], from: 0, to: "Height", void: false }],
    types: [{ name: "Standard", values_mm: {} }],
  });

  it("makes a new version written by the user, on the version they saw; a device and the CLI may not", async () => {
    const { c, conv } = await boot();
    const made = c.artifacts.create(conv.id, { title: "Box", type: "family", text: JSON.stringify(spec(600)) }, { author: MODEL });
    const id = made.artifact.id;
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const text = JSON.stringify(spec(650));
    const out = (await ui.call("artifact.edit", { id, text, baseVersion: 1 })) as ArtifactResults["artifact.edit"];
    expect(out.artifact).toMatchObject({ type: "family", latestVersion: 2 });
    expect(out.version).toMatchObject({ version: 2, author: { kind: "user" } });
    expect(((await ui.call("artifact.get", { id })) as ArtifactResults["artifact.get"]).text).toBe(text);
    expect(c.store.events(conv.id, 0, ["artifact.updated"]).at(-1)).toMatchObject({ from: { kind: "user" }, payload: { artifactId: id, version: 2, type: "family" } });
    // An edit of a version that is no longer the latest, and a text that is not a family spec: refused, nothing written.
    await expect(ui.call("artifact.edit", { id, text: JSON.stringify(spec(700)), baseVersion: 1 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.edit", { id, text: JSON.stringify({ ...spec(700), types: [] }), baseVersion: 2 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.edit", { id, text: "{}", baseVersion: 2 })).rejects.toMatchObject({ code: "bad_request" });
    const dev = await pairDevice(c, ui, ["read", "approve", "send"]);
    await expect(dev.call("artifact.edit", { id, text: JSON.stringify(spec(700)), baseVersion: 2 })).rejects.toMatchObject({ code: "forbidden" });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("artifact.edit", { id, text: JSON.stringify(spec(700)), baseVersion: 2 })).rejects.toMatchObject({ code: "forbidden" });
    expect(c.artifacts.get(id).artifact.latestVersion).toBe(2);
    expect(DEVICE_NEVER_METHODS).toContain("artifact.edit");
    expect(USER_ONLY_METHODS.has("artifact.edit")).toBe(true);
    for (const x of [ui, dev, cli]) x.ws.close();
  });

  it("an agent cannot create a family artifact whose text is not a spec", async () => {
    const { c, conv } = await boot();
    expect(() => c.artifacts.create(conv.id, { title: "Box", type: "family", text: "# Box" }, { author: MODEL })).toThrow(/not a valid family spec/);
  });
});

describe("artifact.create (A16, Open as artifact)", () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Door</title><rect width="10" height="10"/></svg>';
  it("creates v1 in the chat, written by the user, and publishes artifact.created without the text", async () => {
    const { c, conv } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const out = (await ui.call("artifact.create", { conversationId: conv.id, title: "Door", type: "svg", text: SVG })) as ArtifactResults["artifact.create"];
    expect(out.artifact).toMatchObject({ conversationId: conv.id, title: "Door", type: "svg", latestVersion: 1 });
    expect(out.version).toMatchObject({ version: 1, author: { kind: "user" } });
    expect(((await ui.call("artifact.get", { id: out.artifact.id })) as ArtifactResults["artifact.get"]).text).toBe(SVG);
    const ev = c.store.events(conv.id, 0, ["artifact.created"]).at(-1);
    expect(ev).toMatchObject({ from: { kind: "user" }, payload: { artifactId: out.artifact.id, version: 1, type: "svg" } });
    expect(JSON.stringify(ev!.payload)).not.toContain("<rect");
    ui.ws.close();
  });

  it("refuses bad params, an unknown chat, a key in the text and a mermaid block over its limit", async () => {
    const { c, conv } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await expect(ui.call("artifact.create", { conversationId: conv.id, title: "", type: "svg", text: SVG })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.create", { conversationId: conv.id, title: "X", type: "pdf", text: "x" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.create", { conversationId: "conv_missing", title: "X", type: "csv", text: "a,b" })).rejects.toMatchObject({ code: "not_found" });
    await expect(ui.call("artifact.create", { conversationId: conv.id, title: "Keys", type: "markdown", text: "key: AKIAIOSFODNN7EXAMPLE" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.create", { conversationId: conv.id, title: "Big", type: "mermaid", text: "graph TD\n" + "A-->B\n".repeat(7000) })).rejects.toMatchObject({ code: "bad_request" });
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
  });
});

describe("artifact.exportPdf (A17)", () => {
  it("gives a markdown version as PDF bytes with a safe file name; refuses other types and deleted ones", async () => {
    const { c, conv, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const f = (await ui.call("artifact.exportPdf", { id })) as ArtifactResults["artifact.exportPdf"];
    expect(f).toMatchObject({ name: "Door-report.pdf", mime: "application/pdf", version: 2 });
    const bytes = Buffer.from(f.base64, "base64");
    expect(bytes.length).toBe(f.size);
    expect(f.pages).toBeGreaterThanOrEqual(1);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(((await ui.call("artifact.exportPdf", { id, version: 1 })) as ArtifactResults["artifact.exportPdf"]).version).toBe(1);
    // Nothing is written or published: it only reads.
    expect(c.store.events(conv.id, 0, ["artifact.updated"])).toHaveLength(1);

    const csv = c.artifacts.create(conv.id, { title: "Doors", type: "csv", text: "a,b\n1,2\n" }, { author: MODEL }).artifact.id;
    await expect(ui.call("artifact.exportPdf", { id: csv })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("artifact.exportPdf", { id, version: 9 })).rejects.toMatchObject({ code: "not_found" });
    await ui.call("artifact.delete", { id });
    await expect(ui.call("artifact.exportPdf", { id })).rejects.toMatchObject({ code: "bad_request" });
    ui.ws.close();
  });

  it("a device with read may export; without read it may not; the CLI token may not", async () => {
    const { c, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const reader = await pairDevice(c, ui, ["read"]);
    expect(((await reader.call("artifact.exportPdf", { id })) as ArtifactResults["artifact.exportPdf"]).mime).toBe("application/pdf");
    reader.ws.close();
    const noRead = await pairDevice(c, ui, ["approve", "send"]);
    await expect(noRead.call("artifact.exportPdf", { id })).rejects.toMatchObject({ code: "forbidden" });
    noRead.ws.close();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("artifact.exportPdf", { id })).rejects.toMatchObject({ code: "forbidden" });
    cli.ws.close();
    ui.ws.close();
  });
});

describe("who may call the artifact RPCs (5.8)", () => {
  it("a device with read lists and reads, and cannot delete or restore", async () => {
    const { c, conv, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const dev = await pairDevice(c, ui, ["read"]);
    expect(((await dev.call("artifact.list", { conversationId: conv.id })) as Artifact[]).map((a) => a.id)).toEqual([id]);
    expect(((await dev.call("artifact.get", { id })) as ArtifactResults["artifact.get"]).text).toContain("SECRET-BODY-TEXT");
    await expect(dev.call("artifact.delete", { id })).rejects.toMatchObject({ code: "forbidden" });
    await expect(dev.call("artifact.restore", { id, version: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(dev.call("artifact.create", { conversationId: conv.id, title: "X", type: "csv", text: "a,b" })).rejects.toMatchObject({ code: "forbidden" });
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
    // Still there, unchanged.
    expect(c.artifacts.get(id).artifact.deletedAt).toBeUndefined();
    expect(c.artifacts.get(id).artifact.latestVersion).toBe(2);
    dev.ws.close();
    ui.ws.close();
  });

  it("a device with approve and send but not read cannot list or read the text", async () => {
    const { c, conv, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const dev = await pairDevice(c, ui, ["approve", "send"]);
    for (const [m, p] of [["artifact.list", { conversationId: conv.id }], ["artifact.get", { id }], ["artifact.delete", { id }], ["artifact.restore", { id, version: 1 }], ["artifact.create", { conversationId: conv.id, title: "X", type: "csv", text: "a,b" }]] as const) {
      await expect(dev.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    dev.ws.close();
    ui.ws.close();
  });

  it("the CLI token can call none of them", async () => {
    const { c, conv, id } = await boot();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const [m, p] of [["artifact.list", { conversationId: conv.id }], ["artifact.get", { id }], ["artifact.delete", { id }], ["artifact.restore", { id, version: 1 }], ["artifact.create", { conversationId: conv.id, title: "X", type: "csv", text: "a,b" }]] as const) {
      await expect(cli.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(c.artifacts.get(id).artifact.deletedAt).toBeUndefined();
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
    cli.ws.close();
  });

  it("the allow-lists: list and get under read only; delete desktop only and on the never-list", () => {
    expect(DEVICE_SCOPE_METHODS.read).toEqual(expect.arrayContaining(["artifact.list", "artifact.get", "artifact.exportPdf"]));
    for (const s of ["approve", "send"] as const) expect(DEVICE_SCOPE_METHODS[s].filter((m) => m.startsWith("artifact."))).toEqual([]);
    for (const m of ["artifact.delete", "artifact.restore", "artifact.create"] as const) {
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m)).toBe(false);
      expect(USER_ONLY_METHODS.has(m)).toBe(true);
    }
    expect([...CLI_METHODS].filter((m) => m.startsWith("artifact."))).toEqual([]);
  });
});

describe("artifactsRpc without the server", () => {
  const signal = new AbortController().signal;
  it("routes only artifact.* and refuses unknown methods and a missing service", async () => {
    expect(isArtifactRpc("artifact.list")).toBe(true);
    expect(isArtifactRpc("artifacts.list")).toBe(false);
    await expect(artifactsRpc({}, "artifact.list", { conversationId: "c" }, signal)).rejects.toMatchObject({ code: "internal" });
    const { c } = await boot();
    await expect(artifactsRpc({ artifacts: c.artifacts }, "artifact.update", {}, signal)).rejects.toBeInstanceOf(ArtifactRpcError);
    await expect(artifactsRpc({ artifacts: c.artifacts }, "artifact.update", {}, signal)).rejects.toMatchObject({ code: "unknown_method" });
  });
});

describe("the frame shell route (5.3)", () => {
  it("answers without a token, with the headers, the same bytes whatever the query", async () => {
    const { c } = await boot();
    const origin = `http://127.0.0.1:${c.port}`;
    const page = await http(c.port, ARTIFACT_FRAME_ROUTE, "GET");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    expect(page.headers["content-security-policy"]).toBe(artifactFrameCsp(origin));
    for (const [k, v] of Object.entries(ARTIFACT_FRAME_HEADERS)) expect(page.headers[k.toLowerCase()], k).toBe(v);
    const withQuery = await http(c.port, `${ARTIFACT_FRAME_ROUTE}?token=ui-token&id=x`, "GET");
    expect(withQuery.body).toBe(page.body);
    // No token, no artifact text in the page.
    expect(page.body).not.toContain("ui-token");
    expect(page.body).not.toContain("SECRET-BODY-TEXT");

    const script = await http(c.port, ARTIFACT_FRAME_SCRIPT_ROUTE, "GET");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toMatch(/^text\/javascript/);
    expect(script.headers["content-security-policy"]).toBe(artifactFrameCsp(origin));
    expect(script.body).not.toContain("SECRET-BODY-TEXT");

    expect((await http(c.port, ARTIFACT_FRAME_ROUTE, "POST")).status).toBe(405);
    expect((await http(c.port, `${ARTIFACT_FRAME_ROUTE}/other.js`, "GET")).status).toBe(404);
  });

  it("is served to a remote caller too (tailscale serve forwards to loopback)", async () => {
    const { c } = await boot();
    const r = await http(c.port, ARTIFACT_FRAME_ROUTE, "GET", { "x-forwarded-for": "100.64.0.9" });
    expect(r.status).toBe(200);
    // No Tailscale name known here, so the origin is the loopback Host the tunnel used.
    expect(r.headers["content-security-policy"]).toBe(artifactFrameCsp(`http://127.0.0.1:${c.port}`));
    // The rest of the web app still needs its own checks: an RPC without a token is refused.
    const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws`);
    const closed = await new Promise<boolean>((resolve) => {
      ws.once("open", () => resolve(false));
      ws.once("error", () => resolve(true));
      ws.once("close", () => resolve(true));
    });
    expect(closed).toBe(true);
  });

  it("a Host the Core does not answer to gets nothing", async () => {
    const { c } = await boot();
    const r = await http(c.port, ARTIFACT_FRAME_ROUTE, "GET", { host: "evil.example" });
    expect(r.status).toBe(421);
  });
});

describe("the sandbox probe canary (A13)", () => {
  it("counts stray requests under the frame route (refused ones included) and the UI token reads them", async () => {
    const { c } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const read = () => ui.call("artifact.probeCanary", {}) as Promise<ArtifactResults["artifact.probeCanary"]>;
    expect(await read()).toEqual({ hits: 0, paths: [] });
    // What the app and the shell really load is not counted.
    await http(c.port, ARTIFACT_FRAME_ROUTE, "GET");
    await http(c.port, ARTIFACT_FRAME_SCRIPT_ROUTE, "HEAD");
    await http(c.port, "/health", "GET");
    expect((await read()).hits).toBe(0);
    // The canary path, an unknown path, a query string, a POST, a wrong Host and a WebSocket upgrade are.
    expect((await http(c.port, `${ARTIFACT_FRAME_CANARY_ROUTE}/run1/fetch?k=SECRET`, "GET")).status).toBe(404);
    await http(c.port, `${ARTIFACT_FRAME_ROUTE}/leak-img`, "GET");
    await http(c.port, `${ARTIFACT_FRAME_SCRIPT_ROUTE}?leak=dynamic`, "GET");
    await http(c.port, ARTIFACT_FRAME_ROUTE, "POST", {}, { k: "v" });
    await http(c.port, `${ARTIFACT_FRAME_CANARY_ROUTE}/run1/host`, "GET", { host: "evil.example" });
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${c.port}${ARTIFACT_FRAME_CANARY_ROUTE}/run1/ws`);
      ws.once("error", () => resolve());
      ws.once("close", () => resolve());
    });
    const seen = await read();
    expect(seen.hits).toBe(6);
    expect(seen.paths).toEqual([
      `GET ${ARTIFACT_FRAME_CANARY_ROUTE}/run1/fetch`,
      `GET ${ARTIFACT_FRAME_ROUTE}/leak-img`,
      `GET ${ARTIFACT_FRAME_SCRIPT_ROUTE}`,
      `POST ${ARTIFACT_FRAME_ROUTE}`,
      `GET ${ARTIFACT_FRAME_CANARY_ROUTE}/run1/host`,
      `UPGRADE ${ARTIFACT_FRAME_CANARY_ROUTE}/run1/ws`,
    ]);
    // Only the path is kept, never the query.
    expect(JSON.stringify(seen)).not.toContain("SECRET");
    ui.ws.close();
  });

  it("keeps the newest paths only, cut short", () => {
    const canary = new ArtifactFrameCanary();
    for (let i = 0; i < ARTIFACT_CANARY_KEEP + 5; i++) noteArtifactFrameRequest(canary, "GET", `${ARTIFACT_FRAME_CANARY_ROUTE}/${i}`);
    noteArtifactFrameRequest(canary, "GET", `${ARTIFACT_FRAME_CANARY_ROUTE}/${"x".repeat(500)}`);
    expect(noteArtifactFrameRequest(canary, "GET", "/api/x")).toBe(false);
    expect(noteArtifactFrameRequest(canary, "GET", ARTIFACT_FRAME_ROUTE)).toBe(false);
    const s = canary.snapshot();
    expect(s.hits).toBe(ARTIFACT_CANARY_KEEP + 6);
    expect(s.paths).toHaveLength(ARTIFACT_CANARY_KEEP);
    expect(s.paths[0]).toBe(`GET ${ARTIFACT_FRAME_CANARY_ROUTE}/6`);
    expect(s.paths.at(-1)!.length).toBeLessThanOrEqual(4 + 200);
  });

  it("is the desktop's only: no device scope, not the CLI", async () => {
    expect(USER_ONLY_METHODS.has("artifact.probeCanary")).toBe(true);
    expect(DEVICE_NEVER_METHODS).toContain("artifact.probeCanary");
    expect(deviceMayCall(["read", "approve", "send"], "artifact.probeCanary")).toBe(false);
    expect(CLI_METHODS.has("artifact.probeCanary")).toBe(false);
    const { c } = await boot();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("artifact.probeCanary", {})).rejects.toMatchObject({ code: "forbidden" });
    cli.ws.close();
    // Without a server: no canary reads as zero.
    expect(await artifactsRpc({}, "artifact.probeCanary", {}, new AbortController().signal)).toEqual({ hits: 0, paths: [] });
  });
});
