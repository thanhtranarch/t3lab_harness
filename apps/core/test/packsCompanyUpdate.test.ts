import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KNOWLEDGE_PACK_SCHEMA, PACK_FEED_SCHEMA, RULES_SCHEMA, parseItPolicy, type ItPolicy } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { PackService } from "../src/packs/service.js";
import { PackUpdater } from "../src/packs/update.js";
import { newCatalogKeyPair, publicKeyFrom, sha256, signCatalog } from "../src/tools/catalogSign.js";

/** Company packs and the Team sync folder (BK18), pack updates from a feed (BK20). */

const tmp = () => mkdtempSync(join(tmpdir(), "t3-packs2-"));
const own = { kind: "own", ref: "BEP 4.2" };
const rulesFile = (version = "1.0.0") => JSON.stringify({ schema: RULES_SCHEMA, pack: "co-rules", version, title: "Company rules", rules: [{ id: "CO-001", title: "Sheet numbers", host: "revit", reads: "list_sheets.sheets", field: "number", test: { op: "regex", pattern: "^A\\d{3}$" }, severity: "major", source: own, why: "Found by number.", fix: "Renumber." }] });
const manifestText = (id: string, version: string, extra: object = {}) => JSON.stringify({ schema: KNOWLEDGE_PACK_SCHEMA, id, version, title: `Pack ${id}`, licence: "Company internal", rules: ["rules/rules.json"], ...extra });

const me = { user: "minh", machine: "PC-MINH" };
function service(o: { data?: string | null; team?: string; role?: "publish" | "follow"; policy?: ItPolicy; builtin?: string; projects?: Record<string, string>; feed?: string } = {}) {
  const policy: ItPolicy = o.policy ?? {};
  const svc = new PackService({
    dataDir: o.data === undefined ? tmp() : o.data,
    builtin: o.builtin ?? null,
    team: { folder: () => o.team ?? "", role: () => o.role ?? "publish", enabled: () => !!o.team, me },
    policy: () => policy,
    projectRoot: (id) => o.projects?.[id] ?? null,
    projectIdOf: (root) => Object.entries(o.projects ?? {}).find(([, r]) => r === root)?.[0],
    now: () => new Date("2026-12-14T08:00:00Z"),
  });
  return { svc, policy };
}

