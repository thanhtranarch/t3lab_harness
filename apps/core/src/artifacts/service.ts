/**
 * Artifacts (roadmap/e-artifacts.md): create, update (full text or replace patch), get, list and
 * remove, with the limits of E.2.3, the credential check of E.3.2 and the events of E.4.2.
 *
 * - Every write is one transaction over the artifact rows (insert, version, pruning to the last
 *   ARTIFACT_MAX_VERSIONS). The event is published right after the commit: the bus stores events in
 *   its own transaction, so the two cannot share one.
 * - Events carry no text: `{ artifactId, title, type, version, bytes, sha256 }`.
 * - A caller acting for a chat passes its conversationId: an artifact of another chat reads as
 *   "not found", the same as a missing one.
 */
import { createHash } from "node:crypto";
import {
  applyReplace, ARTIFACT_MAX_VERSIONS, ArtifactCreateArgsSchema, ArtifactIdSchema, ARTIFACTS_PER_CHAT, ArtifactUpdateArgsSchema, checkArtifactText, scanText, utf8Bytes,
  type Actor, type Artifact, type ArtifactEventPayload, type ArtifactResults, type ArtifactVersionInfo, type EventType,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { ZodError } from "zod";
import type { EventBus } from "../bus/bus.js";
import type { ArtifactStore } from "./store.js";

/** A refused call. The message is shown to the model or the user as is. */
export class ArtifactError extends Error {
  constructor(message: string, readonly code: "invalid" | "not_found" | "limit" | "conflict" | "credential" | "patch" | "deleted" | "unchanged") {
    super(message);
    this.name = "ArtifactError";
  }
}

/** Who writes, and the run and tool.call event the write belongs to. */
export interface ArtifactWho {
  author: Actor;
  runId?: string;
  /** The tool.call event (stored as the version's event_id and the event's causedBy). */
  causedBy?: string;
}

export interface ArtifactWriteResult {
  artifact: Artifact;
  version: ArtifactVersionInfo;
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

const zodMessage = (err: ZodError) =>
  err.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; ");

/**
 * Characters that do not show: zero-width, bidi controls, soft hyphen, word joiner, BOM and tag
 * characters. A key with one of them inside looks the same and slips past the patterns, so the
 * check runs on the text without them too (found by the security review, A12).
 */
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]|[\u{E0000}-\u{E007F}]/gu;

/** Refuses text that looks like a key; other scan findings (hidden_html …) are ignored (E.3.2). */
function checkCredential(...texts: string[]): void {
  for (const t of texts.flatMap((s) => [s, s.replace(INVISIBLE, "")])) {
    const hit = scanText(t).findings.find((f) => f.kind === "credential");
    if (hit) throw new ArtifactError(`Refused: the text holds what looks like a key (${hit.label.replace(/^looks like /, "")}). Leave keys, tokens and passwords out of artifacts.`, "credential");
  }
}

export class ArtifactService {
  constructor(
    private readonly store: ArtifactStore,
    private readonly bus: EventBus,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** A new artifact with version 1 in a chat. */
  create(conversationId: string, input: unknown, who: ArtifactWho): ArtifactWriteResult {
    const parsed = ArtifactCreateArgsSchema.safeParse(input);
    if (!parsed.success) throw new ArtifactError(zodMessage(parsed.error), "invalid");
    const { title, type, text } = parsed.data;
    const language = type === "code" ? parsed.data.language : undefined;
    checkCredential(title, text);
    const projectId = this.store.conversationProject(conversationId);
    if (projectId === undefined) throw new ArtifactError(`No chat ${conversationId}.`, "not_found");
    const at = this.now().toISOString();
    const artifact: Artifact = {
      id: `art_${ulid()}`, conversationId, ...(projectId ? { projectId } : {}), title, type, ...(language ? { language } : {}),
      latestVersion: 1, createdAt: at, updatedAt: at,
    };
    const version = this.versionOf(1, text, at, who);
    this.store.tx(() => {
      if (this.store.count(conversationId) >= ARTIFACTS_PER_CHAT) throw new ArtifactError(`This chat already has ${ARTIFACTS_PER_CHAT} artifacts, the most one chat may hold. Update one of them instead.`, "limit");
      this.store.insert(artifact);
      this.store.insertVersion({ artifactId: artifact.id, text, ...version });
    });
    this.publish("artifact.created", artifact, version, who);
    return { artifact, version };
  }

  /**
   * A new version: the full `text`, or `replace` edits applied to the latest text (each `old` must
   * occur exactly once). With `baseVersion` the call fails unless it is the latest. Versions beyond
   * ARTIFACT_MAX_VERSIONS are dropped, oldest first.
   */
  update(conversationId: string | null, input: unknown, who: ArtifactWho): ArtifactWriteResult {
    const parsed = ArtifactUpdateArgsSchema.safeParse(input);
    if (!parsed.success) throw new ArtifactError(zodMessage(parsed.error), "invalid");
    const a = parsed.data;
    const out = this.store.tx(() => {
      const cur = this.visible(a.id, conversationId);
      if (cur.deletedAt) throw new ArtifactError(`${cur.id} was deleted; it cannot be updated.`, "deleted");
      if (a.baseVersion !== undefined && a.baseVersion !== cur.latestVersion)
        throw new ArtifactError(`${cur.id} is at v${cur.latestVersion}, not v${a.baseVersion}. Read it again and update v${cur.latestVersion}.`, "conflict");
      const latest = this.store.version(cur.id, cur.latestVersion);
      if (!latest) throw new ArtifactError(`${cur.id} has no text for v${cur.latestVersion}.`, "not_found");
      let text: string;
      if (a.replace) {
        const r = applyReplace(latest.text, a.replace);
        if (!r.ok) throw new ArtifactError(r.error, "patch");
        text = r.text;
      } else text = a.text!;
      const tooBig = checkArtifactText(cur.type, text);
      if (tooBig) throw new ArtifactError(`${tooBig} Nothing was changed.`, "limit");
      const title = a.title ?? cur.title;
      checkCredential(title, text);
      if (text === latest.text && title === cur.title) throw new ArtifactError(`Nothing changed: the text and title are the same as v${cur.latestVersion}.`, "unchanged");
      const at = this.now().toISOString();
      const n = cur.latestVersion + 1;
      const version = this.versionOf(n, text, at, who);
      this.store.insertVersion({ artifactId: cur.id, text, ...version });
      this.store.setLatest(cur.id, n, title, at);
      this.store.pruneBelow(cur.id, n - ARTIFACT_MAX_VERSIONS + 1);
      const artifact: Artifact = { ...cur, title, latestVersion: n, updatedAt: at };
      return { artifact, version };
    });
    this.publish("artifact.updated", out.artifact, out.version, who);
    return out;
  }

  /** One artifact, its kept versions and the text of one version (the latest when left out). Text is empty once deleted. */
  get(id: string, opts: { version?: number; conversationId?: string | null } = {}): ArtifactResults["artifact.get"] {
    const artifact = this.visible(id, opts.conversationId ?? null);
    const versions = this.store.versions(artifact.id);
    const n = opts.version ?? artifact.latestVersion;
    const v = this.store.version(artifact.id, n);
    if (!v) {
      if (n > artifact.latestVersion || n < 1) throw new ArtifactError(`${artifact.id} has no v${n}; the latest is v${artifact.latestVersion}.`, "not_found");
      throw new ArtifactError(`v${n} of ${artifact.id} is no longer kept (only the last ${ARTIFACT_MAX_VERSIONS} are); the oldest kept is v${versions[0]?.version ?? artifact.latestVersion}.`, "not_found");
    }
    return { artifact, versions, version: n, text: artifact.deletedAt ? "" : v.text };
  }

  /** The chat's artifacts, oldest first, deleted ones included. */
  list(conversationId: string): Artifact[] {
    return this.store.list(conversationId);
  }

  /**
   * Sets deletedAt, empties the text of every version and removes the text from the stored events
   * of its tool calls (scrub.ts), all in one transaction; then publishes artifact.deleted. A user
   * action. Deleting an artifact that is already deleted removes the text again from events stored
   * since (nothing changes when there are none), then fails with "deleted".
   */
  remove(id: string, who: ArtifactWho, conversationId: string | null = null): Artifact {
    type Done = { already: Artifact; scrubbed: number } | { artifact: Artifact; version: ArtifactVersionInfo | undefined };
    const done = this.store.tx((): Done => {
      const cur = this.visible(id, conversationId);
      if (cur.deletedAt) return { already: cur, scrubbed: this.store.scrubEvents(cur.id, cur.conversationId) };
      const latest = this.store.versions(cur.id).at(-1);
      const at = this.now().toISOString();
      this.store.markDeleted(cur.id, at);
      this.store.scrubEvents(cur.id, cur.conversationId);
      return { artifact: { ...cur, deletedAt: at, updatedAt: at }, version: latest };
    });
    if ("already" in done) {
      if (done.scrubbed) this.store.checkpoint();
      throw new ArtifactError(`${done.already.id} is already deleted.`, "deleted");
    }
    this.store.checkpoint();
    if (done.version) this.publish("artifact.deleted", done.artifact, done.version, who);
    return done.artifact;
  }

  /** The artifact, if it exists and (when a chat is given) belongs to that chat. */
  private visible(id: string, conversationId: string | null): Artifact {
    const ok = ArtifactIdSchema.safeParse(id);
    const a = ok.success ? this.store.get(id) : undefined;
    if (!a || (conversationId !== null && a.conversationId !== conversationId)) throw new ArtifactError(`No artifact ${id} in this chat.`, "not_found");
    return a;
  }

  private versionOf(version: number, text: string, at: string, who: ArtifactWho): ArtifactVersionInfo {
    return {
      version, bytes: utf8Bytes(text), sha256: sha256(text), createdAt: at, author: who.author,
      ...(who.runId ? { runId: who.runId } : {}), ...(who.causedBy ? { eventId: who.causedBy } : {}),
    };
  }

  private publish(type: Extract<EventType, `artifact.${string}`>, a: Artifact, v: ArtifactVersionInfo, who: ArtifactWho): void {
    const payload: ArtifactEventPayload = { artifactId: a.id, title: a.title, type: a.type, version: v.version, bytes: v.bytes, sha256: v.sha256 };
    this.bus.publish<ArtifactEventPayload>({
      conversationId: a.conversationId, type, from: who.author, payload,
      ...(who.runId ? { runId: who.runId } : {}), ...(who.causedBy ? { causedBy: who.causedBy } : {}),
    });
  }
}
