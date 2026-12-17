import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ATTACHMENT_TAG, BUILTIN_DISCIPLINES, disciplinePresetId, attachmentModelText, renderSkill, skillTrigger, type BusEvent, type MessageCreatedPayload, type ServerMessage, type Skill } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { Store } from "../src/bus/store.js";
import { Composer } from "../src/composer/attachments.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { BUILTIN_SKILLS } from "../src/skills/builtin.js";
import { SkillStore, formatSkill, parseSkill } from "../src/skills/skills.js";
import { ToolHost } from "../src/tools/host.js";

const FILE = `---
name: "Door check"
description: "Checks doors"
agent: native
arguments:
  - name: level
    description: "Level name"
    default: "L1"
  - name: rating
    required: true
---
Check every door on {{level}} for a {{ rating }} fire rating.
`;

describe("skill files", () => {
  it("parses front matter, arguments and body, and writes the same format back", () => {
    const s = parseSkill(FILE, "door-check", "project", "/p/.t3lab/skills/door-check.md");
    expect(s).toMatchObject({ id: "project:door-check", name: "Door check", description: "Checks doors", agent: "native", arguments: [{ name: "level", description: "Level name", default: "L1" }, { name: "rating", required: true }] });
    expect(s.body).toBe("Check every door on {{level}} for a {{ rating }} fire rating.");
    expect(parseSkill(formatSkill(s), "door-check", "user")).toMatchObject({ name: s.name, arguments: s.arguments, body: s.body, agent: "native" });
    expect(parseSkill("Just text", "plain", "user")).toMatchObject({ name: "plain", body: "Just text", warning: expect.stringMatching(/no front matter/) });
  });

  it("fills in arguments with defaults and refuses a missing required one or an unknown placeholder", () => {
    const s = parseSkill(FILE, "door-check", "user");
    expect(renderSkill(s, { rating: "EI 60" })).toBe("Check every door on L1 for a EI 60 fire rating.");
    expect(renderSkill(s, { rating: "EI 30", level: "L2" })).toBe("Check every door on L2 for a EI 30 fire rating.");
    expect(() => renderSkill(s, {})).toThrow(/needs a value for rating/);
    expect(() => renderSkill({ ...s, body: "{{nope}}" }, { rating: "x" })).toThrow(/declares no argument/);
  });

  it("opens the $ picker at the start of a word only", () => {
    expect(skillTrigger("$che", 4)).toEqual({ query: "che", start: 0, end: 4 });
    expect(skillTrigger("please $qa", 10)).toEqual({ query: "qa", start: 7, end: 10 });
    expect(skillTrigger("costs US$5", 10)).toBeUndefined();
  });
});

describe("built-in Tekla skills against the Tekla MCP snapshot", () => {
  // A copy of a recent Tekla MCP release (fixtures/tekla/README.md); users install the newest release.
  const snap = JSON.parse(readFileSync(new URL("./fixtures/tekla/tekla-v1.0.0.tools_snapshot.json", import.meta.url), "utf8")) as { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
  const TEKLA_TOOLS = new Set(snap.tools.map((t) => t.name));
  const WRITE = /^(create_|modify_|set_|move_|copy_|delete_|save_)|^(run_macro|create_report|select_objects)$/;
  const tekla = BUILTIN_SKILLS.filter((b) => b.slug.includes("-tekla-")).map((b) => parseSkill(b.text, b.slug, "built-in"));

  it("has the four Tekla skills, parsed without warnings", () => {
    expect(tekla.map((s) => s.slug)).toEqual(["cns-tekla-part-data", "prefab-tekla-assembly-marks", "prefab-tekla-uda-check", "prefab-tekla-drawing-set"]);
    for (const s of tekla) expect(s.warning, s.slug).toBeUndefined();
    expect(snap.tools.filter((t) => WRITE.test(t.name)).length).toBeGreaterThan(0);
  });

  it.each(tekla.map((s) => [s.slug, s] as const))("%s names only read tools of the snapshot and says not to change the model", (_slug, s) => {
    const text = `${s.body}\n${s.description}`;
    const used = [...new Set([...text.matchAll(/\bt3lab-tekla\.([a-z][a-z0-9_]*)/g)].map((m) => m[1]!))];
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((t) => !TEKLA_TOOLS.has(t)), "tools missing from the snapshot").toEqual([]);
    expect(used.filter((t) => WRITE.test(t)), "write tools").toEqual([]);
    for (const t of used) expect(snap.tools.find((x) => x.name === t)?.annotations?.readOnlyHint, t).toBe(true);
    // No write tool is named at all, with or without the server prefix.
    for (const t of snap.tools.filter((x) => WRITE.test(x.name))) expect(text, t.name).not.toContain(t.name);
    const steps = s.body.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(steps.at(-1)).toMatch(/^\d+\. Do not change the model\./);
  });
});

