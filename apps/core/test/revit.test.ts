import { mkdtempSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeFrame, FrameDecoder } from "../src/bridge/framing.js";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { RevitServer, table } from "../src/tools/revit.js";

const ctx = { conversationId: "c", rootFolder: null };

/** A fake T3Lab add-in: says hello like Revit, then answers requests from `answers`. */
async function fakeRevit(path: string, doc: string, answers: Record<string, (p: Record<string, unknown>) => unknown>, opts: { silent?: string[] } = {}) {
  const sock = net.connect(path);
  await new Promise((r) => sock.once("connect", r));
  const dec = new FrameDecoder();
  const seen: { method: string; params: Record<string, unknown> }[] = [];
  sock.on("data", (chunk) => {
    for (const m of dec.push(chunk) as { id?: number; method?: string; params?: Record<string, unknown> }[]) {
      if (m.id === undefined || !m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (opts.silent?.includes(m.method)) continue; // simulate a busy Revit
      const fn = answers[m.method];
      sock.write(encodeFrame(fn ? { id: m.id, result: fn(m.params ?? {}) } : { id: m.id, error: { message: `No handler for ${m.method}` } }));
    }
  });
  sock.write(encodeFrame({ type: "hello", app: "Revit", version: "2025", pid: 4242, addinVersion: "0.1.0", document: { title: doc, path: `C:\\Projects\\${doc}.rvt` } }));
  return { sock, seen, setDocument: (title: string) => sock.write(encodeFrame({ type: "document", document: { title } })) };
}

let bridge: HostBridge;
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
};
const start = async (timeoutMs = 2000) => {
  bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-br-")), "b.sock"), { timeoutMs });
  await bridge.start();
  return new RevitServer(bridge);
};
afterEach(() => bridge?.stop());

describe("Revit bridge and read tools", () => {
  it("says clearly when Revit is not connected", async () => {
    const revit = await start();
    expect(revit.info()).toMatchObject({ status: "ready", detail: "Waiting for Revit with the T3Lab add-in" });
    expect((await revit.call("levels", {}, ctx))).toEqual({ isError: true, text: "Revit is not connected. Open Revit with the T3Lab add-in loaded." });
  });

  it("registers a Revit window and returns compact tables", async () => {
    const revit = await start();
    const r = await fakeRevit(bridge.path, "Riverside-ARC", {
      "levels.list": () => ({ items: [{ id: 311, name: "Level 1", elevationMm: 0 }, { id: 312, name: "Level 2", elevationMm: 3600 }] }),
    });
    await until(() => bridge.sessions().length === 1);
    expect(revit.info().detail).toBe("Connected: Riverside-ARC (Revit 2025)");
    expect((await revit.call("status", {}, ctx)).text).toBe("session\trevit\tdocument\tactive\tworkshared\treadOnly\tpath\nrevit-1\t2025\tRiverside-ARC\tyes\t\t\tC:\\Projects\\Riverside-ARC.rvt");
    expect((await revit.call("levels", {}, ctx)).text).toBe("id\tname\televationMm\n311\tLevel 1\t0\n312\tLevel 2\t3600");
    r.setDocument("Riverside-STR");
    await until(() => bridge.sessions()[0]?.document?.title === "Riverside-STR");
    r.sock.destroy();
    await until(() => bridge.sessions().length === 0);
  });

  it("pages elements and puts the asked parameters in columns", async () => {
    const revit = await start();
    const r = await fakeRevit(bridge.path, "A", {
      "elements.query": (p) => ({
        total: 312,
        items: [{ id: 1001, family: "Basic Wall", type: "Ext 300", level: "Level 1", params: { Mark: "W1", "Fire Rating": "60 min" } }],
      }),
    });
    await until(() => bridge.sessions().length === 1);
    const out = await revit.call("elements", { category: "Walls", parameters: ["Mark", "Fire Rating"], offset: 100, limit: 1 }, ctx);
    expect(out.text).toBe("id\tfamily\ttype\tlevel\tMark\tFire Rating\n1001\tBasic Wall\tExt 300\tLevel 1\tW1\t60 min\n[rows 101-101 of 312; next: offset=101]");
    expect(r.seen[0]).toEqual({ method: "elements.query", params: { category: "Walls", level: null, parameters: ["Mark", "Fire Rating"], offset: 100, limit: 1 } });
  });

  it("reads a schedule and selects elements", async () => {
    const revit = await start();
    await fakeRevit(bridge.path, "A", {
      "schedule.read": () => ({ name: "Door Schedule", headers: ["Mark", "Width", "Fire Rating"], rows: [["D01", "900", "30 min"]], total: 1 }),
      "selection.set": (p) => ({ selected: (p.ids as number[]).length - 1, missing: [999] }),
    });
    await until(() => bridge.sessions().length === 1);
    expect((await revit.call("schedule", { name: "Door Schedule" }, ctx)).text).toBe("Door Schedule\nMark\tWidth\tFire Rating\nD01\t900\t30 min");
    expect((await revit.call("select", { ids: [1, 2, 999] }, ctx)).text).toBe("Selected 2 element(s) in Revit. Not found: 999");
  });

  it("asks for a target when two Revit windows are open", async () => {
    const revit = await start();
    await fakeRevit(bridge.path, "ARC", { "levels.list": () => ({ items: [{ id: 1, name: "ARC L1", elevationMm: 0 }] }) });
    await fakeRevit(bridge.path, "STR", { "levels.list": () => ({ items: [{ id: 2, name: "STR L1", elevationMm: -50 }] }) });
    await until(() => bridge.sessions().length === 2);
    const no = await revit.call("levels", {}, ctx);
    expect(no.isError).toBe(true);
    expect(no.text).toMatch(/2 Revit windows are connected\. Pass target: revit-\d \(ARC\), revit-\d \(STR\)/);
    expect((await revit.call("levels", { target: "STR" }, ctx)).text).toContain("STR L1");
  });

  it("returns 'busy' instead of hanging when Revit does not answer", async () => {
    const revit = await start(100);
    await fakeRevit(bridge.path, "A", {}, { silent: ["levels.list"] });
    await until(() => bridge.sessions().length === 1);
    const out = await revit.call("levels", {}, ctx);
    expect(out).toEqual({ isError: true, text: "Revit did not answer within 0 s. It may be busy, or a dialog or command is open. Finish it and try again." });
  });

  it("passes on errors from the add-in", async () => {
    const revit = await start();
    await fakeRevit(bridge.path, "A", {});
    await until(() => bridge.sessions().length === 1);
    expect(await revit.call("grids", {}, ctx)).toEqual({ isError: true, text: "No handler for grids.list" });
  });

  it("does not take over a socket that a running Core still serves", async () => {
    await start();
    const second = new HostBridge(bridge.path);
    await second.start();
    expect(second.error).toBe("Another T3Lab Harness is already serving Revit on this PC");
  });

  it("formats tables without breaking on tabs or new lines in values", () => {
    expect(table([{ a: "x\ty", b: "line1\nline2" }], ["a", "b"])).toBe("a\tb\nx y\tline1 line2");
    expect(table([], ["a"], { offset: 10, total: 5 })).toBe("No rows after offset 10 (total 5).");
  });
});
