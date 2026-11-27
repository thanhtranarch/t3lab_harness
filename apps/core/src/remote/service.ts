import type { RemoteStatus } from "@t3lab/protocol";
import type { DeviceStore } from "./devices.js";
import { execTool, findTailscale, lanAddresses, parseTailscaleStatus, showCommand, tailscaleServeArgs, tailscaleStopArgs, type Exec, type RemoteSettingsStore } from "./settings.js";

export interface LanControl {
  start(host: string, port: number): Promise<void>;
  stop(): Promise<void>;
  running(): { host: string; port: number } | undefined;
}

export interface RemoteServiceOptions {
  settings: RemoteSettingsStore;
  devices: DeviceStore;
  loopbackPort: () => number;
  lan: LanControl;
  exec?: Exec;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const errText = (err: unknown): string => {
  const e = err as { stderr?: string; stdout?: string; message?: string; code?: string };
  if (e?.code === "EADDRINUSE") return "That port is in use by another program.";
  if (e?.code === "EADDRNOTAVAIL") return "This PC no longer has that address. Pick another one.";
  return (e?.stderr || e?.stdout || e?.message || String(err)).trim().slice(0, 2000);
};

/**
 * The two phone routes of 9.7: the LAN listener (off by default) and Tailscale Serve to loopback.
 * Nothing here runs a program or opens a port except from the user's click (setLan,
 * tailscaleServe, tailscaleStop) — and restore(), which turns the LAN listener back on at start
 * when the user left it on.
 */
export class RemoteService {
  private lanError: string | undefined;
  private ts: { output?: string; error?: string } = {};
  constructor(private readonly o: RemoteServiceOptions) {}

  private get env() {
    return this.o.env ?? process.env;
  }

  tailscaleHost(): string | undefined {
    return this.o.settings.get().tailscale.host;
  }

  status(): RemoteStatus {
    const s = this.o.settings.get();
    const port = this.o.loopbackPort();
    const addresses = lanAddresses(this.env.T3_LAN_HOST);
    const running = this.o.lan.running();
    const host = running?.host ?? s.lan.host ?? addresses[0];
    const tsPath = findTailscale(this.env, this.o.platform);
    const expiry = this.o.devices.pairingExpiry();
    return {
      loopbackUrl: `http://127.0.0.1:${port}/`,
      lan: {
        enabled: !!running,
        port: running?.port ?? s.lan.port,
        addresses,
        ...(host ? { host } : {}),
        ...(running ? { url: `http://${running.host}:${running.port}/` } : {}),
        ...(this.lanError ? { error: this.lanError } : {}),
      },
      tailscale: {
        found: !!tsPath,
        ...(tsPath ? { path: tsPath } : {}),
        command: showCommand(tailscaleServeArgs(port)),
        ...(s.tailscale.host ? { host: s.tailscale.host, url: `https://${s.tailscale.host}/` } : {}),
        ...(this.ts.output ? { output: this.ts.output } : {}),
        ...(this.ts.error ? { error: this.ts.error } : {}),
      },
      ...(expiry ? { pairingExpiresAt: new Date(expiry).toISOString() } : {}),
    };
  }

  /** Starts the LAN listener at start-up when the user left it on. */
  async restore(): Promise<void> {
    const s = this.o.settings.get();
    if (!s.lan.enabled) return;
    const host = s.lan.host && lanAddresses(this.env.T3_LAN_HOST).includes(s.lan.host) ? s.lan.host : undefined;
    if (!host) {
      this.lanError = s.lan.host ? `This PC no longer has the address ${s.lan.host}. Pick another one and turn Wi-Fi access on again.` : undefined;
      return;
    }
    try {
      await this.o.lan.start(host, s.lan.port);
    } catch (err) {
      this.lanError = errText(err);
    }
  }

  async setLan(enabled: boolean, host?: string): Promise<RemoteStatus> {
    const s = this.o.settings.get();
    this.lanError = undefined;
    await this.o.lan.stop();
    if (!enabled) {
      this.o.settings.set({ ...s, lan: { ...s.lan, enabled: false } });
      return this.status();
    }
    const addresses = lanAddresses(this.env.T3_LAN_HOST);
    const pick = host ?? s.lan.host ?? addresses[0];
    if (!pick || !addresses.includes(pick)) {
      this.lanError = pick ? `${pick} is not an address of this PC.` : "This PC has no Wi-Fi or LAN address.";
      return this.status();
    }
    try {
      await this.o.lan.start(pick, s.lan.port);
      this.o.settings.set({ ...s, lan: { ...s.lan, enabled: true, host: pick } });
    } catch (err) {
      this.lanError = errText(err);
      this.o.settings.set({ ...s, lan: { ...s.lan, enabled: false, host: pick } });
    }
    return this.status();
  }

  /** Runs `tailscale status --json` (to learn this PC's name) and `tailscale serve --bg http://127.0.0.1:<port>`. */
  async tailscaleServe(): Promise<RemoteStatus> {
    this.ts = {};
    const bin = findTailscale(this.env, this.o.platform);
    if (!bin) {
      this.ts.error = "Tailscale is not installed on this PC.";
      return this.status();
    }
    const exec = this.o.exec ?? execTool;
    try {
      const st = parseTailscaleStatus((await exec(bin, ["status", "--json"])).stdout);
      if (st.state && st.state !== "Running") throw new Error(`Tailscale is ${st.state}. Sign in to Tailscale on this PC first.`);
      if (!st.host) throw new Error("Tailscale did not report this PC's name. Turn on MagicDNS in your tailnet.");
      const r = await exec(bin, tailscaleServeArgs(this.o.loopbackPort()));
      this.ts.output = `${r.stdout}${r.stderr}`.trim().slice(0, 2000);
      const s = this.o.settings.get();
      this.o.settings.set({ ...s, tailscale: { host: st.host } });
    } catch (err) {
      this.ts.error = errText(err);
    }
    return this.status();
  }

  async tailscaleStop(): Promise<RemoteStatus> {
    this.ts = {};
    const bin = findTailscale(this.env, this.o.platform);
    if (bin) {
      try {
        const r = await (this.o.exec ?? execTool)(bin, tailscaleStopArgs());
        this.ts.output = `${r.stdout}${r.stderr}`.trim().slice(0, 2000);
      } catch (err) {
        this.ts.error = errText(err);
      }
    }
    const s = this.o.settings.get();
    this.o.settings.set({ ...s, tailscale: {} });
    return this.status();
  }
}