describe("SkillStore", () => {
  function setup() {
    const root = mkdtempSync(join(tmpdir(), "t3-skills-"));
    const project = join(root, "proj");
    mkdirSync(join(project, ".t3lab", "skills"), { recursive: true });
    writeFileSync(join(project, ".t3lab", "skills", "door-check.md"), FILE);
    writeFileSync(join(project, ".t3lab", "skills", "Bad Name!.md"), FILE);
    const store = new SkillStore({ userDir: join(root, "user"), projectFolder: (id) => (id === "p1" ? project : null) });
    return { root, project, store };
  }

  it("lists project, user and built-in skills, with the built-in BIM skills", () => {
    const { store } = setup();
    const builtin = store.list().filter((s) => s.source === "built-in");
    expect(builtin.map((s) => s.slug)).toEqual(["check-sheet-naming", "summarise-spec-section", "qa-schedule", "arc-door-fire-rating", "arc-room-data", "cns-structural-marks", "cns-level-grid-check", "mep-system-data", "mep-clash-triage", "revizto-clash-plan", "prefab-assembly-marks", "prefab-shop-drawing-set", "set-overall-plans", "set-ceiling-plans", "set-unit-plans", "set-toilet-plans", "set-staircase-plans", "set-enlarged-plans", "set-door-window-schedules", "excel-to-revit-parameters", "cns-tekla-part-data", "prefab-tekla-assembly-marks", "prefab-tekla-uda-check", "prefab-tekla-drawing-set", "discipline-review", "model-health", "iso19650-naming", "ids-check", "bep-draft", "iso19650-share", "model-checker-import", "revit-family"]);
    for (const b of builtin) expect(() => renderSkill(b, Object.fromEntries(b.arguments.map((a) => [a.name, "x"])))).not.toThrow();
    expect(renderSkill(builtin[0]!, {})).toContain("`^[A-Z]{1,2}-\\d{3}$`");
    expect(store.list("p1").map((s) => s.id).slice(0, 1)).toEqual(["project:door-check"]);
    expect(store.list().some((s) => s.source === "project")).toBe(false);
  });

  it("saves and deletes user and project skills, never built-in ones", () => {
    const { store, project, root } = setup();
    const saved = store.save({ slug: "qa-rooms", source: "user", name: "QA rooms", description: "Rooms", arguments: [{ name: "level", default: "L1" }], body: "Check rooms on {{level}}." });
    expect(saved).toMatchObject({ id: "user:qa-rooms", path: join(root, "user", "qa-rooms.md") });
    expect(readFileSync(saved.path!, "utf8")).toContain('name: "QA rooms"');
    expect(() => store.save({ slug: "bad", source: "user", name: "Bad", body: "{{missing}}" })).toThrow(/declares no argument/);
    expect(() => store.save({ slug: "x", source: "project", projectId: "nope", name: "X", body: "y" })).toThrow(/no folder/);
    expect(store.save({ slug: "team", source: "project", projectId: "p1", name: "Team", body: "Team skill" }).path).toBe(join(project, ".t3lab", "skills", "team.md"));
    expect(() => store.delete("built-in:qa-schedule")).toThrow(/cannot be deleted/);
    store.delete("user:qa-rooms");
    expect(() => store.get("user:qa-rooms")).toThrow(/No skill/);
  });

  it("resolves a $ skill into a tagged attachment the model and the Context Inspector see", async () => {
    const { store } = setup();
    const db = openDatabase(":memory:");
    const s = new Store(db);
    const p = s.createProject("Tower", "", setup().project);
    const composer = new Composer(s, new DrawingIndex({}), undefined, Date.now, new SkillStore({ userDir: null, projectFolder: () => p.rootFolder }));
    const a = await composer.resolve(p.id, { kind: "skill", id: "project:door-check", args: { rating: "EI 60", extra: "ignored" } });
    expect(a).toMatchObject({ kind: "text", origin: "skill", name: "Door check", skill: { id: "project:door-check", source: "project", args: { level: "L1", rating: "EI 60" }, agent: "native" }, text: "Check every door on L1 for a EI 60 fire rating." });
    const model = attachmentModelText(a);
    expect(model.startsWith(`${ATTACHMENT_TAG} name="Door check" type="skill" skill="project:door-check">`)).toBe(true);
    expect(a.tokens).toBeGreaterThan(5);
    await expect(composer.resolve(p.id, { kind: "skill", id: "project:door-check", args: {} })).rejects.toThrow(/needs a value for rating/);
    await expect(composer.resolve(null, { kind: "skill", id: "built-in:qa-schedule", args: { schedule: "Door Schedule" } })).resolves.toMatchObject({ name: "QA a schedule" });
    void store;
  });

  it("can create a reviewed skill draft without overwriting a saved shortcut", () => {
    const { store, project } = setup();
    const draft = { slug: "door-check", source: "project" as const, projectId: "p1", name: "Draft", body: "Review the schedule." };
    expect(() => store.save(draft, true)).toThrow(/shortcut already exists/);
    expect(readFileSync(join(project, ".t3lab", "skills", "door-check.md"), "utf8")).toBe(FILE);
    expect(store.save({ ...draft, slug: "review-schedule" }, true)).toMatchObject({ id: "project:review-schedule", body: draft.body });
  });
});