describe("company pack and Team sync (BK18)", () => {
  it("authors a company pack, publishes it with who and when, and a second PC reads it from the shared folder", () => {
    const team = tmp();
    const a = service({ team });
    a.svc.create({ id: "acme", title: "Acme rules", version: "1.0.0", licence: "Company internal", description: "Our sheet rules", rules: rulesFile() });
    expect(a.svc.state().drafts).toMatchObject([{ id: "acme", version: "1.0.0" }]);
    const st = a.svc.publish({ id: "acme" });
    expect(st.drafts[0]!.published).toBe("1.0.0");
    const written = JSON.parse(readFileSync(join(team, "packs", "acme", "pack.json"), "utf8"));
    expect(written).toMatchObject({ id: "acme", version: "1.0.0", publishedBy: me, publishedAt: "2026-12-14T08:00:00.000Z" });

    // Another PC that only follows: same folder, packs listed read-only with the publisher, no publish.
    const b = service({ team, role: "follow" });
    const [p] = b.svc.state().packs;
    expect(p).toMatchObject({ id: "acme", layer: "team", licence: "Company internal", publishedBy: me, version: "1.0.0" });
    expect(b.svc.registry.get("co-rules")?.version).toBe("1.0.0");
    expect(b.svc.state().canPublish).toBe(false);
    expect(() => b.svc.publish({ id: "acme" })).toThrow(/only follows|Say which/);
  });

  it("a member who follows cannot publish; the IT policy 'follow' and 'off' also stop it", () => {
    const team = tmp();
    const dir = tmp();
    mkdirSync(join(dir, "rules"), { recursive: true });
    writeFileSync(join(dir, "pack.json"), manifestText("fromfolder", "1.0.0"));
    writeFileSync(join(dir, "rules", "rules.json"), rulesFile());
    expect(() => service({ team, role: "follow" }).svc.publish({ dir })).toThrow(/only follows/);
    expect(() => service({ team, policy: { teamSync: "follow" } }).svc.publish({ dir })).toThrow(/follow/);
    expect(() => service({ team, policy: { teamSync: "off" } }).svc.publish({ dir })).toThrow(/organization/);
    expect(existsSync(join(team, "packs"))).toBe(false);
    // From a folder: publishes.
    service({ team }).svc.publish({ dir });
    expect(existsSync(join(team, "packs", "fromfolder", "rules", "rules.json"))).toBe(true);
  });

  it("versioning: a version that is not higher is refused; the replaced version is kept in .history", () => {
    const team = tmp();
    const { svc } = service({ team });
    svc.create({ id: "acme", title: "Acme", version: "1.0.0", licence: "Internal", rules: rulesFile() });
    svc.publish({ id: "acme" });
    expect(() => svc.publish({ id: "acme" })).toThrow(/already has acme 1\.0\.0/);
    svc.create({ id: "acme", title: "Acme", version: "1.1.0", licence: "Internal", rules: rulesFile("1.1.0") });
    svc.publish({ id: "acme" });
    expect(JSON.parse(readFileSync(join(team, "packs", "acme", "pack.json"), "utf8")).version).toBe("1.1.0");
    expect(existsSync(join(team, "packs", ".history", "acme-1.0.0", "pack.json"))).toBe(true);
    svc.create({ id: "acme", title: "Acme", version: "1.0.5", licence: "Internal", rules: rulesFile() });
    expect(() => svc.publish({ id: "acme" })).toThrow(/Raise the version above 1\.1\.0/);
  });

  it("refuses a pack that holds something that looks like a key, and a rule file that is not a rule file", () => {
    const { svc } = service({ team: tmp() });
    expect(() => svc.create({ id: "bad", title: "Bad", version: "1.0.0", licence: "x", rules: "{}" })).toThrow();
    const dir = tmp();
    mkdirSync(join(dir, "skills"), { recursive: true });
    mkdirSync(join(dir, "rules"), { recursive: true });
    writeFileSync(join(dir, "pack.json"), manifestText("leaky", "1.0.0", { skills: ["skills/a.md"] }));
    writeFileSync(join(dir, "rules", "rules.json"), rulesFile());
    writeFileSync(join(dir, "skills", "a.md"), "use key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH");
    expect(() => svc.publish({ dir })).toThrow();
  });

  it("per project: a pack can be turned off; its rules then stop loading for that project only", () => {
    const team = tmp();
    const proj = tmp();
    const { svc } = service({ team, projects: { p1: proj, p2: tmp() } });
    svc.create({ id: "acme", title: "Acme", version: "1.0.0", licence: "Internal", rules: rulesFile() });
    svc.publish({ id: "acme" });
    expect(svc.state("p1").packs[0]!.disabled).toBeUndefined();
    const st = svc.setEnabled("p1", "acme", false);
    expect(st.packs[0]).toMatchObject({ id: "acme", disabled: true });
    expect(svc.registry.get("co-rules", { projectRoot: proj })).toBeUndefined();
    expect(svc.registry.get("co-rules", { projectRoot: join(proj, "..") })).toBeDefined();
    expect(svc.state("p2").packs[0]!.disabled).toBeUndefined();
    expect(svc.setEnabled("p1", "acme", true).packs[0]!.disabled).toBeUndefined();
  });

  it("settings are kept in the data folder", () => {
    const data = tmp();
    service({ data, projects: { p1: tmp() } }).svc.setEnabled("p1", "x", false);
    expect(JSON.parse(readFileSync(join(data, "pack-settings.json"), "utf8")).disabled).toEqual({ p1: ["x"] });
  });
});

/* ── Updates: a local HTTP server serves the feed and the files ── */

let server: Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

