import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentRuntimeSettings } from "@t3lab/protocol";

interface Saved {
  enabled: Record<string, boolean>;
  /** When the user accepted each agent's notice (ISO time). */
  noticeAccepted: Record<string, string>;
  /** "Can be delegated to" (Hub, 5.4), per agent id; missing means the default. */
  delegatable: Record<string, boolean>;
  /** The program path and environment variables of an external agent (agents.setRuntime), per agent id. */
  runtime: Record<string, AgentRuntimeSettings>;
}

/** The user's per-agent switches (the kill switch, "can be delegated to") and accepted notices, in the data folder. */
export class AgentStateStore {
  private data: Saved = { enabled: {}, noticeAccepted: {}, delegatable: {}, runtime: {} };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const d = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
      this.data = { enabled: d.enabled ?? {}, noticeAccepted: d.noticeAccepted ?? {}, delegatable: d.delegatable ?? {}, runtime: d.runtime ?? {} };
    } catch {
      // first start
    }
  }

  enabled(id: string, fallback: boolean): boolean {
    return this.data.enabled[id] ?? fallback;
  }

  noticeAccepted(id: string): boolean {
    return !!this.data.noticeAccepted[id];
  }

  set(id: string, enabled: boolean, acceptNotice: boolean): void {
    this.data.enabled[id] = enabled;
    if (acceptNotice) this.data.noticeAccepted[id] = new Date().toISOString();
    this.save();
  }

  delegatable(id: string, fallback: boolean): boolean {
    return this.data.delegatable[id] ?? fallback;
  }

  setDelegatable(id: string, on: boolean): void {
    this.data.delegatable[id] = on;
    this.save();
  }

  /** What the user set for an agent's program and environment, or undefined. */
  runtime(id: string): AgentRuntimeSettings | undefined {
    return this.data.runtime[id];
  }

  /** Replaces the agent's runtime settings; undefined (or an empty one) clears them. */
  setRuntime(id: string, r: AgentRuntimeSettings | undefined): void {
    const before = this.data.runtime[id];
    if (r && (r.program || (r.env && Object.keys(r.env).length))) this.data.runtime[id] = r;
    else delete this.data.runtime[id];
    try {
      this.save();
    } catch (err) {
      if (before) this.data.runtime[id] = before;
      else delete this.data.runtime[id];
      throw err;
    }
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}
