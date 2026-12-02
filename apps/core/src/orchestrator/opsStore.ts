/**
 * ops.json: the run limits of the RunScheduler (Settings → Run guards, "Several agents at once").
 * Memory only when there is no file (tests). Written through a temporary file and a rename.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_RUN_LIMITS, RunLimitsSchema, type RunLimits } from "@t3lab/protocol";
import { z } from "zod";

const OpsFileSchema = z.object({ limits: RunLimitsSchema.partial().default({}) });

export class OpsStore {
  private limits: RunLimits = { ...DEFAULT_RUN_LIMITS };
  loadError: string | undefined;

  constructor(private readonly file: string | null) {
    if (!file || !existsSync(file)) return;
    try {
      const r = OpsFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (r.success) this.limits = { ...DEFAULT_RUN_LIMITS, ...r.data.limits };
      else this.loadError = `ops.json was not loaded (the default run limits apply): ${r.error.issues[0]?.message ?? "invalid"}`;
    } catch (err) {
      this.loadError = `ops.json was not loaded (the default run limits apply): ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  getLimits(): RunLimits {
    return { ...this.limits };
  }

  setLimits(patch: Partial<RunLimits>): RunLimits {
    this.limits = RunLimitsSchema.parse({ ...this.limits, ...patch });
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ limits: this.limits }, null, 1));
      renameSync(tmp, this.file);
    }
    return this.getLimits();
  }
}
