/**
 * Knowledge packs for the Settings page (cards BK18, BK20): what is installed from each source,
 * which pack is on or off per project, company packs made here and published to the Team sync
 * folder, and updates from a feed. Settings live in <data>/pack-settings.json (memory only in tests).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  policyAllowsPackAutoApply,
  policyAllowsPackUpdates,
  policyAllowsTeamPublish,
  policyAllowsTeamSync,
  POLICY_OFF_MESSAGE,
  type ItPolicy,
  type PackUpdateOffer,
  type PackUpdateStatus,
  type PacksState,
  type TeamAuthor,
} from "@t3lab/protocol";
import { PolicyError } from "../policy/policy.js";
import { PackRegistry, type PackRegistryOptions } from "./loader.js";
import { PackError, createDraft, listDrafts, publishPack, type CreatePackInput } from "./publish.js";
import { PackUpdater, type FeedRead } from "./update.js";

interface SettingsFile {
  /** Pack ids turned off, by project id. */
  disabled: Record<string, string[]>;
  feed: string;
  autoApply: boolean;
}

export interface PackServiceOptions {
  /** <data> folder; null keeps everything in memory (tests). */
  dataDir: string | null;
  builtin?: string | null;
  team: { folder(): string; role(): "publish" | "follow"; readonly me: TeamAuthor; enabled(): boolean };
  policy: () => ItPolicy;
  /** The folder of a project (its `.t3lab/packs/` is the top layer). */
  projectRoot: (projectId: string) => string | null | undefined;
  projectIdOf?: (root: string) => string | undefined;
  updater?: Partial<ConstructorParameters<typeof PackUpdater>[0]>;
  fallback?: PackRegistryOptions["fallback"];
  now?: () => Date;
  /** The Knowledge packs feature switch is off: no update check by itself. */
  switchedOff?: () => boolean;
}

export class PackService {
  readonly registry: PackRegistry;
  private s: SettingsFile = { disabled: {}, feed: "", autoApply: false };
  private readonly file: string | null;
  private readonly updater: PackUpdater;
  private readonly baseRegistry: PackRegistry;
  private last: { at: string; offers: PackUpdateOffer[]; signed?: boolean; error?: string; read?: FeedRead } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  /** The daily check to start again when the switch is on again; undefined while not paused. */
  private paused: { everyMs: number | undefined } | undefined;
  private everyMs: number | undefined;
  loadError: string | undefined;

