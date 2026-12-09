import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { ExtensionInput } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import type { SecretSink } from "../src/aps/secretSink.js";
import { ExtensionStore } from "../src/tools/extensions.js";
import { ToolHost } from "../src/tools/host.js";
import { mcpOAuthSecretName } from "../src/tools/mcpOAuth.js";

/** A sink like the Shell's keychain: what is saved is read back by the next store. */
function keychain(): SecretSink & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { persistence: "keychain", values, initial: (n) => values.get(n), save: (n, v) => void (v === null ? values.delete(n) : values.set(n, v)) };
}

/**
 * A remote MCP server with OAuth, like Revizto's: 401 with resource metadata until a bearer token
 * comes, then one tool. Authorization server on the same host with registration, PKCE and refresh.
 */
async function oauthServer() {
  const seen = { registrations: 0, tokenRequests: [] as Record<string, string>[], authorize: [] as URL[] };
  let access = "";
  let issued = 0;
  const base = () => `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const read = async (req: IncomingMessage) => {
    let b = "";
    for await (const c of req) b += c;
    return b;
  };
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", base());
    if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) return json(res, 200, { resource: `${base()}/mcp`, authorization_servers: [base()] });
    if (u.pathname === "/.well-known/oauth-authorization-server") {
      return json(res, 200, {
        issuer: base(), authorization_endpoint: `${base()}/authorize`, token_endpoint: `${base()}/token`, registration_endpoint: `${base()}/register`,
        response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (u.pathname === "/register") {
      seen.registrations++;
      const meta = JSON.parse(await read(req)) as Record<string, unknown>;
      return json(res, 201, { ...meta, client_id: `client-${seen.registrations}` });
    }
    if (u.pathname === "/token") {
      const form = Object.fromEntries(new URLSearchParams(await read(req)));
      seen.tokenRequests.push(form);
      if (form.grant_type === "authorization_code" && form.code !== "good-code") return json(res, 400, { error: "invalid_grant" });
      access = `access-${++issued}`;
      return json(res, 200, { access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: `refresh-${issued}` });
    }
    if (u.pathname === "/mcp") {
      if (!access || req.headers.authorization !== `Bearer ${access}`) {
        res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource/mcp"` }).end();
        return;
      }
      const mcp = new McpServer({ name: "revizto-like", version: "1.0.0" });
      mcp.registerTool("get_clashes", { description: "Clashes of a project", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "CL-1 Duct vs Beam B-12" }] }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => void transport.close());
      await mcp.connect(transport);
      const body = await read(req);
      await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return { srv, seen, url: `${base()}/mcp`, revoke: () => void (access = "") };
}

/** The browser: follows the sign-in page straight back to the loopback with a code (or an error). */
function browser(seen: { authorize: URL[] }, answer: (u: URL) => Record<string, string> = () => ({ code: "good-code" })) {
  return (href: string) => {
    const u = new URL(href);
    seen.authorize.push(u);
    const back = new URL(u.searchParams.get("redirect_uri")!);
    for (const [k, v] of Object.entries({ ...answer(u), state: u.searchParams.get("state")! })) back.searchParams.set(k, v);
    void fetch(back).catch(() => {});
    return true;
  };
}

const revizto = (url: string, patch: Partial<ExtensionInput> = {}): ExtensionInput => ({
  id: "revizto", label: "Revizto", host: "other", command: "", url, oauth: true, args: [], env: {}, headers: {}, readTools: [], ...patch,
});

