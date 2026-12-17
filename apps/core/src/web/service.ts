/**
 * The web connector's service (roadmap/f-web-chats.md F.4.1, F.5.2, F.6; task W07): the one object
 * the Core and the RPCs talk to.
 *
 * - Holds `web-connector.json` (the switch, the port's address, the ticked tool sets, the
 *   project, the mode, the daily limit). Off by default. A file that does not load leaves the
 *   connector off and says why. "Accept new connections" is never saved: it is off after a restart.
 * - Owns the OAuth server and the listener. `sync()` opens the listener when the switch is on and
 *   the IT policy allows the connector, and closes it otherwise (tokens are kept; they work again
 *   when the connector is on again). A policy that turns the connector off also denies the
 *   sign-ins that wait.
 * - Runs the Tailscale Funnel command and the self-test only from a user action (`funnel`, `test`).
 * - `tick()` (every few seconds, from `start()`): turns "accept new connections" off after 15
 *   minutes, expires unused connections (30 days) and old sign-ins, and tells the UI when the
 *   set of waiting sign-ins changed.
 * - The optional OpenAI address filter (W15, off by default): `setIpFilter` and `refreshIpFilter`;
 *   the list is fetched only while the filter is on (or on Refresh) and kept in `web-ip-ranges.json`.
 *
 * - Writes (W10, mode Ask): the mode is capped by the user's default mode and the IT policy
 *   (`capMode`). Revoking a connection, Revoke all, the main switch and the IT policy end its
 *   writes that wait: their approval cards are denied.
 *
 * The IT policy gate for the RPCs lives in api/webConnectorRpc.ts; this class is the mechanism.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  WEB_CONNECTOR_PORT,
  WebConnectorSettingsSchema,
  type ChangeSet,
  type RpcError,
  type ToolInfo,
  type ToolServerInfo,
  type WebAuditEntry,
  type WebClient,
  type WebClientPreset,
  type WebConnectorSettings,
  type WebConnectorState,
  type WebConnectorStatus,
  type WebGrant,
  type WebMode,
  type WebPendingRequest,
  type WebSelfTest,
  type WebToolSet,
  TEAMS_OUTGOING_PATH,
} from "@t3lab/protocol";
import type { DirectCallInput } from "../orchestrator/runner.js";
import { execTool, findTailscale, parseTailscaleStatus, type Exec } from "../remote/settings.js";
import type { SecretMasker } from "../security/masker.js";
import { checkPublicUrl, connectorUrl, funnelStartArgs, funnelStatusArgs, funnelStopArgs, parseFunnelStatus, selfTest, showCommand, type SelfTestFetch } from "./address.js";
import { WebGrantStore } from "./grants.js";
import { WebConnectorListener, type WebListenerDeps } from "./listener.js";
import { webEffectiveMode, webToolList } from "./mcp.js";
import { WebOAuthError, WebOAuthServer } from "./oauth.js";
import { httpsRangesFetch, WebIpRanges, type RangesFetch } from "./ranges.js";
import type { WebWriteTracker } from "./writes.js";

/** The copy of OpenAI's address list, next to `web-connector.json` (W15). */
export const WEB_IP_RANGES_FILE = "web-ip-ranges.json";

/** "Accept new connections" turns itself off this long after it was turned on (F.5.2). */
export const WEB_ACCEPT_NEW_MS = 15 * 60_000;
/** How often `tick()` runs under `start()`. */
export const WEB_TICK_MS = 5_000;
/** `oauth.expire` runs at most this often. */
const EXPIRE_EVERY_MS = 60_000;

/** An error the RPC layer turns into an `RpcError` with the same code. */
export class WebConnectorError extends Error {
  constructor(
    readonly code: RpcError["code"],
    message: string,
  ) {
    super(message);
  }
}

