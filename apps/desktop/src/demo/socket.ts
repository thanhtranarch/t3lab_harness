/**
 * The demo of a preview build: a WebSocket stand-in that answers the app's RPCs from data recorded
 * on a real Core (fixture.json, made by scripts/record-demo.mjs). Nothing leaves the browser and
 * nothing is saved: calls that were not recorded (sends, saves, applies) get a "demo" error.
 */
import type { BusEvent } from "@t3lab/protocol";
import { demoFeatureSwitches } from "./features";

export interface DemoFixture {
  /** Recorded answers per method: the params (without clientRequestId) and the result. */
  calls: Record<string, { params: unknown; result: unknown }[]>;
  /** Stored events per conversation, replayed on events.subscribe. */
  events: Record<string, BusEvent[]>;
  /** Answers computed from data in memory (the assistant's, today.ts), asked before `calls`. */
  live?: (method: string, params: unknown) => { result: unknown } | undefined;
}

const DEMO_ERROR = { code: "demo", message: "This is a demo with sample data: nothing is sent or saved. Install T3Lab Harness on your PC to use it." };

/** Same value, any key order. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => k !== "clientRequestId").sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** The recorded answer for a call: the same params, else the first answer of the method. */
export function answer(fx: DemoFixture, method: string, params: unknown): { result: unknown } | undefined {
  const list = fx.calls[method];
  if (!list?.length) return undefined;
  const key = stable(params);
  return list.find((c) => stable(c.params) === key) ?? (READS.test(method) ? list[0] : undefined);
}

/** Reads may fall back to another recorded answer of the same method; anything else may not. */
const READS = /\.(get|list|status|stats|events|profile|subscribe|search|scores|table|catalog|info|limits|snapshot|describe|summary)$|^(policy|network|permissions|agents|providers|models|prices|team|devices|uiSettings|guards|changeset|context)\./;

export function demoSocket(fx: DemoFixture, controls?: {
  answer: (method: string, params: unknown) => { result: unknown } | undefined;
  watch: (receive: (event: BusEvent) => void) => () => void;
}): typeof WebSocket {
  const features = demoFeatureSwitches();
  class DemoSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 0;
    onopen: ((e: Event) => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onclose: ((e: CloseEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;

    private subscriptions = new Set<string>();
    private off: (() => void) | undefined;

    constructor(_url: string) {
      this.off = controls?.watch((event) => {
        if (this.subscriptions.has(event.conversationId)) this.push({ type: "event", event });
      });
      setTimeout(() => {
        if (this.readyState === 3) return;
        this.readyState = 1;
        this.onopen?.(new Event("open"));
      }, 0);
    }

    private push(data: unknown) {
      setTimeout(() => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(data) })), 0);
    }

    send(raw: string) {
      const { id, method, params } = JSON.parse(raw) as { id: number; method: string; params: unknown };
      const switched = features.answer(method, params);
      const off = features.refusal(method);
      const hit = off ? undefined : controls?.answer(method, params) ?? fx.live?.(method, params) ?? switched ?? answer(fx, method, params);
      this.push(hit ? { id, result: features.adjust(method, hit.result) } : { id, error: off ?? DEMO_ERROR });
      // As the Core: the new list goes to the app, so the rail and the tabs follow the switch.
      if (switched?.changed) this.push({ type: "features", state: switched.result });
      if (method === "events.subscribe") {
        const p = params as { conversationId: string; afterSeq?: number };
        this.subscriptions.add(p.conversationId);
        for (const event of fx.events[p.conversationId] ?? []) if (event.seq > (p.afterSeq ?? 0)) this.push({ type: "event", event });
      } else if (method === "events.unsubscribe") {
        this.subscriptions.delete((params as { conversationId: string }).conversationId);
      }
    }

    close() {
      this.readyState = 3;
      this.off?.();
    }

    addEventListener() {}
    removeEventListener() {}
  }
  return DemoSocket as unknown as typeof WebSocket;
}
