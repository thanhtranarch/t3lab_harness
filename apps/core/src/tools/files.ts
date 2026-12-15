import { mkdir, open, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const MAX_READ = 200_000;
const MAX_LIST = 500;

/** Resolves `p` inside `root` and refuses anything that escapes it. */
export function insideRoot(root: string, p: string): string {
  const base = resolve(root);
  const target = resolve(base, p || ".");
  const rel = relative(base, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Path is outside the project folder: ${p}`);
  return target;
}

const samePathCase = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/**
 * `insideRoot` plus the real path: a symlink or junction inside the folder that points out of it is
 * refused. The nearest folder (or file) that exists on the way to `p` is resolved with realpath and
 * must lie inside the real project folder, so a file that does not exist yet is checked through its parent.
 */
export async function insideRootReal(root: string, p: string): Promise<string> {
  const target = insideRoot(root, p);
  const realRoot = await realpath(resolve(root)).catch(() => resolve(root));
  let probe = target;
  for (;;) {
    try {
      const real = await realpath(probe);
      const rel = relative(samePathCase(realRoot), samePathCase(real));
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Path is outside the project folder: ${p}`);
      return target;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT" && (err as NodeJS.ErrnoException).code !== "ENOTDIR") throw err;
      const up = dirname(probe);
      if (up === probe) return target;
      probe = up;
    }
  }
}

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

/**
 * Built-in access to the project folder: three read tools and one write tool.
 * With a change set (ctx.staging, 5.8) the write is staged for review and reads see
 * the staged text; without one the write goes to the folder after the user approves it.
 */
export class FilesServer implements ToolServer {
  readonly id = "files";
  readonly label = "Project folder";
  readonly kind = "builtin" as const;

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Reads and writes inside the folder set on the project", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "list",
        title: "List folder",
        description: "List files and folders in the project folder. Paths are relative to the project folder.",
        inputSchema: { type: "object", properties: { path: { type: "string", description: "Folder path, '.' for the project folder" } }, required: [], additionalProperties: false },
        risk: "read",
      },
      {
        name: "read",
        title: "Read text file",
        description: "Read a text file (txt, csv, json, md, ifc, xml...) from the project folder. Long files are cut.",
        inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "find",
        title: "Find files",
        description: "Find files whose name contains the given text, searching all subfolders.",
        inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "write",
        title: "Write text file",
        description: "Create or replace a text file in the project folder, for example a report or notes. The user reviews every write before it reaches the folder.",
        inputSchema: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } }, required: ["path", "text"], additionalProperties: false },
        risk: "write",
        staged: true,
        fileWrite: { args: ["path"], undo: true },
      },
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (!ctx.rootFolder) return fail("No project folder is set. Set one in the project settings.");
    const a = (args ?? {}) as { path?: string; text?: string };
    if (name === "write") {
      if (!a.path || typeof a.text !== "string") return fail("path and text are required");
      try {
        const file = await insideRootReal(ctx.rootFolder, a.path);
        if (ctx.staging) return ok(await ctx.staging.stage(a.path, a.text));
        // Run by the mode (Auto or Accept edits): through the change set, which keeps the old text for Undo.
        if (ctx.undoWrite) {
          const r = await ctx.undoWrite(a.path, a.text);
          return { text: r.text, isError: false, undo: r.undo };
        }
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, a.text, "utf8");
        return ok(`Wrote ${a.text.length} characters to ${a.path}`);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    }
    try {
      if (name === "list") {
        const dir = await insideRootReal(ctx.rootFolder, a.path ?? ".");
        const entries = await readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT" && ctx.staging) return [];
          throw err;
        });
        const lines = entries.slice(0, MAX_LIST).map((e) => `${e.isDirectory() ? "[dir] " : ""}${e.name}`);
        // New files waiting in the change set show here too.
        const names = new Set(entries.map((e) => e.name));
        for (const p of ctx.staging?.paths() ?? []) {
          const full = insideRoot(ctx.rootFolder, p);
          if (dirname(full) === dir && !names.has(basename(full))) lines.push(`${basename(full)} (staged, not applied yet)`);
        }
        if (entries.length > MAX_LIST) lines.push(`… ${entries.length - MAX_LIST} more`);
        return ok(lines.join("\n") || "(empty folder)");
      }
      if (name === "read") {
        if (!a.path) return fail("path is required");
        const file = await insideRootReal(ctx.rootFolder, a.path);
        const staged = ctx.staging?.read(a.path);
        if (staged !== undefined) return ok(`${staged.length > MAX_READ ? `${staged.slice(0, MAX_READ)}\n… cut at ${MAX_READ} characters of ${staged.length}` : staged}\n\n(This is the staged version in the change set. It is not applied yet.)`);
        const s = await stat(file);
        if (!s.isFile()) return fail(`${a.path} is not a file`);
        // Read only what is shown (UTF-8 takes up to 4 bytes per character), not the whole file.
        const limit = MAX_READ * 4 + 4;
        const fh = await open(file, "r");
        let buf: Buffer;
        try {
          const chunk = Buffer.alloc(Math.min(s.size, limit));
          const { bytesRead } = await fh.read(chunk, 0, chunk.length, 0);
          buf = chunk.subarray(0, bytesRead);
        } finally {
          await fh.close();
        }
        if (buf.subarray(0, 8000).includes(0)) return fail(`${a.path} looks like a binary file. Use a tool made for that format.`);
        const text = buf.toString("utf8");
        if (s.size > buf.length || text.length > MAX_READ) return ok(`${text.slice(0, MAX_READ)}\n… cut at ${MAX_READ} characters${s.size > buf.length ? ` (file is ${s.size} bytes)` : ` of ${text.length}`}`);
        return ok(text);
      }
      if (name === "find") {
        if (!a.text) return fail("text is required");
        const needle = a.text.toLowerCase();
        const root = resolve(ctx.rootFolder);
        const found: string[] = [];
        const walk = async (dir: string, depth: number): Promise<void> => {
          if (found.length >= MAX_LIST || depth > 12 || ctx.signal?.aborted) return;
          for (const e of await readdir(dir, { withFileTypes: true })) {
            if (e.name.startsWith(".") || e.name === "node_modules") continue;
            const full = join(dir, e.name);
            if (e.name.toLowerCase().includes(needle)) found.push(relative(root, full));
            if (e.isDirectory()) await walk(full, depth + 1);
            if (found.length >= MAX_LIST) return;
          }
        };
        await walk(root, 0);
        return ok(found.length ? found.join("\n") : "No files found");
      }
      return fail(`Unknown tool: ${name}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
}
