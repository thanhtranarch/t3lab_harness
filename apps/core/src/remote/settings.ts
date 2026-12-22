import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { DEFAULT_LAN_PORT } from "@t3lab/protocol";

/** remote.json in the data folder: the user's choices for the phone routes. Nothing about any account. */
export interface RemoteSettings {
  lan: { enabled: boolean; host?: string; port: number };
  /** This PC's Tailscale name, learnt when the user pressed the button; accepted as a Host header. */
  tailscale: { host?: string };
}

export const defaultRemoteSettings = (): RemoteSettings => ({ lan: { enabled: false, port: DEFAULT_LAN_PORT }, tailscale: {} });

export class RemoteSettingsStore {
  private data: RemoteSettings;
  constructor(private readonly file: string | null) {
    this.data = defaultRemoteSettings();
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<RemoteSettings>;
        const port = Number(raw.lan?.port);
        this.data = {
          lan: { enabled: raw.lan?.enabled === true, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_LAN_PORT, ...(typeof raw.lan?.host === "string" ? { host: raw.lan.host } : {}) },
          tailscale: typeof raw.tailscale?.host === "string" ? { host: raw.tailscale.host } : {},
        };
      } catch {
        // A broken file is ignored: everything stays off.
      }
    }
  }
  get(): RemoteSettings {
    return structuredClone(this.data);
  }
  set(next: RemoteSettings): void {
    this.data = structuredClone(next);
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}

/** Private IPv4 ranges a LAN listener may use; not Tailscale's 100.64/10 and not loopback. */
export function isPrivateIpv4(a: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168);
}

/** Adapters of virtual machines and containers: a phone cannot reach these addresses. */
const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|vboxnet|vmnet|docker|^br-|^veth|^virbr/i;

/** Private IPv4 addresses of this PC's adapters, real adapters before virtual ones (the first is the default). Passive: reads the adapter list. */
export function lanAddresses(extra?: string, adapters: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const out: string[] = [];
  for (const [, list] of Object.entries(adapters).sort(([a], [b]) => Number(VIRTUAL.test(a)) - Number(VIRTUAL.test(b)))) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && isPrivateIpv4(a.address)) out.push(a.address);
  }
  // T3_LAN_HOST lets tests (and unusual networks) name an address, e.g. 127.0.0.2.
  if (extra && !out.includes(extra)) out.unshift(extra);
  return out;
}

/** The tailscale program: on PATH or in its default install folder. A file check only; nothing is run. */
export function findTailscale(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (env.T3_TAILSCALE) return existsSync(env.T3_TAILSCALE) ? env.T3_TAILSCALE : undefined;
  const exe = platform === "win32" ? "tailscale.exe" : "tailscale";
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) if (dir && existsSync(join(dir, exe))) return join(dir, exe);
  const fixed =
    platform === "win32"
      ? [join(env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe")]
      : platform === "darwin"
        ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"]
        : ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];
  return fixed.find((f) => existsSync(f));
}

/** The command the Tailscale button runs: HTTPS on this PC's tailnet name, forwarded to the Core on loopback. */
export const tailscaleServeArgs = (port: number) => ["serve", "--bg", `http://127.0.0.1:${port}`];
export const tailscaleStopArgs = () => ["serve", "--https=443", "off"];
export const showCommand = (args: string[]) => `tailscale ${args.join(" ")}`;

export type Exec = (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

export const execTool: Exec = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });

/** This PC's MagicDNS name from `tailscale status --json` (Self.DNSName), without the final dot. */
export function parseTailscaleStatus(json: string): { host?: string; state?: string } {
  const s = JSON.parse(json) as { BackendState?: string; Self?: { DNSName?: string } };
  const host = s.Self?.DNSName?.replace(/\.$/, "").toLowerCase();
  return { ...(host ? { host } : {}), ...(s.BackendState ? { state: s.BackendState } : {}) };
}