describe("discipline-review built-in skill", () => {
  const skill = () => new SkillStore({ userDir: join(tmpdir(), "t3-skills-none"), projectFolder: () => null }).list().find((s) => s.slug === "discipline-review")!;

  it("is listed, with the four discipline ids and the active document as defaults", () => {
    const s = skill();
    expect(s.source).toBe("built-in");
    expect(s.arguments.map((a) => [a.name, a.default])).toEqual([["disciplines", "arc,cns,mep,prefab"], ["scope", "the active Revit document"]]);
    // The defaults are the built-in discipline profiles, and their agents are the preset ids the skill looks up.
    expect(s.arguments[0]!.default!.split(",")).toEqual(BUILTIN_DISCIPLINES.map((d) => d.id));
    expect(disciplinePresetId("arc")).toBe("preset-disc-arc");
  });

  it("renders the steps: agents_list, one subagents_run, issues.add with the discipline, and never a write tool", () => {
    const text = renderSkill(skill(), {});
    expect(text).toContain("arc,cns,mep,prefab");
    expect(text).toContain("the active Revit document");
    expect(text).toContain("agents_list");
    expect(text).toContain("preset-disc-<id>");
    expect(text).toContain("Builder > Disciplines");
    expect(text.match(/subagents_run/g)).toHaveLength(1);
    expect(text).toContain("Read only");
    expect(text).toContain("element id, category, problem, suggested fix");
    expect(text).toContain("issues.add");
    expect(text).toContain("`discipline`");
    expect(text).toContain("worst 3");
    expect(text).toContain("Never call a write tool");
    expect(text).not.toMatch(/\{\{/);
  });

  it("takes other disciplines and another scope", () => {
    const text = renderSkill(skill(), { disciplines: "mep", scope: "Level 2 of the linked model" });
    expect(text).toContain("for these disciplines: mep.");
    expect(text).toContain("Level 2 of the linked model");
  });
});

describe("skills over the API: devices send, only the desktop edits", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function connect(url: string) {
    const ws = new WebSocket(url);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d)) as ServerMessage));
    let next = 1;
    const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params }));
      for (let i = 0; i < 400; i++) {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (m) {
          if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
          return (m as { result: T }).result;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no answer to ${method}`);
    };
    return { ws, inbox, call, open: new Promise((r) => ws.once("open", r)) };
  }
  const http = (port: number, path: string, body: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
        let b = "";
        res.on("data", (c) => (b += String(c)));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
      });
      req.on("error", reject);
      req.end(data);
    });

  it("lets a paired phone list skills and send one, but not save or delete", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    const userDir = mkdtempSync(join(tmpdir(), "t3-skills-api-"));
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost(), skillsDir: userDir });
    const ui = connect(`ws://127.0.0.1:${core.port}/ws?token=ui`);
    await ui.open;
    expect(await ui.call<Skill>("skills.save", { skill: { slug: "mine", source: "user", name: "Mine", body: "Do the thing." } })).toMatchObject({ id: "user:mine" });
    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const paired = JSON.parse((await http(core.port, "/api/pair", { code, name: "Phone" })).body) as { token: string };
    const { ticket } = JSON.parse((await http(core.port, "/api/ticket", undefined, { authorization: `Bearer ${paired.token}` })).body) as { ticket: string };
    const phone = connect(`ws://127.0.0.1:${core.port}/ws?ticket=${ticket}`);
    await phone.open;
    const cli = connect(`ws://127.0.0.1:${core.port}/ws?token=cli`);
    await cli.open;
    try {
      const list = await phone.call<Skill[]>("skills.list");
      expect(list.map((s) => s.id)).toContain("user:mine");
      await expect(phone.call("skills.save", { skill: { slug: "x", source: "user", name: "X", body: "y" } })).rejects.toThrow(/forbidden/);
      await expect(phone.call("skills.delete", { id: "user:mine" })).rejects.toThrow(/forbidden/);
      await expect(cli.call("skills.list")).rejects.toThrow(/forbidden/);
      const conv = await phone.call<{ id: string }>("conversation.create", {});
      // A skill is sent from the phone like any attachment; the Core reads it.
      await phone.call("chat.send", { conversationId: conv.id, text: "go", accountId: "mock", model: "mock-echo", attachments: [{ kind: "skill", id: "user:mine", args: {} }] });
      const events = await ui.call<BusEvent[]>("conversation.events", { conversationId: conv.id });
      const msg = events.find((e) => e.type === "message.created")!.payload as MessageCreatedPayload;
      expect(msg.attachments?.[0]).toMatchObject({ origin: "skill", name: "Mine", text: "Do the thing." });
    } finally {
      ui.ws.close();
      phone.ws.close();
      cli.ws.close();
    }
  }, 20_000);
});
