/**
 * SketchUp, Tekla and Archicad as the Harness runs them (roadmap/u-host-adapter.md, HA05): each one
 * starts from its installed t3lab-host.json (loadHostDescriptor; the built-in copy when there is none),
 * through the same HostAdapter as Revit and AutoCAD. This file builds those adapters and tool servers,
 * and answers what Connections → Design apps shows: is its T3Lab bridge on this PC (installed, with the
 * version), is the program running and answering, and Check, which asks again.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { HOST_APP_IDS, type HostAddinInstance, type HostAppCheck, type HostAppId, type HostAppStatus, type HostDescriptor } from "@t3lab/protocol";
import { createHostAdapter, type CreateHostAdapterOptions, type HostAdapter, type HostMcpClientFactory } from "./adapter.js";
import type { HostClientOptions } from "./client.js";
import { loadHostDescriptor, type LoadedHostDescriptor } from "./descriptor.js";
import { HostToolServer, type HostToolServerOptions } from "./tools.js";

/** Whether a host's T3Lab bridge is on this PC: its installed descriptor, or its bridge file. */
export function hostAppInstalled(id: HostAppId, appData: string | undefined): { loaded: LoadedHostDescriptor; folder: string } | undefined {
  const loaded = loadHostDescriptor(id, appData);
  if (!appData) return undefined;
  const folder = join(appData, loaded.descriptor.dataDir);
  return loaded.source === "installed" || existsSync(join(folder, loaded.descriptor.mcp.bridge)) ? { loaded, folder } : undefined;
}

export interface HostAppServerOptions {
  /** Defaults to process.env.APPDATA. */
  appData?: string | undefined;
  /** Options of the wire client of a wire host (tests move the ports and the token file). */
  wire?: Partial<Record<HostAppId, Omit<HostClientOptions, "spec">>>;
  /** Starts an MCP host's bridge (Archicad). */
  mcp?: HostMcpClientFactory;
  /** Tool server options (cache file, poll interval) per host. */
  server?: (id: HostAppId) => HostToolServerOptions;
  /** Reports an installed descriptor that was not used. */
  warn?: (message: string) => void;
}

/**
 * One tool server per host that can be reached: a wire host always (it answers when its program runs),
 * an MCP host (Archicad) only when its bridge is installed, so no bridge process is started for a
 * program the user does not have.
 */
export function hostAppServers(o: HostAppServerOptions = {}): Partial<Record<HostAppId, HostToolServer>> {
  const appData = "appData" in o ? o.appData : process.env.APPDATA;
  const out: Partial<Record<HostAppId, HostToolServer>> = {};
  for (const id of HOST_APP_IDS) {
    const loaded = loadHostDescriptor(id, appData);
    if (loaded.warning) o.warn?.(loaded.warning);
    if (loaded.descriptor.transport === "mcp" && (!o.mcp || !hostAppInstalled(id, appData))) continue;
    const adapterOptions: CreateHostAdapterOptions = { ...(o.wire?.[id] ? { wire: o.wire[id]! } : {}), ...(o.mcp ? { mcp: o.mcp } : {}) };
    out[id] = new HostToolServer(createHostAdapter(loaded.descriptor, adapterOptions), o.server?.(id) ?? {});
  }
  return out;
}

export interface HostAppsOptions {
  appData?: string | undefined;
  platform?: NodeJS.Platform;
  /** The wire hosts' running windows (the tool server's scan). */
  scan: (id: HostAppId) => Promise<HostAddinInstance[]>;
  fetch?: typeof fetch;
  /** Longest wait for one port of the host's own API (ms). */
  probeMs?: number;
}

export class HostApps {
  constructor(private readonly o: HostAppsOptions) {}

  private get appData(): string | undefined {
    return "appData" in this.o ? this.o.appData : process.env.APPDATA;
  }

