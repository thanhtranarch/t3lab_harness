import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APS_CALLBACK_PATH, APS_VIEWER_ROUTE, MODEL_FILE_ROUTE, type ApsNode, type ApsStatus, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { ApsAuth } from "../src/aps/auth.js";
import { ApsData, parseStorageUrn, safeFileName } from "../src/aps/dm.js";
import { challengeFor, makeState, makeVerifier, sameState } from "../src/aps/pkce.js";
import { SECRET_LINE, shellSecretSink, type SecretSink } from "../src/aps/secretSink.js";
import { viewerCsp } from "../src/aps/viewerPage.js";
import { contentSecurityPolicy } from "../src/api/web.js";
import { loadConfig } from "../src/config.js";
import { ApsToolServer } from "../src/tools/aps.js";
import { ToolHost } from "../src/tools/host.js";
import { createHash } from "node:crypto";
import { FAKE_HUB, FAKE_ITEM, FAKE_PROJECT, FAKE_TOP, FAKE_VERSION, startFakeAps, type FakeAps } from "./fakeAps.js";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = <T = unknown>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: T }).result);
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

class RecordingSink implements SecretSink {
  readonly persistence = "keychain" as const;
  saves: { name: string; value: string | null }[] = [];
  constructor(private readonly saved?: string) {}
  initial(): string | undefined {
    return this.saved;
  }
  save(name: string, value: string | null): void {
    this.saves.push({ name, value });
  }
}

let core: Core | undefined;
let fake: FakeAps | undefined;
afterEach(async () => {
  await core?.close();
  await fake?.close();
  core = fake = undefined;
});

async function boot(o: { sink?: SecretSink; folder?: string } = {}) {
  fake = await startFakeAps();
  const opened: string[] = [];
  const sink = o.sink ?? new RecordingSink();
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, {
    db: ":memory:", tools: new ToolHost(), apsTools: true,
    aps: { baseUrl: fake.url, viewerBase: fake.url, secrets: sink, openUrl: (u) => (opened.push(u), true) },
  });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const folder = o.folder ?? mkdtempSync(join(tmpdir(), "t3-aps-"));
  const project = await ui.call<{ id: string }>("project.create", { name: "Hospital", rootFolder: folder });
  return { core, fake, ui, opened, sink: sink as RecordingSink, folder, project };
}

/** Plays the browser: follows Autodesk's redirect to the loopback callback. */
async function browserSignIn(authorizeUrl: string, mutate?: (u: URL) => void) {
  const r = await fetch(authorizeUrl, { redirect: "manual" });
  const loc = new URL(r.headers.get("location")!);
  mutate?.(loc);
  return fetch(loc);
}

async function signIn(ui: ReturnType<typeof connect>) {
  await ui.call("aps.setClient", { clientId: fake!.clientId, callbackPort: await freePort() });
  const { authorizeUrl } = await ui.call<{ authorizeUrl: string }>("aps.signIn", { open: true });
  const page = await browserSignIn(authorizeUrl);
  expect(page.status).toBe(200);
  return authorizeUrl;
}

describe("PKCE", () => {
  it("makes a 43-character base64url verifier and its S256 challenge", () => {
    const v = makeVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(makeVerifier()).not.toBe(v);
    expect(challengeFor(v)).toBe(createHash("sha256").update(v).digest("base64url"));
    expect(challengeFor(v)).not.toMatch(/[=+/]/);
    const s = makeState();
    expect(sameState(s, s)).toBe(true);
    expect(sameState(s, makeState())).toBe(false);
    expect(sameState(s, s.slice(1))).toBe(false);
  });
});

