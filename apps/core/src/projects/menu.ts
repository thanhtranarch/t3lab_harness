/**
 * The project menu (title bar): open the project's folder in a program, and project scripts.
 *
 * Only the project's own folder is ever used (looked up by project id, never a path from the
 * request). Programs start detached with an argument array; the folder is never part of a shell
 * string, except where a Windows console program has to be told its line (see scriptLaunch).
 * The platform logic is in pure functions (openerLaunch, scriptLaunch) so tests check the exact
 * command; the spawner and the "is this program there" check are injected.
 */
import { spawn, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, posix, win32 } from "node:path";
import { PROJECT_OPENERS, PROJECT_SCRIPT_LIMITS, type Project, type ProjectOpener, type ProjectOpenerId, type ProjectScript, type ProjectScriptInput } from "@t3lab/protocol";
import { findProgram } from "../agents/acp.js";

/** A refusal with the RPC error code the server sends. */
export class ProjectMenuError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

/** Whether a program is there: a bare name is looked up on PATH, an absolute path must be a file or folder. */
export type ProgramCheck = (nameOrPath: string) => boolean;

/** What to start: the arguments to child_process.spawn. */
export interface Launch {
  file: string;
  args: string[];
  options: SpawnOptions;
}

export type Spawner = (launch: Launch) => void;

export function defaultCheck(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): ProgramCheck {
  return (p) => (win32.isAbsolute(p) || posix.isAbsolute(p) ? existsSync(p) : findProgram(p, env, platform, { fresh: true }) !== undefined);
}

/** The real spawner: detached, no stdio, the child outlives the Core; a start error goes to the log. */
export const defaultSpawner: Spawner = (l) => {
  const child = spawn(l.file, l.args, l.options);
  child.on("error", (err) => console.error(`[core] project menu: could not start ${l.file}: ${err.message}`));
  child.unref();
};

const DETACHED = { detached: true, stdio: "ignore" } as const;

