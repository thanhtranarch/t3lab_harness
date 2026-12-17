import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [
  `CREATE TABLE conversation (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE event (
     id TEXT PRIMARY KEY,
     conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL,
     ts TEXT NOT NULL,
     run_id TEXT,
     parent_id TEXT,
     caused_by TEXT,
     type TEXT NOT NULL,
     from_json TEXT NOT NULL,
     to_json TEXT,
     payload_json TEXT NOT NULL,
     meta_json TEXT,
     UNIQUE (conversation_id, seq)
   );
   CREATE INDEX event_run ON event(run_id);`,
  `CREATE TABLE project (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     instructions TEXT NOT NULL DEFAULT '',
     root_folder TEXT,
     created_at TEXT NOT NULL
   );
   ALTER TABLE conversation ADD COLUMN project_id TEXT REFERENCES project(id) ON DELETE SET NULL;
   CREATE INDEX conversation_project ON conversation(project_id);`,
  // Performance stats read events of one type across all chats.
  `CREATE INDEX event_type_ts ON event(type, ts);`,
  // Knowledge 1 (step 10): knowledge bases, documents, chunks and a keyword index.
  // The index holds folded text (no diacritics, đ as d), so "phong chay" finds "phòng cháy".
  `CREATE TABLE kb (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     sources_json TEXT NOT NULL DEFAULT '[]',
     excluded_json TEXT NOT NULL DEFAULT '[]',
     chunking_json TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX kb_project ON kb(project_id);
   CREATE TABLE kb_document (
     id TEXT PRIMARY KEY,
     kb_id TEXT NOT NULL REFERENCES kb(id) ON DELETE CASCADE,
     path TEXT NOT NULL,
     kind TEXT NOT NULL,
     title TEXT NOT NULL,
     sha256 TEXT,
     size INTEGER NOT NULL DEFAULT 0,
     mtime_ms REAL NOT NULL DEFAULT 0,
     status TEXT NOT NULL,
     pages INTEGER,
     chunks INTEGER NOT NULL DEFAULT 0,
     scanned_pages INTEGER NOT NULL DEFAULT 0,
     error TEXT,
     indexed_at TEXT,
     UNIQUE (kb_id, path)
   );
   CREATE TABLE kb_chunk (
     id INTEGER PRIMARY KEY,
     document_id TEXT NOT NULL REFERENCES kb_document(id) ON DELETE CASCADE,
     ordinal INTEGER NOT NULL,
     page INTEGER,
     line INTEGER,
     heading_path TEXT NOT NULL DEFAULT '',
     text TEXT NOT NULL,
     tokens INTEGER NOT NULL,
     bbox_json TEXT,
     lines_json TEXT
   );
   CREATE INDEX kb_chunk_document ON kb_chunk(document_id, ordinal);
   CREATE VIRTUAL TABLE kb_chunk_fts USING fts5(title, heading, body, tokenize = "unicode61 remove_diacritics 2");`,
  // Knowledge 2 (step 11): an optional embedding model per knowledge base and one vector per chunk
  // (float32, unit length). `model` is "<account>\n<model id>", so vectors of two models never mix.
  `ALTER TABLE kb ADD COLUMN embedding_json TEXT;
   ALTER TABLE kb_document ADD COLUMN embed_error TEXT;
   CREATE TABLE kb_vector (
     chunk_id INTEGER PRIMARY KEY REFERENCES kb_chunk(id) ON DELETE CASCADE,
     kb_id TEXT NOT NULL,
     model TEXT NOT NULL,
     dims INTEGER NOT NULL,
     vector BLOB NOT NULL
   );
   CREATE INDEX kb_vector_kb ON kb_vector(kb_id, model);`,
  // Memory and context (step 16): memories per project (project_id NULL = global).
  `CREATE TABLE memory (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     body TEXT NOT NULL,
     status TEXT NOT NULL,
     source_conversation_id TEXT,
     source_message_id TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX memory_project ON memory(project_id, status);`,
  // Remote clients (9.7): paired devices keep only the SHA-256 of their token, plus an audit trail.
  `CREATE TABLE device (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     token_sha256 TEXT NOT NULL UNIQUE,
     scopes_json TEXT NOT NULL,
     created_at TEXT NOT NULL,
     last_seen_at TEXT NOT NULL,
     last_route TEXT
   );
   CREATE TABLE device_audit (
     id INTEGER PRIMARY KEY,
     ts TEXT NOT NULL,
     device_id TEXT NOT NULL,
     device_name TEXT NOT NULL,
     action TEXT NOT NULL,
     detail_json TEXT
   );
   CREATE INDEX device_audit_ts ON device_audit(ts);`,
  // Knowledge 3: search settings per base (rerank, floors, rewrite, grounded default), web pages
  // (address, fetch time, extracted text) and the cell range of XLSX chunks. Only adds columns
  // to the kb tables, so it can be renumbered freely.
  `ALTER TABLE kb ADD COLUMN settings_json TEXT;
   ALTER TABLE kb_document ADD COLUMN url TEXT;
   ALTER TABLE kb_document ADD COLUMN fetched_at TEXT;
   ALTER TABLE kb_document ADD COLUMN web_json TEXT;
   ALTER TABLE kb_chunk ADD COLUMN cell_range TEXT;`,
  `ALTER TABLE conversation ADD COLUMN orchestration_json TEXT;`,
  // Local history search indexes saved message text. Tool results and streaming deltas stay out.
  `CREATE VIRTUAL TABLE chat_search USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
   INSERT INTO chat_search (rowid, text)
     SELECT rowid, json_extract(payload_json, '$.text') FROM event
     WHERE type = 'message.created' AND json_type(payload_json, '$.text') = 'text'
       AND length(trim(json_extract(payload_json, '$.text'))) > 0;
   CREATE TRIGGER chat_search_insert AFTER INSERT ON event
   WHEN NEW.type = 'message.created' AND json_type(NEW.payload_json, '$.text') = 'text'
     AND length(trim(json_extract(NEW.payload_json, '$.text'))) > 0
   BEGIN
     INSERT INTO chat_search (rowid, text) VALUES (NEW.rowid, json_extract(NEW.payload_json, '$.text'));
   END;
   CREATE TRIGGER chat_search_delete AFTER DELETE ON event WHEN OLD.type = 'message.created'
   BEGIN
     DELETE FROM chat_search WHERE rowid = OLD.rowid;
   END;`,
  // Draft journal (P4): the composer draft per key, so a crash does not lose it.
  `CREATE TABLE IF NOT EXISTS draft (
     key TEXT PRIMARY KEY,
     body_json TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );`,
  // Publishing agents over A2A (9.8): caller keys keep only the SHA-256 of the key; every remote call is audited (no message text).
  `CREATE TABLE a2a_key (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     key_sha256 TEXT NOT NULL UNIQUE,
     prefix TEXT NOT NULL,
     agent_ids_json TEXT NOT NULL,
     per_minute INTEGER NOT NULL,
     max_concurrent INTEGER NOT NULL,
     created_at TEXT NOT NULL,
     last_used_at TEXT,
     revoked_at TEXT
   );
   CREATE TABLE a2a_audit (
     id INTEGER PRIMARY KEY,
     ts TEXT NOT NULL,
     key_id TEXT,
     key_name TEXT,
     agent_id TEXT,
     method TEXT NOT NULL,
     task_id TEXT,
     outcome TEXT NOT NULL,
     input_tokens INTEGER,
     output_tokens INTEGER,
     address TEXT NOT NULL,
     duration_ms INTEGER,
     chars INTEGER,
     error TEXT
   );
   CREATE INDEX a2a_audit_ts ON a2a_audit(ts);`,
  // Pinned memories are always sent (7.3); the others by relevance within the memory budget.
  `ALTER TABLE memory ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`,
  // Skill proposals of agents and of the learning review: they wait for the user like memory proposals.
  `CREATE TABLE skill_proposal (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
     action TEXT NOT NULL,
     slug TEXT NOT NULL,
     body_json TEXT NOT NULL,
     status TEXT NOT NULL,
     run_id TEXT,
     conversation_id TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX skill_proposal_status ON skill_proposal(status, created_at);`,
  // Artifacts (roadmap/e-artifacts.md 4.1): per chat, with versions. A version row never changes;
  // delete sets deleted_at and empties the text of every version. Deleting the chat removes the rows.
  `CREATE TABLE artifact (
     id TEXT PRIMARY KEY,
     conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
     project_id TEXT,
     title TEXT NOT NULL,
     type TEXT NOT NULL,
     language TEXT,
     latest_version INTEGER NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     deleted_at TEXT
   );
   CREATE INDEX artifact_conversation ON artifact(conversation_id, created_at);
   CREATE TABLE artifact_version (
     artifact_id TEXT NOT NULL REFERENCES artifact(id) ON DELETE CASCADE,
     version INTEGER NOT NULL,
     text TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     sha256 TEXT NOT NULL,
     created_at TEXT NOT NULL,
     run_id TEXT,
     event_id TEXT,
     author_kind TEXT NOT NULL,
     author_id TEXT NOT NULL,
     author_label TEXT,
     PRIMARY KEY (artifact_id, version)
   );`,
  // Web connector (roadmap/f-web-chats.md F.5.3): OAuth clients (DCR, or made at the PC with a
  // secret of which only the SHA-256 is kept), the connections the user
  // allowed at the PC, the SHA-256 of every token (never the token) and the audit (no arguments,
  // no result text). Authorization codes and waiting sign-ins live in memory only.
  `CREATE TABLE web_client (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     name TEXT,
     redirect_uris_json TEXT NOT NULL,
     secret_sha256 TEXT,
     created_at TEXT NOT NULL
   );
   CREATE TABLE web_grant (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     client_id TEXT NOT NULL REFERENCES web_client(id) ON DELETE CASCADE,
     client_name TEXT,
     redirect_host TEXT NOT NULL,
     mode TEXT NOT NULL,
     scope TEXT NOT NULL,
     resource TEXT NOT NULL,
     created_at TEXT NOT NULL,
     activated_at TEXT,
     last_used_at TEXT,
     revoked_at TEXT,
     revoked_reason TEXT
   );
   CREATE INDEX web_grant_client ON web_grant(client_id);
   CREATE TABLE web_token (
     token_sha256 TEXT PRIMARY KEY,
     grant_id TEXT NOT NULL REFERENCES web_grant(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     used_at TEXT
   );
   CREATE INDEX web_token_grant ON web_token(grant_id);
   CREATE TABLE web_audit (
     id INTEGER PRIMARY KEY,
     ts TEXT NOT NULL,
     grant_id TEXT,
     grant_name TEXT,
     kind TEXT NOT NULL,
     tool TEXT,
     risk TEXT,
     outcome TEXT NOT NULL,
     duration_ms INTEGER,
     chars INTEGER,
     address TEXT NOT NULL
   );
   CREATE INDEX web_audit_ts ON web_audit(ts);
   CREATE INDEX web_audit_grant ON web_audit(grant_id, ts);`,
  // Scheduled checks and durable questions (J02). A question is unique among the open ones of a
  // schedule by its key. Runs and questions go with their schedule; schedules go with their project.
  `CREATE TABLE schedule (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     enabled INTEGER NOT NULL,
     conversation_id TEXT,
     body_json TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX schedule_project ON schedule(project_id);
   CREATE TABLE schedule_run (
     id TEXT PRIMARY KEY,
     schedule_id TEXT NOT NULL REFERENCES schedule(id) ON DELETE CASCADE,
     due_at TEXT NOT NULL,
     state TEXT NOT NULL,
     skip_reason TEXT,
     run_id TEXT,
     checks_json TEXT,
     questions_json TEXT NOT NULL DEFAULT '[]',
     usage_json TEXT,
     started_at TEXT,
     ended_at TEXT
   );
   CREATE INDEX schedule_run_schedule ON schedule_run(schedule_id, due_at);
   CREATE INDEX schedule_run_state ON schedule_run(state);
   CREATE TABLE question (
     id TEXT PRIMARY KEY,
     schedule_id TEXT NOT NULL REFERENCES schedule(id) ON DELETE CASCADE,
     project_id TEXT NOT NULL,
     schedule_run_id TEXT NOT NULL,
     conversation_id TEXT NOT NULL,
     run_id TEXT,
     check_id TEXT,
     key TEXT NOT NULL,
     text TEXT NOT NULL,
     choices_json TEXT NOT NULL,
     objects_json TEXT,
     seen INTEGER NOT NULL DEFAULT 1,
     state TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     answer_json TEXT,
     muted_until TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE UNIQUE INDEX question_open_key ON question(schedule_id, key) WHERE state = 'open';
   CREATE INDEX question_state ON question(state, created_at);
   CREATE INDEX question_project ON question(project_id, state);
   CREATE INDEX question_key ON question(schedule_id, key);`,
  // Inbox (F01): finished subagent runs (orchestration ids) the user marked seen.
  `CREATE TABLE inbox_seen (
     id TEXT PRIMARY KEY,
     seen_at TEXT NOT NULL
   );`,
  // Agent teams (N02a): the chat's role in a team (ConversationTeam as JSON); NULL for an ordinary chat.
  `ALTER TABLE conversation ADD COLUMN team_json TEXT;`,
  // Agent teams (N03a): planner sessions. body_json is the whole PlannerSession; the columns are for queries.
  // Deleting the planner chat deletes its sessions; deleting the team chat only unlinks it.
  `CREATE TABLE planner_session (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
     conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
     team_conversation_id TEXT REFERENCES conversation(id) ON DELETE SET NULL,
     state TEXT NOT NULL,
     body_json TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX planner_session_conversation ON planner_session(conversation_id, created_at);`,
  // The BIM project assistant (roadmap/ab-bim-assistant.md BA05). A signal is one thing a source said or
  // changed, stored once per (source, external id); a card is a task or an update that cites signals.
  // body_json holds the whole Signal / Card (@t3lab/assistant-core); the columns are for queries.
  // assistant_card_key: the exact cluster keys of a card (thread, issue, element, file).
  // assistant_file: the files a folder scan saw, so the next scan finds the changed ones.
  // assistant_alias: words a user's correction taught the classifier, per project (kept on this PC).
  `CREATE TABLE assistant_signal (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
     source TEXT NOT NULL,
     external_id TEXT NOT NULL,
     card_id TEXT,
     time TEXT NOT NULL,
     body_json TEXT NOT NULL,
     hints_json TEXT,
     created_at TEXT NOT NULL
   );
   CREATE UNIQUE INDEX assistant_signal_key ON assistant_signal(source, external_id);
   CREATE INDEX assistant_signal_card ON assistant_signal(card_id, time);
   CREATE INDEX assistant_signal_project ON assistant_signal(project_id, time);
   CREATE TABLE assistant_card (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     open INTEGER NOT NULL,
     body_json TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX assistant_card_project ON assistant_card(project_id, open, updated_at);
   CREATE TABLE assistant_card_key (
     key TEXT NOT NULL,
     card_id TEXT NOT NULL REFERENCES assistant_card(id) ON DELETE CASCADE,
     PRIMARY KEY (key, card_id)
   );
   CREATE INDEX assistant_card_key_card ON assistant_card_key(card_id);
   CREATE TABLE assistant_file (
     project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
     path TEXT NOT NULL,
     size INTEGER NOT NULL,
     mtime_ms INTEGER NOT NULL,
     PRIMARY KEY (project_id, path)
   );
   CREATE TABLE assistant_scan (
     project_id TEXT PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
     root TEXT NOT NULL,
     scanned_at TEXT NOT NULL
   );
   CREATE TABLE assistant_alias (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     phrase TEXT NOT NULL,
     folded TEXT NOT NULL,
     value TEXT NOT NULL,
     signal_id TEXT,
     created_at TEXT NOT NULL
   );
   CREATE UNIQUE INDEX assistant_alias_phrase ON assistant_alias(project_id, kind, folded);`,
  // The assistant's Outlook source (roadmap/ab-bim-assistant.md BA13): per project the user's settings
  // (folders, filter, calendar; no secrets), and per picked folder Graph's deltaLink (or the nextLink
  // of a first read that is not finished), so the next read gets only new mail.
  `CREATE TABLE assistant_outlook (
     project_id TEXT PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
     settings_json TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE assistant_outlook_delta (
     project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
     folder_id TEXT NOT NULL,
     link TEXT NOT NULL,
     complete INTEGER NOT NULL,
     synced_at TEXT NOT NULL,
     PRIMARY KEY (project_id, folder_id)
   );`,
  // The assistant's own settings on this PC (BA15: on or off, how long excerpts are kept; later the
  // brief, quiet hours and push) and its audit trail: what was read and done, counts only, never text.
  `CREATE TABLE assistant_setting (
     key TEXT PRIMARY KEY,
     value_json TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE assistant_audit (
     id TEXT PRIMARY KEY,
     ts TEXT NOT NULL,
     project_id TEXT,
     action TEXT NOT NULL,
     card_id TEXT,
     detail TEXT NOT NULL
   );
   CREATE INDEX assistant_audit_ts ON assistant_audit(ts);`,
];

/** Opens (or creates) the app database. Use ":memory:" in tests. */
export function openDatabase(dataDir: string | ":memory:"): Db {
  let path = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true });
    path = join(dataDir, "harness.db");
  }
  const db = new DatabaseSync(path);
  // synchronous = NORMAL (QO3): with WAL a power cut can lose the last commits, never corrupt the file; an event append is 126 -> 47 us.
  // secure_delete: freed space is zeroed, so text a delete removed (an artifact, a chat) does not stay in the file.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON; PRAGMA synchronous = NORMAL;");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = db.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.prepare("INSERT INTO schema_version (version) VALUES (0)").run();
  for (; version < MIGRATIONS.length; version++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[version]!);
      db.prepare("UPDATE schema_version SET version = ?").run(version + 1);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
