# Appendix J — Scheduled model checks with questions (T34)

Design only, no code. Card: T34 in [b-task-cards.md](b-task-cards.md). Ideas I2 (questions with
fixed choices that wait in one list) and L1 (Inbox) in [b-bim-focus.md](b-bim-focus.md).
Written 2026-12-07 against `main` at `24c24e5`.

### J.1 Summary

A **schedule** starts a **scheduled run** on a timer (for example every weekday at 02:00). The run
reads only: first the project's checks (no model, no tokens), then, if the schedule says so, a
read-only agent step. Whatever needs a person becomes a **question with fixed choices**, stored on
disk, in one "Needs you" list. The run then **ends**; it does not wait. When the BIM coordinator
answers in the morning, the answer is recorded (who, when, which choice) and, if the choice says
so, a normal chat run starts in the schedule's chat. That run is an ordinary chat run: its writes
ask or are staged as change sets, exactly as today.

So the two rules hold by construction:

- **Ask before any write.** A scheduled run never has a write tool. Writes only happen in a run a
  person started by answering, and that run goes through the Permission Engine and change sets.
- **Rule 9** (4.3; no Google consumer sign-in for agents the Harness gives work to). A schedule
  can only name the native agent or an agent the Hub may delegate to; an agent with `googleLogin`
  is refused when the schedule is saved and again when it fires.

Everything runs on the user's PC. No cloud timer, no push service, nothing paid (QX1).

### J.2 What exists today (read in the code)

| Piece | Where | What it does now | What it means for schedules |
|---|---|---|---|
| Run slots | `apps/core/src/orchestrator/scheduler.ts` | `RunScheduler`: slots per run, priorities `user` → `child` → `background`; memory only. No clock. | A scheduled run takes a `background` slot, so a person's chat always goes first. The timer is new. |
| Runner | `apps/core/src/orchestrator/runner.ts` | `send(SendInput)` starts a run. `priority` (the Runner's `"background"` is used by evals, `apps/core/src/improve/evals.ts`). `readOnly` (agent wizard test): only read tools, **and no Hub tools**. Guards per run (wall clock, tokens, cost) in `orchestrator/guards.ts`. | A scheduled run is a `send` with background priority and a new "scheduled" tool set: read tools plus one question tool (J.3.5). `readOnly` alone is not enough, since it also removes the Hub. |
| Questions | `apps/core/src/hub/hub.ts` (`askUser`, `settle`, `answer`), `packages/protocol/src/hub.ts` (`QuestionAskedPayload`, `QuestionAnsweredPayload`, `HUB_DEFAULTS.askTimeoutMs` = 10 min) | `ask_user` **blocks the tool call**, keeps the question in a `Map` in memory, gives up after 10 minutes, and is lost when the Core restarts. Options are up to 6 free strings; the answer is free text; `question.answered` says only "user". | Cannot carry a question overnight. Scheduled runs need a **durable, non-blocking** question (J.3.6). `ask_user` stays as it is for chats. |
| Batch runs | `apps/core/src/batch/batch.ts` | `BatchService`: `propose` (stored as "proposed", nothing runs), reports as JSON per run in the data folder, `csv`. `start` and `apply` throw `BATCH_UNAVAILABLE`: the external Revit add-in cannot open closed files, answer dialogs or dry-run per file. | A schedule **cannot** check closed `.rvt` files today. It reuses the batch patterns (propose, one JSON report per run with a `rev` counter and listeners, CSV), not `start`. When batch comes back, a "closed files in a folder" target maps onto `BatchService.start` with a `check` task (later, no task here). |
| Project checks | `apps/core/src/checks/checks.ts`, `packages/protocol/src/checks.ts` | `ChecksStore` per project (`checks/<projectId>.json`). File checks (`runFileChecks`: `json_parse`, `yaml_parse`, `markdown_links`). Revit checks `revit_naming`, `revit_parameters` with `scope: "changed" \| "document"`, `revit_warnings`. Today they run after Apply only. | The cheap first step of every scheduled run: no model, no tokens, works with a local model or none (J.3.4). |
| Permission modes | `packages/protocol/src/permissions.ts` | `"read-only" \| "ask" \| "auto-approve"`; `capMode` applies the IT policy's maximum. | A scheduled run is always `read-only`, whatever the chat's mode. |
| Audit | `packages/protocol/src/audit.ts` (T01) | `buildAuditLog(events)`; actions include `question_answered` (only `status: "answered"`); `who` is user / agent / system. | New event types give new rows (J.3.9). |
| Rule 9 | `apps/core/src/hub/hub.ts` (`delegatable`: `if (d.googleLogin) return false`) | Google-login agents are never delegation targets. | The same test decides "may run on a schedule". |
| Host lanes | `apps/core/src/hosts/client.ts` (`callTool`: `lane: "person"`); `Conductor.cs` in the host repositories (lanes `person`/`lead` 1, `task` 2, `auto` 3) | The Harness always sends `person`. | Scheduled calls should send `auto`, so a person working in Revit at 02:00 goes first. |
| App lifetime | `apps/desktop/src-tauri/src/lib.rs` (`KeepRunning`: `WhileBusy` default, `Always`, `Never`; `core_busy` asks `/health?runs=1`) | Closing the window with `WhileBusy` **quits** when no run is going. There is no "start with Windows". | With the default setting, a closed app runs no schedule. J.3.8 says what to do. |
| Timers that exist | `apps/core/src/team/sync.ts` (`setInterval` of `intervalMinutes`), `apps/core/src/policy/watch.ts` | Interval timers that survive nothing across restarts. | Same style: one Core timer; the due times are computed, not counted. |

### J.3 Design

#### J.3.1 One scheduled run, step by step

1. **Due.** The schedule service (one per Core) looks every 60 s for schedules whose next due
   time has passed (J.3.3).
2. **Preconditions, before any slot or token** (J.3.4). If one fails, the run is recorded as
   `skipped` with a reason, and no agent starts.
3. **Checks step.** The project's enabled checks run with `scope: "document"` (files and, if the
   target is an open model, Revit through `query_elements`). Each failing check becomes one
   question from a template (J.3.6). No model is used.
