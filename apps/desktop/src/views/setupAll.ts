/**
 * Set up everything (roadmap V06): one click on the setup screen installs, one after another, all the
 * parts this PC can take that are missing:
 *
 *  0. the model servers already running on this PC (Ollama, LM Studio, llama.cpp, vLLM), found on
 *     127.0.0.1 and added, so their models are in the model picker;
 *  1. the Revit and AutoCAD add-ins (`hostAddins.install`, per user, no admin), when IT policy allows them;
 *  2. the knowledge worker that reads files (`ocr.install`, a private Python environment in the data folder);
 *  3. the local search model (`knowledge.installLocalModel`, a pinned download from Hugging Face, SHA-256 checked).
 *
 * Everything lands in this Windows user's folders and stays on the PC: no key, no project data and no
 * file goes to the web. AI keys are not part of it: the user adds them in Connections (OS keychain).
 * A part that is already there is "done", one that cannot run here is "skipped" with the reason, and a
 * failure does not stop the parts after it. Pure apart from `call` and `sleep`, so it is tested with fakes.
 */
import type { FoundServer, HostAddinId, HostAddinResult, HostAddinStatus, LocalModelStatus, LocalServerScan, OcrStatus } from "@t3lab/protocol";

export type EverythingId = HostAddinId | "servers" | "worker" | "model";
export type EverythingState = "waiting" | "working" | "done" | "skipped" | "failed";

export interface EverythingItem {
  id: EverythingId;
  state: EverythingState;
  /** Why it was skipped or failed, or what to do next (restart Revit). */
  detail?: string;
  /** 0–100 while a download reports its progress. */
  percent?: number;
}

/** The few Core calls this uses, typed as the Core client types them. */
export interface EverythingCalls {
  /** Asks the usual ports of 127.0.0.1 only. */
  findServers(): Promise<LocalServerScan>;
  addServer(server: FoundServer): Promise<unknown>;
  hostStatus(): Promise<HostAddinStatus[]>;
  hostInstall(id: HostAddinId): Promise<HostAddinResult>;
  ocrStatus(): Promise<OcrStatus>;
  ocrInstall(): Promise<OcrStatus>;
  modelStatus(): Promise<LocalModelStatus>;
  modelInstall(): Promise<LocalModelStatus>;
}

