import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseServerUrl, type HealthResult, type ProviderAccount, type ServerWhere } from "@t3lab/protocol";
import { OpenAICompatibleAdapter } from "./openaiCompatible.js";
import type { ProviderRegistry, SecretSource } from "./registry.js";

/**
 * What is saved per server. No key: keys stay in memory, or come from the secret source (the
 * desktop Shell passes each `T3_SERVER_KEY_<ID>` it finds in the OS keychain).
 */
interface SavedServer {
  id: string;
  label: string;
  baseUrl: string;
  where: ServerWhere;
  createdAt: string;
}

/** A problem with what the user typed, shown to them as is. */
export class ServerInputError extends Error {}

const MAX_SERVERS = 50;

/** Name of the environment variable (or Credential Manager entry) that holds a server's key. */
export const keyRefFor = (id: string) => `T3_SERVER_KEY_${id.replace(/^srv-/, "").toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * Custom OpenAI-compatible servers added by base URL (docs/architecture.md 4.5).
 * The list lives in accounts.json in the data folder, or in memory only when `file` is null.
 * Nothing here calls the network except `test`, which runs only when the user presses Test.
 */
export class CustomServers {
  private servers: SavedServer[] = [];
  /** Keys typed in the UI for this run of the Core. Never written anywhere. */
  private readonly sessionKeys = new Map<string, string>();
  loadError: string | undefined;

  constructor(
    private readonly registry: ProviderRegistry,
    private readonly secrets: SecretSource,
    readonly file: string | null,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  /** Reads accounts.json and registers each server. A broken file is set aside, not lost. */
  load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const body = JSON.parse(readFileSync(this.file, "utf8")) as { servers?: unknown };
      if (!Array.isArray(body.servers)) throw new Error("no servers list");
      for (const raw of body.servers as Partial<SavedServer>[]) {
        const url = typeof raw.baseUrl === "string" ? parseServerUrl(raw.baseUrl) : undefined;
        if (!raw.id || !/^srv-[a-z0-9-]{1,60}$/.test(raw.id) || !raw.label || !url?.ok) continue;
        const where: ServerWhere = url.value.where === "this-pc" ? "this-pc" : raw.where === "lan" || raw.where === "cloud" ? raw.where : url.value.where;
        this.servers.push({ id: raw.id, label: String(raw.label).slice(0, 80), baseUrl: url.value.baseUrl, where, createdAt: String(raw.createdAt ?? "") });
      }
    } catch (err) {
      const aside = `${this.file}.bad`;
      this.loadError = `accounts.json could not be read (${err instanceof Error ? err.message : String(err)}). It was renamed to ${aside}`;
      try {
        renameSync(this.file, aside);
      } catch {
        // Keep going with an empty list; the next save writes a new file.
      }
      this.servers = [];
    }
    for (const s of this.servers) this.register(s);
  }

  add(input: { label: string; baseUrl: string; apiKey?: string | undefined; where?: "lan" | "cloud" | undefined }): ProviderAccount {
    const parsed = parseServerUrl(input.baseUrl);
    if (!parsed.ok) throw new ServerInputError(parsed.error);
    if (this.servers.length >= MAX_SERVERS) throw new ServerInputError(`At most ${MAX_SERVERS} model servers can be added`);
    const where: ServerWhere = parsed.value.where === "this-pc" ? "this-pc" : (input.where ?? parsed.value.where);
    const key = input.apiKey?.trim() || undefined;
    if (key && where === "cloud" && parsed.value.baseUrl.startsWith("http:"))
      throw new ServerInputError("Use https:// for a server on the internet. A key sent over http:// can be read on the way");
    const label = input.label.trim();
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "server";
    let id: string;
    do id = `srv-${slug}-${randomBytes(2).toString("hex")}`;
    while (this.registry.get(id));
    const saved: SavedServer = { id, label, baseUrl: parsed.value.baseUrl, where, createdAt: new Date().toISOString() };
    if (key) this.sessionKeys.set(id, key);
    this.servers.push(saved);
    try {
      this.save();
    } catch (err) {
      this.servers.pop();
      this.sessionKeys.delete(id);
      throw err;
    }
    return this.register(saved);
  }

  remove(id: string): boolean {
    const i = this.servers.findIndex((s) => s.id === id);
    if (i < 0) return false;
    const [gone] = this.servers.splice(i, 1);
    try {
      this.save();
    } catch (err) {
      this.servers.splice(i, 0, gone!);
      throw err;
    }
    this.sessionKeys.delete(id);
    this.registry.remove(id);
    this.registry.labels.forget(id);
    return true;
  }

  /** GET /models on a server that is not saved yet. */
  async test(input: { baseUrl: string; apiKey?: string | undefined }): Promise<HealthResult> {
    const parsed = parseServerUrl(input.baseUrl);
    if (!parsed.ok) return { ok: false, detail: parsed.error };
    const key = input.apiKey?.trim() || undefined;
    if (key && parsed.value.where === "cloud" && parsed.value.baseUrl.startsWith("http:"))
      return { ok: false, detail: "Use https:// for a server on the internet. A key sent over http:// can be read on the way" };
    return new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: parsed.value.baseUrl, ...(key ? { apiKey: key } : {}), ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) }).healthCheck();
  }

  private register(s: SavedServer): ProviderAccount {
    const keyRef = keyRefFor(s.id);
    const session = this.sessionKeys.get(s.id);
    const fromSecrets = session ? undefined : this.secrets.get(keyRef);
    const key = session ?? fromSecrets;
    const account: ProviderAccount = {
      id: s.id,
      kind: "openai-compatible",
      label: s.label,
      // Under the desktop Shell, an environment key came from the OS keychain (secrets.rs).
      credential: session ? "session" : fromSecrets ? (process.env.T3_SHELL_SECRETS === "1" ? "keychain" : "env") : "none",
      baseUrl: s.baseUrl,
      where: s.where,
      custom: true,
      keyRef,
    };
    this.registry.add(account, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: s.baseUrl, ...(key ? { apiKey: key } : {}), ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) }));
    return account;
  }

  /** Writes the list (never a key) through a temp file, so a crash cannot leave half a file. */
  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, servers: this.servers }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
