/**
 * Replay of a finished run (docs/architecture.md 5.7): steps through its stored events with a
 * scrubber. Read-only: it only chooses how many events the graph, the sequence and the chat show;
 * nothing is sent to the Core and nothing runs again.
 */
import { orderEvents, type BusEvent, type RunStartedPayload } from "@t3lab/protocol";
import { t } from "../i18n";

export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export interface ReplayState {
  runId: string;
  /** Events of the chat before the run: always shown. */
  before: BusEvent[];
  /** The run's events and those of the runs it started (child chats too), in order. */
  steps: BusEvent[];
  /** How many of `steps` are shown (0 … steps.length). */
  cursor: number;
  playing: boolean;
  speed: ReplaySpeed;
}

export type ReplayAction =
  | { type: "play" }
  | { type: "pause" }
  | { type: "toggle" }
  | { type: "step"; by: number }
  | { type: "seek"; to: number }
  | { type: "speed"; speed: ReplaySpeed }
  | { type: "tick" };

/** Root runs of a chat that ended (the ones a replay can show), newest last. */
export function finishedRuns(events: readonly BusEvent[], conversationId: string): { runId: string; label: string; at: string }[] {
  const ends = new Set(events.filter((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled").map((e) => e.runId));
  return events
    .filter((e) => e.type === "run.started" && e.conversationId === conversationId && !(e.payload as RunStartedPayload).parent && e.runId && ends.has(e.runId))
    .map((e, i) => ({ runId: e.runId!, label: t("run.replayLabel", { n: i + 1, agent: e.to?.label ?? t("run.agentWord") }), at: e.ts }));
}

/** The runs a run started, found through their run.started parent links. */
export function runFamily(events: readonly BusEvent[], runId: string): Set<string> {
  const keep = new Set([runId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of events) {
      if (e.type !== "run.started" || !e.runId || keep.has(e.runId)) continue;
      const parent = (e.payload as RunStartedPayload).parent?.runId;
      if (parent && keep.has(parent)) {
        keep.add(e.runId);
        grew = true;
      }
    }
  }
  return keep;
}

/** Starts a replay of one run of the chat; events from child chats are part of its steps. */
export function startReplay(events: readonly BusEvent[], conversationId: string, runId: string): ReplayState {
  const all = orderEvents(events.filter((e) => e.type !== "message.delta" && e.type !== "reasoning.delta"));
  const family = runFamily(all, runId);
  const first = all.findIndex((e) => e.runId === runId);
  // The user's message comes just before run.started and belongs to the run.
  const before = all.slice(0, Math.max(0, first)).filter((e) => e.conversationId === conversationId && !(e.runId && family.has(e.runId)));
  const steps = all.filter((e) => e.runId && family.has(e.runId));
  return { runId, before, steps, cursor: 0, playing: false, speed: 1 };
}

export function replayReducer(s: ReplayState, a: ReplayAction): ReplayState {
  const clamp = (n: number) => Math.max(0, Math.min(s.steps.length, Math.round(n)));
  switch (a.type) {
    case "play":
      // Play from the start again when at the end.
      return { ...s, playing: s.steps.length > 0, cursor: s.cursor >= s.steps.length ? 0 : s.cursor };
    case "pause":
      return { ...s, playing: false };
    case "toggle":
      return replayReducer(s, { type: s.playing ? "pause" : "play" });
    case "step":
      return { ...s, playing: false, cursor: clamp(s.cursor + a.by) };
    case "seek":
      return { ...s, playing: false, cursor: clamp(a.to) };
    case "speed":
      return { ...s, speed: a.speed };
    case "tick": {
      if (!s.playing) return s;
      const cursor = clamp(s.cursor + 1);
      return { ...s, cursor, playing: cursor < s.steps.length };
    }
  }
}

/** Wait before the next step while playing: the real gap between the events, faster with speed, kept between 80 ms and 1.5 s. */
export function replayDelay(s: ReplayState): number {
  const prev = s.steps[s.cursor - 1];
  const next = s.steps[s.cursor];
  const gap = prev && next ? Math.max(0, Date.parse(next.ts) - Date.parse(prev.ts)) : 400;
  return Math.round(Math.min(1500, Math.max(80, gap)) / s.speed);
}

/** The events shown at the cursor: the chat before the run, then the steps so far. */
export function replayEvents(s: ReplayState): BusEvent[] {
  return [...s.before, ...s.steps.slice(0, s.cursor)];
}

/** "00:04.2 of 00:12.0": time of the cursor from the run's first event. */
export function replayClock(s: ReplayState): { at: number; total: number } {
  const t0 = s.steps[0] ? Date.parse(s.steps[0].ts) : 0;
  const at = s.cursor > 0 ? Date.parse(s.steps[s.cursor - 1]!.ts) - t0 : 0;
  const total = s.steps.length ? Date.parse(s.steps[s.steps.length - 1]!.ts) - t0 : 0;
  return { at: Math.max(0, at), total: Math.max(0, total) };
}
