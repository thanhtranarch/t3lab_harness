import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentProfile, ProfileVersion } from "@t3lab/protocol";

export const DEFAULT_TUNING = { reasoning: "off", instructions: "", maxSteps: 16, toolResultChars: 50_000 } as const;

/**
 * Versions of the native agent's profile. Every change is a new version, so the
 * user can always go back; nothing is changed without a call from the UI.
 */
export class ProfileStore {
  private history: ProfileVersion[] = [];

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const data = JSON.parse(readFileSync(file, "utf8")) as { history?: ProfileVersion[] };
      this.history = Array.isArray(data.history) ? data.history : [];
    } catch {
      // first start, or an unreadable file: start empty
    }
  }

  current(): ProfileVersion | null {
    return this.history.at(-1) ?? null;
  }

  list(): ProfileVersion[] {
    return [...this.history].reverse();
  }

  set(profile: AgentProfile, source: string): ProfileVersion {
    const v: ProfileVersion = { version: (this.current()?.version ?? 0) + 1, profile: { ...profile }, at: new Date().toISOString(), source };
    this.history.push(v);
    if (this.history.length > 100) this.history.splice(0, this.history.length - 100);
    this.save();
    return v;
  }

  /** Makes the version before the current one current again, as a new version. */
  undo(): ProfileVersion | null {
    const prev = this.history.at(-2);
    if (!prev) return null;
    return this.set(prev.profile, `undo to version ${prev.version}`);
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ history: this.history }, null, 1));
  }
}
