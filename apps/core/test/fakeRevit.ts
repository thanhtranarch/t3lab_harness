import net from "node:net";
import { encodeFrame, FrameDecoder } from "../src/bridge/framing.js";

type Params = Record<string, unknown>;

/** A fake T3Lab add-in: says hello like Revit, then answers requests from `answers`. */
export async function fakeRevit(path: string, doc: string, answers: Record<string, (p: Params) => unknown>, opts: { silent?: string[] } = {}) {
  const sock = net.connect(path);
  await new Promise((r) => sock.once("connect", r));
  const dec = new FrameDecoder();
  const seen: { method: string; params: Params }[] = [];
  sock.on("data", (chunk) => {
    for (const m of dec.push(chunk) as { id?: number; method?: string; params?: Params }[]) {
      if (m.id === undefined || !m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (opts.silent?.includes(m.method)) continue; // simulate a busy Revit
      const fn = answers[m.method];
      let reply: unknown;
      try {
        reply = fn ? { id: m.id, result: fn(m.params ?? {}) } : { id: m.id, error: { message: `No handler for ${m.method}` } };
      } catch (err) {
        reply = { id: m.id, error: { message: (err as Error).message } };
      }
      sock.write(encodeFrame(reply));
    }
  });
  sock.write(encodeFrame({ type: "hello", app: "Revit", version: "2025", pid: 4242, addinVersion: "0.1.0", document: { title: doc, path: `C:\\Projects\\${doc}.rvt` } }));
  return { sock, seen, setDocument: (title: string) => sock.write(encodeFrame({ type: "document", document: { title } })) };
}

interface FakeParam {
  value: string | null;
  readOnly?: boolean;
  /** A warning Revit raises when this parameter changes. */
  warning?: string;
}
export interface FakeElement {
  category: string;
  name: string;
  params: Record<string, FakeParam>;
}

/**
 * A tiny Revit model behind changes.preview / changes.apply / selection.set, with the
 * same rules as Changes.cs: unknown or read-only parameters are refused, a dry run leaves
 * the model as it was, apply skips a row whose value is no longer the expected one.
 */
export function fakeModel(elements: Record<number, FakeElement>, doc = "Riverside-ARC") {
  const field = (op: Params) => (op.kind === "rename" ? (op.field === "number" ? "Sheet Number" : "Sheet Name") : String(op.parameter));
  const target = (op: Params) => {
    const e = elements[Number(op.elementId)];
    if (!e) throw new Error(`No element with id ${String(op.elementId)}.`);
    const name = field(op);
    const p = e.params[name];
    if (!p) throw new Error(`No parameter "${name}" on this element.`);
    if (p.readOnly) throw new Error(`"${name}" is read-only.`);
    return { e, p, name };
  };
  const answers = {
    "changes.preview": (prm: Params) => ({
      document: { title: doc, path: `C:\\Projects\\${doc}.rvt` },
      rows: (prm.ops as Params[]).map((op, index) => {
        try {
          const { e, p, name } = target(op);
          const after = op.value === null ? null : String(op.value);
          if (after === p.value) return { index, ok: false, elementId: op.elementId, error: "It already has this value." };
          return { index, ok: true, elementId: op.elementId, category: e.category, elementName: e.name, parameter: name, before: p.value, after, beforeRaw: p.value, warnings: p.warning ? [p.warning] : [] };
        } catch (err) {
          return { index, ok: false, elementId: op.elementId, error: (err as Error).message };
        }
      }),
    }),
    "changes.apply": (prm: Params) => {
      if (Number(prm.notAfter) < Date.now()) throw new Error("Revit was busy for too long, so these changes were not applied.");
      let applied = 0;
      const rows = (prm.ops as Params[]).map((op, index) => {
        try {
          const { p } = target(op);
          if (p.value !== op.expected) return { index, status: "conflict", message: `The value in the model is now "${p.value}".` };
          p.value = op.value === null ? null : String(op.value);
          applied++;
          return { index, status: "applied", after: p.value, warnings: p.warning ? [p.warning] : [] };
        } catch (err) {
          return { index, status: "failed", message: (err as Error).message };
        }
      });
      return { rows, applied, undoName: applied ? prm.label : null };
    },
    "selection.set": (prm: Params) => ({ selected: (prm.ids as number[]).filter((id) => elements[id]).length, missing: (prm.ids as number[]).filter((id) => !elements[id]) }),
  };
  return { elements, answers, doc };
}

export const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
};