  async status(opts: { probe?: boolean } = {}): Promise<HostAppStatus[]> {
    return Promise.all(HOST_APP_IDS.map((id) => this.statusOf(id, opts)));
  }

  async statusOf(id: HostAppId, opts: { probe?: boolean } = {}): Promise<HostAppStatus> {
    const win = (this.o.platform ?? process.platform) === "win32";
    const found = hostAppInstalled(id, this.appData);
    const loaded = found?.loaded ?? loadHostDescriptor(id, this.appData);
    const d = loaded.descriptor;
    const probe = opts.probe !== false && win;
    const running = probe ? await this.running(id, d).catch(() => [] as HostAddinInstance[]) : [];
    const notes: string[] = [];
    if (loaded.warning) notes.push(loaded.warning);
    if (running.some((r) => !r.supported)) notes.push(`The running ${d.app} bridge (${running.filter((r) => !r.supported).map((r) => r.version || "unknown").join(", ")}) is not supported by this T3Lab Harness: update it, then restart ${d.app}.`);
    if (running.some((r) => r.authMissing)) notes.push(`${d.app} refuses this app's requests: its auth token file could not be read or is out of date. Restart ${d.app}.`);
    return {
      id,
      app: d.app,
      transport: d.transport,
      installed: found ? { version: loaded.source === "installed" ? d.version : "unknown", folder: found.folder, descriptor: loaded.source } : null,
      running,
      ...(opts.probe === false ? { probed: false } : {}),
      ...(notes.length ? { note: notes.join(" ") } : {}),
      ...(!win ? { windowsOnly: true } : {}),
    };
  }

  async check(id: HostAppId): Promise<HostAppCheck> {
    const status = await this.statusOf(id);
    const lines: string[] = [];
    lines.push(status.installed ? `Installed: ${status.installed.version} (${status.installed.folder}), descriptor ${status.installed.descriptor === "installed" ? "from the installed t3lab-host.json" : "built into this app"}` : `The T3Lab ${status.app} bridge is not installed for this Windows user.`);
    lines.push(status.running.length ? status.running.map((r) => `${status.app} answering on port ${r.port}${r.hostVersion ? ` (${r.hostVersion})` : ""}${r.supported ? "" : " (not supported: update it)"}${r.activeDocument ? `, ${r.activeDocument}` : ""}`).join("\n") : `${status.app} is not running (or its bridge is not loaded).`);
    if (status.note) lines.push(status.note);
    return { ok: !!status.installed || status.running.length > 0, output: lines.join("\n"), status };
  }

  private async running(id: HostAppId, d: HostDescriptor): Promise<HostAddinInstance[]> {
    return d.transport === "wire" ? this.o.scan(id) : this.probeHostApi(d);
  }

  /** Archicad: the program's own JSON API on 127.0.0.1 (the bridge talks to it); GetProductInfo says which Archicad. */
  private async probeHostApi(d: HostDescriptor): Promise<HostAddinInstance[]> {
    const api = d.hostApi;
    if (!api) return [];
    const f = this.o.fetch ?? fetch;
    const ms = this.o.probeMs ?? 700;
    const ports = Array.from({ length: api.portMax - api.portMin + 1 }, (_, i) => api.portMin + i);
    const found = await Promise.all(ports.map(async (port): Promise<HostAddinInstance | undefined> => {
      try {
        const res = await f(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "API.GetProductInfo" }), signal: AbortSignal.timeout(ms) });
        const j = (await res.json()) as { succeeded?: boolean; result?: { version?: number | string; buildNumber?: number | string } };
        if (!j || j.succeeded !== true) return undefined;
        const v = j.result?.version;
        return { port, version: d.version, hostVersion: v !== undefined ? `${d.app} ${v}${j.result?.buildNumber !== undefined ? ` (build ${j.result.buildNumber})` : ""}` : d.app, supported: true };
      } catch {
        return undefined;
      }
    }));
    return found.filter((x): x is HostAddinInstance => !!x);
  }
}

export type { HostAdapter };