export interface WebConnectorServiceDeps {
  /** `web-connector.json` in the data folder; null keeps the settings in memory (tests, in-memory Core). */
  file: string | null;
  /** The Core's SQLite grant store (clients, grants, tokens, audit). */
  store: WebGrantStore;
  /** The tool host: what exists, and whether Revit and AutoCAD are open. */
  tools: { list(): ToolInfo[]; serverInfo(): ToolServerInfo[] };
  /** `Runner.callTool`. */
  callTool: (input: DirectCallInput) => Promise<{ text: string; isError: boolean; durationMs: number; conversationId: string; waiting?: boolean }>;
  /**
   * The mode the user's default mode and the IT policy's maxMode allow for a web mode (`webMode`).
   * Left out: always Read-only.
   */
  capMode?: (mode: WebMode) => WebMode;
  /** Change sets are on: web writes can be staged (Runner with change sets). Left out: no writes. */
  canStage?: () => boolean;
  /** The Runner's web writes: `harness_status` reads them; revoke and the policy end them. */
  writes?: WebWriteTracker;
  /** The open change sets of one connection's "Web · <name>" chat. */
  openChangeSets?: (projectId: string, connectionName: string) => ChangeSet[];
  /** The IT policy allows the connector (`webConnector` is not "off"). Read at every use. */
  allowed: () => boolean;
  /** Questions from a Teams channel on the same listener (`/teams/outgoing`, notify/inbound.ts). */
  teams?: WebListenerDeps["teams"];
  masker?: SecretMasker;
  /** Name of a project, for `harness_status`; also tells `setTools` whether a project exists. */
  project?: (id: string) => { name: string } | undefined;
  version: string;
  /** Tests: a fake `tailscale` runner, environment and platform (as for the phone routes). */
  exec?: Exec;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Tests: the self-test's `fetch`. */
  fetch?: SelfTestFetch;
  /** Tests: the fetch of OpenAI's address list (W15). */
  rangesFetch?: RangesFetch;
  /** Tests: the listener's port (0 picks a free one). */
  port?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 500);

export class WebConnectorService {
  readonly store: WebGrantStore;
  readonly oauth: WebOAuthServer;
  readonly listener: WebConnectorListener;
  /** The optional OpenAI address filter's list (W15). Fetched only while the filter is on. */
  readonly ranges: WebIpRanges;
  /** Set when the file did not load (the connector stays off). */
  loadError: string | undefined;

  private data: WebConnectorSettings = WebConnectorSettingsSchema.parse({});
  private acceptNewUntil: number | undefined;
  private selfTestResult: WebSelfTest | undefined;
  private nonce: string | undefined;
  private funnelRunning: boolean | undefined;
  private error: string | undefined;
  private timer: NodeJS.Timeout | undefined;
  private lastExpire = 0;
  private lastPending = "";
  private readonly changeListeners = new Set<(pending: WebPendingRequest[]) => void>();

