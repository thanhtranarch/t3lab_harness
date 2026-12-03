import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isPdf } from "../drawings/index.js";
import { safeUrl } from "./web.js";
import { insideRoot } from "../tools/files.js";

/**
 * Serves one PDF of a project folder to the viewer: GET <route>?project=<id>&path=<relative path>
 * with "Authorization: Bearer <UI token>". Single byte ranges are supported, so pdf.js
 * can load the first sheet of a large set without reading the whole file.
 */
export async function serveDrawingFile(
  req: IncomingMessage,
  res: ServerResponse,
  opts: {
    authorized: (req: IncomingMessage) => boolean;
    rootFolder: (projectId: string) => string | null | undefined;
    /** Other file types (IFC models for the model viewer); default PDF only. */
    accept?: { test: (path: string) => boolean; contentType: string; label: string };
  },
): Promise<void> {
  // The UI runs on another origin (Vite dev server or the Tauri webview). The token, not the origin, is the guard.
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, range",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-expose-headers": "accept-ranges, content-range, content-length",
    "access-control-max-age": "600",
  };
  const end = (code: number, text = "") => void res.writeHead(code, { ...cors, "content-type": "text/plain; charset=utf-8" }).end(text);

  if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
  if (req.method !== "GET" && req.method !== "HEAD") return end(405, "Method not allowed");
  if (!opts.authorized(req)) return end(401, "Unauthorized");

  const url = safeUrl(req);
  if (!url) return end(400, "Bad request");
  const projectId = url.searchParams.get("project") ?? "";
  const path = url.searchParams.get("path") ?? "";
  const root = opts.rootFolder(projectId);
  if (root === undefined) return end(404, "Project not found");
  if (!root) return end(404, "The project has no folder");
  const accept = opts.accept ?? { test: isPdf, contentType: "application/pdf", label: "PDF" };
  if (!accept.test(path)) return end(400, `Only ${accept.label} files are served`);

  let file: string;
  try {
    file = insideRoot(root, path);
  } catch (err) {
    return end(403, err instanceof Error ? err.message : "Forbidden");
  }
  const s = await stat(file).catch(() => undefined);
  if (!s?.isFile()) return end(404, "File not found");

  const head: Record<string, string | number> = { ...cors, "content-type": accept.contentType, "accept-ranges": "bytes", "cache-control": "no-store", "last-modified": s.mtime.toUTCString() };
  let start = 0;
  let last = s.size - 1;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (!m[1] && !m[2])) return end(416, "Only one byte range is supported");
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) last = Math.min(Number(m[2]), s.size - 1);
    } else {
      start = Math.max(0, s.size - Number(m[2])); // suffix range: the last N bytes
    }
    if (start > last || start >= s.size) {
      res.writeHead(416, { ...cors, "content-range": `bytes */${s.size}` }).end();
      return;
    }
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${last}/${s.size}`, "content-length": last - start + 1 });
  } else {
    res.writeHead(200, { ...head, "content-length": s.size });
  }
  if (req.method === "HEAD" || s.size === 0) return void res.end();
  const stream = createReadStream(file, { start, end: last });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
