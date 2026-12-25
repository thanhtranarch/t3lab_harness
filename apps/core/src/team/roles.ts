/**
 * Who this PC's user is in the team (roadmap/aj-roles.md, RL03): reads roles/roles.json in the team
 * folder and looks up the Microsoft 365 account of the sign-in. No file, a broken file or a folder that
 * cannot be reached: no roles are in force and nothing is limited, as before roles existed.
 *
 * The file is read in the background (start, each team sync, every minute, team.roles), never inside a
 * permission decision: a network share that does not answer must not hold a tool call.
 */
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  featureById,
  featureOffMessage,
  isFeatureId,
  resolveFeature,
  type FeatureContext,
  type FeatureId,
  MAX_ROLES_FILE_BYTES,
  ROLES_FILE,
  fromLead,
  narrowByProject,
  parseRolesFile,
  resolveRole,
  roleAllows,
  rolePeople,
  roleRefusal,
  withPerson,
  type SetPerson,
  type ProjectPeople,
  type ResolvedRole,
  type RoleAction,
  type RolesFile,
  type TeamAccount,
  type TeamAuthor,
  type TeamRolesState,
} from "@t3lab/protocol";
import { PolicyError } from "../policy/policy.js";

export interface TeamRolesOptions {
  /** The team folder in force, or undefined while team sync is off here. */
  folder: () => string | undefined;
  /** The account of this PC's Microsoft 365 sign-in. */
  account: () => TeamAccount | undefined;
  /** The `people` block of a project's file (RL07). */
  projectPeople?: (projectId: string) => ProjectPeople | undefined;
  /** How often the file is read again (ms). */
  everyMs?: number;
}

/**
 * The features with their own setting that a role can hold off: the Core asks `featureOff` where it asks the IT policy.
 * The Owner's list does not lock the others (team sync, phones, CLI access, learning, week reminders): the page would
 * say off while they run. Team sync also brings the roles file, so a lock on it would lift itself.
 */
const HELD_OWN: ReadonlySet<FeatureId> = new Set<FeatureId>(["assistant", "assistant.push", "desktopControl", "codeMode", "webConnector"]);
const canHold = (id: FeatureId) => featureById(id).store !== "own" || HELD_OWN.has(id);

type Loaded = { roles?: RolesFile; file?: string; note?: string };

export class TeamRoles {
  private loaded: Loaded = {};
  /** Where the roles file is or would be, while a team folder is in use here. */
  private path: string | undefined;
  private reading: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly o: TeamRolesOptions) {}

  start(): void {
    this.stop();
    this.timer = setInterval(() => void this.refresh(), this.o.everyMs ?? 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Called when the file in force changes. */
  onChange(cb: () => void): void {
    this.listeners.add(cb);
  }

  /** Reads the file again. Never throws. A call during a read waits for that read and then reads again (the folder may be another one now). */
  refresh(): Promise<void> {
    const run = (this.reading ?? Promise.resolve()).then(async () => {
      const next = await this.read();
      if (JSON.stringify(next) === JSON.stringify(this.loaded)) return;
      this.loaded = next;
      if (next.note) console.error(`[core] ${next.file}: ${next.note}`);
      for (const l of this.listeners) l();
    });
    this.reading = run;
    return run;
  }

  private async read(): Promise<Loaded> {
    const folder = this.o.folder();
    this.path = folder ? join(folder, ROLES_FILE) : undefined;
    if (!folder) return {};
    const file = join(folder, ROLES_FILE);
    const unused = (why: string): Loaded => ({ file, note: `The roles file is not used, so everyone is a Member: ${why}` });
    try {
      if ((await stat(file)).size > MAX_ROLES_FILE_BYTES) return unused(`larger than ${MAX_ROLES_FILE_BYTES / 1024} KB`);
      const r = parseRolesFile(await readFile(file, "utf8"));
      return "error" in r ? unused(r.error) : { file, roles: r.roles };
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" ? {} : unused(err instanceof Error ? err.message : String(err));
    }
  }

  get inForce(): boolean {
    return !!this.loaded.roles;
  }

  /**
   * The roles file of the team folder in use, also when it is missing or broken: an agent that could
   * write it then would make its person the Owner.
   */
  file(): string | undefined {
    return this.path;
  }

  /** This PC's user; with a project, the role its people leave (never a higher one). */
  mine(projectId?: string | null): ResolvedRole {
    if (this.loaded.roles) {
      const mine = resolveRole(this.loaded.roles, this.o.account());
      const people = projectId ? this.o.projectPeople?.(projectId) : undefined;
      return people ? { ...mine, role: narrowByProject(mine.role, people, this.o.account()) } : mine;
    }
    return { role: "member", teams: [], why: this.loaded.note ? "bad-file" : "no-file" };
  }

  state(): TeamRolesState {
    const account = this.o.account();
    return { ...this.mine(), inForce: this.inForce, ...(this.loaded.file ? { file: this.loaded.file } : {}), ...(this.loaded.note ? { note: this.loaded.note } : {}), ...(account ? { account } : {}), ...(this.loaded.roles ? { people: rolePeople(this.loaded.roles) } : {}) };
  }

  /** Writes one person's role into the file (Owner only). Reads it first, so another change is not lost. */
  async setPerson(change: SetPerson): Promise<void> {
    await this.refresh();
    const { roles, file } = this.loaded;
    if (!roles || !file) throw new PolicyError(roleRefusal("editRoles"));
    this.require("editRoles");
    const next = withPerson(roles, change);
    if ("error" in next) throw new PolicyError(next.error);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(next.roles, null, 2)}\n`, "utf8");
    await rename(tmp, file);
    await this.refresh();
  }

  /** True when this PC's user may do it; always without a roles file in force. */
  allows(action: RoleAction, projectId?: string | null): boolean {
    return !this.inForce || roleAllows(this.mine(projectId).role, action);
  }

  /** Throws "Lead only", "Owner only" or "Member only" when the role does not allow it. */
  require(action: RoleAction, projectId?: string | null): void {
    if (!this.allows(action, projectId)) throw new PolicyError(roleRefusal(action));
  }

  /** The role layer of a feature switch (FT12): this PC's role and the Owner's off list; empty without a roles file in force. */
  featureLayer(id: FeatureId): Pick<FeatureContext, "role" | "team"> {
    if (!this.loaded.roles) return {};
    const team = (this.loaded.roles.features?.disable ?? []).filter((x) => !isFeatureId(x) || canHold(x));
    return { team, ...(canHold(id) ? { role: this.mine().role } : {}) };
  }

  /** Why the role layer keeps a feature off, whatever the user's switch says; undefined when it does not. */
  featureOff(id: FeatureId): string | undefined {
    const s = resolveFeature(id, { policy: {}, ...this.featureLayer(id) });
    return s.lockedBy === "role" ? featureOffMessage(s) : undefined;
  }

  requireFeature(id: FeatureId): void {
    const off = this.featureOff(id);
    if (off) throw new PolicyError(off);
  }

  /** True when a team item with this author may be taken (RL04); always without a roles file in force. */
  trusts(by: TeamAuthor): boolean {
    return !this.loaded.roles || fromLead(this.loaded.roles, by);
  }
}