  constructor(private readonly d: WebConnectorServiceDeps) {
    this.store = d.store;
    this.load();
    const log = d.log ?? ((x: string) => console.error(`[core] ${x}`));
    this.ranges = new WebIpRanges({
      cacheFile: d.file ? join(dirname(d.file), WEB_IP_RANGES_FILE) : null,
      fetch: d.rangesFetch ?? httpsRangesFetch(),
      now: () => this.now(),
      log,
    });
    this.oauth = new WebOAuthServer({
      store: d.store,
      publicUrl: () => this.data.publicUrl,
      acceptNew: () => this.acceptNewOn(),
      ...(d.masker ? { learnSecret: (v: string) => d.masker!.add(v) } : {}),
    });
    this.listener = new WebConnectorListener(
      {
        oauth: this.oauth,
        store: d.store,
        publicUrl: () => this.data.publicUrl,
        active: () => this.active(),
        selfTestNonce: () => this.nonce,
        ...(d.teams ? { teams: d.teams } : {}),
        ipFilter: (address) => (this.data.ipFilter.enabled ? this.ranges.check(address) : undefined),
        ...(d.masker ? { masker: d.masker } : {}),
        log,
        now: () => this.now(),
        mcp: {
          tools: d.tools,
          callTool: d.callTool,
          settings: () => this.data,
          store: d.store,
          ...(d.masker ? { masker: d.masker } : {}),
          ...(d.project ? { projectName: (id: string) => d.project!(id)?.name } : {}),
          ...(d.capMode ? { capMode: d.capMode } : {}),
          ...(d.canStage ? { canStage: d.canStage } : {}),
          ...(d.writes ? { writes: d.writes } : {}),
          ...(d.openChangeSets ? { openChangeSets: d.openChangeSets } : {}),
          version: d.version,
          now: () => this.now(),
        },
      },
      d.port ?? WEB_CONNECTOR_PORT,
    );
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  // ---------- Settings file ----------

  private load(): void {
    const file = this.d.file;
    if (!file || !existsSync(file)) return;
    try {
      const r = WebConnectorSettingsSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (r.success) this.data = { ...r.data, acceptNew: false };
      else this.loadError = `web-connector.json was not loaded (the web connector stays off): ${r.error.issues[0]?.message ?? "invalid"}`;
    } catch (err) {
      this.loadError = `web-connector.json was not loaded (the web connector stays off): ${errText(err)}`;
    }
  }

  private save(): void {
    const file = this.d.file;
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    // "Accept new connections" is never saved: after a restart it is off.
    writeFileSync(tmp, JSON.stringify({ ...this.data, acceptNew: false }, null, 1));
    renameSync(tmp, file);
  }

  /** The settings as they are now (a copy; `acceptNew` is what is in force). */
  settings(): WebConnectorSettings {
    return { ...structuredClone(this.data), acceptNew: this.acceptNewOn() };
  }

  // ---------- State ----------

  /** The IT policy allows the connector (the RPCs refuse everything but `status` when not). */
  allowed(): boolean {
    return this.d.allowed();
  }

  /** The switch is on and the IT policy allows the connector. */
  active(): boolean {
    return this.data.enabled && this.d.allowed();
  }

  private acceptNewOn(): boolean {
    return this.active() && this.acceptNewUntil !== undefined && this.acceptNewUntil > this.now();
  }

  private state(): WebConnectorState {
    if (!this.d.allowed()) return "policy-off";
    if (!this.data.enabled) return "off";
    if (!this.data.publicUrl) return "needs-address";
    if (this.selfTestResult && this.selfTestResult.result !== "ready") return "unreachable";
    return "ready";
  }

  status(): WebConnectorStatus {
    const now = this.now();
    const allowed = this.d.allowed();
    const { tools, omitted } = webToolList(this.modeDeps());
    const tailscale = findTailscale(this.d.env, this.d.platform);
    const ipFilter = this.ranges.status(this.data.ipFilter.enabled, this.active(), now);
    if (ipFilter.error && this.d.masker) ipFilter.error = this.d.masker.mask(ipFilter.error);
    // A filter that refuses every call is the panel's main message too, not only a detail.
    const error = this.error ?? this.loadError ?? (ipFilter.state === "refusing-all" ? ipFilter.error : undefined);
    return {
      settings: this.settings(),
      allowed,
      state: this.state(),
      listening: this.listener.listening,
      ...(this.data.publicUrl ? { connectorUrl: this.safeConnectorUrl(this.data.publicUrl) } : {}),
      ...(this.acceptNewOn() ? { acceptNewUntil: new Date(this.acceptNewUntil!).toISOString() } : {}),
      ...(this.selfTestResult ? { selfTest: this.selfTestResult } : {}),
      funnel: { available: !!tailscale, command: showCommand(funnelStartArgs(this.listener.listeningPort ?? this.d.port ?? WEB_CONNECTOR_PORT)), ...(this.funnelRunning !== undefined ? { running: this.funnelRunning } : {}) },
      grants: allowed ? this.oauth.grants(now) : [],
      clients: allowed ? this.clients() : [],
      pending: allowed && this.active() ? this.oauth.pendingRequests(now) : [],
      modeCap: this.modeCap(),
      tools: tools.map((t) => ({ id: t.id, ...(t.title ? { title: t.title } : {}), risk: t.risk })),
      omitted,
      ipFilter,
      ...(error ? { error: this.d.masker ? this.d.masker.mask(error) : error } : {}),
    };
  }

  private modeDeps() {
    return { tools: this.d.tools, settings: () => this.data, ...(this.d.capMode ? { capMode: this.d.capMode } : {}), ...(this.d.canStage ? { canStage: this.d.canStage } : {}) };
  }

  /** "read-only" when Ask cannot be chosen: the user's default mode or the IT policy caps it, or writes cannot be staged. */
  modeCap(): WebMode {
    return webEffectiveMode({ ...this.modeDeps(), settings: () => ({ ...this.data, mode: "ask" }) });
  }

  /** Ends the writes that wait for connections that are revoked now (revoke, a deleted client, expiry). */
  private endRevokedWrites(): void {
    const w = this.d.writes;
    if (!w) return;
    const open = w.openGrants();
    if (!open.length) return;
    const live = new Set(this.oauth.grants(this.now()).filter((g) => !g.revokedAt).map((g) => g.id));
    for (const id of open) if (!live.has(id)) w.cancel(id);
  }

  /** Where a Teams outgoing webhook sends its POST (TM06): the public address + `/teams/outgoing`, and whether the listener is open. */
  teamsCallback(): { callbackUrl?: string; listening: boolean } {
    const c = this.data.publicUrl ? checkPublicUrl(this.data.publicUrl) : undefined;
    return { listening: this.listener.listening, ...(c?.ok ? { callbackUrl: `${c.publicUrl}${TEAMS_OUTGOING_PATH}` } : {}) };
  }

  private safeConnectorUrl(publicUrl: string): string {
    const c = checkPublicUrl(publicUrl);
    return c.ok ? connectorUrl(c.publicUrl) : publicUrl;
  }

  // ---------- Listener ----------

  /**
   * Opens the listener when the switch is on and the policy allows it; closes it otherwise. A
   * policy that turns the connector off also denies the sign-ins that wait and turns "accept new
   * connections" off. A port in use is kept as `error` (the panel shows it); it does not throw.
   */
  async sync(): Promise<void> {
    if (this.active()) {
      try {
        await this.listener.open();
        this.error = undefined;
      } catch (err) {
        this.error = errText(err);
        await this.listener.close();
      }
    } else {
      await this.listener.close();
      this.error = undefined;
      this.acceptNewUntil = undefined;
      this.oauth.denyAllPending(this.now());
      // Writes that wait for approval are denied: nothing a website asked for stays open while it is off.
      this.d.writes?.cancelAll();
      this.notifyPending();
    }
  }

  /** Starts the timer of `tick()`. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), WEB_TICK_MS);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.listener.close();
  }

  /** Housekeeping: the 15-minute "accept new" timer, expiry, and the UI event for waiting sign-ins. */
  tick(): void {
    const now = this.now();
    // The 15 minutes are over: like turning it off by hand, the sign-ins that wait are denied.
    if (this.acceptNewUntil !== undefined && this.acceptNewUntil <= now) {
      this.acceptNewUntil = undefined;
      this.oauth.denyAllPending(now);
    }
    if (now - this.lastExpire >= EXPIRE_EVERY_MS) {
      this.lastExpire = now;
      this.oauth.expire(now);
      this.endRevokedWrites();
    }
    // The address filter's list: fetched again after 24 hours, only while the filter and the connector are on.
    if (this.data.ipFilter.enabled && this.active() && this.ranges.due(now)) void this.ranges.refresh();
    this.notifyPending();
  }

  /** Calls `fn` when the set of sign-ins waiting for Allow changes (the UI event). Returns an unsubscribe. */
  onPendingChange(fn: (pending: WebPendingRequest[]) => void): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  private notifyPending(): void {
    const pending = this.active() ? this.oauth.pendingRequests(this.now()) : [];
    const key = pending.map((p) => p.id).join(",");
    if (key === this.lastPending) return;
    this.lastPending = key;
    for (const fn of this.changeListeners) fn(pending);
  }

  // ---------- Actions (each is a user action at the PC) ----------

  async setEnabled(enabled: boolean, noticeAccepted: boolean): Promise<WebConnectorStatus> {
    if (enabled) {
      if (!this.d.allowed()) throw new WebConnectorError("forbidden", "The web connector is turned off by your organization.");
      if (!noticeAccepted) throw new WebConnectorError("bad_request", "Read and tick the notice before turning the web connector on.");
    }
    this.data.enabled = enabled;
    this.save();
    await this.sync();
    return this.status();
  }

  async setAddress(route: "funnel" | "custom", publicUrl: string | undefined): Promise<WebConnectorStatus> {
    let url: string | undefined;
    if (publicUrl !== undefined && publicUrl !== "") {
      const c = checkPublicUrl(publicUrl);
      if (!c.ok) throw new WebConnectorError("bad_request", c.error);
      url = c.publicUrl;
    } else if (route === "custom") {
      throw new WebConnectorError("bad_request", "Type the https:// address that forwards to this PC.");
    } else {
      // Funnel without an address: this PC's tailnet name (a read-only `tailscale status`).
      url = await this.tailnetUrl();
    }
    this.data.route = route;
    if (url) this.data.publicUrl = url;
    else delete this.data.publicUrl;
    this.selfTestResult = undefined;
    this.save();
    return this.status();
  }

  private async tailnetUrl(): Promise<string | undefined> {
    const bin = findTailscale(this.d.env, this.d.platform);
    if (!bin) return undefined;
    try {
      const st = parseTailscaleStatus((await (this.d.exec ?? execTool)(bin, ["status", "--json"])).stdout);
      if (!st.host) return undefined;
      const c = checkPublicUrl(`https://${st.host}`);
      return c.ok ? c.publicUrl : undefined;
    } catch {
      return undefined;
    }
  }

  /** Runs the Funnel start or stop command. Only from this user action; never at start. */
  async funnel(action: "start" | "stop"): Promise<WebConnectorStatus> {
    this.error = undefined;
    const bin = findTailscale(this.d.env, this.d.platform);
    if (!bin) {
      this.error = "Tailscale is not installed on this PC.";
      return this.status();
    }
    const exec = this.d.exec ?? execTool;
    const port = this.listener.listeningPort ?? this.d.port ?? WEB_CONNECTOR_PORT;
    try {
      if (action === "stop") {
        await exec(bin, funnelStopArgs());
        this.funnelRunning = false;
      } else {
        const st = parseTailscaleStatus((await exec(bin, ["status", "--json"])).stdout);
        if (st.state && st.state !== "Running") throw new Error(`Tailscale is ${st.state}. Sign in to Tailscale on this PC first.`);
        await exec(bin, funnelStartArgs(port));
        const f = parseFunnelStatus((await exec(bin, funnelStatusArgs())).stdout, port);
        this.funnelRunning = f.running;
        const c = f.publicUrl ? checkPublicUrl(f.publicUrl) : undefined;
        if (c?.ok) {
          this.data.route = "funnel";
          this.data.publicUrl = c.publicUrl;
          this.selfTestResult = undefined;
          this.save();
        } else if (!f.running) {
          this.error = "Tailscale ran the command, but no Funnel is on. Turn on Funnel for this PC in your tailnet's settings.";
        }
      }
    } catch (err) {
      this.error = errText(err);
    }
    return this.status();
  }

  /** The self-test of the public address, through the internet. */
  async test(): Promise<WebSelfTest> {
    const url = this.data.publicUrl;
    if (!url) throw new WebConnectorError("bad_request", "Set the public address first.");
    const nonce = randomBytes(16).toString("hex");
    this.nonce = nonce;
    try {
      const fetchFn: SelfTestFetch = this.d.fetch ?? ((u, init) => fetch(u, init));
      this.selfTestResult = await selfTest(url, fetchFn, nonce);
    } finally {
      this.nonce = undefined;
    }
    return this.selfTestResult;
  }

  /** "Accept new connections": on for 15 minutes, or off now. Needs the connector to be on. */
  acceptNew(on: boolean): WebConnectorStatus {
    if (on) {
      if (!this.active()) throw new WebConnectorError("bad_request", "Turn the web connector on first.");
      this.acceptNewUntil = this.now() + WEB_ACCEPT_NEW_MS;
    } else {
      // Setup is over: a sign-in still waiting (perhaps a fake one) can no longer be allowed.
      this.acceptNewUntil = undefined;
      this.oauth.denyAllPending(this.now());
      this.notifyPending();
    }
    return this.status();
  }

  pending(): WebPendingRequest[] {
    return this.active() ? this.oauth.pendingRequests(this.now()) : [];
  }

  private oauthError(err: unknown): never {
    if (err instanceof WebOAuthError) throw new WebConnectorError(err.status === 404 ? "not_found" : "bad_request", err.message);
    throw err;
  }

  allow(requestId: string, name: string, mode: WebMode): { grant: WebGrant } {
    if (!this.active()) throw new WebConnectorError("bad_request", "The web connector is off.");
    // Allow only while new connections are accepted (the timer may have run out since the last tick).
    if (!this.acceptNewOn()) throw new WebConnectorError("bad_request", 'New connections are off. Turn on "Accept new connections" and start the connection again on the website.');
    try {
      // Ask only when the user's default mode and the IT policy allow it.
      const capped: WebMode = mode === "ask" && this.modeCap() === "ask" ? "ask" : "read-only";
      const grant = this.oauth.allow(requestId, { name, mode: capped }, this.now(), { address: "this PC" });
      this.notifyPending();
      return { grant };
    } catch (err) {
      return this.oauthError(err);
    }
  }

  deny(requestId: string): { ok: boolean } {
    const ok = this.oauth.deny(requestId, this.now(), { address: "this PC" });
    this.notifyPending();
    return { ok };
  }

  setTools(input: { projectId?: string | undefined; toolSets: WebToolSet[]; mode?: WebMode | undefined; dailyChars?: number | undefined }): WebConnectorStatus {
    if (input.projectId !== undefined && input.projectId !== "" && this.d.project && !this.d.project(input.projectId)) {
      throw new WebConnectorError("not_found", `No project ${input.projectId}`);
    }
    if (input.projectId === "") delete this.data.projectId;
    else if (input.projectId !== undefined) this.data.projectId = input.projectId;
    this.data.toolSets = [...new Set(input.toolSets)];
    if (input.mode) this.data.mode = input.mode;
    if (input.dailyChars !== undefined) this.data.limits = { ...this.data.limits, dailyChars: input.dailyChars };
    this.save();
    return this.status();
  }

  /**
   * The OpenAI address filter on or off (W15). Turning it on fetches the list when there is no
   * fresh copy; a failed fetch does not throw: the status says why, and while there is no usable
   * copy every call through the public address is refused.
   */
  async setIpFilter(enabled: boolean): Promise<WebConnectorStatus> {
    this.data.ipFilter = { ...this.data.ipFilter, enabled };
    this.save();
    if (enabled && this.ranges.due(this.now())) await this.ranges.refresh();
    return this.status();
  }

  /** Fetches OpenAI's address list now (Refresh). Allowed with the filter off, to see the list before turning it on. */
  async refreshIpFilter(): Promise<WebConnectorStatus> {
    await this.ranges.refresh();
    return this.status();
  }

  /**
   * Changes one connection's mode (the row's control), still capped by the connector's mode, the
   * user's default mode and the IT policy's maxMode. Ask is refused when it is capped; lowering to
   * Read-only denies the connection's writes that wait for an answer.
   */
  setGrantMode(grantId: string, mode: WebMode): { grant: WebGrant } {
    if (mode === "ask") {
      if (this.data.mode !== "ask") throw new WebConnectorError("bad_request", "The connector is in Read-only mode, so no connection can be set to Ask. Choose Ask for the connector first.");
      if (this.modeCap() !== "ask") throw new WebConnectorError("bad_request", "Ask is not allowed now: your default mode or your organization's policy keeps the web connector read-only.");
    }
    const grant = this.oauth.setGrantMode(grantId, mode, this.now(), { address: "this PC" });
    if (!grant) throw new WebConnectorError("not_found", "No such connection, or it was already revoked.");
    if (mode === "read-only") this.d.writes?.cancelWaiting(grantId);
    return { grant };
  }

  revoke(grantId: string): { ok: boolean } {
    const ok = this.oauth.revokeGrant(grantId, this.now(), "revoked on the PC", { address: "this PC" });
    // Its writes that wait for approval are denied at once (F.5.3).
    this.d.writes?.cancel(grantId);
    return { ok };
  }

  revokeAll(): { revoked: number } {
    const revoked = this.oauth.revokeAll(this.now(), "revoked on the PC");
    this.oauth.denyAllPending(this.now());
    this.d.writes?.cancelAll();
    this.notifyPending();
    return { revoked };
  }

  audit(limit: number): WebAuditEntry[] {
    return this.store.auditRows(limit);
  }

  // ---------- Clients made at the PC (Gemini custom apps, W13) ----------

  /** The clients made at the PC (never a secret). */
  clients(): WebClient[] {
    return this.oauth.clients().filter((c) => c.kind === "manual");
  }

  /** Makes a client with a secret shown once (only its hash is kept). */
  createClient(input: { name?: string | undefined; preset?: WebClientPreset | undefined; redirectUris: string[] }): { client: WebClient; clientSecret: string } {
    try {
      return this.oauth.createClient(
        { redirectUris: input.redirectUris, ...(input.name ? { name: input.name } : {}), ...(input.preset ? { preset: input.preset } : {}) },
        this.now(),
      );
    } catch (err) {
      if (err instanceof WebOAuthError && err.status === 429) throw new WebConnectorError("bad_request", err.message);
      return this.oauthError(err);
    }
  }

  /** Deletes a client made at the PC; its connections are revoked first. A DCR client is refused. */
  deleteClient(clientId: string): { ok: boolean } {
    const c = this.oauth.clients().find((x) => x.id === clientId);
    if (!c) throw new WebConnectorError("not_found", "No such client.");
    if (c.kind !== "manual") throw new WebConnectorError("bad_request", "Only clients made on this PC can be deleted here.");
    const ok = this.oauth.deleteClient(clientId, this.now());
    this.endRevokedWrites();
    this.notifyPending();
    return { ok };
  }
}
