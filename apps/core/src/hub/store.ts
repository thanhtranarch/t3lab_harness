/**
 * Hub 2 data in the data folder, as JSON files (no database migration): saved pipelines
 * (pipelines.json) and the Hub settings (hub.json: the delegate model). Memory only in tests.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_HUB_SETTINGS, HubSettingsSchema, PipelineInputSchema, type HubSettings, type Pipeline, type PipelineInput } from "@t3lab/protocol";
import { ulid } from "ulid";

function readJson(file: string | undefined): unknown {
  if (!file) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined; // first start, or a broken file (left as it is until the next save)
  }
}

function writeJson(file: string | undefined, data: unknown): void {
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 1));
  renameSync(tmp, file);
}

export class PipelineStore {
  private items: Pipeline[] = [];

  constructor(private readonly file?: string) {
    const raw = readJson(file) as { pipelines?: unknown[] } | undefined;
    for (const p of raw?.pipelines ?? []) {
      const ok = PipelineInputSchema.safeParse(p);
      const x = p as Partial<Pipeline>;
      if (ok.success && typeof x.id === "string") this.items.push({ ...ok.data, id: x.id, createdAt: x.createdAt ?? new Date().toISOString(), updatedAt: x.updatedAt ?? new Date().toISOString() });
    }
  }

  list(): Pipeline[] {
    return this.items.map((p) => structuredClone(p));
  }

  get(id: string): Pipeline | undefined {
    const p = this.items.find((x) => x.id === id);
    return p && structuredClone(p);
  }

  save(input: PipelineInput): Pipeline {
    const p = PipelineInputSchema.parse(input);
    const now = new Date().toISOString();
    const cur = p.id ? this.items.find((x) => x.id === p.id) : undefined;
    const saved: Pipeline = { id: cur?.id ?? p.id ?? `pl_${ulid()}`, name: p.name, steps: p.steps, createdAt: cur?.createdAt ?? now, updatedAt: now };
    this.items = cur ? this.items.map((x) => (x.id === saved.id ? saved : x)) : [...this.items, saved];
    writeJson(this.file, { pipelines: this.items });
    return structuredClone(saved);
  }

  delete(id: string): boolean {
    const n = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== n) writeJson(this.file, { pipelines: this.items });
    return this.items.length !== n;
  }
}

export class HubSettingsStore {
  private data: HubSettings = { ...DEFAULT_HUB_SETTINGS };

  constructor(private readonly file?: string) {
    const ok = HubSettingsSchema.safeParse(readJson(file));
    if (ok.success) this.data = ok.data;
  }

  get(): HubSettings {
    return structuredClone(this.data);
  }

  set(s: HubSettings): HubSettings {
    this.data = HubSettingsSchema.parse(s);
    writeJson(this.file, this.data);
    return this.get();
  }
}
