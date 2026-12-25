/**
 * Team sync through a shared folder (v2; packages/protocol/src/team.ts has the folder layout).
 *
 * Each item is compared three ways: this PC's current data, the team folder's envelope, and what
 * both were at the last sync (`TeamItemState`). Only the side that changed moves. When both changed,
 * the last writer wins (this PC's file time against the envelope's `at`); the version that lost is
 * kept as a conflict copy in <data>/team-conflicts and shown in Settings → Team.
 * "follow" never writes to the folder: the team's version always wins there (an edit made here
 * to a team item is kept as a conflict copy). "publish" also writes this PC's changes.
 *
 * Writing is refused for any item that holds a secret the Core knows, a value that looks like a
 * key, or a path of this PC (the home and data folders): nothing like that reaches the folder.
 * A file in the folder that cannot be read, does not match its schema or its hash is not used and is
 * listed with the reason; the item is left as it is on this PC until the file is good again.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile, rename, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { dirname, isAbsolute, join, win32 } from "node:path";
import {
  DEFAULT_TEAM_SETTINGS,
  MAX_TEAM_ITEM_BYTES,
  POLICY_OFF_MESSAGE,
  TEAM_DATA_SCHEMAS,
  TEAM_FOLDER_FILE,
  TEAM_ITEM_KINDS,
  TEAM_KEY,
  TeamEnvelopeSchema,
  TeamFolderMarkerSchema,
  TeamSettingsSchema,
  TeamExtensionDataSchema,
  canonicalJson,
  policyAllowsTeamPublish,
  policyAllowsTeamSync,
  type ItPolicy,
  type TeamAccount,
  type TeamAuthor,
  type TeamConflict,
  CREDENTIAL_PATTERNS,
  scanLine,
  scanRefusal,
  scanValues,
  type TeamEnvelope,
  type TeamExtensionData,
  type TeamItemInfo,
  type TeamItemKind,
  type TeamOfferedExtension,
  type TeamRole,
  type TeamSettings,
  type TeamState,
  type TeamSyncProblem,
  type TeamSyncResult,
} from "@t3lab/protocol";
import { PolicyError } from "../policy/policy.js";

export class TeamError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

/** SHA-256 of the canonical JSON: the same data gives the same hash on every PC. */
export const teamHash = (data: unknown): string => createHash("sha256").update(canonicalJson(data ?? null)).digest("hex");

/** One item as it is on this PC, in its shared form. */
export interface LocalItem {
  label: string;
  data: unknown;
  /** When it last changed here (ms), for "last writer wins". */
  changedAt?: number;
}

/** Reads and writes one kind of item on this PC. */
export interface TeamAdapter {
  kind: TeamItemKind;
  list(): Map<string, LocalItem>;
  /** False for an item that has no place on this PC (a project that is not linked here): it is left alone. */
  accepts?(key: string): boolean;
  apply(key: string, data: unknown, label: string): void;
  remove(key: string): void;
  /** Never written here by sync: listed as offered, the user adds it (extensions run programs). */
  offerOnly?: boolean;
}

interface ItemState {
  version: number;
  /** The envelope's hash at the last sync. */
  hash: string;
  /** This PC's data hash right after the last sync (undefined: the item was not here). */
  localHash?: string;
}

interface SeenItem {
  label: string;
  version: number;
  by: TeamAuthor;
  at: string;
  deleted?: boolean;
  /** Not taken here: its author is not a Lead or Owner in roles.json (RL04). */
  notFromLead?: boolean;
}

interface StateFile {
  settings: TeamSettings;
  items: Record<string, ItemState>;
  seen: Record<string, SeenItem>;
  offered: TeamOfferedExtension[];
  lastSync?: TeamSyncResult;
}

interface ConflictFile extends TeamConflict {
  data: unknown;
}


function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
    out.push(k);
    strings(x, out);
  }
  return out;
}

