/**
 * disciplines.json (BIM focus plan, T08): the discipline profiles of the office (ARC, CnS, MEP,
 * Prefab and any the BIM manager adds). With no file, the four built-in profiles. Memory only when
 * there is no file path (tests). Written through a temporary file and a rename, like ops.json.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BUILTIN_DISCIPLINES, DisciplineProfileSchema, MAX_DISCIPLINES, type DisciplineProfile } from "@t3lab/protocol";
import { z } from "zod";

const DisciplinesFileSchema = z.object({ version: z.literal(1).default(1), profiles: z.array(DisciplineProfileSchema).max(MAX_DISCIPLINES) });

export class DisciplineError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const builtins = (): DisciplineProfile[] => structuredClone(BUILTIN_DISCIPLINES);

export class DisciplineStore {
  private profiles: DisciplineProfile[] = builtins();
  loadError: string | undefined;

  constructor(private readonly file: string | null) {
    if (!file || !existsSync(file)) return;
    try {
      const r = DisciplinesFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (r.success) this.profiles = r.data.profiles;
      else this.loadError = `disciplines.json was not loaded (the built-in profiles apply): ${r.error.issues[0]?.message ?? "invalid"}`;
    } catch (err) {
      this.loadError = `disciplines.json was not loaded (the built-in profiles apply): ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  list(): DisciplineProfile[] {
    return structuredClone(this.profiles);
  }

  get(id: string): DisciplineProfile | undefined {
    const p = this.profiles.find((x) => x.id === id);
    return p ? structuredClone(p) : undefined;
  }

  /** Adds a profile or replaces the one with the same id (it keeps its place in the list). */
  save(input: z.input<typeof DisciplineProfileSchema>): DisciplineProfile {
    const profile = DisciplineProfileSchema.parse(input);
    const i = this.profiles.findIndex((x) => x.id === profile.id);
    if (i < 0 && this.profiles.length >= MAX_DISCIPLINES) throw new DisciplineError("bad_request", `At most ${MAX_DISCIPLINES} discipline profiles`);
    const next = [...this.profiles];
    if (i >= 0) next[i] = profile;
    else next.push(profile);
    this.profiles = next;
    this.write();
    return structuredClone(profile);
  }

  remove(id: string): boolean {
    const next = this.profiles.filter((x) => x.id !== id);
    if (next.length === this.profiles.length) return false;
    this.profiles = next;
    this.write();
    return true;
  }

  /** Back to the built-in profiles: the file goes, so later built-in updates apply. */
  reset(): DisciplineProfile[] {
    this.profiles = builtins();
    if (this.file) rmSync(this.file, { force: true });
    this.loadError = undefined;
    return this.list();
  }

  private write(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, profiles: this.profiles }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}