4. **Agent step (optional).** If the schedule has a prompt (or a skill, for example
   `/discipline-review` from T14), the Runner starts it in the schedule's chat with background
   priority, read-only tools and the `ask_later` tool. The agent reads, and files questions.
5. **End.** The run ends with a short summary (checks passed / failed, questions filed, tokens,
   time). Nothing waits in memory.
6. **Morning.** The coordinator answers questions in "Needs you" (desktop or paired phone). An
   answer whose choice has a follow-up starts a normal chat run in the schedule's chat (J.3.7).

#### J.3.2 Data model

New protocol file `packages/protocol/src/schedules.ts` (pattern of `ops.ts`: schemas and result
types in the feature's file; `api.ts` gets one import and one spread line).

```ts
interface Schedule {
  id: string;                    // "sch_<ulid>"
  projectId: string;             // a schedule belongs to one project
  title: string;
  enabled: boolean;
  when: ScheduleWhen;
  target: ScheduleTarget;
  checks: "all" | string[] | "none";   // check ids of the project's checks.json
  agent?: {                      // the optional agent step
    agentId: string;             // native, or an agent with delegatable === true (never googleLogin)
    accountId?: string; model?: string;  // chosen from the provider's live list when saved; never a constant in code
    prompt: string;              // text or "/<skill> …"
  };
  limits: { maxTokens: number; maxMinutes: number; maxCost?: number; maxQuestionsPerRun: number };
  catchUp: "once" | "skip";      // a due time missed while the PC was off (J.3.8)
  conversationId?: string;       // the schedule's chat, made at the first run
  createdBy: Who; createdAt: string; updatedAt: string;
}
type ScheduleWhen =
  | { kind: "daily"; time: "HH:MM"; days: (1|2|3|4|5|6|7)[] }   // PC local time, ISO weekdays
  | { kind: "every"; hours: number };                            // 1–24, from the last start
type ScheduleTarget =
  | { kind: "folder" }                                           // the project folder: file checks only
  | { kind: "model"; host: "revit" | "autocad" | "sketchup" | "archicad" | "tekla"; document?: string };
                                                                 // an open model; document = path or title to require

interface ScheduleRun {
  id: string; scheduleId: string; dueAt: string;
  state: "skipped" | "running" | "done" | "failed" | "cancelled";
  skipReason?: "disabled_by_policy" | "agent_not_allowed" | "model_unavailable" | "folder_missing"
             | "host_not_running" | "document_not_open" | "previous_still_running" | "missed_pc_off";
  runId?: string;                // the agent step's run, if any
  checks?: { passed: number; failed: number; errors: number };
  questions: string[];           // ids filed by this run
  usage?: { tokens: number; ms: number; cost?: number };
  startedAt?: string; endedAt?: string;
}

interface Question {
  id: string;                    // "q_<ulid>" as today
  source: { scheduleId: string; scheduleRunId: string; conversationId: string; runId?: string; checkId?: string };
  key: string;                   // dedup key: sha256 of schedule + check or question text + sorted object ids
  text: string;                  // ≤ 4000 characters
  choices: QuestionChoice[];     // 2–6, fixed
  objects?: { host: string; document?: string; ids: (string | number)[] };  // ≤ 5000 ids, for "Select in …"
  seen: number;                  // how many runs found it again (dedup)
  state: "open" | "answered" | "expired" | "withdrawn";
  expiresAt: string;
  answer?: { choiceId: string; note?: string; answeredBy: Who; answeredAt: string };
  createdAt: string; updatedAt: string;
}
interface QuestionChoice {
  id: string; label: string;     // ≤ 200 characters
  followUp?: string;             // the message a follow-up run gets; none = only record the answer
  mute?: { days: number };       // "ignore this for N days": the same key is not asked again until then
}
interface Who { kind: "user"; id: string; label?: string; device?: string; windowsUser?: string }  // device / windowsUser from T25
```

Storage: SQLite, three tables `schedule`, `schedule_run`, `question` in a new migration in
`apps/core/src/db/database.ts` (questions need queries by state, project and key). Runs older than
90 days are deleted with their rows; answered questions stay as long as their chat (the audit log
reads the events, not this table).

#### J.3.3 When a schedule is due

- A pure function `nextDue(schedule, after: Date, tz)` in the protocol file gives the next time.
  The time zone is the PC's. A daily time that falls in a daylight-saving gap runs at the first
  valid minute after it; one that occurs twice runs once. Vietnam has no DST, but the PCs of other
  offices may.
- The service keeps `lastDueAt` per schedule. On each tick, `nextDue(lastDueAt)` ≤ now means due.
  This makes "the PC slept through 02:00" visible (J.3.8) instead of silently lost.
- Spread: schedules due in the same minute start one by one, 30 s apart, so five schedules do not
  hit one Revit at once (the host queue would order them anyway).

#### J.3.4 Preconditions (checked in this order, nothing spent before)

| # | Test | Where the answer comes from | If it fails |
|---|---|---|---|
| 1 | The IT policy allows schedules, and the schedule is enabled | `packages/protocol/src/itPolicy.ts` (a new `schedules: "off" \| "on"`, default on [ASSUMPTION — IT may want it off by default; ask the owner]) | `skipped: disabled_by_policy` |
| 2 | The agent may run unattended: native, or `delegatable` and not `googleLogin` | `Hub.delegatable` (`apps/core/src/hub/hub.ts`) | `skipped: agent_not_allowed`; the schedule is switched off with a notice |
| 3 | The saved model is still listed by its provider | the provider's model list at run time (never a constant) | `skipped: model_unavailable`; one question "Model X is gone. Pick another in the schedule." |
| 4 | Target `folder`: the project folder exists | the project record | `skipped: folder_missing` |
| 5 | Target `model`: the host runs and, if `document` is set, has it open | `HostToolServer.running()` (`activeDocument`) for Revit and AutoCAD; the bridge's status tool for SketchUp, Archicad, Tekla | `skipped: host_not_running` or `document_not_open`. **We never open a model** (`HOST_DRAWING_RULE` in `packages/protocol/src/cli.ts`). |
| 6 | The previous run of this schedule has ended | `schedule_run` | `skipped: previous_still_running` |

A host that is busy (a person or another app holds it) is not a skip: the run's host calls wait in
the host's queue in lane `auto` and give up at the call's deadline (`nothing_ran: true`), which the
run reports.

#### J.3.5 The scheduled run's tools

- New `SendInput` field `scheduled: { scheduleRunId }` (internal, never from `chat.send`). The
  Runner then: forces mode `read-only` for this run; offers only read tools plus `ask_later`; uses
  priority `background`; applies the schedule's `limits` through the run guards (tokens, wall
  clock, cost); and tells host tools to send lane `auto` (a new `lane` option on
  `HostClient.callTool`, passed down from `CallContext`).
