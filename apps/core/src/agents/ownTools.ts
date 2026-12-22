/**
 * npm and uv for agent installs on a PC that has neither (roadmap/ae-less-text.md, UX05): the ones
 * that ship with the app, installing into the app's data folder. The user's own npm or uv is always
 * used first. The packages are the same fixed ones (known.ts); only where they land differs:
 *
 *   <data>/agent-tools/npm  npm's global folder   (its programs: the folder itself on Windows, bin/ elsewhere)
 *   <data>/agent-tools/uv   uv's tools, and bin/ with their programs
 *
 * Never into the app's own folder: an update replaces it. The program folders and the bundled Node
 * (npm's shims start `node`) go at the end of the Core's PATH, so what the user installed wins.
 */
import type { AgentInstaller } from "@t3lab/protocol";
import { basename, delimiter, dirname, join, relative, isAbsolute } from "node:path";

export interface OwnToolsOptions {
  /** <data>/agent-tools */
  dir: string;
  /** The Node this Core runs on. */
  node: string;
  npmCli?: string | undefined;
  uv?: string | undefined;
  platform?: NodeJS.Platform;
}

/** A step as it runs with the app's own npm or uv. */
export interface OwnStep {
  program: string;
  args: string[];
  env: Record<string, string>;
}

export class OwnTools {
  constructor(private readonly o: OwnToolsOptions) {}

  private get npmPrefix() {
    return join(this.o.dir, "npm");
  }

  private get uvBin() {
    return join(this.o.dir, "uv", "bin");
  }

  /** Where the installed programs are, then the folder of the Node their shims start. */
  binDirs(): string[] {
    const win = (this.o.platform ?? process.platform) === "win32";
    return [win ? this.npmPrefix : join(this.npmPrefix, "bin"), this.uvBin, ...(/^node(\.exe)?$/i.test(basename(this.o.node)) ? [dirname(this.o.node)] : [])];
  }

  /** What would run for this installer: the file to show, or undefined when the app has none. */
  tool(command: AgentInstaller): string | undefined {
    return command === "npm" ? this.o.npmCli : this.o.uv;
  }

  /** An npm found beside the bundled Node is the app's own: its global folder would be the app's. */
  isOwn(program: string): boolean {
    const r = relative(dirname(this.o.node), program);
    return this.o.npmCli !== undefined && !relative(dirname(this.o.node), this.o.npmCli).startsWith("..") && !r.startsWith("..") && !isAbsolute(r);
  }

  step(command: AgentInstaller, args: readonly string[]): OwnStep | undefined {
    if (command === "npm") return this.o.npmCli ? { program: this.o.node, args: [this.o.npmCli, ...args, "--prefix", this.npmPrefix], env: {} } : undefined;
    return this.o.uv ? { program: this.o.uv, args: [...args], env: { UV_TOOL_DIR: join(this.o.dir, "uv", "tools"), UV_TOOL_BIN_DIR: this.uvBin } } : undefined;
  }
}

/** `path` with `dirs` at its end, each once. */
export function appendPath(path: string | undefined, dirs: readonly string[]): string {
  const now = (path ?? "").split(delimiter).filter(Boolean);
  return [...now, ...dirs.filter((d) => !now.includes(d))].join(delimiter);
}
