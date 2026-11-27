import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

interface Saved {
  enabled: Record<string, boolean>;
  /** When the user accepted each agent's notice (ISO time). */
  noticeAccepted: Record<string, string>;
  /** "Can be delegated to" (Hub, 5.4), per agent id; missing means the default. */
  delegatable: Record<string, boolean>;
}

/** The user's per-agent switches (the kill switch, "can be delegated to") and accepted notices, in the data folder. */
export class AgentStateStore {
  private data: Saved = { enabled: {}, noticeAccepted: {}, delegatable: {} };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const d = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
      this.data = { enabled: d.enabled ?? {}, noticeAccepted: d.noticeAccepted ?? {}, delegatable: d.delegatable ?? {} };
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

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}
