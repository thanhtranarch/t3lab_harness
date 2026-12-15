/**
 * One review-before-apply path for every T3Lab host (roadmap/u-host-adapter.md, HA04): a dry run, a
 * staged change set, and Apply as one Undo step in the host. The same steps whatever the host and
 * however it is reached:
 * - over its own wire (Revit, AutoCAD, SketchUp, Tekla: HostToolServer on a WireTransport), or
 * - over MCP (Archicad: HostToolServer on an McpTransport; a T3Lab bridge in mcp.json: McpStdioServer).
 *
 * A host reached either way is a ReviewChannel: it calls the host's tool (refusing, sending nothing,
 * when the host does not list the "dry_run" capability now) and names the document a dry run worked
 * in. stageReviewedCall is the dry run and the staged set for every tool server; ChangeSets applies
 * and previews again through the channel the set names (wire: the host by target; MCP: the tool
 * server whose connection made the token, so the same bridge process redeems it).
 *
 * The answers of the host (dry run, apply, refusals) are read by preview.ts; mcpPreview.ts reads a
 * bridge's status answer. Nothing here knows a host by name, beyond the words of its messages.
 */
import type { ChangeSetTarget, HostAddinInstance, RevitDocumentRef } from "@t3lab/protocol";
import { errorMessage, HostAddinError, resultText, type HostLane, type WireCallResult } from "./client.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, objectCount, parsePreview, previewRows, refusalCode, stagedAnswer, withoutPreviewArgs } from "./preview.js";
import type { CallContext, ToolOutput } from "../tools/types.js";

/** The target of a change set made from a host preview: the host's id. */
export type HostTarget = Exclude<ChangeSetTarget, "files" | "issues">;

/** How the program is named in messages. Tekla's bridges call it Tekla Structures. */
const APP_NAMES: Record<HostTarget, string> = { revit: "Revit", autocad: "AutoCAD", sketchup: "SketchUp", archicad: "Archicad", tekla: "Tekla Structures" };

/** The program's name for a change set target (messages). */
export function hostAppName(target: ChangeSetTarget): string {
  if (target === "files") return "files";
  if (target === "issues") return "issues";
  return Object.prototype.hasOwnProperty.call(APP_NAMES, target) ? APP_NAMES[target] : target;
}

/** What the host calls the open document: AutoCAD has drawings, the others models. */
export function hostNoun(target: HostTarget): "model" | "drawing" {
  return target === "autocad" ? "drawing" : "model";
}

/** What a preview's rows are: Revit elements, or objects of any other host. */
function objectWord(target: HostTarget, n: number): string {
  const [one, many] = target === "revit" ? ["element", "elements"] : ["object", "objects"];
  return n === 1 ? one : many;
}

export interface ReviewCallOptions {
  /** Refuse, sending nothing, unless the host lists this capability now (HostAddinError no_capability). */
  capability?: string;
  /** Who calls, shown in the host's Agent Cursors bar. */
  agent?: string;
  /** The window that made the preview (wire hosts); when it no longer answers, the one running window. */
  port?: number;
  timeoutMs?: number;
  /** The host's queue lane; "person" when left out. */
  lane?: HostLane;
  signal?: AbortSignal;
}

/** What Apply and Preview again need of a host: one call. */
export interface ReviewCaller {
  call(name: string, args: Record<string, unknown>, o?: ReviewCallOptions): Promise<WireCallResult & { instance?: HostAddinInstance }>;
}

/** One host as the review step reaches it: the dry run, Apply with the token, and Preview again. */
export interface ReviewChannel extends ReviewCaller {
  readonly target: HostTarget;
  /** The program's name in messages. */
  readonly app: string;
  /** How the token goes back: the host's wire, or the MCP connection of the tool server that made it. */
  readonly via: "wire" | "mcp";
  /** The tool server whose connection redeems the token (via "mcp"). */
  readonly server?: string;
  /** What answers for the host: its add-in (wire) or its bridge (MCP). */
  readonly part: "add-in" | "bridge";
  /** The document a call worked in: the tool's document pin, else the window's or the bridge's open one. */
  document(args: Record<string, unknown>, instance?: Pick<HostAddinInstance, "port" | "activeDocument" | "hostVersion">): RevitDocumentRef;
}