/** Why an item must not be written to the team folder, or undefined when it may. */
export function whyNotShareable(data: unknown, opts: { isSecret?: (s: string) => boolean; localPaths?: string[] }): string | undefined {
  const paths = (opts.localPaths ?? []).filter((p) => p.length >= 4).map((p) => p.replace(/[\\/]+$/, "").toLowerCase());
  for (const s of strings(data)) {
    if (opts.isSecret?.(s)) return "it holds a key or password this app uses";
    for (const [re, what] of CREDENTIAL_PATTERNS) if (re.test(s)) return `it looks like it holds ${what}`;
    const low = s.toLowerCase();
    const both = [low, low.replace(/\//g, "\\"), low.replace(/\\/g, "/")];
    for (const p of paths) if (both.some((x) => x.includes(p) || x.includes(p.replace(/\\/g, "/")))) return `it holds a folder of this PC (${p})`;
  }
  return undefined;
}

/** The Windows user and PC name this PC writes as "changed by". */
export function localAuthor(env: NodeJS.ProcessEnv = process.env): TeamAuthor {
  let user = env.USERNAME || env.USER || "";
  try {
    user ||= userInfo().username;
  } catch {
    // no user database (containers)
  }
  return { user: user || "unknown", machine: env.COMPUTERNAME || hostname() || "unknown" };
}

/** What the roles file (roles.ts) decides for a sync. */
export interface TeamSyncRoles {
  refresh(): Promise<void>;
  readonly inForce: boolean;
  allows(action: "publish" | "offerToTeam"): boolean;
  /** The author of an item is a Lead or Owner. */
  trusts(by: TeamAuthor): boolean;
}

export interface TeamSyncOptions {
  /** team-sync.json in the data folder; null keeps everything in memory (tests of the Core). */
  file: string | null;
  /** <data>/team-conflicts; null keeps conflict copies in memory. */
  conflictsDir: string | null;
  adapters: TeamAdapter[];
  /** The IT policy in force. */
  policy: () => ItPolicy;
  me?: TeamAuthor;
  /** The Microsoft 365 account of this PC, written with "changed by" (RL02). */
  account?: () => TeamAccount | undefined;
  /** Roles in the team folder (RL03 to RL05). None: nobody is limited. */
  roles?: TeamSyncRoles;
  /** True for a secret value the Core has read (the masker). */
  isSecret?: (s: string) => boolean;
  /** Folders of this PC that must never be written to the team folder (home, data folder). */
  localPaths?: string[];
  now?: () => Date;
  /** Adds an offered extension (the server saves it with empty secrets). */
  addExtension?: (data: TeamExtensionData) => Promise<void>;
  /** Waits after a change before pushing (ms). */
  debounceMs?: number;
  /** Runs after each sync that reached the folder (team learning, LM28). Its errors are problems of the sync. */
  afterSync?: () => Promise<void>;
  /** Team learning on a lead's PC: offers waiting and files not used (LM28). */
  learning?: () => { waiting: number; problems: TeamSyncProblem[] } | undefined;
}

/** A full path: C:\…, \\server\share\… or /…. */
const absolute = (p: string) => isAbsolute(p) || win32.isAbsolute(p);

export class TeamSync {
  private s: StateFile;
  private readonly mem = new Map<string, ConflictFile>();
  private chain: Promise<unknown> = Promise.resolve();
  private busy = false;
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;
  readonly me: TeamAuthor;
  loadError: string | undefined;

  constructor(private readonly o: TeamSyncOptions) {
    this.me = o.me ?? localAuthor();
    this.s = { settings: DEFAULT_TEAM_SETTINGS, items: {}, seen: {}, offered: [] };
    if (o.file && existsSync(o.file)) {
      try {
        const raw = JSON.parse(readFileSync(o.file, "utf8")) as Partial<StateFile>;
        this.s = {
          settings: TeamSettingsSchema.parse(raw.settings ?? {}),
          items: raw.items && typeof raw.items === "object" ? raw.items : {},
          seen: raw.seen && typeof raw.seen === "object" ? raw.seen : {},
          offered: Array.isArray(raw.offered) ? raw.offered : [],
          ...(raw.lastSync ? { lastSync: raw.lastSync } : {}),
        };
      } catch (err) {
        this.loadError = `${o.file}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  private now = () => (this.o.now ?? (() => new Date()))();

  get settings(): TeamSettings {
    return this.s.settings;
  }

  /** The role in force: the IT policy may allow "follow" only, and so may the person's role in roles.json. */
  role(): TeamRole {
    return policyAllowsTeamPublish(this.o.policy()) && (this.o.roles?.allows("publish") ?? true) ? this.s.settings.role : "follow";
  }

  /** Who this PC writes as "changed by" now: with the account while signed in to Microsoft 365. */
  author(): TeamAuthor {
    const account = this.o.account?.();
    return account ? { ...this.me, account } : this.me;
  }

  /** Team learning: a Viewer offers nothing. */
  mayOffer(): boolean {
    return this.o.roles?.allows("offerToTeam") ?? true;
  }

  /** The team folder while sync may run here, for the roles file. */
  activeFolder(): string | undefined {
    const folder = this.folder();
    return this.allowed() && this.s.settings.enabled && absolute(folder) ? folder : undefined;
  }

  /** The folder in force: the IT policy may fix it. */
  folder(): string {
    return this.o.policy().teamFolder ?? this.s.settings.folder;
  }

  private allowed(): boolean {
    return policyAllowsTeamSync(this.o.policy());
  }

  private save(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.s, null, 1));
    renameSync(tmp, this.o.file);
  }

  /* ── Settings, state and the timer ── */

  setSettings(input: unknown): TeamState {
    const next = TeamSettingsSchema.parse(input);
    if (next.enabled && !this.allowed()) throw new PolicyError();
    const keys = new Set<string>();
    for (const p of next.projects) {
      if (keys.has(p.key)) throw new TeamError("bad_request", `Two projects use the team key "${p.key}".`);
      keys.add(p.key);
    }
    if (next.folder && !absolute(next.folder)) throw new TeamError("bad_request", "Give the full path of the team folder, e.g. \\\\server\\share\\T3Lab team or C:\\Users\\you\\OneDrive - Office\\T3Lab team.");
    const folderChanged = next.folder !== this.s.settings.folder;
    this.s.settings = next;
    // Another folder is another team: what was synced with the old one says nothing about the new one.
    if (folderChanged && !this.o.policy().teamFolder) {
      this.s.items = {};
      this.s.seen = {};
      this.s.offered = [];
      delete this.s.lastSync;
    }
    this.save();
    this.start();
    return this.state();
  }

  /** Pull at start and every intervalMinutes while enabled. Called again after the settings change. */
  start(): void {
    this.stop();
    if (!this.s.settings.enabled || !this.allowed()) return;
    this.first = setTimeout(() => void this.sync().catch(() => {}), 1500);
    this.first.unref?.();
    this.timer = setInterval(() => void this.sync().catch(() => {}), this.s.settings.intervalMinutes * 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    clearTimeout(this.first);
    clearInterval(this.timer);
    clearTimeout(this.debounce);
    this.first = this.timer = this.debounce = undefined;
  }

  /** Something that may be shared was saved here: a publisher pushes it soon. */
  changed(): void {
    if (!this.s.settings.enabled || !this.allowed() || this.role() !== "publish") return;
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.sync().catch(() => {}), this.o.debounceMs ?? 1500);
    this.debounce.unref?.();
  }

  /**
   * An item synced from the team folder that is read-only on this PC: sync is on for its kind, the
   * folder has it, and this PC follows or another person published it last (LM24: a skill patch is
   * then saved as the user's own copy). Reads only the state of the last sync.
   */
  readOnly(kind: TeamItemKind, key: string): boolean {
    if (!this.s.settings.enabled || !this.allowed() || !this.s.settings.kinds[kind]) return false;
    const seen = this.s.seen[`${kind}/${key}`];
    if (!seen || seen.deleted || seen.notFromLead) return false;
    if (this.role() !== "publish") return true;
    return seen.by.user !== this.me.user || seen.by.machine !== this.me.machine;
  }

  private adapter(kind: TeamItemKind): TeamAdapter | undefined {
    return this.o.adapters.find((a) => a.kind === kind);
  }

  private enabledAdapters(): TeamAdapter[] {
    return TEAM_ITEM_KINDS.filter((k) => this.s.settings.kinds[k]).map((k) => this.adapter(k)).filter((a): a is TeamAdapter => !!a);
  }

  state(): TeamState {
    const p = this.o.policy();
    const learning = this.role() === "publish" ? this.o.learning?.() : undefined;
    const items: TeamItemInfo[] = [];
    for (const a of this.enabledAdapters()) {
      let local = new Map<string, LocalItem>();
      try {
        local = a.list();
      } catch {
        // listed as nothing here
      }
      const keys = new Set<string>([...local.keys(), ...Object.keys(this.s.seen).filter((id) => id.startsWith(`${a.kind}/`)).map((id) => id.slice(a.kind.length + 1))]);
      for (const key of [...keys].sort()) {
        const id = `${a.kind}/${key}`;
        const seen = this.s.seen[id];
        const st = this.s.items[id];
        const l = local.get(key);
        const lh = l ? teamHash(l.data) : undefined;
        let status: TeamItemInfo["status"];
        if (!seen) status = "here-only";
        else if (seen.notFromLead) status = "not-from-lead";
        else if (a.offerOnly && !seen.deleted && this.s.offered.some((x) => x.id.toLowerCase() === key)) status = "offered";
        else if (!st || (a.accepts && !a.accepts(key))) status = l ? "changed-here" : "team-only";
        else if (lh !== st.localHash) status = "changed-here";
        else status = "synced";
        if (seen?.deleted && !l) continue;
        items.push({ kind: a.kind, key, label: l?.label ?? seen?.label ?? key, ...(seen ? { version: seen.version, by: seen.by, at: seen.at, ...(seen.deleted ? { deleted: true } : {}) } : {}), status });
      }
    }
    return {
      settings: this.s.settings,
      role: this.role(),
      folder: this.folder(),
      me: this.author(),
      policy: { off: !policyAllowsTeamSync(p), followOnly: !policyAllowsTeamPublish(p), ...(p.teamFolder ? { folder: p.teamFolder } : {}) },
      running: this.busy,
      ...(this.s.lastSync ? { lastSync: this.s.lastSync } : {}),
      items,
      conflicts: this.conflicts().map(({ data: _data, ...c }) => c),
      offered: this.s.settings.kinds.extension ? this.s.offered : [],
      ...(learning ? { learning } : {}),
    };
  }

  /* ── Conflict copies ── */

  private conflicts(): ConflictFile[] {
    if (!this.o.conflictsDir) return [...this.mem.values()];
    if (!existsSync(this.o.conflictsDir)) return [];
    const out: ConflictFile[] = [];
    for (const f of readdirSync(this.o.conflictsDir).filter((n) => n.endsWith(".json")).sort()) {
      try {
        out.push({ ...(JSON.parse(readFileSync(join(this.o.conflictsDir, f), "utf8")) as ConflictFile), file: join(this.o.conflictsDir, f) });
      } catch {
        // a broken copy is not listed
      }
    }
    return out;
  }

  private keepCopy(c: Omit<ConflictFile, "id" | "keptAt">): void {
    const id = `${c.kind}.${c.key}.${this.now().getTime()}.${randomUUID().slice(0, 8)}`;
    const full: ConflictFile = { ...c, id, keptAt: this.now().toISOString() };
    if (!this.o.conflictsDir) return void this.mem.set(id, full);
    mkdirSync(this.o.conflictsDir, { recursive: true });
    writeFileSync(join(this.o.conflictsDir, `${id}.json`), JSON.stringify(full, null, 1));
  }

  resolveConflict(id: string, action: "use" | "dismiss", acceptFlagged = false): TeamState {
    const c = this.conflicts().find((x) => x.id === id);
    if (!c) throw new TeamError("not_found", "This conflict copy is gone.");
    if (action === "use") {
      // A team version the scanner held (9.5) needs the user's "Accept anyway", and is then used in any role.
      if (c.held && !acceptFlagged) throw new TeamError("bad_request", scanRefusal(c.flags ?? [], "this team item"));
      if (!c.held && this.role() !== "publish") throw new TeamError("bad_request", "In Follow the team's version always wins. Ask a lead to publish this version.");
      const a = this.adapter(c.kind);
      if (!a || a.offerOnly) throw new TeamError("bad_request", "This copy cannot be used here.");
      a.apply(c.key, c.data, c.label);
      // The team's version, now used here: not a change of this PC's own.
      const st = this.s.items[`${c.kind}/${c.key}`];
      if (c.held && st && st.hash === teamHash(c.data)) {
        const now = a.list().get(c.key);
        st.localHash = now ? teamHash(now.data) : undefined;
        this.save();
      }
    }
    if (this.o.conflictsDir) rmSync(join(this.o.conflictsDir, `${id}.json`), { force: true });
    else this.mem.delete(id);
    if (action === "use") this.changed();
    return this.state();
  }

  async addExtension(id: string): Promise<TeamState> {
    const offer = this.s.offered.find((x) => x.id === id);
    if (!offer) throw new TeamError("not_found", `The team offers no extension ${id}.`);
    if (!this.o.addExtension) throw new TeamError("bad_request", "Extensions are not available here.");
    const { by: _by, at: _at, version: _v, installed: _i, ...data } = offer;
    await this.o.addExtension(TeamExtensionDataSchema.parse(data));
    this.s.offered = this.s.offered.filter((x) => x !== offer);
    // What was added is this PC's version now: it is not shown as changed here.
    const st = this.s.items[`extension/${id.toLowerCase()}`];
    const local = this.adapter("extension")?.list().get(id.toLowerCase());
    if (st && local) st.localHash = teamHash(local.data);
    this.save();
    return this.state();
  }

  /* ── Sync ── */

  /** One sync after the one that is running, if any. */
  sync(): Promise<TeamSyncResult> {
    const run = this.chain.then(() => this.run());
    this.chain = run.catch(() => {});
    return run;
  }

  private async run(): Promise<TeamSyncResult> {
    this.busy = true;
    const r: TeamSyncResult = { at: this.now().toISOString(), pulled: 0, pushed: 0, conflicts: 0, problems: [] };
    try {
      const why = await this.cannotRun();
      if (why) r.skipped = why;
      else {
        await this.o.roles?.refresh();
        const folder = this.folder();
        const ready = await this.marker(folder, r);
        if (ready) {
          for (const a of this.enabledAdapters()) await this.syncKind(a, folder, r);
          if (this.o.afterSync) {
            try {
              await this.o.afterSync();
            } catch (err) {
              r.problems.push({ file: "proposals", message: `Team learning: ${err instanceof Error ? err.message : String(err)}` });
            }
          }
        }
      }
    } catch (err) {
      r.skipped = `The sync stopped: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.busy = false;
    }
    this.s.lastSync = r;
    this.save();
    return r;
  }

  private async cannotRun(): Promise<string | undefined> {
    if (!this.allowed()) return POLICY_OFF_MESSAGE;
    if (!this.s.settings.enabled) return "Team sync is off.";
    const folder = this.folder();
    if (!folder) return "Choose a team folder first.";
    if (!absolute(folder)) return "The team folder must be a full path.";
    try {
      if (!(await stat(folder)).isDirectory()) return `The team folder is not a folder: ${folder}`;
    } catch {
      return `The team folder cannot be reached: ${folder}. Check the network drive or that OneDrive is running.`;
    }
    return undefined;
  }

  /** t3lab-team.json marks the folder. A publisher creates it; a follower waits for one. */
  private async marker(folder: string, r: TeamSyncResult): Promise<boolean> {
    const file = join(folder, TEAM_FOLDER_FILE);
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      if (this.role() !== "publish") {
        r.skipped = "This folder has no team items yet. A lead who publishes has to share first.";
        return false;
      }
      await this.writeAtomic(file, JSON.stringify({ format: 1, createdBy: this.author(), createdAt: this.now().toISOString() }, null, 1));
      return true;
    }
    try {
      const m = TeamFolderMarkerSchema.parse(JSON.parse(text.replace(/^\uFEFF/, "")));
      if (m.format !== 1) {
        r.skipped = `This team folder was made by a newer version of T3Lab Harness (format ${m.format}). Update the app.`;
        return false;
      }
    } catch (err) {
      r.skipped = `${TEAM_FOLDER_FILE} in the team folder is broken: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
    return true;
  }

  private async writeAtomic(file: string, text: string): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const tmp = join(dirname(file), `.${randomUUID()}.tmp`);
    try {
      await writeFile(tmp, text, { flag: "wx" });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }

  /** Reads one envelope; undefined with a problem when it cannot be used. */
  private async readEnvelope(kind: TeamItemKind, file: string, rel: string, key: string, problems: TeamSyncProblem[]): Promise<TeamEnvelope | undefined> {
    const bad = (message: string) => void problems.push({ file: rel, message });
    try {
      if ((await stat(file)).size > MAX_TEAM_ITEM_BYTES) return bad(`Not used: larger than ${MAX_TEAM_ITEM_BYTES / 1024} KB.`);
      let raw: unknown;
      try {
        raw = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
      } catch (err) {
        return bad(`Not used: not valid JSON (${err instanceof Error ? err.message : String(err)}).`);
      }
      const env = TeamEnvelopeSchema.safeParse(raw);
      if (!env.success) return bad(`Not used: ${env.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`).join("; ")}`);
      const e = env.data;
      if (e.kind !== kind || e.key !== key) return bad(`Not used: the file says it is ${e.kind}/${e.key}.`);
      if (teamHash(e.data) !== e.hash) return bad("Not used: the content does not match its hash (half-synced, or edited by hand).");
      if (!e.deleted) {
        const d = TEAM_DATA_SCHEMAS[kind].safeParse(e.data);
        if (!d.success) return bad(`Not used: ${d.error.issues.map((i) => `${i.path.join(".") || "(data)"}: ${i.message}`).join("; ")}`);
      } else if (e.data !== null) return bad("Not used: a removed item must have no data.");
      return e;
    } catch (err) {
      return bad(`Not read: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async syncKind(a: TeamAdapter, folder: string, r: TeamSyncResult): Promise<void> {
    const dir = join(folder, "items", a.kind);
    const remote = new Map<string, TeamEnvelope>();
    const broken = new Set<string>();
    let names: string[] = [];
    try {
      names = await readdir(dir);
    } catch {
      // no items of this kind yet
    }
    for (const name of names.slice(0, 5000)) {
      if (name.startsWith(".")) continue; // our temp files
      const rel = `items/${a.kind}/${name}`;
      const m = /^(.+)\.json$/.exec(name);
      if (!m || !TEAM_KEY.test(m[1]!)) {
        r.problems.push({ file: rel, message: "Not used: the name is not an item name (a copy made by OneDrive or the file server?)." });
        continue;
      }
      const e = await this.readEnvelope(a.kind, join(dir, name), rel, m[1]!, r.problems);
      if (e) remote.set(m[1]!, e);
      else broken.add(m[1]!);
    }
    let local: Map<string, LocalItem>;
    try {
      local = a.list();
    } catch (err) {
      r.problems.push({ file: a.kind, message: `Not synced: this PC's items could not be read (${err instanceof Error ? err.message : String(err)}).` });
      return;
    }
    // What the folder has now, for the item list (by whom, when).
    for (const id of Object.keys(this.s.seen)) if (id.startsWith(`${a.kind}/`) && !remote.has(id.slice(a.kind.length + 1)) && !broken.has(id.slice(a.kind.length + 1))) delete this.s.seen[id];
    // A follower takes an item only when its author is a Lead or Owner in roles.json (RL04). What this PC has stays as it is.
    const notFromLead = new Set(this.role() === "publish" || !this.o.roles ? [] : [...remote].filter(([key, e]) => (a.accepts?.(key) ?? true) && !this.o.roles!.trusts(e.by)).map(([key]) => key));
    for (const [key, e] of remote) this.s.seen[`${a.kind}/${key}`] = { label: e.label, version: e.version, by: e.by, at: e.at, ...(e.deleted ? { deleted: true } : {}), ...(notFromLead.has(key) ? { notFromLead: true } : {}) };
    for (const key of notFromLead) {
      r.problems.push({ file: `items/${a.kind}/${key}.json`, message: "Not used: not from a lead." });
      remote.delete(key);
      broken.add(key);
    }

    const keys = new Set<string>([...local.keys(), ...remote.keys(), ...Object.keys(this.s.items).filter((id) => id.startsWith(`${a.kind}/`)).map((id) => id.slice(a.kind.length + 1))]);
    const applied = new Set<string>();
    for (const key of [...keys].sort()) {
      if (broken.has(key) || (a.accepts && !a.accepts(key))) continue;
      try {
        await this.syncItem(a, folder, key, local.get(key), remote.get(key), r, applied);
      } catch (err) {
        r.problems.push({ file: `items/${a.kind}/${key}.json`, message: err instanceof Error ? err.message : String(err) });
      }
    }
    if (applied.size) {
      const after = a.list();
      for (const key of applied) {
        const st = this.s.items[`${a.kind}/${key}`];
        if (st) st.localHash = after.has(key) ? teamHash(after.get(key)!.data) : undefined;
      }
    }
    if (a.offerOnly) {
      const now = a.list();
      this.s.offered = [...remote.entries()]
        .filter(([key, e]) => !e.deleted && (!now.has(key) || teamHash(now.get(key)!.data) !== e.hash))
        .map(([key, e]) => ({ ...(TeamExtensionDataSchema.parse(e.data)), by: e.by, at: e.at, version: e.version, installed: now.has(key) }));
    }
  }

  private async syncItem(a: TeamAdapter, folder: string, key: string, l: LocalItem | undefined, rem: TeamEnvelope | undefined, r: TeamSyncResult, applied: Set<string>): Promise<void> {
    const id = `${a.kind}/${key}`;
    const file = join(folder, "items", a.kind, `${key}.json`);
    const rel = `items/${a.kind}/${key}.json`;
    const publish = this.role() === "publish";
    const lh = l ? teamHash(l.data) : undefined;
    let st: ItemState | undefined = this.s.items[id];
    // Removed from the folder by hand: no longer shared. A publisher shares it again below.
    if (st && !rem) {
      delete this.s.items[id];
      st = undefined;
    }
    const record = (e: TeamEnvelope, localHash: string | undefined) => void (this.s.items[id] = { version: e.version, hash: e.hash, ...(localHash !== undefined ? { localHash } : {}) });
    // The scanner (9.5) on what arrives: a flagged version is held as a copy, not applied, until the user accepts it.
    const flagged = (e: TeamEnvelope) => (e.deleted || a.offerOnly ? undefined : scanValues(e.data).findings);
    const take = (e: TeamEnvelope) => {
      if (a.offerOnly) return record(e, st?.localHash ?? lh);
      const flags = flagged(e);
      if (flags?.length) {
        this.keepCopy({ kind: a.kind, key, label: e.label, copyOf: "theirs", copyBy: e.by, copyAt: e.at, winnerBy: this.me, winnerAt: this.now().toISOString(), data: e.data, held: true, flags });
        r.problems.push({ file: rel, message: `Held, not used: ${scanLine(flags)}. Check it in Settings → Team and accept it anyway if it is fine.` });
        r.conflicts++;
        // Recorded as seen, so it is not held again at every sync; this PC keeps its own version.
        return record(e, st?.localHash ?? lh);
      }
      if (e.deleted) {
        if (l) a.remove(key);
        record(e, undefined);
      } else {
        a.apply(key, e.data, e.label);
        record(e, lh);
        applied.add(key);
      }
      r.pulled++;
    };
    const lastSyncMs = this.s.lastSync ? Date.parse(this.s.lastSync.at) : 0;
    const localTime = () => l?.changedAt ?? lastSyncMs;
    const copyMine = (e: TeamEnvelope) => {
      if (!l || a.offerOnly || flagged(e)?.length) return;
      this.keepCopy({ kind: a.kind, key, label: l.label, copyOf: "mine", copyBy: this.me, ...(l.changedAt ? { copyAt: new Date(l.changedAt).toISOString() } : {}), winnerBy: e.by, winnerAt: e.at, data: l.data });
      r.conflicts++;
    };
    const copyTheirs = (e: TeamEnvelope) => {
      if (e.deleted) return;
      this.keepCopy({ kind: a.kind, key, label: e.label, copyOf: "theirs", copyBy: e.by, copyAt: e.at, winnerBy: this.me, winnerAt: this.now().toISOString(), data: e.data });
      r.conflicts++;
    };
    const push = async () => {
      const version = Math.max(st?.version ?? 0, rem?.version ?? 0) + 1;
      const data = l ? l.data : null;
      const env: TeamEnvelope = { format: 1, kind: a.kind, key, label: l?.label ?? rem?.label ?? key, version, hash: teamHash(data), by: this.author(), at: this.now().toISOString(), ...(l ? {} : { deleted: true }), data };
      const why = whyNotShareable(env, { ...(this.o.isSecret ? { isSecret: this.o.isSecret } : {}), ...(this.o.localPaths ? { localPaths: this.o.localPaths } : {}) });
      if (why) return void r.problems.push({ file: rel, message: `Not shared: ${why}. Remove it and save again.` });
      // Someone else wrote it during this sync: try again next time.
      const now = await this.peekHash(file);
      if (now !== (rem?.hash ?? undefined) && !(now === undefined && !rem)) {
        return void r.problems.push({ file: rel, message: "Not shared yet: it changed in the team folder during this sync. It is tried again at the next sync." });
      }
      await this.writeAtomic(file, JSON.stringify(env, null, 1));
      r.pushed++;
      record(env, lh);
      this.s.seen[id] = { label: env.label, version, by: env.by, at: env.at, ...(env.deleted ? { deleted: true } : {}) };
    };

    // This PC's own item from before the account was written: a Lead writes it again with the account, so followers can take it.
    if (publish && this.o.roles?.inForce && rem && l && lh === rem.hash && !rem.by.account && rem.by.user === this.me.user && rem.by.machine === this.me.machine && this.o.account?.()) return push();

    if (!st) {
      if (!rem) {
        if (l && publish) await push();
        return;
      }
      if (rem.deleted || lh === rem.hash || (a.offerOnly && l)) return record(rem, lh);
      if (!l) return take(rem);
      // Both have it and they differ (joining a team, or a new item on two PCs).
      if (!publish || localTime() <= Date.parse(rem.at)) {
        copyMine(rem);
        return take(rem);
      }
      copyTheirs(rem);
      return push();
    }
    // st is set, so rem is too.
    const e = rem!;
    const localChanged = lh !== st.localHash;
    const remoteChanged = e.hash !== st.hash || e.version !== st.version;
    if (!localChanged && !remoteChanged) return;
    if (!remoteChanged) {
      if (publish) return push();
      // Follow: the team's version wins; an edit here is kept as a copy.
      if (a.offerOnly || e.deleted) return record(e, lh);
      copyMine(e);
      return take(e);
    }
    if (!localChanged) return take(e);
    // Both changed.
    if (lh === e.hash || (!l && e.deleted)) return record(e, lh);
    if (a.offerOnly) return record(e, st.localHash);
    if (!publish || localTime() <= Date.parse(e.at)) {
      copyMine(e);
      return take(e);
    }
    copyTheirs(e);
    return push();
  }

  private async peekHash(file: string): Promise<string | undefined> {
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as { hash?: unknown };
      return typeof raw.hash === "string" ? raw.hash : "";
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" ? undefined : "";
    }
  }
}
