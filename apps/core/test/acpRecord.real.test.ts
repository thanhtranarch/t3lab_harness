/**
 * Records replay fixtures from REAL agents (docs/architecture.md, step 5): Codex and Claude Code
 * through their ACP adapters, signed in on this PC. Off by default; it spends a little of the
 * user's own plan:
 *
 *   T3_RECORD_REAL=1 npx vitest run test/acpRecord.real.test.ts
 *   T3_RECORD_REAL=codex …          only Codex;  T3_RECORD_REAL=claude-code …  only Claude Code
 *
 * Each agent gets one short session in a temporary project folder: a question that needs a file
 * read (fs/read_text_file through the client), then a follow-up turn. The raw traffic is written by
 * AcpAgent's recorder, then scrubbed (scrubRecording: home folder, temp folder, user and machine
 * names) into test/fixtures/acp-recordings/<agent>.jsonl. acpRecordings.test.ts checks them.
 */
import { DEFAULT_GUARDS, type PermissionRequestedPayload } from "@t3lab/protocol";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AcpAgent, findProgram } from "../src/agents/acp.js";
import { KNOWN_AGENTS } from "../src/agents/known.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { scrubRecording } from "./acpRecordings.js";

const want = process.env.T3_RECORD_REAL ?? "";
const out = fileURLToPath(new URL("./fixtures/acp-recordings/", import.meta.url));

for (const id of ["codex", "claude-code"] as const) {
  const on = want === "1" || want === id;
  describe.skipIf(!on)(`record a real ${id} session`, () => {
    it("records, scrubs and saves the traffic", async () => {
      const known = KNOWN_AGENTS.find((k) => k.config.id === id)!;
      const program = findProgram(known.config.command);
      expect(program, `${known.config.command} is not installed`).toBeTruthy();
      const raw = mkdtempSync(join(tmpdir(), "t3-rec-raw-"));
      const store = new Store(openDatabase(":memory:"));
      const bus = new EventBus(store);
      const permissions = new PermissionEngine();
      const agent = new AcpAgent({ ...known.config, enabled: true }, { clientVersion: "record", recordDir: raw });
      const runner = new Runner(store, bus, new ProviderRegistry(), undefined, permissions, { agents: new AgentRegistry().add(agent), guards: () => DEFAULT_GUARDS });
      const root = mkdtempSync(join(tmpdir(), "t3-rec-project-"));
      writeFileSync(join(root, "notes.txt"), "Door D-104: 900 x 2100 mm, fire rating EI 30.\nCorridor clear height 2.6 m\n");
      const conv = store.createConversation("Recording", store.createProject("Recording", "", root).id);
      bus.subscribeAll((e) => {
        if (e.type === "permission.requested") setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, "allow_once"), 5);
      });
      try {
        for (const text of [
          "Read notes.txt in this folder and tell me the fire rating of door D-104. Answer in one short sentence. Do not change any file.",
          "And the corridor clear height? One short sentence.",
        ]) {
          await runner.send({ conversationId: conv.id, agentId: id, text }).done;
        }
      } finally {
        await runner.closeSessions();
      }
      for (const e of store.events(conv.id)) if (e.type === "run.failed") console.log("run.failed:", JSON.stringify(e.payload));
      const [file] = readdirSync(raw);
      expect(file).toBeTruthy();
      const text = scrubRecording(readFileSync(join(raw, file!), "utf8"), { home: homedir(), tmp: tmpdir(), project: root, user: userInfo().username, host: hostname() });
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, `${id}.jsonl`), text);
      expect(text).toContain("session/prompt");
    }, 300_000);
  });
}