- **`ask_later`** (native tool; also offered to an external agent through the Hub as
  `hub__ask_later`). Arguments: `question`, `choices` (2–6 labels, each with an optional
  `follow_up` text), optional `objects` (`host`, `document`, `ids`). It stores a `Question`
  and returns at once: "Filed as question q_…; the user answers later. Do not wait for it." It
  refuses past `maxQuestionsPerRun` (default 10). Outside a scheduled run the tool is not offered.
- A scheduled run has no `ask_user`, no `agent_delegate`, no `pipeline_run`, no write or execute
  tool, no file staging. The agent step's chat keeps its history, so the next night's run can see
  what was found before.

#### J.3.6 Questions

- **From checks** (template): text "<check name>: <n> of <checked> fail in <document>" with the
  first 20 failures listed; choices **Open a chat to fix** (follow-up: "Fix the <check name>
  failures listed in question q_…; stage the changes for my review"), **Ignore for 7 days**
  (`mute`), **Not a problem** (record only). Objects = the failing element ids, so "Select in
  Revit" works from the list.
- **From the agent**: as `ask_later` gives them.
- **Dedup.** Before filing, the service looks for an open question with the same `key`: if found,
  it updates `seen`, the text and the objects, and files nothing new. A muted key is not asked
  until the mute ends.
- **Expiry.** Default 7 days [ASSUMPTION — tune]; an expired question is `expired`, gives no
  audit "answered" row, and its key may be asked again by the next run.
- **Withdrawn.** A run that finds the problem gone withdraws the open question with that key.
- **Where shown.** A "Needs you" list (first slice of L1): questions of all projects, newest
  first, grouped by schedule, with the choice buttons, "Open chat" and "Select in <host>". The
  phone's Approvals tab shows the same list (`approvals.subscribe` already sends pending
  `question.asked` events; durable questions are added to it).

