import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The display names the user gave provider accounts (provider.rename), by account id, in
 * account-names.json in the data folder (memory only until `load` is given a file). An account
 * without an entry shows its default label. A broken file is set aside, not lost.
 */
export class AccountLabels {
  private names = new Map<string, string>();
  private file: string | undefined;
  loadError: string | undefined;

  load(file: string): void {
    this.file = file;
    if (!existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { names?: unknown };
      if (!body.names || typeof body.names !== "object" || Array.isArray(body.names)) throw new Error("no names list");
      for (const [id, label] of Object.entries(body.names)) if (typeof label === "string" && label.trim()) this.names.set(id, label.trim().slice(0, 80));
    } catch (err) {
      const aside = `${file}.bad`;
      this.loadError = `account-names.json could not be read (${err instanceof Error ? err.message : String(err)}). It was renamed to ${aside}`;
      try {
        renameSync(file, aside);
      } catch {
        // Keep going with no names; the next save writes a new file.
      }
      this.names = new Map();
    }
  }

  get(id: string): string | undefined {
    return this.names.get(id);
  }

  /** Sets the name, or with an empty one goes back to the default. Not kept when the file cannot be written. */
  set(id: string, label: string): void {
    const before = this.names.get(id);
    if (label) this.names.set(id, label);
    else this.names.delete(id);
    try {
      this.save();
    } catch (err) {
      if (before === undefined) this.names.delete(id);
      else this.names.set(id, before);
      throw err;
    }
  }

  /** Forgets the name of an account that is gone for good. */
  forget(id: string): void {
    if (!this.names.delete(id)) return;
    try {
      this.save();
    } catch {
      // The entry is harmless: ids of removed servers are never used again.
    }
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ names: Object.fromEntries(this.names) }, null, 1));
    renameSync(tmp, this.file);
  }
}