/** One argument the way CommandLineToArgvW reads it back (quotes escaped, backslashes before a quote doubled). */
export function quoteWinArg(arg: string): string {
  if (arg !== "" && !/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

/** Shell-quotes for sh / zsh: single quotes, a quote inside becomes '\''. */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The command to start an opener for `folder`, or null when the program is not on this PC. */
export function openerLaunch(platform: NodeJS.Platform, opener: ProjectOpenerId, folder: string, found: ProgramCheck, env: NodeJS.ProcessEnv = process.env): Launch | null {
  if (platform === "win32") {
    const localApp = env.LOCALAPPDATA;
    const programFiles = env.ProgramFiles;
    if (opener === "files") return { file: "explorer.exe", args: [folder], options: { ...DETACHED } };
    if (opener === "vscode") {
      // Code.exe is started directly. code.cmd is a batch file that only cmd.exe can run, so it is the
      // last choice, and only for a folder name that cmd cannot misread.
      const exes = [localApp && win32.join(localApp, "Programs", "Microsoft VS Code", "Code.exe"), programFiles && win32.join(programFiles, "Microsoft VS Code", "Code.exe")].filter((x): x is string => !!x);
      const exe = exes.find((x) => found(x));
      if (exe) return { file: exe, args: [folder], options: { ...DETACHED } };
      if (found("code.cmd") && !/["%^&|<>()!]/.test(folder)) return { file: "cmd.exe", args: ["/d", "/c", "code.cmd", folder], options: { ...DETACHED, windowsHide: true } };
      return null;
    }
    const wt = found("wt.exe") ? "wt.exe" : localApp && found(win32.join(localApp, "Microsoft", "WindowsApps", "wt.exe")) ? win32.join(localApp, "Microsoft", "WindowsApps", "wt.exe") : undefined;
    if (wt) return { file: wt, args: ["-d", folder], options: { ...DETACHED } };
    // Command Prompt: a detached console program gets its own window.
    return { file: "cmd.exe", args: [], options: { ...DETACHED, cwd: folder } };
  }
  if (platform === "darwin") {
    if (opener === "files") return { file: "open", args: [folder], options: { ...DETACHED } };
    if (opener === "vscode") return found("/Applications/Visual Studio Code.app") || found("code") ? { file: "open", args: ["-a", "Visual Studio Code", folder], options: { ...DETACHED } } : null;
    return { file: "open", args: ["-a", "Terminal", folder], options: { ...DETACHED } };
  }
  if (opener === "files") return found("xdg-open") ? { file: "xdg-open", args: [folder], options: { ...DETACHED } } : null;
  if (opener === "vscode") return found("code") ? { file: "code", args: [folder], options: { ...DETACHED } } : null;
  return found("x-terminal-emulator") ? { file: "x-terminal-emulator", args: [], options: { ...DETACHED, cwd: folder } } : null;
}

/** What `project.openers` answers. */
export function openersFor(platform: NodeJS.Platform, folder: string, found: ProgramCheck, env: NodeJS.ProcessEnv = process.env): ProjectOpener[] {
  return PROJECT_OPENERS.map((id) => ({ id, found: openerLaunch(platform, id, folder, found, env) !== null }));
}

/** A window title for `start "<title>"`: no character cmd or the quotes could read as syntax. */
function windowTitle(name: string): string {
  return name.replace(/["%&|<>^()!\r\n]/g, "").trim().slice(0, 60) || "Script";
}

/**
 * The command that runs a project script in a new, visible terminal window in `folder`, or null
 * when this PC has no terminal for it (and no support for the platform).
 *
 * Windows: the command is the user's own cmd line. cmd.exe is started with a verbatim line,
 * `/d /s /k "<command>"`: with /s cmd removes exactly the outer quotes and runs the rest as typed
 * (without them, a command that starts with a quote would lose its first and last quote). Node's
 * own quoting would turn the quotes in the command into \" which cmd does not understand.
 */
export function scriptLaunch(platform: NodeJS.Platform, folder: string, script: { name: string; command: string }, found: ProgramCheck, env: NodeJS.ProcessEnv = process.env): Launch | null {
  const { name, command } = script;
  if (platform === "win32") {
    const localApp = env.LOCALAPPDATA;
    const wt = found("wt.exe") ? "wt.exe" : localApp && found(win32.join(localApp, "Microsoft", "WindowsApps", "wt.exe")) ? win32.join(localApp, "Microsoft", "WindowsApps", "wt.exe") : undefined;
    if (wt) {
      // Windows Terminal reads ";" as the end of its own command: "\;" is a literal one.
      const args = ["-d", quoteWinArg(folder), "cmd.exe", "/d", "/s", "/k", `"${command.replace(/;/g, "\\;")}"`];
      return { file: wt, args, options: { ...DETACHED, windowsVerbatimArguments: true } };
    }
    const line = `"start "${windowTitle(name)}" /D "${folder}" cmd.exe /d /s /k "${command}""`;
    return { file: "cmd.exe", args: ["/d", "/s", "/c", line], options: { ...DETACHED, windowsVerbatimArguments: true, windowsHide: true } };
  }
  if (platform === "darwin") {
    const shell = `cd ${shQuote(folder)} && ${command}`;
    const apple = shell.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return { file: "osascript", args: ["-e", `tell application "Terminal" to do script "${apple}"`, "-e", 'tell application "Terminal" to activate'], options: { ...DETACHED } };
  }
  if (!found("x-terminal-emulator")) return null;
  return { file: "x-terminal-emulator", args: ["-e", "sh", "-c", 'cd "$1" && eval "$2"; exec sh', "sh", folder, command], options: { ...DETACHED } };
}

/** Project scripts per project, in project-scripts.json in the data folder; memory only without a file (tests). */
export class ProjectScriptStore {
  private data: Record<string, ProjectScript[]> = {};

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (raw && typeof raw === "object") {
        for (const [projectId, list] of Object.entries(raw)) {
          if (!Array.isArray(list)) continue;
          const ok = list.filter((s): s is ProjectScript => !!s && typeof s.id === "string" && typeof s.name === "string" && typeof s.command === "string");
          if (ok.length) this.data[projectId] = ok;
        }
      }
    } catch {
      // first start
    }
  }

  list(projectId: string): ProjectScript[] {
    return (this.data[projectId] ?? []).map((s) => ({ ...s }));
  }

  get(projectId: string, id: string): ProjectScript | undefined {
    return this.list(projectId).find((s) => s.id === id);
  }

  /** Adds a script (no id) or replaces the one with that id. */
  save(projectId: string, input: ProjectScriptInput): ProjectScript[] {
    const name = input.name.trim();
    const command = input.command.trim();
    if (!name || !command) throw new ProjectMenuError("bad_request", "A script needs a name and a command.");
    if (/[\r\n]/.test(command)) throw new ProjectMenuError("bad_request", "A script is one command line. Put the lines in a script file and run that file.");
    const list = this.data[projectId] ?? [];
    const at = input.id ? list.findIndex((s) => s.id === input.id) : -1;
    if (input.id && at < 0) throw new ProjectMenuError("not_found", "That script no longer exists.");
    if (list.some((s, i) => i !== at && s.name.toLowerCase() === name.toLowerCase())) throw new ProjectMenuError("bad_request", `This project already has a script named "${name}". Pick another name.`);
    if (at < 0 && list.length >= PROJECT_SCRIPT_LIMITS.maxPerProject) throw new ProjectMenuError("bad_request", `A project can have up to ${PROJECT_SCRIPT_LIMITS.maxPerProject} scripts. Remove one first.`);
    const next = at < 0 ? [...list, { id: `ps-${randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8)}`, name, command }] : list.map((s, i) => (i === at ? { id: s.id, name, command } : s));
    this.data[projectId] = next;
    this.persist();
    return this.list(projectId);
  }

  remove(projectId: string, id: string): ProjectScript[] {
    const list = this.data[projectId] ?? [];
    if (list.some((s) => s.id === id)) {
      const next = list.filter((s) => s.id !== id);
      if (next.length) this.data[projectId] = next;
      else delete this.data[projectId];
      this.persist();
    }
    return this.list(projectId);
  }

  /** The project was deleted. */
  dropProject(projectId: string): void {
    if (!(projectId in this.data)) return;
    delete this.data[projectId];
    this.persist();
  }

  private persist(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.file);
  }
}

export interface ProjectMenuOptions {
  /** The project with this id (the Core's store). */
  project(id: string): Project | undefined;
  scripts: ProjectScriptStore;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  found?: ProgramCheck;
  spawn?: Spawner;
  /** Whether a folder exists (tests). */
  folderExists?: (path: string) => boolean;
  log?: (line: string) => void;
}

/** The project menu's RPCs. */
export class ProjectMenu {
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly found: ProgramCheck;
  private readonly spawner: Spawner;

  constructor(private readonly o: ProjectMenuOptions) {
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.found = o.found ?? defaultCheck(this.env, this.platform);
    this.spawner = o.spawn ?? defaultSpawner;
  }

  private log(line: string): void {
    (this.o.log ?? ((l) => console.error(`[core] ${l}`)))(line);
  }

  /** The project's own folder, checked. */
  private folderOf(projectId: string): { project: Project; folder: string } {
    const project = this.o.project(projectId);
    if (!project) throw new ProjectMenuError("not_found", "Project not found");
    const folder = project.rootFolder?.trim();
    if (!folder) throw new ProjectMenuError("bad_request", "This project has no folder. Choose a folder in the project settings first.");
    const abs = this.platform === "win32" ? win32.isAbsolute(folder) : posix.isAbsolute(folder);
    if (!abs) throw new ProjectMenuError("bad_request", "The project folder is not a full path. Choose the folder again in the project settings.");
    const exists = this.o.folderExists ?? ((p) => { try { return statSync(p).isDirectory(); } catch { return false; } });
    if (!exists(folder)) throw new ProjectMenuError("bad_request", `The project folder was not found: ${folder}`);
    return { project, folder };
  }

  openers(): ProjectOpener[] {
    return openersFor(this.platform, "", this.found, this.env);
  }

  openIn(projectId: string, opener: ProjectOpenerId): { ok: true } {
    const { folder } = this.folderOf(projectId);
    const launch = openerLaunch(this.platform, opener, folder, this.found, this.env);
    if (!launch) throw new ProjectMenuError("bad_request", `${OPENER_NAMES[opener]} was not found on this PC.`);
    this.spawner(launch);
    this.log(`project menu: opened project ${projectId} in ${opener}`);
    return { ok: true };
  }

  run(projectId: string, id: string): { ok: true } {
    const { folder } = this.folderOf(projectId);
    const script = this.o.scripts.get(projectId, id);
    if (!script) throw new ProjectMenuError("not_found", "That script no longer exists.");
    if (/[\r\n]/.test(script.command)) throw new ProjectMenuError("bad_request", "A script is one command line.");
    if (this.platform !== "win32" && this.platform !== "darwin" && this.platform !== "linux") throw new ProjectMenuError("bad_request", "Project scripts are not supported on this system.");
    const launch = scriptLaunch(this.platform, folder, script, this.found, this.env);
    if (!launch) throw new ProjectMenuError("bad_request", "No terminal program was found on this PC to run the script in.");
    this.spawner(launch);
    this.log(`project menu: ran script "${script.name}" of project ${projectId}`);
    return { ok: true };
  }
}

const OPENER_NAMES: Record<ProjectOpenerId, string> = { files: "The file manager", vscode: "Visual Studio Code", terminal: "The terminal" };
