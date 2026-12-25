import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A fake Microsoft identity platform (v2 authorize / token / devicecode, PKCE, refresh, device code)
 * and a fake Microsoft Graph (me/mailFolders, messages delta with deltaLinks and nextLinks,
 * calendarView) on 127.0.0.1, for the Microsoft 365 tests. Shapes follow Microsoft's documented JSON.
 */
export interface FakeAccount {
  tid: string;
  oid: string;
  name: string;
  upn: string;
}

export interface FakeMessage {
  id: string;
  subject: string;
  from: string;
  fromName?: string;
  receivedDateTime: string;
  bodyPreview: string;
  conversationId: string;
  webLink?: string;
}

export interface FakeChatMessage {
  id: string;
  createdDateTime: string;
  from: string;
  html: string;
  subject?: string;
  messageType?: string;
  replies?: FakeChatMessage[];
}

export interface FakeMicrosoft {
  url: string;
  authority: string;
  graph: string;
  clientId: string;
  account: FakeAccount;
  /** Who signs in on the phone (device code). */
  phoneAccount: FakeAccount;
  /** Every request: method, path (with query) and whether it carried a bearer token. */
  log: { method: string; path: string; auth: boolean; body?: Record<string, string> }[];
  /** Scopes of each authorize request. */
  authorizeScopes: string[][];
  /** Refresh tokens are refused (invalid_grant) from now on. */
  refuseRefresh: boolean;
  /** Authorize answers ?error=access_denied. */
  deny: boolean;
  /**
   * The tenant's consent for more than the base scopes: "given"; "refused" (the browser comes back with
   * an error); "wall" (Microsoft's own page, the browser does not come back). What a real tenant does
   * is not tested yet (CN04).
   */
  consent: "given" | "refused" | "wall";
  /** The next N Graph requests answer 429 with Retry-After: 2. */
  throttle: number;
  /** Device code: how many polls answer authorization_pending before the phone's user is done; "declined" to cancel. */
  devicePending: number;
  deviceOutcome: "ok" | "declined" | "slow_down";
  /** Device codes started. */
  deviceCodes: string[];
  folders: { id: string; displayName: string; messages: FakeMessage[] }[];
  events: { id: string; subject: string; start: string; location?: string; isCancelled?: boolean }[];
  /** Teams of the account with their channels and channel messages (root messages with replies). */
  teams: { id: string; displayName: string; channels: { id: string; displayName: string; membershipType?: string; messages: FakeChatMessage[] }[] }[];
  /** Chats of the account and their messages. */
  chats: { id: string; topic?: string; chatType: string; members: string[]; messages: FakeChatMessage[] }[];
  /** To Do lists and their tasks (graph shape). */
  todoLists: { id: string; displayName: string; tasks: Record<string, unknown>[] }[];
  /** Planner plans and their tasks (graph shape). */
  plans: { id: string; title: string; tasks: Record<string, unknown>[] }[];
  close(): Promise<void>;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (a: FakeAccount, aud: string) => `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ aud, tid: a.tid, oid: a.oid, name: a.name, preferred_username: a.upn, ver: "2.0" })}.sig`;

export async function startFakeMicrosoft(): Promise<FakeMicrosoft> {
  const clientId = "11111111-2222-3333-4444-555555555555";
  const codes = new Map<string, { challenge: string; redirect: string; scope: string }>();
  const refresh = new Map<string, string>(); // refresh token → scopes
  const access = new Set<string>();
  const devices = new Map<string, number>(); // device code → polls so far
  const fake: FakeMicrosoft = {
    url: "",
    authority: "",
    graph: "",
    clientId,
    account: { tid: "tenant-aaaa", oid: "user-pc-1", name: "Lan Nguyen", upn: "lan@contoso.com" },
    phoneAccount: { tid: "tenant-aaaa", oid: "user-pc-1", name: "Lan Nguyen", upn: "lan@contoso.com" },
    log: [],
    authorizeScopes: [],
    refuseRefresh: false,
    deny: false,
    consent: "given",
    throttle: 0,
    devicePending: 1,
    deviceOutcome: "ok",
    deviceCodes: [],
    folders: [{ id: "inbox-id", displayName: "Inbox", messages: [] }, { id: "rfi-id", displayName: "RFI", messages: [] }],
    teams: [],
    chats: [],
    todoLists: [],
    plans: [],
    events: [],
    close: async () => {},
  };

  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => void res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
  const form = (req: IncomingMessage) =>
    new Promise<Record<string, string>>((resolve) => {
      let d = "";
      req.on("data", (c) => (d += String(c)));
      req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(d))));
    });

  const issue = (scope: string) => {
    const a = `at-${randomBytes(6).toString("hex")}`;
    const r = `rt-${randomBytes(6).toString("hex")}`;
    access.add(a);
    refresh.set(r, scope);
    return { token_type: "Bearer", access_token: a, refresh_token: r, expires_in: 3599, scope: scope.split(" ").filter((s) => s !== "offline_access").join(" "), id_token: idToken(fake.account, clientId) };
  };

  const msg = (m: FakeMessage) => ({
    id: m.id, subject: m.subject, from: { emailAddress: { name: m.fromName ?? m.from, address: m.from } }, receivedDateTime: m.receivedDateTime,
    bodyPreview: m.bodyPreview, webLink: m.webLink ?? `https://outlook.office365.com/owa/?ItemID=${m.id}`, hasAttachments: false, conversationId: m.conversationId,
  });

  const server = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? "/", fake.url);
      const body = req.method === "POST" ? await form(req) : undefined;
      const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
      fake.log.push({ method: req.method ?? "", path: u.pathname + u.search, auth: !!bearer, ...(body ? { body } : {}) });
      const m = /^\/([^/]+)\/oauth2\/v2\.0\/(authorize|token|devicecode)$/.exec(u.pathname);
      if (m) {
        const kind = m[2];
        if (kind === "authorize") {
          const q = u.searchParams;
          if (q.get("client_id") !== clientId) return json(res, 400, { error: "unauthorized_client" });
          fake.authorizeScopes.push((q.get("scope") ?? "").split(" "));
          const redirect = q.get("redirect_uri")!;
          const to = new URL(redirect);
          to.searchParams.set("state", q.get("state") ?? "");
          const extra = (q.get("scope") ?? "").split(" ").some((s) => !["openid", "profile", "offline_access", "User.Read"].includes(s));
          if (extra && fake.consent === "wall") return void res.writeHead(200, { "content-type": "text/html" }).end("Need admin approval");
          if (extra && fake.consent === "refused") {
            to.searchParams.set("error", "access_denied");
            to.searchParams.set("error_description", "AADSTS90094: Admin consent is needed.\r\nTrace ID: x");
          } else if (fake.deny) {
            to.searchParams.set("error", "access_denied");
            to.searchParams.set("error_description", "AADSTS65004: User declined to consent.\r\nTrace ID: x");
          } else {
            const code = `code-${randomBytes(6).toString("hex")}`;
            codes.set(code, { challenge: q.get("code_challenge")!, redirect, scope: q.get("scope") ?? "" });
            to.searchParams.set("code", code);
          }
          res.writeHead(302, { location: to.toString() }).end();
          return;
        }
        if (kind === "devicecode") {
          if (body?.client_id !== clientId) return json(res, 400, { error: "invalid_client" });
          const dc = `dc-${randomBytes(6).toString("hex")}`;
          devices.set(dc, 0);
          fake.deviceCodes.push(dc);
          return json(res, 200, { device_code: dc, user_code: "FAKE1234", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 5, message: "To sign in…" });
        }
        // token
        if (body?.client_id !== clientId) return json(res, 400, { error: "invalid_client" });
        if (body.client_secret) return json(res, 400, { error: "invalid_request", error_description: "public client" });
        if (body.grant_type === "authorization_code") {
          const c = codes.get(body.code ?? "");
          codes.delete(body.code ?? "");
          if (!c || c.redirect !== body.redirect_uri || createHash("sha256").update(body.code_verifier ?? "").digest("base64url") !== c.challenge) return json(res, 400, { error: "invalid_grant", error_description: "AADSTS70008: bad code" });
          return json(res, 200, issue(c.scope));
        }
        if (body.grant_type === "refresh_token") {
          const scope = refresh.get(body.refresh_token ?? "");
          if (!scope || fake.refuseRefresh) return json(res, 400, { error: "invalid_grant", error_description: "AADSTS700082: The refresh token has expired due to inactivity.\r\nTrace ID: 1" });
          refresh.delete(body.refresh_token!);
          return json(res, 200, issue(scope));
        }
        if (body.grant_type === "urn:ietf:params:oauth:grant-type:device_code") {
          const n = devices.get(body.device_code ?? "");
          if (n === undefined) return json(res, 400, { error: "expired_token" });
          devices.set(body.device_code!, n + 1);
          if (n < fake.devicePending) return json(res, 400, { error: fake.deviceOutcome === "slow_down" ? "slow_down" : "authorization_pending" });
          if (fake.deviceOutcome === "declined") return json(res, 400, { error: "authorization_declined" });
          devices.delete(body.device_code!);
          return json(res, 200, { token_type: "Bearer", access_token: "phone-at", refresh_token: "phone-rt", scope: "openid profile", id_token: idToken(fake.phoneAccount, clientId) });
        }
        return json(res, 400, { error: "unsupported_grant_type" });
      }
      // Graph
      if (!u.pathname.startsWith("/v1.0/")) return json(res, 404, {});
      if (req.method !== "GET") return json(res, 405, { error: { code: "ErrorInvalidRequest", message: "read only fake" } });
      if (!bearer || !access.has(bearer)) return json(res, 401, { error: { code: "InvalidAuthenticationToken", message: "Access token is empty." } });
      if (fake.throttle > 0) {
        fake.throttle--;
        return json(res, 429, { error: { code: "TooManyRequests", message: "Too many requests" } }, { "retry-after": "2" });
      }
      const path = u.pathname.slice("/v1.0".length);
      if (path === "/me/mailFolders") return json(res, 200, { value: fake.folders.map((f) => ({ id: f.id, displayName: f.displayName, totalItemCount: f.messages.length })) });
      const dm = /^\/me\/mailFolders\/([^/]+)\/messages\/delta$/.exec(path);
      if (dm) {
        const f = fake.folders.find((x) => x.id === decodeURIComponent(dm[1]!));
        if (!f) return json(res, 404, { error: { code: "ErrorItemNotFound", message: "no folder" } });
        const from = Number(u.searchParams.get("$deltatoken") ?? u.searchParams.get("$skiptoken") ?? "0");
        const filter = u.searchParams.get("$filter");
        const since = filter ? /receivedDateTime ge (\S+)/.exec(filter)?.[1] : undefined;
        const all = f.messages.filter((x) => !since || x.receivedDateTime >= since);
        const page = all.slice(from, from + 2);
        const next = from + page.length;
        const base = `${fake.graph}/me/mailFolders/${encodeURIComponent(f.id)}/messages/delta`;
        if (next < all.length) return json(res, 200, { value: page.map(msg), "@odata.nextLink": `${base}?$skiptoken=${next}` });
        return json(res, 200, { value: page.map(msg), "@odata.deltaLink": `${base}?$deltatoken=${f.messages.length}` });
      }
      const chatMsg = (m: FakeChatMessage, replyTo?: string): Record<string, unknown> => ({
        id: m.id, ...(replyTo ? { replyToId: replyTo } : {}), messageType: m.messageType ?? "message", createdDateTime: m.createdDateTime, lastModifiedDateTime: m.createdDateTime,
        subject: m.subject ?? null, webUrl: `https://teams.microsoft.com/l/message/${m.id}`, from: { user: { displayName: m.from } }, body: { contentType: "html", content: m.html },
        ...(m.replies && !replyTo ? { replies: m.replies.map((r) => chatMsg(r, m.id)) } : {}),
      });
      if (path === "/me/joinedTeams") return json(res, 200, { value: fake.teams.map((t) => ({ id: t.id, displayName: t.displayName })) });
      const tc = /^\/teams\/([^/]+)\/channels$/.exec(path);
      if (tc) {
        const t = fake.teams.find((x) => x.id === decodeURIComponent(tc[1]!));
        return t ? json(res, 200, { value: t.channels.map((c) => ({ id: c.id, displayName: c.displayName, membershipType: c.membershipType ?? "standard" })) }) : json(res, 404, { error: { code: "NotFound", message: "no team" } });
      }
      const cm = /^\/teams\/([^/]+)\/channels\/([^/]+)\/messages$/.exec(path);
      if (cm) {
        const c = fake.teams.find((x) => x.id === decodeURIComponent(cm[1]!))?.channels.find((x) => x.id === decodeURIComponent(cm[2]!));
        if (!c) return json(res, 404, { error: { code: "NotFound", message: "no channel" } });
        return json(res, 200, { value: [...c.messages].reverse().map((m) => chatMsg(m)) });
      }
      if (path === "/me/chats") return json(res, 200, { value: fake.chats.map((c) => ({ id: c.id, topic: c.topic ?? null, chatType: c.chatType, members: c.members.map((n) => ({ displayName: n, email: n === fake.account.name ? fake.account.upn : `${n.toLowerCase()}@contoso.com` })) })) });
      const ch = /^\/chats\/([^/]+)\/messages$/.exec(path);
      if (ch) {
        const c = fake.chats.find((x) => x.id === decodeURIComponent(ch[1]!));
        if (!c) return json(res, 404, { error: { code: "NotFound", message: "no chat" } });
        const since = /lastModifiedDateTime gt (\S+)/.exec(u.searchParams.get("$filter") ?? "")?.[1];
        return json(res, 200, { value: [...c.messages].reverse().filter((m) => !since || m.createdDateTime > since).map((m) => chatMsg(m)) });
      }
      if (path === "/me/todo/lists") return json(res, 200, { value: fake.todoLists.map((l) => ({ id: l.id, displayName: l.displayName })) });
      const tl = /^\/me\/todo\/lists\/([^/]+)\/tasks$/.exec(path);
      if (tl) {
        const l = fake.todoLists.find((x) => x.id === decodeURIComponent(tl[1]!));
        if (!l) return json(res, 404, { error: { code: "NotFound", message: "no list" } });
        const open = /status ne 'completed'/.test(u.searchParams.get("$filter") ?? "");
        return json(res, 200, { value: l.tasks.filter((t) => !open || t.status !== "completed") });
      }
      if (path === "/me/planner/plans") return json(res, 200, { value: fake.plans.map((p) => ({ id: p.id, title: p.title })) });
      const pt = /^\/planner\/plans\/([^/]+)\/tasks$/.exec(path);
      if (pt) {
        const p = fake.plans.find((x) => x.id === decodeURIComponent(pt[1]!));
        if (!p) return json(res, 404, { error: { code: "NotFound", message: "no plan" } });
        return json(res, 200, { value: p.tasks });
      }
      if (path === "/me/calendarView") {
        return json(res, 200, { value: fake.events.map((e) => ({ id: e.id, subject: e.subject, start: { dateTime: e.start, timeZone: "UTC" }, end: { dateTime: e.start, timeZone: "UTC" }, location: { displayName: e.location ?? "" }, isCancelled: !!e.isCancelled, webLink: `https://outlook.office365.com/owa/?itemid=${e.id}`, organizer: { emailAddress: { name: "PM", address: "pm@contoso.com" } } })) });
      }
      return json(res, 404, { error: { code: "NotFound", message: path } });
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  fake.url = `http://127.0.0.1:${port}`;
  fake.authority = fake.url;
  fake.graph = `${fake.url}/v1.0`;
  fake.close = () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())));
  return fake;
}
