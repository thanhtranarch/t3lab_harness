import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A fake Autodesk Platform Services on 127.0.0.1 for tests and the browser check: the OAuth v2
 * authorize / token / revoke endpoints with PKCE, Data Management (hubs, projects, top folders,
 * folder contents, versions, search), OSS signeds3download with a fake storage host, and a stub
 * of the Viewer script. Shapes follow Autodesk's documented JSON:API responses.
 */
export interface FakeAps {
  url: string;
  clientId: string;
  /** Every request: method, path and whether it carried a bearer token. */
  log: { method: string; path: string; auth: boolean; body?: Record<string, string> }[];
  revoked: { token: string; hint: string }[];
  /** Access tokens issued, newest last. */
  accessTokens: string[];
  /** Makes the next DM request answer 401 once (token rejected). */
  rejectNextAccess(): void;
  /** Lets the authorize step answer with ?error=access_denied. */
  deny: boolean;
  /** Lifetime of issued access tokens. */
  expiresIn: number;
  fileBytes: Buffer;
  close(): Promise<void>;
}

export const FAKE_HUB = "b.11111111-2222-3333-4444-555555555555";
export const FAKE_PROJECT = "b.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
export const FAKE_TOP = "urn:adsk.wipprod:fs.folder:co.TopProjectFiles";
export const FAKE_SUB = "urn:adsk.wipprod:fs.folder:co.Coordination";
export const FAKE_ITEM = "urn:adsk.wipprod:dm.lineage:Hospital-ARC";
export const FAKE_VERSION = "urn:adsk.wipprod:fs.file:vf.Hospital-ARC?version=3";
export const FAKE_PDF_ITEM = "urn:adsk.wipprod:dm.lineage:A-101-pdf";
export const FAKE_PDF_VERSION = "urn:adsk.wipprod:fs.file:vf.A-101-pdf?version=1";

const b64 = (s: string) => Buffer.from(s).toString("base64url");