#### J.3.7 Answers and follow-up runs

- `question.respond` (exists; UI token, or a paired phone with the approve scope,
  `packages/protocol/src/devices.ts`) gets an optional `choiceId` and `note`. For a durable
  question the choice is required. As today, an answer can never resolve a permission request.
- The answer is stored with `answeredBy` (user id; device and Windows user once T25 is merged) and
  `answeredAt`, and published as `question.answered` with a new `choiceId` and `who` (audit).
- If the choice has `followUp`, the Core starts a run in the schedule's chat with that text, on
  behalf of the person who answered: priority `user`, the **chat's own** permission mode (Ask by
  default; a durable answer never raises the mode). Its writes ask or stage as usual. If the
  person answered from the phone and is not at the PC, the approvals of that run appear on the
  phone too.
- One answer, one follow-up: answering again is refused ("already answered by … at …").

#### J.3.8 When the PC, the app or the host is off

| Situation | What happens |
|---|---|
| App closed, `KeepRunning = WhileBusy` (default) | Today the app quits. Change: while at least one schedule is enabled, the Core's `/health?runs=1` also reports `schedules: n`, and `core_busy` in `lib.rs` treats an enabled schedule as busy, so closing the window hides to the tray. The schedule editor says "Schedules run only while T3Lab Harness runs (in the tray)". |
| App closed, `Never` | No schedule runs. The editor warns once. |
| PC asleep or off at the due time | Nothing can run (no cloud, QX1). At the next Core start or wake (the next tick sees `nextDue(lastDueAt) < now`): `catchUp: "once"` runs **one** run now if the miss is under 12 h [ASSUMPTION — tune], else records `skipped: missed_pc_off`. Several missed due times give one run, never a burst. |
| Windows sign-in | No auto start today. A "Start with Windows (in the tray)" switch is a later item (J.6), not in these tasks [ASSUMPTION: `tauri-plugin-autostart` fits; check its docs before planning]. |
| Host not running, or the document not open | `skipped` (J.3.4 #5). We never start Revit or open a model. |
| Host closes during the run | Host calls fail with `not_running`; the run ends `failed` with what it had; filed questions stay. |
| Core restarts during a run | Like batch runs today: a `running` run is marked `cancelled` at start ("T3Lab Harness stopped during this run"); its questions stay. |

#### J.3.9 Limits (defaults, all editable per schedule, capped by settings)

| Limit | Default [ASSUMPTION — tune with real use] |
|---|---|
| Schedules per project | 10 |
| Shortest interval | 1 hour |
| Tokens per run | 200 000 |
| Wall clock per run | 30 min (host queue waits count; user waits cannot happen) |
| Cost per run | the user's cost budget setting, if set |
| Questions per run | 10 (`ask_later` refuses more) |
| Open questions per schedule | 50 (older ones expire first) |
| Elements per question | 5000 ids |
| Run history | 90 days |

#### J.3.10 Audit rows it adds (T01, `packages/protocol/src/audit.ts`)

New events in the schedule's chat, and the row each gives:

| Event | AuditAction | who | target | detail |
|---|---|---|---|---|
| `schedule.changed` (created, edited, enabled, disabled, deleted) | `schedule_changed` | user | project | "created: <title>, daily 02:00 Mon–Fri" |
| `schedule.run` started | `schedule_run` | system | document or folder | "started, due 02:00" |
| `schedule.run` skipped | `schedule_run` (result `error`) | system | as above | the skip reason |
| `schedule.run` ended | `schedule_run` | system | as above | "done: 3 checks failed, 2 questions, 41 k tokens" |
| `question.asked` with `durable: true` | `question_asked` | agent or system | the question's document | first 200 characters of the text |
| `question.answered` with `choiceId` | `question_answered` (exists) | user, with device / Windows user | the question's document | "<choice label>" plus the note |
| follow-up `run.started` | (no new row: the run's own tool calls, approvals and change sets give rows as today) | | | |

Read tool calls of the scheduled run give no rows (as today, `includeReads` off).

#### J.3.11 RPC and scopes

`schedules.list`, `schedules.get`, `schedules.set`, `schedules.delete`, `schedules.runNow`,
`schedules.runs`, `questions.list` (state, project), `question.respond` (exists, extended). The
schedule editing methods are UI token only; `questions.list` and `question.respond` get the phone
scope that `question.respond` has today. Run `pnpm --filter @t3lab/core exec vitest run v1Scopes`.

### J.4 Not in this design

- Closed-file batch checks (needs the Revit add-in's batch methods; `BATCH_UNAVAILABLE`).
- Writes by a schedule, even with approval rules. Not planned: the follow-up run is the only way.
- A server or cloud that runs schedules when the PC is off (QX1, and Q2: one Harness per PC).
- Approvals and finished subagent runs in the "Needs you" list (rest of L1).
- Teams posts of the morning summary (T22–T24 can add a sink later).

### J.5 Open points

- [ASSUMPTION] Defaults in J.3.8 and J.3.9 (12 h catch-up, 7-day expiry, budgets) are guesses.
- [ASSUMPTION] `query_elements` with `fields` is fast enough for `scope: "document"` checks on a
  large model at night; measure on the owner's model (T29 adds check packs).
- [ASSUMPTION] SketchUp, Archicad and Tekla have no `activeDocument` in the Harness today (they
  connect through their catalogue bridges); precondition #5 for them calls the bridge's status tool
  (`get_status` in the Archicad and Tekla bridges; check the SketchUp tool name in its
  `bridge/tools_snapshot.json`).

### J.6 Proposed task cards (for the lead to add)

Phase 3. Order: J01 → J02 → (J03, J04, J05 in parallel) → J06 → J07 → J08.

| Id | Title | Size | Tier | Depends on |
|---|---|---|---|---|
| J01 | Schedule and question model (pure) | M | sonnet | — |
| J02 | Schedule and question store | M | sonnet | J01 |
| J03 | Schedule service: timer, preconditions, catch-up, tray | M | opus/fable | J02 |
| J04 | Scheduled run: read-only tool set, `ask_later`, lane `auto` | M | opus/fable | J02 |
| J05 | Checks step without a model | M | sonnet | J02 (better after T29) |
| J06 | Answers and follow-up runs, RPC and scopes | M | sonnet | J04 (T25 for device and Windows user) |
| J07 | Schedules editor and "Needs you" list | M | sonnet | J06 |
| J08 | End-to-end night run test and user guide page | S | sonnet | J03, J05, J07 |

##### J01 — Schedule and question model (pure)

- **Goal.** The types of J.3.2 and the pure rules, testable without the Core.
- **Files.** New `packages/protocol/src/schedules.ts` and `schedules.test.ts`; `audit.ts` and
  `audit.test.ts`; one line each in `api.ts` and `index.ts`.
- **What to build.** Zod schemas for `Schedule`, `ScheduleRun`, `Question`, `QuestionChoice`;
  `nextDue(schedule, after, tz)` with the DST rules of J.3.3; `questionKey(...)`; the new audit
  actions of J.3.10 in `buildAuditLog`.
- **Checks.** `pnpm --filter @t3lab/protocol exec vitest run schedules audit` (DST gap and
  overlap, weekdays, every-N-hours, dedup key stable under id order). STD.
- **Size / tier.** M / sonnet. **Depends on.** —
- **Files shared with.** API.

##### J02 — Schedule and question store

- **Goal.** Schedules, runs and questions on disk.
- **Files.** `apps/core/src/db/database.ts` (one migration); new `apps/core/src/schedules/store.ts`
  and test.
- **What to build.** Tables `schedule`, `schedule_run`, `question`; CRUD; open questions by
  project and key; expiry sweep; 90-day run cleanup; `running` runs marked `cancelled` at start.
- **Checks.** `pnpm --filter @t3lab/core exec vitest run schedules` (migration on an old database
  file too). STD.
- **Size / tier.** M / sonnet. **Depends on.** J01.
- **Files shared with.** `database.ts` (any other migration task).

##### J03 — Schedule service: timer, preconditions, catch-up, tray

- **Goal.** J.3.3, J.3.4 and J.3.8.
- **Files.** New `apps/core/src/schedules/service.ts` and test; `apps/core/src/app.ts` (wire);
  the Core's `/health?runs=1` answer; `apps/desktop/src-tauri/src/lib.rs` (`core_busy` counts
  enabled schedules); `packages/protocol/src/itPolicy.ts` (`schedules` switch).
- **What to build.** The 60 s tick, the six preconditions with their skip reasons, catch-up once,
  the 30 s spread, `runNow`. Host status through `HostToolServer.running()` and, for bridge hosts,
  the bridge status tool.
- **Checks.** Tests with a fake clock: due, missed (`once` and `skip`), Google-login agent refused,
  model gone, host not running (fake add-in off), overlap. `cargo test` cannot build here: say the
  Rust change is not compiled. STD.
- **Size / tier.** M / opus/fable. **Depends on.** J02.
- **Files shared with.** WIRE.

##### J04 — Scheduled run: read-only tool set, `ask_later`, lane `auto`

- **Goal.** J.3.5: a run that can only read and file questions.
- **Files.** `apps/core/src/orchestrator/runner.ts` (`SendInput.scheduled`); a new native tool
  next to the Hub tools in `apps/core/src/hub/hub.ts` (`ask_later`); `apps/core/src/hosts/client.ts`
  and `apps/core/src/hosts/tools.ts` (`lane`); `apps/core/src/tools/types.ts` (`CallContext.lane`).
- **What to build.** Forced read-only mode, background priority, the schedule's limits as guard
  settings, `ask_later` with the per-run cap and dedup, lane `auto` on every host call of the run.
- **Checks.** Runner tests with the mock provider (`"test-model"`): a write tool is never offered
  or run even if the model names it; `ask_user` and `agent_delegate` are not offered; `ask_later`
  stores a question and returns at once; the fake add-in sees lane `auto`. STD.
- **Size / tier.** M / opus/fable. **Depends on.** J02.
- **Files shared with.** `runner.ts` (any Runner task).

##### J05 — Checks step without a model

- **Goal.** J.3.1 step 3 and the check templates of J.3.6.
- **Files.** `apps/core/src/checks/checks.ts`; new `apps/core/src/schedules/checksStep.ts` and test.
- **What to build.** Run the enabled checks with scope `document` against the project folder and,
  for target `model` on Revit, through `query_elements`; one templated question per failing
  check, with the failing ids as `objects`; withdraw open questions whose check now passes.
- **Checks.** Tests against `apps/core/test/fakeHostAddin.ts`: naming rule fails on 3 sheets → one
  question with 3 ids; next run, same failure → `seen` 2, no new question; fixed → withdrawn. STD.
- **Size / tier.** M / sonnet. **Depends on.** J02 (better after T29).
- **Files shared with.** `checks.ts` (T29).

##### J06 — Answers and follow-up runs, RPC and scopes

- **Goal.** J.3.7 and J.3.11.
- **Files.** New `apps/core/src/api/schedulesRpc.ts` (pattern of `opsRpc.ts`);
  `packages/protocol/src/schedules.ts` (request schemas); `packages/protocol/src/devices.ts`
  (scopes); `apps/core/src/hub/hub.ts` (`answer` with `choiceId`).
- **What to build.** The RPCs; `question.respond` with `choiceId` / `note`; who and when; one
  follow-up run per answer in the chat's own mode; refusal of a second answer.
- **Checks.** `vitest run v1Scopes`; tests: phone answer with the approve scope; follow-up in Ask
  mode stages a change set and does not apply; answer does not resolve a permission request. STD.
- **Size / tier.** M / sonnet. **Depends on.** J04 (T25 for device and Windows user).
- **Files shared with.** API, WIRE.

##### J07 — Schedules editor and "Needs you" list

- **Goal.** The UI of J.3.6 and the editor, following `DESIGN.md`.
- **Files.** New views under `apps/desktop/src/views/`; `en.ts` and `vi.ts`.
- **What to build.** Editor in the project menu (when, target, checks, agent with only allowed
  agents listed, model from the provider's list, limits, the "runs only while the app runs"
  note); run history; "Needs you" list with choices, "Open chat", "Select in <host>".
- **Checks.** Component tests for the editor (Google-login agent not listed) and the list (answer,
  expired, muted). STD.
- **Size / tier.** M / sonnet. **Depends on.** J06.
- **Files shared with.** I18N.

##### J08 — End-to-end night run test and user guide page

- **Goal.** Prove phase 3 measure (a): "a nightly check leaves questions in one list by morning".
- **Files.** New `apps/core/test/scheduledRun.e2e.test.ts`; new `docs/user/scheduled-checks.md`.
- **What to build.** With a fake clock, the fake Revit add-in and the mock provider: schedule at
  02:00 → checks step + agent step → 2 questions → answer one → follow-up stages a change set
  that is not applied → audit log has the rows of J.3.10.
- **Checks.** The test passes. STD, DOCS.
- **Size / tier.** S / sonnet. **Depends on.** J03, J05, J07.
- **Files shared with.** DOCS.
