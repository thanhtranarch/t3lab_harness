import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ticker } from "./viewActive";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), "utf8");

describe("Hidden views do not poll", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("a ticker runs only while it is on, and catches up once when it comes back", () => {
    let calls = 0;
    const t = new Ticker(() => calls++, 5000);
    // Never switched on (the view was never on screen): no call, however long.
    vi.advanceTimersByTime(60_000);
    expect(calls).toBe(0);
    expect(t.running).toBe(false);
    // On screen: every 5 s, not at once (the view loads its data itself when it opens).
    t.set(true);
    expect(calls).toBe(0);
    vi.advanceTimersByTime(15_000);
    expect(calls).toBe(3);
    // Hidden: nothing, and no timer is left behind.
    t.set(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(calls).toBe(3);
    // Shown again: once at once (what was missed), then at its interval.
    t.set(true);
    expect(calls).toBe(4);
    vi.advanceTimersByTime(5000);
    expect(calls).toBe(5);
    t.set(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("switching on twice keeps one timer", () => {
    let calls = 0;
    const t = new Ticker(() => calls++, 1000);
    t.set(true);
    t.set(true);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(3000);
    expect(calls).toBe(3);
    t.set(false);
  });

  it("no view starts a repeating timer of its own: it goes through useActiveInterval, or sits behind the view's active guard", () => {
    const dir = join(here, "../views");
    /** The few timers left in views, each with the guard that stops it while its view is hidden. */
    const guarded: Record<string, RegExp> = {
      // A 50 ms tick inside one measurement the person starts; it ends with the measurement.
      "DiagnosticsSettings.tsx": /const tick = setInterval\(\(\) => \{\s+const now = performance\.now\(\);/,
      "WelcomeView.tsx": /if \(!pairing \|\| !active\) return;\s+const tick = setInterval\(/,
      "SchedulesView.tsx": /if \(!active\) return;\s+void loadLists\(\);\s+const timer = setInterval\(\(\) => void loadLists\(\), SAFETY_REFRESH_MS\);/,
      "ProvidersPanel.tsx": /if \(!active\) return;[\s\S]{0,600}const timer = setInterval\(load, 1500\);\s+return \(\) => clearInterval\(timer\);\s+\}, \[core, active\]\);/,
    };
    const found: string[] = [];
    for (const f of readdirSync(dir)) {
      if (!/\.tsx?$/.test(f) || /\.test\./.test(f)) continue;
      const src = readFileSync(join(dir, f), "utf8");
      if (!/\bsetInterval\(/.test(src)) continue;
      found.push(f);
      expect(guarded[f], `${f} starts a timer outside useActiveInterval`).toBeDefined();
      expect(src, f).toMatch(guarded[f]!);
    }
    expect(found.sort()).toEqual(Object.keys(guarded).sort());
  });

  it("the Connections 5 s poll, the Inbox clock and the Chat run clock stop with their view", () => {
    const conn = read("../views/ConnectionsView.tsx");
    expect(conn).toMatch(/useActiveInterval\(\(\) => \{\s+if \(!document\.hidden\) loadSummary\(\);\s+\}, SUMMARY_EVERY_MS\);/);
    const inbox = read("./inboxState.ts");
    expect(inbox).toMatch(/if \(!shown\) return;\s+setNow\(new Date\(\)\);\s+const timer = setInterval\(/);
    const app = read("../App.tsx");
    expect(app).toContain('useInboxSource(client, view === "chat" ? conversationId : undefined, view === "inbox")');
    // Chat is not one of the kept views: it gets the same "on screen" signal from the app.
    expect(app).toContain('<ViewActiveContext.Provider value={view === "chat"}>');
  });
});