async function serve(files: Map<string, Buffer | string>): Promise<{ url: string; hits: string[] }> {
  const hits: string[] = [];
  server = createServer((req, res) => {
    hits.push(req.url ?? "");
    const f = files.get(req.url ?? "");
    if (f === undefined) {
      res.statusCode = 404;
      res.end("no");
      return;
    }
    res.end(f);
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits };
}

/** The files of pack `id` at `version`, and the feed that lists them. */
function release(id: string, version: string, files: Map<string, Buffer | string>, over: { badHash?: boolean; packs?: unknown[] } = {}) {
  const man = manifestText(id, version);
  const rules = rulesFile(version);
  files.set(`/${id}/${version}/pack.json`, man);
  files.set(`/${id}/${version}/rules/rules.json`, rules);
  return { id, version, title: `Pack ${id}`, licence: "Company internal", files: [{ path: "pack.json", sha256: sha256(man) }, { path: "rules/rules.json", sha256: over.badHash ? "0".repeat(64) : sha256(rules) }] };
}
const feedOf = (...packs: unknown[]) => JSON.stringify({ schema: PACK_FEED_SCHEMA, packs });

describe("pack updates without an app release (BK20)", () => {
  it("check, download, verify and swap; the page shows what is offered and the installed version changes", async () => {
    const files = new Map<string, Buffer | string>();
    files.set("/feed.json", feedOf(release("acme", "1.2.0", files)));
    const { url, hits } = await serve(files);
    const data = tmp();
    const { svc } = service({ data });
    svc.setUpdates(`${url}/feed.json`, false);
    const checked = await svc.check();
    expect(checked.updates.error).toBeUndefined();
    expect(checked.updates).toMatchObject({ signed: false, offers: [{ id: "acme", available: "1.2.0", files: 2 }] });
    expect(hits).toEqual(["/feed.json"]); // checking downloads no pack file
    expect(checked.packs).toEqual([]);

    const done = await svc.apply("acme");
    expect(done.packs[0]).toMatchObject({ id: "acme", version: "1.2.0", updated: true, layer: "builtin" });
    expect(svc.registry.get("co-rules")?.version).toBe("1.2.0");
    expect(done.updates.offers).toEqual([]);
    expect(existsSync(join(data, "pack-updates", ".staging", "acme-1.2.0"))).toBe(false);
  });

  it("a file that does not match its SHA-256 installs nothing, and leaves the old version", async () => {
    const files = new Map<string, Buffer | string>();
    files.set("/feed.json", feedOf(release("acme", "1.0.0", files)));
    const { url } = await serve(files);
    const { svc } = service({});
    svc.setUpdates(`${url}/feed.json`, false);
    await svc.apply("acme");
    // 1.1.0 is served with a wrong hash.
    files.set("/feed.json", feedOf(release("acme", "1.1.0", files, { badHash: true })));
    const r = await svc.check();
    expect(r.updates.offers[0]!.available).toBe("1.1.0");
    await expect(svc.apply("acme")).rejects.toThrow(/SHA-256/);
    expect(svc.state().packs[0]!.version).toBe("1.0.0");
  });

  it("rolls back to the previous version, and again forward", async () => {
    const files = new Map<string, Buffer | string>();
    files.set("/feed.json", feedOf(release("acme", "1.0.0", files)));
    const { url } = await serve(files);
    const { svc } = service({});
    svc.setUpdates(`${url}/feed.json`, false);
    await svc.apply("acme");
    files.set("/feed.json", feedOf(release("acme", "1.1.0", files)));
    await svc.apply("acme");
    expect(svc.state().packs[0]!.version).toBe("1.1.0");
    expect(svc.state().updates.rollback).toEqual([{ id: "acme", version: "1.0.0" }]);
    expect(svc.rollback("acme").packs[0]!.version).toBe("1.0.0");
    expect(svc.rollback("acme").packs[0]!.version).toBe("1.1.0");
    expect(() => svc.rollback("nope")).toThrow(/no earlier version/);
  });

  it("an update over a built-in pack can be rolled back to the built-in version", async () => {
    const builtin = tmp();
    mkdirSync(join(builtin, "acme", "rules"), { recursive: true });
    writeFileSync(join(builtin, "acme", "pack.json"), manifestText("acme", "1.0.0"));
    writeFileSync(join(builtin, "acme", "rules", "rules.json"), rulesFile("1.0.0"));
    const files = new Map<string, Buffer | string>();
    files.set("/feed.json", feedOf(release("acme", "2.0.0", files)));
    const { url } = await serve(files);
    const { svc } = service({ builtin });
    svc.setUpdates(`${url}/feed.json`, false);
    expect((await svc.check()).updates.offers).toMatchObject([{ id: "acme", current: "1.0.0", available: "2.0.0" }]);
    await svc.apply("acme");
    expect(svc.state().packs[0]).toMatchObject({ version: "2.0.0", updated: true });
    expect(svc.state().updates.rollback).toEqual([{ id: "acme", version: "1.0.0" }]);
    expect(svc.rollback("acme").packs[0]).toMatchObject({ version: "1.0.0" });
    expect(svc.state().packs[0]!.updated).toBeUndefined();
  });

  it("a feed that is down, not JSON or not a feed is an error on the page; nothing changes", async () => {
    const files = new Map<string, Buffer | string>([["/bad.json", "not json"], ["/shape.json", JSON.stringify({ schema: "x" })]]);
    const { url } = await serve(files);
    const { svc } = service({});
    svc.setUpdates(`${url}/missing.json`, false);
    expect((await svc.check()).updates.error).toMatch(/404/);
    svc.setUpdates(`${url}/bad.json`, false);
    expect((await svc.check()).updates.error).toMatch(/not valid JSON/);
    svc.setUpdates(`${url}/shape.json`, false);
    expect((await svc.check()).updates.error).toMatch(/packfeed/);
    svc.setUpdates("http://example.com/feed.json", false);
    expect((await svc.check()).updates.error).toMatch(/https/);
  });

  it("a feed in the Team sync folder (a file path) works the same way", async () => {
    const team = tmp();
    const feedDir = join(team, "packs-feed");
    mkdirSync(join(feedDir, "acme", "1.0.0", "rules"), { recursive: true });
    const man = manifestText("acme", "1.0.0");
    const rules = rulesFile();
    writeFileSync(join(feedDir, "acme", "1.0.0", "pack.json"), man);
    writeFileSync(join(feedDir, "acme", "1.0.0", "rules", "rules.json"), rules);
    writeFileSync(join(feedDir, "feed.json"), feedOf({ id: "acme", version: "1.0.0", files: [{ path: "pack.json", sha256: sha256(man) }, { path: "rules/rules.json", sha256: sha256(rules) }] }));
    const { svc } = service({ team });
    svc.setUpdates(join(feedDir, "feed.json"), false);
    await svc.apply("acme");
    expect(svc.state().packs[0]).toMatchObject({ id: "acme", version: "1.0.0", updated: true });
  });

  it("signature: with a trusted key an unsigned or wrongly signed feed is refused, a signed one is used", async () => {
    const files = new Map<string, Buffer | string>();
    const feed = feedOf(release("acme", "1.0.0", files));
    files.set("/feed.json", feed);
    const { url } = await serve(files);
    const pair = newCatalogKeyPair();
    const up = new PackUpdater({ dir: tmp(), trustedKeys: [publicKeyFrom(pair.publicKey)] });
    await expect(up.readFeed(`${url}/feed.json`)).rejects.toThrow(/not signed/);
    files.set("/feed.json.sig", signCatalog(Buffer.from("something else"), pair.privateKeyPem));
    await expect(up.readFeed(`${url}/feed.json`)).rejects.toThrow(/does not verify/);
    files.set("/feed.json.sig", signCatalog(Buffer.from(feed), pair.privateKeyPem));
    const r = await up.readFeed(`${url}/feed.json`);
    expect(r.signed).toBe(true);
    await up.apply(r, "acme");
    expect(up.installed("acme")).toBe("1.0.0");
  });

  it("IT policy: off stops checks and applies; the pinned feed replaces the user's; auto-apply needs the policy and the user's switch", async () => {
    const files = new Map<string, Buffer | string>();
    files.set("/feed.json", feedOf(release("acme", "1.0.0", files)));
    const { url } = await serve(files);
    const off = service({ policy: { packUpdates: "off" } });
    await expect(off.svc.check()).rejects.toThrow(/organization/);
    await expect(off.svc.apply("acme")).rejects.toThrow(/organization/);

    const pinned = service({ policy: { packFeed: `${url}/feed.json` } });
    expect(pinned.svc.state().updates).toMatchObject({ feed: `${url}/feed.json`, pinned: true });
    expect(() => pinned.svc.setUpdates("https://other.example/feed.json", false)).toThrow(/organization/);
    expect((await pinned.svc.check()).updates.offers).toHaveLength(1);

    // No auto-apply without the click unless the policy says auto and the user turned it on.
    const manual = service({ policy: {} });
    manual.svc.setUpdates(`${url}/feed.json`, true);
    expect(manual.svc.state().updates.autoApply).toBe(false);
    expect(await manual.svc.autoUpdate()).toEqual([]);
    expect(manual.svc.state().packs).toEqual([]);

    const auto = service({ policy: { packUpdates: "auto" } });
    auto.svc.setUpdates(`${url}/feed.json`, false);
    expect(await auto.svc.autoUpdate()).toEqual([]);
    auto.svc.setUpdates(`${url}/feed.json`, true);
    expect(await auto.svc.autoUpdate()).toEqual(["acme 1.0.0"]);
    expect(auto.svc.state().packs[0]).toMatchObject({ id: "acme", version: "1.0.0" });
  });

  it("the policy file parses packUpdates and packFeed", () => {
    expect(parseItPolicy('{"packUpdates":"auto","packFeed":"https://x.example/feed.json"}').error).toBeUndefined();
  });
});
