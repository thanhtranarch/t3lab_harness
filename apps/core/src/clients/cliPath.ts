/**
 * The `t3lab` CLI on PATH (Welcome page, cli.pathStatus / cli.addToPath).
 *
 * The installer puts the CLI in resources/cli (t3lab.mjs with a t3lab.cmd shim on Windows and a
 * `t3lab` shell shim elsewhere; scripts/package-resources.mjs). "Add to PATH" appends that folder
 * to the current user's PATH only: on Windows the value `Path` under HKCU\Environment, which needs
 * no admin rights. The machine PATH is never touched. Other systems get the folder to add to
 * their shell profile themselves (the UI shows it); nothing is written there.
 *
 * The Core's own PATH was read when it started, so after an add the saved user PATH is read again
 * (reg query) to say "on PATH"; terminals opened from then on see it.
 */
import type { CliPathStatus } from "@t3lab/protocol";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";

export interface CliPathOptions {
  /** resources/cli, when this build has it. */
  dir: string | undefined;
  /** CLI access allowed by the IT policy. */
  allowed: () => boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Windows: the saved user PATH, unexpanded (tests pass a fake). */
  readUserPath?: () => Promise<string | undefined>;
  /** Windows: append `dir` to the saved user PATH (tests pass a fake). */
  appendUserPath?: (dir: string) => Promise<void>;
  isFile?: (path: string) => boolean;
}

const KEY = "HKCU\\Environment";

/** `reg query HKCU\Environment /v Path` prints `    Path    REG_EXPAND_SZ    C:\a;C:\b`. */
export function parseRegPath(stdout: string): string | undefined {
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/i.exec(line);
    if (m) return m[1]!.trim();
  }
  return undefined;
}

function regQueryUserPath(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("reg", ["query", KEY, "/v", "Path"], { timeout: 5000, windowsHide: true }, (err, stdout) => resolve(err ? undefined : parseRegPath(stdout)));
  });
}

/**
 * PowerShell, current user only: read the raw value (unexpanded, so %USERPROFILE% entries stay as
 * they are), append the folder if it is not there, write it back as REG_EXPAND_SZ, then let open
 * programs (Explorer, new terminals) know the environment changed: setting and clearing a user
 * variable through .NET sends WM_SETTINGCHANGE. The folder comes in through an environment
 * variable, never inside the script text. `setx` is not used: it cuts values at 1024 characters.
 */
export const APPEND_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$d = $env:T3LAB_CLI_DIR",
  "if (-not $d) { throw 'no folder' }",
  "$k = Get-Item -LiteralPath 'HKCU:\\Environment'",
  "$raw = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
  "$parts = @($raw -split ';' | Where-Object { $_ -ne '' })",
  "$has = @($parts | Where-Object { $_.TrimEnd('\\') -ieq $d.TrimEnd('\\') }).Count -gt 0",
  "if (-not $has) { New-ItemProperty -LiteralPath 'HKCU:\\Environment' -Name 'Path' -Value ((@($parts) + $d) -join ';') -PropertyType ExpandString -Force | Out-Null }",
  "[Environment]::SetEnvironmentVariable('T3LAB_PATH_REFRESH', '1', 'User')",
  "[Environment]::SetEnvironmentVariable('T3LAB_PATH_REFRESH', $null, 'User')",
].join("; ");

function powershellAppend(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", APPEND_SCRIPT],
      { timeout: 30_000, windowsHide: true, env: { ...process.env, T3LAB_CLI_DIR: dir } },
      (err, _stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split(/\r?\n/)[0] || "PowerShell failed")) : resolve()),
    );
  });
}

/** One PATH folder, compared the way the system does: no trailing slash; Windows ignores case. */
export function samePathDir(a: string, b: string, platform: NodeJS.Platform): boolean {
  const norm = (s: string) => {
    const t = s.trim().replace(/^"(.*)"$/, "$1").replace(/[\\/]+$/, "");
    return platform === "win32" ? t.replace(/\//g, "\\").toLowerCase() : t;
  };
  return norm(a) === norm(b);
}

const splitPath = (value: string | undefined, platform: NodeJS.Platform) => (value ?? "").split(platform === "win32" ? ";" : ":").filter((s) => s.trim());

export class CliPathService {
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly isFile: (path: string) => boolean;

  constructor(private readonly o: CliPathOptions) {
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.isFile = o.isFile ?? ((p) => {
      try {
        return existsSync(p) && statSync(p).isFile();
      } catch {
        return false;
      }
    });
  }

  private get shim(): string {
    return this.platform === "win32" ? "t3lab.cmd" : "t3lab";
  }

  /** Joins with the separators of the platform this service checks, not of the PC running it. */
  private join(...parts: string[]): string {
    return (this.platform === "win32" ? win32 : posix).join(...parts);
  }

  /** The bundled folder, when its shim is there. */
  private bundledDir(): string | undefined {
    const d = this.o.dir;
    return d && this.isFile(this.join(d, this.shim)) ? d : undefined;
  }

  /** The first `t3lab` in these folders (Windows: with a PATHEXT extension). */
  private findIn(dirs: string[]): string | undefined {
    const exts = this.platform === "win32" ? (this.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
    for (const dir of dirs) {
      for (const e of exts) {
        const p = this.join(dir.trim().replace(/^"(.*)"$/, "$1"), `t3lab${e.toLowerCase()}`);
        if (this.isFile(p)) return p;
      }
    }
    return undefined;
  }

  async status(): Promise<CliPathStatus> {
    const policyOff = !this.o.allowed();
    const dir = this.bundledDir();
    const win = this.platform === "win32";
    const processDirs = splitPath(this.env.PATH ?? this.env.Path, this.platform);
    // Windows: the saved user PATH too, so an add shows at once. %VAR% entries are expanded for the check.
    const userRaw = win ? await (this.o.readUserPath ?? regQueryUserPath)().catch(() => undefined) : undefined;
    const userDirs = splitPath(userRaw, this.platform).map((s) => s.replace(/%([^%]+)%/g, (all, name: string) => this.env[name] ?? all));
    const dirs = [...processDirs, ...userDirs];
    const onPath = !!dir && dirs.some((d) => samePathDir(d, dir, this.platform));
    const found = this.findIn(dirs);
    return {
      ...(dir ? { dir } : {}),
      ...(found ? { found } : {}),
      onPath,
      canAdd: win && !!dir && !onPath && !policyOff,
      policyOff,
      platform: this.platform,
    };
  }

  /** Windows: appends the bundled folder to the current user's PATH. No admin, no machine PATH. */
  async addToPath(): Promise<CliPathStatus> {
    if (!this.o.allowed()) throw new CliPathError("forbidden", "CLI access is turned off by your organization's policy");
    if (this.platform !== "win32") throw new CliPathError("bad_request", "Add to PATH works on Windows only. Add the folder to PATH in your shell profile.");
    const dir = this.bundledDir();
    if (!dir) throw new CliPathError("not_found", "This build has no t3lab command to add");
    const before = await this.status();
    if (before.onPath) return before;
    await (this.o.appendUserPath ?? powershellAppend)(dir);
    return this.status();
  }
}

export class CliPathError extends Error {
  constructor(readonly code: "forbidden" | "bad_request" | "not_found", message: string) {
    super(message);
  }
}