  constructor(private readonly o: PackServiceOptions) {
    this.file = o.dataDir ? join(o.dataDir, "pack-settings.json") : null;
    if (this.file && existsSync(this.file)) {
      try {
        const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<SettingsFile>;
        this.s = { disabled: raw.disabled && typeof raw.disabled === "object" ? raw.disabled : {}, feed: typeof raw.feed === "string" ? raw.feed : "", autoApply: raw.autoApply === true };
      } catch (err) {
        this.loadError = `${this.file}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const teamDir = () => (this.teamAllowed() && o.team.folder() ? join(o.team.folder(), "packs") : null);
    const updatesDir = o.dataDir ? join(o.dataDir, "pack-updates") : null;
    this.baseRegistry = new PackRegistry({ builtin: o.builtin ?? null, team: teamDir });
    this.registry = new PackRegistry({
      builtin: o.builtin ?? null,
      updates: updatesDir,
      team: teamDir,
      ...(o.fallback ? { fallback: o.fallback } : {}),
      disabled: (root) => {
        const id = o.projectIdOf?.(root);
        return id ? this.s.disabled[id] ?? [] : [];
      },
    });
    this.updater = new PackUpdater({
      dir: updatesDir ?? join(".", ".pack-updates-unused"),
      baseVersion: (id) => this.baseRegistry.list().find((p) => p.id === id)?.version,
      ...o.updater,
    });
  }

  private teamAllowed(): boolean {
    return this.o.team.enabled() && policyAllowsTeamSync(this.o.policy());
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.s, null, 1));
    renameSync(tmp, this.file);
  }

  private draftsDir(): string | null {
    return this.o.dataDir ? join(this.o.dataDir, "company-packs") : null;
  }

  private teamPacksDir(): string | null {
    const f = this.o.team.folder();
    return this.teamAllowed() && f ? join(f, "packs") : null;
  }

  /** The feed in force: the IT pin, else the user's. */
  private feedUrl(): { feed: string; pinned: boolean } {
    const pin = this.o.policy().packFeed;
    return pin ? { feed: pin, pinned: true } : { feed: this.s.feed, pinned: false };
  }

  private updateStatus(): PackUpdateStatus {
    const p = this.o.policy();
    const { feed, pinned } = this.feedUrl();
    return {
      feed,
      pinned,
      policy: p.packUpdates ?? "on",
      autoApply: this.s.autoApply && policyAllowsPackAutoApply(p),
      ...(this.last ? { checkedAt: this.last.at, offers: this.last.offers, ...(this.last.signed !== undefined ? { signed: this.last.signed } : {}), ...(this.last.error ? { error: this.last.error } : {}) } : { offers: [] }),
      rollback: this.updater.rollbackVersions(),
    };
  }

  state(projectId?: string): PacksState {
    const root = projectId ? this.o.projectRoot(projectId) ?? null : null;
    const packs = this.registry.list({ projectRoot: root, includeDisabled: true });
    // The page asks per project id; the registry finds a project's off-list by its folder, so mark here too.
    const off = new Set(projectId ? this.s.disabled[projectId] ?? [] : []);
    for (const p of packs) if (off.has(p.id)) p.disabled = true;
    const pol = this.o.policy();
    const blocked = !policyAllowsTeamPublish(pol)
      ? "Your organization's policy only lets this PC follow the team."
      : !this.teamAllowed() || !this.o.team.folder()
        ? "Turn on Team sync and choose the team folder first."
        : this.o.team.role() !== "publish"
          ? "This PC only follows the team. Set the role to Publish in Settings > Team."
          : undefined;
    return {
      packs,
      drafts: listDrafts(this.draftsDir(), this.teamPacksDir()),
      canPublish: !blocked,
      teamFolder: this.o.team.folder(),
      ...(blocked ? { publishBlocked: blocked } : {}),
      updates: this.updateStatus(),
    };
  }

  setEnabled(projectId: string, id: string, enabled: boolean): PacksState {
    const list = new Set(this.s.disabled[projectId] ?? []);
    if (enabled) list.delete(id);
    else list.add(id);
    if (list.size) this.s.disabled[projectId] = [...list].sort();
    else delete this.s.disabled[projectId];
    this.save();
    return this.state(projectId);
  }

  create(input: CreatePackInput): PacksState {
    const dir = this.draftsDir();
    if (!dir) throw new PackError("bad_request", "Company packs are saved in the data folder; this Core keeps nothing on disk.");
    createDraft(dir, input);
    return this.state();
  }

  publish(input: { id?: string | undefined; dir?: string | undefined }): PacksState {
    const pol = this.o.policy();
    if (!policyAllowsTeamPublish(pol)) throw new PolicyError(policyAllowsTeamSync(pol) ? "Your organization's policy only lets this PC follow the team." : POLICY_OFF_MESSAGE);
    const target = this.teamPacksDir();
    if (!target) throw new PackError("bad_request", "Turn on Team sync and choose the team folder first.");
    const src = input.dir ?? (input.id && this.draftsDir() ? join(this.draftsDir()!, input.id) : undefined);
    if (!src) throw new PackError("bad_request", "Say which company pack to publish: a pack made here, or a folder with pack.json.");
    publishPack({ srcDir: src, teamPacksDir: target, role: this.o.team.role(), me: this.o.team.me, ...(this.o.now ? { now: this.o.now } : {}) });
    return this.state();
  }

  /* ── Updates ── */

  setUpdates(feed: string, autoApply: boolean): PacksState {
    if (this.o.policy().packFeed && feed.trim() && feed.trim() !== this.o.policy().packFeed) throw new PolicyError("The update feed is set by your organization.");
    this.s.feed = feed.trim();
    this.s.autoApply = autoApply;
    this.save();
    return this.state();
  }

  private requireUpdates(): void {
    if (!policyAllowsPackUpdates(this.o.policy())) throw new PolicyError();
  }

  async check(): Promise<PacksState> {
    this.requireUpdates();
    const at = (this.o.now?.() ?? new Date()).toISOString();
    try {
      const read = await this.updater.readFeed(this.feedUrl().feed);
      this.last = { at, offers: this.updater.offers(read), signed: read.signed, read };
    } catch (err) {
      this.last = { at, offers: [], error: err instanceof Error ? err.message : String(err) };
    }
    return this.state();
  }

  async apply(id: string): Promise<PacksState> {
    this.requireUpdates();
    // Read the feed again: apply what the feed says now, not what it said at the last check.
    const read = await this.updater.readFeed(this.feedUrl().feed);
    await this.updater.apply(read, id);
    this.last = { at: (this.o.now?.() ?? new Date()).toISOString(), offers: this.updater.offers(read), signed: read.signed, read };
    return this.state();
  }

  rollback(id: string): PacksState {
    this.requireUpdates();
    this.updater.rollback(id);
    if (this.last) this.last = { ...this.last, offers: this.last.read ? this.updater.offers(this.last.read) : this.last.offers };
    return this.state();
  }

  /** The IT policy's "auto": check, and apply what is new without a click, only when the user also turned it on. */
  async autoUpdate(): Promise<string[]> {
    const p = this.o.policy();
    if (this.o.switchedOff?.() || !policyAllowsPackUpdates(p) || !policyAllowsPackAutoApply(p) || !this.s.autoApply || !this.feedUrl().feed) return [];
    const st = await this.check();
    const done: string[] = [];
    for (const offer of st.updates.offers) {
      try {
        await this.apply(offer.id);
        done.push(`${offer.id} ${offer.available}`);
      } catch {
        /* the offer stays; the page shows it */
      }
    }
    return done;
  }

  /** A check at start and then every day; applies by itself only where the policy allows (see autoUpdate). */
  start(everyMs = 24 * 3600_000): void {
    this.stop();
    const run = () => void this.autoUpdate().catch(() => {});
    this.first = setTimeout(run, 20_000);
    this.first.unref?.();
    this.everyMs = everyMs;
    this.timer = setInterval(run, everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearTimeout(this.first);
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** The feature switch changed: off stops the daily check, on starts it again if it was running. */
  applySwitch(): void {
    const off = this.o.switchedOff?.() === true;
    if (off && !this.paused) {
      this.paused = { everyMs: this.timer ? this.everyMs : undefined };
      this.stop();
    } else if (!off && this.paused) {
      const { everyMs } = this.paused;
      this.paused = undefined;
      if (everyMs !== undefined) this.start(everyMs);
    }
  }
}