/** A wire call to the window of a preview; when that port no longer answers (target), to the one running window. */
export async function withPortFallback<R>(port: number | undefined, call: (port: number | undefined) => Promise<R>): Promise<R> {
  try {
    return await call(port);
  } catch (err) {
    if (port !== undefined && err instanceof HostAddinError && err.code === "target") return call(undefined);
    throw err;
  }
}

/**
 * A staged call: the host's dry run of the tool, then a new change set with its rows (through
 * ctx.hostPreview). Nothing in the host changes. When the host cannot preview (it does not list
 * "dry_run": nothing is sent; or it answers dry_run_unsupported: nothing ran) the output says
 * previewUnavailable, so the runner asks the user and calls the tool directly.
 */
export async function stageReviewedCall(ch: ReviewChannel, name: string, given: Record<string, unknown>, ctx: CallContext, o: { port?: number } = {}): Promise<ToolOutput> {
  const args = withoutPreviewArgs(given);
  const { app, part } = ch;
  const noun = hostNoun(ch.target);
  let r: WireCallResult & { instance?: HostAddinInstance };
  try {
    r = await ch.call(name, { ...args, dry_run: true }, {
      capability: DRY_RUN, lane: ctx.lane ?? "person", ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}), ...(o.port !== undefined ? { port: o.port } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
  } catch (err) {
    if (err instanceof HostAddinError && err.code === "no_capability") return { text: `${err.message} The change was not previewed.`, isError: false, previewUnavailable: true };
    if (err instanceof HostAddinError) return { text: `${err.message} Nothing was staged.`, isError: true };
    throw err;
  }
  if (r.isError) {
    if (refusalCode(r) === DRY_RUN_UNSUPPORTED) return { text: `${errorMessage(resultText(r))} The change was not previewed.`, isError: false, previewUnavailable: true };
    return { text: `${errorMessage(resultText(r))}\nThe preview failed, so nothing was staged and the ${noun} in ${app} is not changed.`, isError: true };
  }
  let p;
  try {
    p = parsePreview(r);
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/The Revit add-in/g, `The ${app} ${part}`);
    return { text: `${msg} Check the ${noun} in ${app}: the ${part} may have run ${name}. Nothing was staged.`, isError: true };
  }
  const document = ch.document(args, r.instance);
  const rows = previewRows(p.changes, p.warnings);
  const set = ctx.hostPreview!.stage(document, {
    tool: name, args, ...(r.instance ? { port: r.instance.port } : {}), token: p.token, canApply: p.canApply, changesTotal: p.changesTotal,
    ...(p.effects ? { effects: p.effects } : {}), warnings: p.warnings, errors: p.errors, previewedAt: new Date().toISOString(),
    fidelity: p.fidelity, via: ch.via, ...(ch.via === "mcp" && ch.server ? { server: ch.server } : {}), ...(p.undoName ? { undoName: p.undoName } : {}),
  }, rows, ch.target);
  const objects = objectCount(rows);
  const count = `${p.changesTotal} ${p.changesTotal === 1 ? "change" : "changes"} to ${objects} ${objectWord(ch.target, objects)}`;
  const how = p.fidelity === "computed"
    ? `The ${app} ${part} worked the change out from the current values without running it (computed: warnings ${app} raises only on a real run are not known), so the ${noun} is not changed yet.`
    : `The ${app} ${part} ran it as a dry run and rolled it back, so the ${noun} is not changed yet.`;
  const undo = ch.via === "wire" ? `one Undo step in ${app}` : `one undo step in ${app}`;
  const head = p.canApply
    ? `Staged a preview of ${name} in "${document.title}": ${count}. ${how} The user reviews the change set and presses Apply, which runs ${name} once with these arguments (${undo}). Until then, later calls do not see this change.`
    : ch.via === "wire"
      ? `Previewed ${name} in "${document.title}": ${count}, but ${app} would roll it back, so it cannot be applied as it is (see errors). The ${noun} is not changed. Fix the arguments and call ${name} again.`
      : `Previewed ${name} in "${document.title}": ${count}, but ${app} would not apply it as it is (see errors). The ${noun} is not changed. Fix the arguments and call ${name} again.`;
  return { text: stagedAnswer({ head, changeSetId: set.id, document: document.title, preview: p, rows, fidelity: true }), isError: false };
}