describe("APS sign-in (OAuth 2 PKCE, public client)", () => {
  it("calls nothing until the user signs in, then exchanges the code with the verifier and no secret", async () => {
    const { ui, opened, sink } = await boot();
    const s0 = await ui.call<ApsStatus>("aps.status");
    expect(s0.state).toBe("no-client");
    await expect(ui.call("aps.signIn", {})).rejects.toThrow(/Client ID/);
    await expect(ui.call("aps.browse", { kind: "hubs" })).rejects.toMatchObject({ code: "unauthorized" });
    expect(fake!.log).toEqual([]);

    const port = await freePort();
    const s1 = await ui.call<ApsStatus>("aps.setClient", { clientId: fake!.clientId, callbackPort: port });
    expect(s1).toMatchObject({ state: "signed-out", callbackUrl: `http://127.0.0.1:${port}${APS_CALLBACK_PATH}`, scopes: ["data:read", "viewables:read"], persistence: "keychain" });
    const r = await ui.call<{ authorizeUrl: string; callbackUrl: string; opened: boolean }>("aps.signIn", { open: true });
    expect(r.opened).toBe(true);
    expect(opened).toEqual([r.authorizeUrl]);
    const u = new URL(r.authorizeUrl);
    expect(u.origin + u.pathname).toBe(`${fake!.url}/authentication/v2/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ response_type: "code", client_id: fake!.clientId, redirect_uri: r.callbackUrl, scope: "data:read viewables:read", code_challenge_method: "S256" });
    expect((await ui.call<ApsStatus>("aps.status")).state).toBe("signing-in");
    expect(fake!.log).toEqual([]); // building the address calls nothing

    // A callback with another state is refused and the sign-in keeps waiting.
    const bad = await browserSignIn(r.authorizeUrl, (loc) => loc.searchParams.set("state", "forged"));
    expect(bad.status).toBe(400);
    expect((await ui.call<ApsStatus>("aps.status")).state).toBe("signing-in");
    // Wrong Host header (DNS rebinding) is refused too.
    const rebound = await new Promise<number>((resolve) => {
      const u2 = new URL(r.callbackUrl);
      request({ host: "127.0.0.1", port: Number(u2.port), path: `${APS_CALLBACK_PATH}?code=x&state=y`, headers: { host: `evil.example:${u2.port}` } }, (res) => resolve(res.statusCode ?? 0)).end();
    });
    expect(rebound).toBe(421);
    expect((await ui.call<ApsStatus>("aps.status")).state).toBe("signing-in");
    const ok = await browserSignIn(r.authorizeUrl);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toMatch(/Signed in to Autodesk/);

    const st = await ui.call<ApsStatus>("aps.status");
    expect(st.state).toBe("signed-in");
    expect(st.expiresAt).toBeTruthy();
    const tokenCall = fake!.log.find((l) => l.path === "/authentication/v2/token" && l.body?.grant_type === "authorization_code")!;
    expect(tokenCall.body).toMatchObject({ client_id: fake!.clientId, redirect_uri: r.callbackUrl });
    expect(tokenCall.body!.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenCall.body).not.toHaveProperty("client_secret");
    // The refresh token goes to the keychain through the Shell, never back to the UI.
    expect(sink.saves).toEqual([{ name: "APS_REFRESH_TOKEN", value: expect.stringMatching(/^fake-refresh-/) }]);
    expect(JSON.stringify(st)).not.toMatch(/fake-refresh|fake-access/);
    // Every call is listed for Settings → Network calls, without query strings.
    expect(st.calls.map((c) => `${c.method} ${c.path} ${c.purpose} ${c.status}`)).toEqual(["POST /authentication/v2/token sign-in 200"]);

    // The callback listener is closed after the sign-in.
    await expect(fetch(new URL(APS_CALLBACK_PATH, r.callbackUrl))).rejects.toThrow();
  });

  it("reports a denied sign-in and a refused PKCE exchange", async () => {
    const { ui } = await boot();
    await ui.call("aps.setClient", { clientId: fake!.clientId, callbackPort: await freePort() });
    fake!.deny = true;
    const { authorizeUrl } = await ui.call<{ authorizeUrl: string }>("aps.signIn", {});
    expect((await browserSignIn(authorizeUrl)).status).toBe(400);
    const s = await ui.call<ApsStatus>("aps.status");
    expect(s.state).toBe("signed-out");
    expect(s.lastError).toMatch(/The user said no/);
  });

  it("checks the verifier: a code used with another challenge is refused", async () => {
    fake = await startFakeAps();
    const port = await freePort();
    const auth = new ApsAuth({ file: null, baseUrl: fake.url });
    auth.setClient(fake.clientId, port);
    const { authorizeUrl } = await auth.signIn(false);
    // Swap the challenge at the authorize step: the token exchange must fail.
    const u = new URL(authorizeUrl);
    u.searchParams.set("code_challenge", challengeFor(makeVerifier()));
    const page = await browserSignIn(u.toString());
    expect(page.status).toBe(400);
    expect(auth.status().state).toBe("signed-out");
    expect(auth.status().lastError).toMatch(/PKCE verification failed/);
    auth.close();
  });

  it("refreshes an expired access token, saves the rotated refresh token, and retries once after a 401", async () => {
    const { ui, sink } = await boot();
    fake!.expiresIn = 30; // under the 60 s margin: every call refreshes first
    await signIn(ui);
    const first = sink.saves.at(-1)!.value;
    const hubs = await ui.call<ApsNode[]>("aps.browse", { kind: "hubs" });
    expect(hubs.map((h) => h.name)).toEqual(["T3 Lab Engineering", "Personal hub"]);
    // Two pages of hubs, each with an expired token: two refreshes, each with the newest refresh token.
    const refreshes = fake!.log.filter((l) => l.body?.grant_type === "refresh_token");
    expect(refreshes).toHaveLength(2);
    expect(refreshes[0]!.body).toMatchObject({ client_id: fake!.clientId, refresh_token: first });
    expect(refreshes[1]!.body!.refresh_token).toBe(sink.saves.at(-2)!.value);
    expect(sink.saves.at(-1)!.value).not.toBe(first);

    fake!.expiresIn = 3599;
    await ui.call("aps.browse", { kind: "projects", hubId: FAKE_HUB });
    fake!.rejectNextAccess();
    const projects = await ui.call<ApsNode[]>("aps.browse", { kind: "projects", hubId: FAKE_HUB });
    expect(projects[0]).toMatchObject({ kind: "project", name: "Hospital Da Nang", extension: "ACC / BIM 360" });
    // One refresh for the 30 s token, then one after the 401.
    expect(fake!.log.filter((l) => l.body?.grant_type === "refresh_token")).toHaveLength(4);
  });

  it("uses a refresh token saved by an earlier run only at the first APS action, and drops it when Autodesk refuses it", async () => {
    const sink = new RecordingSink("fake-refresh-from-last-week");
    const { ui } = await boot({ sink });
    await ui.call("aps.setClient", { clientId: fake!.clientId });
    // setClient with the same client after start keeps the token; this one was made for it.
    const s = await ui.call<ApsStatus>("aps.status");
    expect(s).toMatchObject({ state: "signed-in", savedSignIn: true });
    expect(fake!.log).toEqual([]);
    await expect(ui.call("aps.browse", { kind: "hubs" })).rejects.toMatchObject({ code: "unauthorized" });
    expect(fake!.log.map((l) => l.path)).toEqual(["/authentication/v2/token"]);
    const after = await ui.call<ApsStatus>("aps.status");
    expect(after.state).toBe("signed-out");
    expect(after.lastError).toMatch(/expired/);
    expect(sink.saves).toEqual([{ name: "APS_REFRESH_TOKEN", value: null }]);
  });

  it("signs out by revoking both tokens as a public client", async () => {
    const { ui, sink } = await boot();
    await signIn(ui);
    const out = await ui.call<ApsStatus & { revoked: boolean }>("aps.signOut");
    expect(out).toMatchObject({ state: "signed-out", revoked: true });
    expect(fake!.revoked.map((r) => r.hint)).toEqual(["refresh_token", "access_token"]);
    expect(fake!.log.filter((l) => l.path === "/authentication/v2/revoke").every((l) => l.body?.client_id === fake!.clientId)).toBe(true);
    expect(sink.saves.at(-1)).toEqual({ name: "APS_REFRESH_TOKEN", value: null });
    await expect(ui.call("aps.browse", { kind: "hubs" })).rejects.toMatchObject({ code: "unauthorized" });
  });
});

describe("Autodesk Docs (Data Management, read-only)", () => {
  it("lists hubs → projects → folders → items → versions and searches", async () => {
    const { ui } = await boot();
    await signIn(ui);
    const folders = await ui.call<ApsNode[]>("aps.browse", { kind: "folders", hubId: FAKE_HUB, projectId: FAKE_PROJECT });
    expect(folders).toEqual([expect.objectContaining({ kind: "folder", id: FAKE_TOP, name: "Project Files" })]);
    const contents = await ui.call<ApsNode[]>("aps.browse", { kind: "contents", hubId: FAKE_HUB, projectId: FAKE_PROJECT, folderId: FAKE_TOP });
    expect(contents.map((n) => [n.kind, n.name])).toEqual([["folder", "Coordination"], ["item", "Hospital-ARC.ifc"], ["item", "A-101 Floor plan.pdf"]]);
    expect(contents[1]).toMatchObject({ fileType: "ifc", versionNumber: 3, tipVersionId: FAKE_VERSION, modifiedBy: "Lan Nguyen", derivativeUrn: Buffer.from(FAKE_VERSION).toString("base64url") });
    const versions = await ui.call<ApsNode[]>("aps.browse", { kind: "versions", projectId: FAKE_PROJECT, itemId: FAKE_ITEM });
    expect(versions.map((v) => v.versionNumber)).toEqual([3, 2]);
    const found = await ui.call<ApsNode[]>("aps.search", { projectId: FAKE_PROJECT, folderId: FAKE_TOP, text: "a-101" });
    expect(found.map((v) => v.name)).toEqual(["A-101 Floor plan.pdf"]);
    await expect(ui.call("aps.browse", { kind: "projects" })).rejects.toThrow(/hubId is required/);
    // Bearer token on every DM call, and every call recorded.
    expect(fake!.log.filter((l) => l.path.startsWith("/data/") || l.path.startsWith("/project/")).every((l) => l.auth)).toBe(true);
    expect((await ui.call<ApsStatus>("aps.status")).calls.filter((c) => c.purpose === "browse").length).toBe(4);
  });

  it("downloads a version into the project folder only with confirm, without a token to the storage host", async () => {
    const { ui, folder, project } = await boot();
    await signIn(ui);
    const info = await ui.call<{ name: string; size: number; target: string; exists: boolean }>("aps.downloadInfo", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id });
    expect(info).toEqual({ name: "Hospital-ARC.ifc", size: fake!.fileBytes.length, target: "aps/Hospital-ARC.ifc", exists: false });
    await expect(ui.call("aps.download", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id })).rejects.toMatchObject({ code: "bad_request" });
    expect(existsSync(join(folder, "aps"))).toBe(false);
    const r = await ui.call<{ path: string; size: number }>("aps.download", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id, confirm: true });
    expect(r).toEqual({ path: "aps/Hospital-ARC.ifc", size: fake!.fileBytes.length });
    expect(readFileSync(join(folder, "aps", "Hospital-ARC.ifc"))).toEqual(fake!.fileBytes);
    expect(fake!.log.find((l) => l.path.startsWith("/s3/"))!.auth).toBe(false);
    await expect(ui.call("aps.download", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id, confirm: true })).rejects.toThrow(/already exists/);
    expect((await ui.call<{ exists: boolean }>("aps.downloadInfo", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id })).exists).toBe(true);
    await ui.call("aps.download", { projectId: FAKE_PROJECT, versionId: FAKE_VERSION, t3ProjectId: project.id, confirm: true, overwrite: true });
    const st = await ui.call<ApsStatus>("aps.status");
    expect(st.calls.some((c) => c.purpose === "download" && c.path.startsWith("/s3/"))).toBe(true);
  });

  it("keeps names and storage ids safe", () => {
    expect(safeFileName("..\\..\\evil.rvt")).toBe("evil.rvt");
    expect(safeFileName("a:b*c?.pdf")).toBe("a_b_c_.pdf");
    expect(safeFileName("CON")).toBe("download");
    expect(parseStorageUrn("urn:adsk.objects:os.object:wip.dm.prod/abc-1.rvt")).toEqual({ bucket: "wip.dm.prod", object: "abc-1.rvt" });
    expect(parseStorageUrn("urn:other")).toBeUndefined();
  });
});

describe("APS app from the IT policy (FS12)", () => {
  const OTHER = "another-aps-app-id";
  const status = (ui: ReturnType<typeof connect>) => ui.call<ApsStatus>("aps.status");

  it("the policy's Client ID is used without typing one and cannot be changed; the port stays the user's; the user's own id comes back", async () => {
    const { core: c, ui, opened } = await boot();
    await ui.call("aps.setClient", { clientId: OTHER });
    await c.policy.update({ apsClientId: fake!.clientId });
    expect(await status(ui)).toMatchObject({ clientId: fake!.clientId, managed: true, state: "signed-out" });
    expect(opened).toEqual([]);
    await expect(ui.call("aps.setClient", { clientId: OTHER })).rejects.toMatchObject({ code: "forbidden" });
    await ui.call("aps.setClient", { clientId: fake!.clientId, callbackPort: await freePort() });
    const { authorizeUrl } = await ui.call<{ authorizeUrl: string }>("aps.signIn", {});
    expect((await browserSignIn(authorizeUrl)).status).toBe(200);
    expect((await status(ui)).state).toBe("signed-in");
    await c.policy.update({});
    const s = await status(ui);
    expect(s).toMatchObject({ clientId: OTHER, state: "signed-out", signInAgain: true });
    expect(s).not.toHaveProperty("managed");
  });

  it("a changed id: the sign-in is kept but not used, nothing is sent; it works again when the policy goes back; sign-out revokes it with its own app", async () => {
    const { core: c, ui, sink } = await boot();
    await signIn(ui);
    const saves = sink.saves.length;
    const before = fake!.log.length;
    await c.policy.update({ apsClientId: OTHER });
    expect(await status(ui)).toMatchObject({ state: "signed-out", signInAgain: true });
    for (let i = 0; i < 3; i++) await expect(ui.call("aps.browse", { kind: "hubs" })).rejects.toMatchObject({ code: "unauthorized", message: expect.stringMatching(/changed\. Sign in again/) });
    await expect(ui.call("aps.viewerToken")).rejects.toMatchObject({ code: "unauthorized" });
    expect(fake!.log).toHaveLength(before);
    expect(sink.saves).toHaveLength(saves);
    await c.policy.update({});
    expect((await ui.call<ApsNode[]>("aps.browse", { kind: "hubs" })).length).toBeGreaterThan(0);
    await c.policy.update({ apsClientId: OTHER });
    await ui.call("aps.signOut");
    expect(fake!.log.filter((l) => l.path === "/authentication/v2/revoke").map((l) => l.body?.client_id)).toEqual([fake!.clientId, fake!.clientId]);
  });

  it("a sign-in that waits in the browser ends when the app changes", async () => {
    const { core: c, ui } = await boot();
    await ui.call("aps.setClient", { clientId: fake!.clientId, callbackPort: await freePort() });
    const { authorizeUrl } = await ui.call<{ authorizeUrl: string }>("aps.signIn", {});
    await c.policy.update({ apsClientId: OTHER });
    expect((await status(ui)).state).toBe("signed-out");
    await expect(browserSignIn(authorizeUrl)).rejects.toThrow();
    expect(fake!.log.some((l) => l.path.endsWith("/token"))).toBe(false);
  });

  it("an APS app the build ships with needs no Client ID typed; the user's own and the policy's win", () => {
    let managed: string | undefined;
    const auth = new ApsAuth({ file: null, builtInClientId: "build-app-1", managedClientId: () => managed });
    expect(auth.status()).toMatchObject({ state: "signed-out", clientId: "build-app-1" });
    auth.setClient("users-own-app");
    expect(auth.status().clientId).toBe("users-own-app");
    managed = OTHER;
    expect(auth.status()).toMatchObject({ clientId: OTHER, managed: true });
  });

  it("after a restart the saved sign-in is bound to its app, also with a file from before", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-aps-")), "aps.json");
    let managed: string | undefined = OTHER;
    const make = () => new ApsAuth({ file, secrets: new RecordingSink("saved-refresh"), managedClientId: () => managed }).status();
    writeFileSync(file, JSON.stringify({ clientId: "users-own-app", callbackPort: 47390 }));
    expect(make()).toMatchObject({ state: "signed-out", signInAgain: true, clientId: OTHER });
    writeFileSync(file, JSON.stringify({ clientId: "users-own-app", callbackPort: 47390, signedInWith: OTHER }));
    expect(make().state).toBe("signed-in");
    managed = undefined;
    expect(make()).toMatchObject({ state: "signed-out", signInAgain: true, clientId: "users-own-app" });
  });
});

describe("APS agent tools and token refusals", () => {
  it("registers aps.list / aps.search (read) and aps.download (network, asks); the CLI token cannot download", async () => {
    const { ui } = await boot();
    const tools = await ui.call<{ id: string; risk: string }[]>("tools.list");
    expect(tools.filter((t) => t.id.startsWith("aps__")).map((t) => [t.id, t.risk])).toEqual([["aps__list", "read"], ["aps__search", "read"], ["aps__download", "network"]]);
    expect(tools.find((t) => t.id === "clash__list")?.risk).toBe("read");

    const cli = connect(core!.port, "cli-token");
    await cli.open;
    // Not signed in: the tool answers without a call.
    const r0 = await cli.call<{ text: string; isError: boolean }>("tools.call", { toolId: "aps.list", args: { level: "hubs" } });
    expect(r0).toMatchObject({ isError: true, text: expect.stringMatching(/Not signed in/) });
    expect(fake!.log).toEqual([]);
    await signIn(ui);
    const r1 = await cli.call<{ text: string; isError: boolean }>("tools.call", { toolId: "aps.list", args: { level: "hubs" } });
    expect(r1.isError).toBe(false);
    expect(r1.text).toMatch(/T3 Lab Engineering/);
    const before = fake!.log.length;
    const r2 = await cli.call<{ text: string; isError: boolean }>("tools.call", { toolId: "aps.download", args: { project_id: FAKE_PROJECT, version_id: FAKE_VERSION } });
    expect(r2).toMatchObject({ isError: true, text: expect.stringMatching(/cannot be called through the t3lab CLI/) });
    expect(fake!.log.length).toBe(before);
    // No APS RPC for the CLI token.
    for (const m of ["aps.status", "aps.signIn", "aps.signOut", "aps.setClient", "aps.download", "aps.viewerToken", "aps.browse", "clash.import", "clash.makeIssues"]) {
      await expect(cli.call(m, {}), m).rejects.toMatchObject({ code: "forbidden" });
    }
  });

  it("aps.download inside a run downloads into the chat's project folder", async () => {
    fake = await startFakeAps();
    const folder = mkdtempSync(join(tmpdir(), "t3-apstool-"));
    const auth = new ApsAuth({ file: null, baseUrl: fake.url });
    auth.setClient(fake.clientId, await freePort());
    const { authorizeUrl } = await auth.signIn(false);
    await browserSignIn(authorizeUrl);
    const server = new ApsToolServer(auth, new ApsData(auth));
    const out = await server.call("download", { project_id: FAKE_PROJECT, version_id: FAKE_VERSION }, { conversationId: "c", rootFolder: folder, runId: "run_1" });
    expect(out).toMatchObject({ isError: false, text: expect.stringMatching(/Downloaded aps\/Hospital-ARC\.ifc/) });
    expect(existsSync(join(folder, "aps", "Hospital-ARC.ifc"))).toBe(true);
    const noRun = await server.call("download", { project_id: FAKE_PROJECT, version_id: FAKE_VERSION }, { conversationId: "c", rootFolder: folder });
    expect(noRun.isError).toBe(true);
    auth.close();
  });

  it("gives the viewer token to the UI only after sign-in", async () => {
    const { ui } = await boot();
    await expect(ui.call("aps.viewerToken")).rejects.toMatchObject({ code: "unauthorized" });
    await signIn(ui);
    const t = await ui.call<{ accessToken: string; expiresIn: number; viewerVersion: string }>("aps.viewerToken");
    expect(t.accessToken).toBe(fake!.accessTokens.at(-1));
    expect(t.viewerVersion).toBe("7.131.1");
  });
});

describe("Viewer page, model files and the Shell secret line", () => {
  it("serves the viewer frame with its own CSP; the app's CSP still has no Autodesk host", async () => {
    const { core } = await boot();
    const r = await fetch(`http://127.0.0.1:${core.port}${APS_VIEWER_ROUTE}`);
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toContain(`script-src 'self' ${fake!.url}`);
    expect(csp).toContain("frame-ancestors 'self' tauri://localhost");
    expect(r.headers.get("x-frame-options")).toBeNull();
    const html = await r.text();
    expect(html).toContain(`${fake!.url}/modelderivative/v2/viewers/7.131.1/style.min.css`);
    expect(html).not.toMatch(/<script>(?!<)/); // no inline script
    const real = viewerCsp();
    expect(real).toContain("script-src 'self' https://developer.api.autodesk.com");
    expect(real).toContain("connect-src https://developer.api.autodesk.com https://api.aps.autodesk.com https://cdn.derivative.autodesk.com wss://cdn.derivative.autodesk.com");
    expect(contentSecurityPolicy("127.0.0.1:1")).not.toMatch(/autodesk/);
  });

  it("serves IFC files of the project folder to the UI token only", async () => {
    const folder = mkdtempSync(join(tmpdir(), "t3-ifc-"));
    writeFileSync(join(folder, "model.ifc"), "ISO-10303-21;");
    writeFileSync(join(folder, "notes.txt"), "x");
    const { core, ui, project } = await boot({ folder });
    const url = (p: string, token = "ui-token") => `http://127.0.0.1:${core.port}${MODEL_FILE_ROUTE}?project=${project.id}&path=${encodeURIComponent(p)}&token=${token}`;
    expect((await fetch(url("model.ifc"))).status).toBe(200);
    expect(await (await fetch(url("model.ifc"))).text()).toBe("ISO-10303-21;");
    expect((await fetch(url("notes.txt"))).status).toBe(400);
    expect((await fetch(url("../x.ifc"))).status).toBe(403);
    expect((await fetch(url("model.ifc", "cli-token"))).status).toBe(401);
    expect(await ui.call("models.list", { projectId: project.id })).toEqual([expect.objectContaining({ path: "model.ifc" })]);
  });

  it("sends the refresh token to the Shell on stdout only when the Shell asked for it", () => {
    const lines: string[] = [];
    const sink = shellSecretSink({ T3_SHELL_SECRETS: "1", APS_REFRESH_TOKEN: "saved" }, (l) => lines.push(l));
    expect(sink.persistence).toBe("keychain");
    expect(sink.initial("APS_REFRESH_TOKEN")).toBe("saved");
    sink.save("APS_REFRESH_TOKEN", "new");
    sink.save("APS_REFRESH_TOKEN", null);
    expect(lines).toEqual([`${SECRET_LINE}{"name":"APS_REFRESH_TOKEN","value":"new"}\n`, `${SECRET_LINE}{"name":"APS_REFRESH_TOKEN","value":null}\n`]);
    const mem = shellSecretSink({ APS_REFRESH_TOKEN: "ignored" });
    expect(mem.persistence).toBe("memory");
    expect(mem.initial("APS_REFRESH_TOKEN")).toBeUndefined();
  });
});
