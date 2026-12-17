import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";

const sys = { kind: "system" as const, id: "test" };

describe("Store", () => {
  it("gives each conversation its own increasing seq", () => {
    const s = new Store(openDatabase(":memory:"));
    const a = s.createConversation("A");
    const b = s.createConversation("B");
    const e1 = s.append({ conversationId: a.id, type: "run.started", from: sys, payload: {} });
    const e2 = s.append({ conversationId: a.id, type: "run.finished", from: sys, payload: {} });
    const e3 = s.append({ conversationId: b.id, type: "run.started", from: sys, payload: {} });
    expect([e1.seq, e2.seq, e3.seq]).toEqual([1, 2, 1]);
    expect(s.events(a.id, 1).map((e) => e.type)).toEqual(["run.finished"]);
  });

  it("round-trips payload, actors and meta", () => {
    const s = new Store(openDatabase(":memory:"));
    const c = s.createConversation();
    s.append({ conversationId: c.id, runId: "run_1", type: "tool.call", from: sys, to: { kind: "tool", id: "mcp:revit/get" }, payload: { args: { level: "L3" } }, meta: { tokensIn: 5 } });
    const [e] = s.events(c.id);
    expect(e).toMatchObject({ runId: "run_1", to: { id: "mcp:revit/get" }, payload: { args: { level: "L3" } }, meta: { tokensIn: 5 } });
  });

  it("finds saved message text only in the requested project and removes deleted history", () => {
    const db = openDatabase(":memory:");
    const s = new Store(db);
    const project = s.createProject("Tower");
    const other = s.createProject("Hospital");
    const c = s.createConversation("Door review", project.id);
    const hidden = s.createConversation("Other project", other.id);
    s.append({ conversationId: c.id, type: "message.created", from: sys, payload: { messageId: "m1", role: "assistant", text: "Kiểm tra phòng cháy.", reasoning: [{ text: "private token" }] } });
    s.append({ conversationId: hidden.id, type: "message.created", from: sys, payload: { messageId: "m2", role: "user", text: "phòng cháy" } });
    s.append({ conversationId: c.id, type: "tool.result", from: sys, payload: { text: "private token" } });
    expect(s.searchConversations(project.id, "phong-chay!")).toEqual([{ conversationId: c.id, title: "Door review", messageId: "m1", snippet: "Kiểm tra phòng cháy." }]);
    expect(s.searchConversations(project.id, "phong OR chay")).toEqual([]);
    expect(s.searchConversations(project.id, "private token")).toEqual([]);
    expect(s.searchConversations(project.id, "() *")).toEqual([]);
    db.prepare("DELETE FROM conversation WHERE id = ?").run(c.id);
    expect(s.searchConversations(project.id, "phong chay")).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS count FROM chat_search").get()).toMatchObject({ count: 1 });
    db.close();
  });

  it("backfills saved messages when opening a database from before chat search", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-chat-search-"));
    try {
      const db = openDatabase(dir);
      db.exec("DROP TABLE assistant_audit; DROP TABLE assistant_setting; DROP TABLE assistant_outlook_delta; DROP TABLE assistant_outlook; DROP TRIGGER chat_search_insert; DROP TRIGGER chat_search_delete; DROP TABLE chat_search; DROP TABLE a2a_key; DROP TABLE a2a_audit; ALTER TABLE memory DROP COLUMN pinned; DROP TABLE skill_proposal; DROP TABLE artifact_version; DROP TABLE artifact; DROP TABLE web_audit; DROP TABLE web_token; DROP TABLE web_grant; DROP TABLE web_client; DROP TABLE question; DROP TABLE schedule_run; DROP TABLE schedule; DROP TABLE inbox_seen; ALTER TABLE conversation DROP COLUMN team_json; DROP TABLE planner_session; DROP TABLE assistant_alias; DROP TABLE assistant_scan; DROP TABLE assistant_file; DROP TABLE assistant_card_key; DROP TABLE assistant_card; DROP TABLE assistant_signal; UPDATE schema_version SET version = version - 14;"); // the assistant settings and audit tables (BA15), the Outlook tables (BA13), chat search, the draft table (P4), the A2A publish tables, then pinned memories, skill proposals, artifacts, the web connector tables, the schedule tables, the inbox table, the team column (N02a), then the planner sessions (N03a)
      const old = new Store(db);
      const project = old.createProject("Tower");
      const c = old.createConversation("Before upgrade", project.id);
      old.append({ conversationId: c.id, type: "message.created", from: sys, payload: { messageId: "old-1", role: "user", text: "door schedule" } });
      db.close();

      const upgraded = openDatabase(dir);
      try {
        expect(new Store(upgraded).searchConversations(project.id, "schedule")).toMatchObject([{ conversationId: c.id, messageId: "old-1" }]);
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("EventBus", () => {
  it("stores normal events but not streaming deltas", () => {
    const s = new Store(openDatabase(":memory:"));
    const bus = new EventBus(s);
    const c = s.createConversation();
    const seen: string[] = [];
    const off = bus.subscribe(c.id, (e) => seen.push(`${e.type}@${e.seq}`));
    bus.publish({ conversationId: c.id, type: "run.started", from: sys, payload: {} });
    bus.publish({ conversationId: c.id, type: "message.delta", from: sys, payload: { text: "hi" } });
    off();
    bus.publish({ conversationId: c.id, type: "run.finished", from: sys, payload: {} });
    expect(seen).toEqual(["run.started@1", "message.delta@1"]);
    expect(s.events(c.id).map((e) => e.type)).toEqual(["run.started", "run.finished"]);
  });
});
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
