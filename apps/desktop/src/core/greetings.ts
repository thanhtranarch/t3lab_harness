import type { MessageKey } from "../i18n";

/**
 * The headline of an empty chat: a short greeting picked once per new chat, from lines for the
 * time of day and general BIM lines. The text is in the `greet` namespace of en.ts and vi.ts.
 */
export const GREETINGS = {
  morning: ["greet.morning1", "greet.morning2"],
  afternoon: ["greet.afternoon1", "greet.afternoon2"],
  evening: ["greet.evening1", "greet.evening2"],
  any: ["greet.any1", "greet.any2", "greet.any3", "greet.any4", "greet.any5", "greet.any6", "greet.any7", "greet.any8", "greet.any9", "greet.any10"],
} as const satisfies Record<string, readonly MessageKey[]>;

export const ALL_GREETINGS: readonly MessageKey[] = Object.values(GREETINGS).flat();

/** Morning 05–11, afternoon 12–17, evening 18–04. */
export function partOfDay(hour: number): "morning" | "afternoon" | "evening" {
  return hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening";
}

/** One greeting for the hour: the time-of-day lines and the general ones. */
export function pickGreeting(hour: number, random: () => number = Math.random): MessageKey {
  const pool = [...GREETINGS[partOfDay(hour)], ...GREETINGS.any];
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}