export interface EverythingOptions {
  sleep?: (ms: number) => Promise<void>;
  /** How often a running install is asked for its state. */
  pollMs?: number;
  /** A worker or model install that runs longer than this is reported as failed (the install itself goes on). */
  timeoutMs?: number;
  /** Text for the reasons the Core does not give itself. */
  text: { restart: (app: string) => string; installFailed: string; notAllowed: string; needsWorker: string; timedOut: string; noServer: string; servers: (count: number) => string };
  /** Stop between parts (the view was closed). */
  stopped?: () => boolean;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The rows shown before the run starts: the model servers, the add-ins this Core knows, then the worker and the model. */
export function everythingItems(hosts: readonly Pick<HostAddinStatus, "id">[]): EverythingItem[] {
  return [{ id: "servers", state: "waiting" }, ...hosts.map((h) => ({ id: h.id, state: "waiting" as const })), { id: "worker", state: "waiting" }, { id: "model", state: "waiting" }];
}

/** True when every part is done or cannot be done here: the button has nothing left to do. */
export const everythingFinished = (items: readonly EverythingItem[]): boolean =>
  items.length > 0 && items.every((i) => i.state === "done" || i.state === "skipped");

/**
 * Runs the parts in order. `update` gets the whole list after each change. Never throws: a part that
 * throws is marked failed and the next one runs.
 */
export async function runSetupEverything(calls: EverythingCalls, update: (items: EverythingItem[]) => void, o: EverythingOptions): Promise<EverythingItem[]> {
  const sleep = o.sleep ?? pause;
  const pollMs = o.pollMs ?? 1000;
  const timeoutMs = o.timeoutMs ?? 45 * 60_000;
  let hosts: HostAddinStatus[] = [];
  try {
    hosts = await calls.hostStatus();
  } catch {
    hosts = [];
  }
  let items = everythingItems(hosts);
  const set = (id: EverythingId, patch: Omit<EverythingItem, "id">) => {
    items = items.map((i) => (i.id === id ? { id, ...patch } : i));
    update(items);
  };
  update(items);

  // 0. Model servers that run now: add the ones the app does not have yet.
  set("servers", { state: "working" });
  try {
    const { servers } = await calls.findServers();
    for (const s of servers) if (!s.accountId) await calls.addServer(s);
    set("servers", servers.length ? { state: "done", detail: o.text.servers(servers.length) } : { state: "skipped", detail: o.text.noServer });
  } catch (e) {
    set("servers", { state: "failed", detail: message(e) });
  }

  // 1. Add-ins: install the missing ones and update the old ones.
  for (const h of hosts) {
    if (o.stopped?.()) return items;
    if (h.installed && !h.updateAvailable) { set(h.id, { state: "done" }); continue; }
    if (!h.canInstall) { set(h.id, { state: "skipped", ...(h.detail ? { detail: h.detail } : {}) }); continue; }
    if (!h.allowed) { set(h.id, { state: "skipped", detail: o.text.notAllowed }); continue; }
    set(h.id, { state: "working" });
    try {
      const r = await calls.hostInstall(h.id);
      if (!r.ok) set(h.id, { state: "failed", detail: o.text.installFailed });
      else set(h.id, { state: "done", ...(r.restartHost ? { detail: o.text.restart(r.status.app) } : {}) });
    } catch (e) {
      set(h.id, { state: "failed", detail: message(e) });
    }
  }

  // 2. The knowledge worker (Python), which the search model needs.
  if (o.stopped?.()) return items;
  let workerReady = false;
  try {
    let st = await calls.ocrStatus();
    if (st.state === "unavailable") set("worker", { state: "skipped", ...(st.detail ? { detail: st.detail } : {}) });
    else if (st.state === "ready" || st.state === "running") { workerReady = true; set("worker", { state: "done" }); }
    else {
      set("worker", { state: "working" });
      if (st.state === "not-installed") st = await calls.ocrInstall();
      const end = Date.now() + timeoutMs;
      while (st.state === "installing" && Date.now() < end && !o.stopped?.()) {
        await sleep(pollMs);
        st = await calls.ocrStatus();
      }
      if (st.state === "ready" || st.state === "running") { workerReady = true; set("worker", { state: "done" }); }
      else if (st.state === "installing") set("worker", { state: "failed", detail: o.text.timedOut });
      else set("worker", { state: "failed", detail: st.error ?? st.detail ?? o.text.installFailed });
    }
  } catch (e) {
    set("worker", { state: "failed", detail: message(e) });
  }

  // 3. The local search model.
  if (o.stopped?.()) return items;
  try {
    let st = await calls.modelStatus();
    if (st.state === "installed") set("model", { state: "done" });
    else if (st.state === "unavailable") set("model", { state: "skipped", ...(st.detail ? { detail: st.detail } : {}) });
    else if (!workerReady && !st.workerReady) set("model", { state: "skipped", detail: o.text.needsWorker });
    else {
      const progress = (s: LocalModelStatus) => (s.done !== undefined && s.bytes ? { percent: Math.min(100, Math.round((s.done / s.bytes) * 100)) } : {});
      set("model", { state: "working" });
      if (st.state === "not-installed") st = await calls.modelInstall();
      const end = Date.now() + timeoutMs;
      while (st.state === "downloading" && Date.now() < end && !o.stopped?.()) {
        set("model", { state: "working", ...progress(st) });
        await sleep(pollMs);
        st = await calls.modelStatus();
      }
      if (st.state === "installed") set("model", { state: "done" });
      else if (st.state === "downloading") set("model", { state: "failed", detail: o.text.timedOut });
      else set("model", { state: "failed", detail: st.error ?? st.detail ?? o.text.installFailed });
    }
  } catch (e) {
    set("model", { state: "failed", detail: message(e) });
  }
  return items;
}