const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe("MCP OAuth sign-in (URL extensions such as Revizto)", () => {
  it("waits for a sign-in, never opens the browser by itself, then signs in with PKCE and connects", async () => {
    const o = await oauthServer();
    servers.push(o.srv);
    const secrets = keychain();
    const tools = new ToolHost();
    const opened: string[] = [];
    const open = browser(o.seen);
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [], secrets, openUrl: (h) => (opened.push(h), open(h)) });

    const test = await ext.test(revizto(o.url));
    expect(test).toMatchObject({ ok: false, error: expect.stringMatching(/sign-in/) });

    const saved = await ext.save(revizto(o.url));
    expect(saved).toMatchObject({ status: "error", signIn: "signed_out", detail: expect.stringMatching(/^Sign in needed/) });
    expect(opened).toEqual([]);
    expect(o.seen.registrations).toBe(0);

    const after = await ext.signIn("revizto");
    expect(after).toMatchObject({ status: "ready", signIn: "signed_in", toolCount: 1 });
    expect(opened).toHaveLength(1);
    const auth = o.seen.authorize[0]!;
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(auth.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/oauth\/callback$/);
    expect(o.seen.tokenRequests[0]).toMatchObject({ grant_type: "authorization_code", code: "good-code", client_id: "client-1" });
    expect(o.seen.tokenRequests[0]!.code_verifier).toBeTruthy();
    expect((await tools.call("revizto__get_clashes", {}, { conversationId: "c", rootFolder: null })).text).toBe("CL-1 Duct vs Beam B-12");

    // Kept in the keychain, never in the extension config.
    const stored = JSON.parse(secrets.values.get(mcpOAuthSecretName("revizto"))!) as { tokens: { access_token: string }; client: { client_id: string } };
    expect(stored).toMatchObject({ tokens: { access_token: "access-1" }, client: { client_id: "client-1" } });
    expect(JSON.stringify(ext.list())).not.toContain("access-1");

    // A new start (another store, the same keychain) connects without a browser.
    const tools2 = new ToolHost();
    const ext2 = new ExtensionStore({ tools: tools2, file: null, reservedIds: () => [], secrets, openUrl: () => { throw new Error("must not open"); } });
    expect(await ext2.save(revizto(o.url))).toMatchObject({ status: "ready", signIn: "signed_in" });

    // Sign out: the tokens go, the registration stays, and it waits again.
    expect(await ext2.signOut("revizto")).toMatchObject({ signIn: "signed_out", detail: expect.stringMatching(/^Sign in needed/) });
    expect(JSON.parse(secrets.values.get(mcpOAuthSecretName("revizto"))!)).not.toHaveProperty("tokens");

    await ext.remove("revizto");
    await ext2.remove("revizto");
    expect(secrets.values.has(mcpOAuthSecretName("revizto"))).toBe(false);
  }, 30_000);

  it("refreshes an access token the server no longer takes", async () => {
    const o = await oauthServer();
    servers.push(o.srv);
    const secrets = keychain();
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [], secrets, openUrl: browser(o.seen) });
    await ext.save(revizto(o.url));
    await ext.signIn("revizto");
    // The server no longer takes the access token (expired): the next start refreshes it, no browser.
    o.revoke();
    const before = o.seen.authorize.length;
    const r = await ext.restart("revizto");
    expect(r).toMatchObject({ status: "ready", signIn: "signed_in" });
    expect(o.seen.authorize.length).toBe(before);
    expect(o.seen.tokenRequests.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(JSON.parse(secrets.values.get(mcpOAuthSecretName("revizto"))!)).toMatchObject({ tokens: { access_token: "access-2", refresh_token: "refresh-2" } });
    await ext.remove("revizto");
  }, 30_000);

  it("reports a refused sign-in and a wrong state, and stays signed out", async () => {
    const o = await oauthServer();
    servers.push(o.srv);
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [], secrets: keychain(), openUrl: browser(o.seen, () => ({ error: "access_denied", error_description: "User said no" })) });
    await ext.save(revizto(o.url));
    await expect(ext.signIn("revizto")).rejects.toThrow(/User said no/);
    expect(ext.list()[0]).toMatchObject({ signIn: "signed_out", signInError: expect.stringMatching(/User said no/) });

    const forged = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => [], secrets: keychain(), openUrl: (h) => {
      const u = new URL(h);
      const back = new URL(u.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", "good-code");
      back.searchParams.set("state", "not-the-state");
      void fetch(back).then((res) => expect(res.status).toBe(400));
      return true;
    }, });
    // A wrong state is refused at the loopback; the sign-in keeps waiting until it times out (not waited for here).
    await forged.save(revizto(o.url, { id: "revizto-2" }));
    const pending = forged.signIn("revizto-2");
    await new Promise((r) => setTimeout(r, 300));
    expect(forged.list()[0]?.signIn).toBe("signing_in");
    await forged.signOut("revizto-2");
    await expect(pending).rejects.toThrow(/cancelled/);
  }, 30_000);

  it("rejects OAuth on a command server; sign-in is for the desktop only", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => [] });
    await expect(ext.save({ ...revizto("http://x"), url: undefined, command: "node" })).rejects.toThrow(/URL server only/);
    expect(USER_ONLY_METHODS.has("extensions.signIn")).toBe(true);
    expect(USER_ONLY_METHODS.has("extensions.signOut")).toBe(true);
  });
});