export async function startFakeAps(opts: { clientId?: string; fileBytes?: Buffer; port?: number } = {}): Promise<FakeAps> {
  const clientId = opts.clientId ?? "FakeClientId0123456789";
  const codes = new Map<string, { challenge: string; redirect: string; clientId: string }>();
  const refreshTokens = new Set<string>();
  const access = new Set<string>();
  let rejectOnce = false;
  const fake: FakeAps = {
    url: "",
    clientId,
    log: [],
    revoked: [],
    accessTokens: [],
    rejectNextAccess: () => void (rejectOnce = true),
    deny: false,
    expiresIn: 3599,
    fileBytes: opts.fileBytes ?? Buffer.from("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n"),
    close: async () => {},
  };

  const json = (res: ServerResponse, status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/vnd.api+json" }).end(JSON.stringify(body));
  const form = (req: IncomingMessage) =>
    new Promise<Record<string, string>>((resolve) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")))));
    });
  const issue = (res: ServerResponse) => {
    const a = `fake-access-${randomBytes(6).toString("hex")}`;
    const r = `fake-refresh-${randomBytes(6).toString("hex")}`;
    access.add(a);
    refreshTokens.add(r);
    fake.accessTokens.push(a);
    json(res, 200, { access_token: a, token_type: "Bearer", expires_in: fake.expiresIn, refresh_token: r });
  };
  const version = (id: string, name: string, n: number, size: number, fileType: string, derivative: boolean, item: string) => ({
    type: "versions",
    id,
    attributes: { name, displayName: name, versionNumber: n, fileType, storageSize: size, lastModifiedTime: "2026-11-20T08:15:00.0000000Z", lastModifiedUserName: "Lan Nguyen", extension: { type: "versions:autodesk.bim360:File" } },
    relationships: {
      item: { data: { type: "items", id: item } },
      storage: { data: { type: "objects", id: `urn:adsk.objects:os.object:wip.dm.prod/${encodeURIComponent(name)}` } },
      ...(derivative ? { derivatives: { data: { type: "derivatives", id: b64(id) } } } : {}),
    },
  });
  const versions = () => [
    version(FAKE_VERSION, "Hospital-ARC.ifc", 3, fake.fileBytes.length, "ifc", true, FAKE_ITEM),
    version("urn:adsk.wipprod:fs.file:vf.Hospital-ARC?version=2", "Hospital-ARC.ifc", 2, 1200, "ifc", true, FAKE_ITEM),
  ];
  const pdf = version(FAKE_PDF_VERSION, "A-101 Floor plan.pdf", 1, 48211, "pdf", true, FAKE_PDF_ITEM);

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = decodeURIComponent(url.pathname);
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
    const entry: FakeAps["log"][number] = { method: req.method ?? "GET", path, auth: !!bearer };
    fake.log.push(entry);
    res.setHeader("access-control-allow-origin", "*");

    if (path === "/authentication/v2/authorize") {
      const q = url.searchParams;
      if (q.get("client_id") !== clientId) return json(res, 400, { error: "invalid_client" });
      if (q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) return json(res, 400, { error: "invalid_request" });
      const redirect = q.get("redirect_uri")!;
      const state = q.get("state") ?? "";
      if (fake.deny) return void res.writeHead(302, { location: `${redirect}?error=access_denied&error_description=${encodeURIComponent("The user said no")}&state=${encodeURIComponent(state)}` }).end();
      const code = `code-${randomBytes(8).toString("hex")}`;
      codes.set(code, { challenge: q.get("code_challenge")!, redirect, clientId });
      return void res.writeHead(302, { location: `${redirect}?code=${code}&state=${encodeURIComponent(state)}` }).end();
    }
    if (path === "/authentication/v2/token" && req.method === "POST") {
      const b = await form(req);
      entry.body = b;
      if (req.headers["content-type"] !== "application/x-www-form-urlencoded") return json(res, 400, { error: "invalid_request" });
      if (b.client_id !== clientId) return json(res, 401, { error: "invalid_client" });
      if (b.grant_type === "authorization_code") {
        const c = codes.get(b.code ?? "");
        codes.delete(b.code ?? "");
        if (!c || c.redirect !== b.redirect_uri) return json(res, 400, { error: "invalid_grant", error_description: "Bad code" });
        const challenge = createHash("sha256").update(b.code_verifier ?? "").digest("base64url");
        if (challenge !== c.challenge) return json(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
        return issue(res);
      }
      if (b.grant_type === "refresh_token") {
        if (!refreshTokens.has(b.refresh_token ?? "")) return json(res, 400, { error: "invalid_grant", error_description: "The refresh token is invalid or expired" });
        refreshTokens.delete(b.refresh_token!); // rotation: the old one stops working
        return issue(res);
      }
      return json(res, 400, { error: "unsupported_grant_type" });
    }
    if (path === "/authentication/v2/revoke" && req.method === "POST") {
      const b = await form(req);
      entry.body = b;
      if (b.client_id !== clientId || !b.token_type_hint) return json(res, 400, { error: "invalid_request" });
      fake.revoked.push({ token: b.token!, hint: b.token_type_hint });
      refreshTokens.delete(b.token!);
      access.delete(b.token!);
      return void res.writeHead(200).end();
    }
    // Fake storage host: the signed URL needs no token (and must not get one).
    if (path.startsWith("/s3/")) {
      if (bearer) return json(res, 400, { error: "Authorization header not allowed on a signed URL" });
      return void res.writeHead(200, { "content-type": "application/octet-stream", "content-length": fake.fileBytes.length }).end(fake.fileBytes);
    }
    // Viewer stub for the browser check: draws the model name, no WebGL.
    if (path.startsWith("/modelderivative/v2/viewers/")) {
      if (path.endsWith(".css")) return void res.writeHead(200, { "content-type": "text/css" }).end(".adsk-viewing-viewer{background:#1F1F23}");
      return void res.writeHead(200, { "content-type": "text/javascript" }).end(VIEWER_STUB);
    }

    if (!bearer || !access.has(bearer) || rejectOnce) {
      rejectOnce = false;
      return json(res, 401, { developerMessage: "The token is not valid" });
    }
    if (path === "/project/v1/hubs") {
      if (url.searchParams.get("page") === "2") return json(res, 200, { data: [{ type: "hubs", id: "b.personal", attributes: { name: "Personal hub", extension: { type: "hubs:autodesk.a360:PersonalHub" } } }] });
      return json(res, 200, { data: [{ type: "hubs", id: FAKE_HUB, attributes: { name: "T3 Lab Engineering", extension: { type: "hubs:autodesk.bim360:Account" } } }], links: { next: { href: `${fake.url}/project/v1/hubs?page=2` } } });
    }
    if (path === `/project/v1/hubs/${FAKE_HUB}/projects`) return json(res, 200, { data: [{ type: "projects", id: FAKE_PROJECT, attributes: { name: "Hospital Da Nang", extension: { type: "projects:autodesk.bim360:Project" } } }] });
    if (path === `/project/v1/hubs/${FAKE_HUB}/projects/${FAKE_PROJECT}/topFolders`) return json(res, 200, { data: [{ type: "folders", id: FAKE_TOP, attributes: { name: "Project Files", displayName: "Project Files" } }] });
    if (path === `/data/v1/projects/${FAKE_PROJECT}/folders/${FAKE_TOP}/contents`)
      return json(res, 200, {
        data: [
          { type: "folders", id: FAKE_SUB, attributes: { displayName: "Coordination" } },
          { type: "items", id: FAKE_ITEM, attributes: { displayName: "Hospital-ARC.ifc" }, relationships: { tip: { data: { type: "versions", id: FAKE_VERSION } } } },
          { type: "items", id: FAKE_PDF_ITEM, attributes: { displayName: "A-101 Floor plan.pdf" }, relationships: { tip: { data: { type: "versions", id: FAKE_PDF_VERSION } } } },
        ],
        included: [versions()[0], pdf],
      });
    if (path === `/data/v1/projects/${FAKE_PROJECT}/folders/${FAKE_SUB}/contents`) return json(res, 200, { data: [] });
    if (path === `/data/v1/projects/${FAKE_PROJECT}/items/${FAKE_ITEM}/versions`) return json(res, 200, { data: versions() });
    if (path === `/data/v1/projects/${FAKE_PROJECT}/folders/${FAKE_TOP}/search`) {
      const text = (url.searchParams.get("filter[displayName]-contains") ?? "").toLowerCase();
      return json(res, 200, { data: [versions()[0], pdf].filter((v) => v!.attributes.displayName.toLowerCase().includes(text)) });
    }
    if (path === `/data/v1/projects/${FAKE_PROJECT}/versions/${FAKE_VERSION}`) return json(res, 200, { data: versions()[0] });
    if (path === `/data/v1/projects/${FAKE_PROJECT}/versions/${FAKE_PDF_VERSION}`) return json(res, 200, { data: pdf });
    const oss = /^\/oss\/v2\/buckets\/wip\.dm\.prod\/objects\/(.+)\/signeds3download$/.exec(path);
    if (oss) return json(res, 200, { status: "complete", url: `${fake.url}/s3/${encodeURIComponent(oss[1]!)}?X-Amz-Signature=fake`, size: fake.fileBytes.length, sha1: "0" });
    return json(res, 404, { developerMessage: `No route ${path}` });
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, "127.0.0.1", () => r()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () =>
    new Promise((r) => {
      server.closeAllConnections();
      server.close(() => r());
    });
  return fake;
}

/** Stands in for viewer3D.min.js: the same Autodesk.Viewing calls the frame script makes. */
const VIEWER_STUB = `window.Autodesk = { Viewing: {
  SELECTION_CHANGED_EVENT: "selection",
  Initializer: function (o, cb) { o.getAccessToken(function (t) { window.__token = t; cb(); }); },
  GuiViewer3D: function (el) { this.el = el; this.start = function () {}; this.addEventListener = function () {};
    this.loadDocumentNode = function (doc) { el.innerHTML = '<div style="display:grid;place-items:center;height:100%;font:600 20px Barlow Condensed,sans-serif;color:#3FD0E8">Autodesk Viewer (test stub)<br><span style="font:12px JetBrains Mono,monospace;color:#A1A1AA">' + doc.urn + '</span></div>'; return Promise.resolve(); }; },
  Document: { load: function (urn, ok) { ok({ urn: urn, getRoot: function () { return { getDefaultGeometry: function () { return {}; } }; } }); } }
} };`;
