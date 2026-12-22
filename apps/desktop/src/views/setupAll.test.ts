import type { HostAddinId, HostAddinResult, HostAddinStatus, LocalModelStatus, LocalServerScan, OcrStatus } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { everythingFinished, runSetupEverything, type EverythingCalls, type EverythingItem } from "./setupAll";

const host = (id: HostAddinId, over: Partial<HostAddinStatus> = {}): HostAddinStatus => ({
  id, app: id === "revit" ? "Revit" : "AutoCAD",
  pinned: { tag: "v1", version: "1.0.0", url: "", sha256: "", repo: "" },
  installed: null, running: [], updateAvailable: false, allowed: true, canInstall: true, ...over,
});
const model = (over: Partial<LocalModelStatus> = {}): LocalModelStatus => ({
  state: "not-installed", model: "multilingual-e5-small", repo: "intfloat/multilingual-e5-small", revision: "abc", bytes: 100, workerReady: false, ...over,
});
const text = { restart: (app: string) => `restart ${app}`, installFailed: "failed", notAllowed: "policy", needsWorker: "needs worker", timedOut: "timed out", noServer: "no server", servers: (n: number) => `${n} found` };
const noSleep = async () => {};

/** Fake Core: the worker and the model each answer "installing" once after their install call. */
function fake(o: { hosts?: HostAddinStatus[]; ocr?: OcrStatus["state"]; model?: Partial<LocalModelStatus>; installOk?: boolean; throwOn?: HostAddinId; servers?: LocalServerScan["servers"] } = {}) {
  const log: string[] = [];
  let ocr: OcrStatus = { state: o.ocr ?? "not-installed" };
  let m = model(o.model);
  const calls: EverythingCalls = {
    findServers: async () => ({ servers: o.servers ?? [], checked: [], at: "2026-12-22T00:00:00Z" }),
    addServer: async (x) => { log.push(`add ${x.port}`); },
    hostStatus: async () => o.hosts ?? [host("revit"), host("autocad")],
    hostInstall: async (id) => {
      log.push(`install ${id}`);
      if (id === o.throwOn) throw new Error("network down");
      const h = (o.hosts ?? [host("revit"), host("autocad")]).find((x) => x.id === id)!;
      return { ok: o.installOk ?? true, output: "", restartHost: true, status: h } satisfies HostAddinResult;
    },
    ocrStatus: async () => {
      const now = ocr;
      if (ocr.state === "installing") ocr = { state: "ready" };
      return now;
    },
    ocrInstall: async () => {
      log.push("ocr.install");
      ocr = { state: "installing" };
      return ocr;
    },
    modelStatus: async () => {
      const now = m;
      if (m.state === "downloading") m = model({ state: "installed", workerReady: true });
      return now;
    },
    modelInstall: async () => {
      log.push("model.install");
      m = model({ state: "downloading", done: 50, workerReady: true });
      return m;
    },
  };
  return { calls, log };
}

const states = (items: EverythingItem[]) => Object.fromEntries(items.map((i) => [i.id, i.state]));

describe("set up everything", () => {
  it("installs both add-ins, then the worker, then the model, in that order", async () => {
    const { calls, log } = fake();
    const seen: EverythingItem[][] = [];
    const items = await runSetupEverything(calls, (x) => seen.push(x), { text, sleep: noSleep });
    expect(log).toEqual(["install revit", "install autocad", "ocr.install", "model.install"]);
    expect(states(items)).toEqual({ servers: "skipped", revit: "done", autocad: "done", worker: "done", model: "done" });
    expect(items.find((i) => i.id === "revit")?.detail).toBe("restart Revit");
    expect(everythingFinished(items)).toBe(true);
    // The model's download progress was shown while it ran.
    expect(seen.some((s) => s.find((i) => i.id === "model")?.percent === 50)).toBe(true);
  });

  it("adds the model servers that run on this PC, and only the new ones", async () => {
    const server = (port: number, accountId?: string) => ({ kind: "ollama" as const, port, baseUrl: `http://127.0.0.1:${port}/v1`, models: [], ...(accountId ? { accountId } : {}) });
    const { calls, log } = fake({ servers: [server(11434), server(1234, "acc")] });
    const items = await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(log.filter((l) => l.startsWith("add"))).toEqual(["add 11434"]);
    expect(items.find((i) => i.id === "servers")).toEqual({ id: "servers", state: "done", detail: "2 found" });
  });

  it("leaves parts that are already there alone", async () => {
    const { calls, log } = fake({
      hosts: [host("revit", { installed: { version: "1.0.0", folder: "x" } }), host("autocad", { installed: { version: "1.0.0", folder: "y" } })],
      ocr: "ready",
      model: { state: "installed", workerReady: true },
    });
    const items = await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(log).toEqual([]);
    expect(states(items)).toEqual({ servers: "skipped", revit: "done", autocad: "done", worker: "done", model: "done" });
  });

  it("updates an add-in that is installed but old", async () => {
    const { calls, log } = fake({ hosts: [host("revit", { installed: { version: "0.9.0", folder: "x" }, updateAvailable: true })], ocr: "ready", model: { state: "installed" } });
    await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(log).toEqual(["install revit"]);
  });

  it("skips what IT policy or this OS does not allow, with the reason", async () => {
    const { calls, log } = fake({ hosts: [host("revit", { allowed: false }), host("autocad", { canInstall: false, detail: "Windows only" })], ocr: "unavailable" });
    const items = await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(log).toEqual([]);
    expect(items.map((i) => [i.id, i.state, i.detail])).toEqual([
      ["servers", "skipped", "no server"],
      ["revit", "skipped", "policy"],
      ["autocad", "skipped", "Windows only"],
      ["worker", "skipped", undefined],
      ["model", "skipped", "needs worker"],
    ]);
    expect(everythingFinished(items)).toBe(true);
  });

  it("goes on after a failure and does not report the run as finished", async () => {
    const { calls, log } = fake({ throwOn: "revit" });
    const items = await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(log).toEqual(["install revit", "install autocad", "ocr.install", "model.install"]);
    expect(items.find((i) => i.id === "revit")).toEqual({ id: "revit", state: "failed", detail: "network down" });
    expect(everythingFinished(items)).toBe(false);
  });

  it("marks an install the Core refused as failed", async () => {
    const { calls } = fake({ installOk: false, ocr: "ready", model: { state: "installed" } });
    const items = await runSetupEverything(calls, () => {}, { text, sleep: noSleep });
    expect(states(items)).toMatchObject({ revit: "failed", autocad: "failed" });
  });

  it("stops between parts when the view is closed", async () => {
    const { calls, log } = fake();
    await runSetupEverything(calls, () => {}, { text, sleep: noSleep, stopped: () => log.length >= 1 });
    expect(log).toEqual(["install revit"]);
  });
});
