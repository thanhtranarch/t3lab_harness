/**
 * Delete removes the artifact text from stored events (roadmap/e-artifacts.md 4.3, task A20).
 *
 * Decision: the events keep the text while the artifact exists and are rewritten on Delete. The
 * model history is rebuilt from `message.created` (the assistant's tool calls, with their args)
 * and `tool.result` events (context/assembly.ts), so the model keeps seeing what it wrote, and the
 * prompt cache stays valid, until the user deletes the artifact. It does not need the text after
 * that: the artifact is gone, and providers accept any JSON as the args of an earlier tool call.
 *
 * What is rewritten, for the calls of one artifact (create, every update and read of its id):
 * - `tool.call` and `permission.requested`: `args.text` and the `old` / `new` of each `replace`
 *   edit become a marker `{ stored: "art_… v2", bytes }` (bytes of the removed string);
 * - `message.created` (assistant): the same args in its `toolCalls`;
 * - `tool.result` of a read: the text after the header line becomes REMOVED_NOTE.
 * Ids, seq, ts, causedBy and the artifact events (with their sha256) stay as they are; the event
 * gets `meta.redacted = true`. Every function here returns undefined when nothing would change,
 * so a second pass rewrites nothing.
 */
import { utf8Bytes, type MessageCreatedPayload, type PermissionRequestedPayload, type ToolCallPayload, type ToolResultPayload } from "@t3lab/protocol";

/** The tool server whose calls are rewritten. */
export const ARTIFACT_SERVER = "artifacts";

/** What a read result says in place of the text. */
export const REMOVED_NOTE = "[Text removed: the user deleted this artifact.]";

/** Stands in for a removed string in tool call args. */
export interface StoredMarker {
  stored: string;
  bytes: number;
}

const marker = (label: string, s: string): StoredMarker => ({ stored: label, bytes: utf8Bytes(s) });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The tool name of an `artifacts` tool id or model-facing name ("artifacts__create" → "create"). */
export function artifactToolName(toolId: string): string | undefined {
  const prefix = `${ARTIFACT_SERVER}__`;
  return toolId.startsWith(prefix) ? toolId.slice(prefix.length) : undefined;
}

/** Args of an artifacts create or update call without the text; undefined when there is none left. */
export function redactArgs(args: unknown, label: string): Record<string, unknown> | undefined {
  if (!isRecord(args)) return undefined;
  let changed = false;
  const out: Record<string, unknown> = { ...args };
  if (typeof args.text === "string") {
    out.text = marker(label, args.text);
    changed = true;
  }
  if (Array.isArray(args.replace)) {
    out.replace = args.replace.map((edit: unknown) => {
      if (!isRecord(edit)) return edit;
      const e: Record<string, unknown> = { ...edit };
      for (const k of ["old", "new"] as const) {
        if (typeof edit[k] === "string") {
          e[k] = marker(label, edit[k]);
          changed = true;
        }
      }
      return e;
    });
  }
  return changed ? out : undefined;
}

/** A tool.call or permission.requested payload with redacted args. */
export function redactCallPayload<P extends ToolCallPayload | PermissionRequestedPayload>(p: P, label: string): P | undefined {
  const args = redactArgs(p.args, label);
  return args ? { ...p, args } : undefined;
}

/** An assistant message with the args of the call `callId` redacted. */
export function redactMessagePayload(p: MessageCreatedPayload, callId: string, label: string): MessageCreatedPayload | undefined {
  if (!p.toolCalls?.length) return undefined;
  let changed = false;
  const toolCalls = p.toolCalls.map((c) => {
    if (c.id !== callId || !artifactToolName(c.name)) return c;
    const args = redactArgs(c.args, label);
    if (!args) return c;
    changed = true;
    return { ...c, args };
  });
  return changed ? { ...p, toolCalls } : undefined;
}

/** A successful read result keeps its header line ("art_… v2 of 3 (markdown) "Title""); the text goes. */
export function redactReadResult(p: ToolResultPayload): ToolResultPayload | undefined {
  if (p.isError || typeof p.text !== "string") return undefined;
  const cut = p.text.indexOf("\n\n");
  const header = cut >= 0 ? p.text.slice(0, cut) : "";
  const text = header ? `${header}\n\n${REMOVED_NOTE}` : REMOVED_NOTE;
  return text === p.text ? undefined : { ...p, text };
}
