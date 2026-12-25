# Appendix AB — BIM project assistant: task cards by zone from Teams, Zalo, WhatsApp, Outlook and the project folder

Owner request (2026-12-12): "an app like that proactive assistant, but a BIM assistant". It connects
to Teams and Zalo, then gives **tasks and new updates** about the project. Tasks are split by
**zones set in advance** (a hotel: by floor, MEP, structure, architecture). When something changes
it notifies. It also connects to Outlook and other project-management apps, and uses the Harness
project folder to put the work in a sensible order.

This file is a plan only; nothing here is built. Cards are **BA01–BA26**, owner questions
**QBA1–QBA11**. All single letters a–z are taken, so this appendix is "AB". The owner's screenshot
of another product's task card is a **pattern only**: we use our own name, layout and tokens
(T3 Lattice, [DESIGN.md](../DESIGN.md), `design/t3lab-designsystem/tokens.css`).

**Read this first.** Facts about the repo were checked in the code on 2026-12-12 (file named each
time). Facts about outside services (Microsoft Graph, Zalo, Autodesk, PM tools) come from memory,
not from a fresh read of their docs. Every one was marked **check before use**; BA02 checked them on 2026-12-18 (AB.4.3, with links)
before any connector code.

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** một **trợ lý dự án BIM** chủ động: đọc Outlook, Teams, Zalo, app quản lý dự án và
  thư mục dự án Harness, rồi đưa ra **thẻ việc (task card)** và **cập nhật** theo từng **zone**.
- **Cùng repo, không tách repo mới** (AB.2.1); chỉ tách khi thành dịch vụ cloud nhiều người dùng,
  đội khác quản lý, giấy phép khác, hoặc phải chạy không cần Harness.
- **Không làm app riêng.** Đề xuất: một mặt **"Trợ lý dự án"** ngay trong Harness (màn hình
  **Today** trên desktop + điện thoại đã ghép), dùng lại connector, phê duyệt, audit log, issue,
  lịch chạy đêm và model local đã có. Lý do ở AB.2.
- **Zone:** dự án → zone (toà / tháp, tầng, khu vực) × bộ môn (ARC, STR, MEP và hệ con) × gói thầu.
  Lưu trong `.t3lab/project.json`. Harness **tự đề xuất** zone từ model Revit (level, workset,
  scope box) và cấu trúc thư mục; người dùng duyệt. Mỗi người **đăng ký** zone của mình.
- **Nguồn:** Outlook + Teams qua Microsoft Graph (cần IT đồng ý, liên quan QP1); thư mục dự án (có
  sẵn, không cần ai cho phép) — đây là **MVP**. Sau đó Zalo, rồi ACC / Revizto / Planner / Excel.
- **Zalo — nói thật:** Zalo cá nhân **không có API chính thức**; thư viện không chính thức vi phạm
  điều khoản của Zalo → **không dùng**. Đường an toàn: (1) **chuyển tiếp / dán / chia sẻ** tin nhắn
  vào trợ lý (làm được ngay, miễn phí), (2) **Zalo Official Account (OA)** của công ty nếu miễn phí
  (cần kiểm tra), (3) nền tảng bot của Zalo nếu có (cần kiểm tra). **ZNS mất tiền → loại (QX1).**
- **Thẻ việc:** tiêu đề, tóm tắt (phát hiện gì, khi nào), zone, bộ môn, hạn, các bước gợi ý, dòng
  thời gian "quyết định và cập nhật" (mỗi dòng ghi nguồn + giờ), tài liệu, nút **Bắt đầu** (mở chat
  Harness với đủ ngữ cảnh) và **Bỏ qua**. Mỗi thẻ **luôn ghi nguồn**.
- **Thứ tự hợp lý:** theo hạn, mốc dự án, việc đang chặn việc khác, zone của người dùng; thẻ nói rõ
  **vì sao** nó đứng ở vị trí đó.
- **An toàn:** dữ liệu ở lại máy; từng nguồn phải được bật riêng; nội dung mail / chat là **dữ liệu,
  không phải lệnh**; trợ lý **không tự trả lời, không tự gửi**; mọi thứ ghi vào audit log; IT tắt
  được từng nguồn.
- **Cập nhật 2026-12-17 (owner):** trợ lý **nằm trong các tab của Harness**, không làm app riêng;
  đăng nhập bằng **tài khoản Microsoft 365 của công ty** (token trong keychain của PC). Điện thoại
  ghép bằng cùng tài khoản Microsoft (cách B) và PC bấm xác nhận một lần. BA28–BA32 bỏ. Xem AB.2.11.
- **Cần owner trả lời:** QBA1–QBA11 ở AB.12 (quan trọng nhất: QBA1 IT có cho đăng ký app Entra
  không, QBA3 công ty có Zalo OA không).

## AB.1 Concept and user stories

The assistant watches the project's channels and folder, and turns what it sees into two things:

| Thing | What it is | Example (Hotel H, 2 basements + podium + tower L5–L25) |
|---|---|---|
| **Task card** | Something a person should do, with steps and sources | "Move the L12 corridor sprinkler main: clash with beam B-12-07 before Thursday's coordination" |
| **Update** | Something a person should know; no action | "STR issued revision C of the L5 transfer slab (3 files changed, 14:02)" |

| Who | Story | Assistant gives |
|---|---|---|
| **BIM coordinator** | "Each morning I want one list of what changed in every zone, and what blocks Thursday's clash meeting." | Today view for all zones; zone map; weekly digest per zone; cards built from Revizto clashes, night checks and meeting mails |
| **Discipline modeller** (MEP, tower L10–L15) | "Tell me only about my floors and my system. If ARC moves a wall on L12, I want to know before I route ducts." | Cards and updates only for subscribed zones; "Start" opens a chat with the model, the mail and the rule check ready |
| **Project manager** | "I do not open Revit. I want decisions, due dates and who is late, on my phone." | Daily brief on the phone; cards with the decisions timeline; nothing technical unless opened |

Out of scope: the assistant does not replace Planner, ACC or Revizto; it does not write to them in
the MVP; it does not answer people on the user's behalf.

## AB.2 A separate app, or inside the Harness? Recommendation: inside

| Point | Separate app | "Project assistant" surface inside the Harness |
|---|---|---|
| Connectors, keychain, OAuth | Build again | Reuse: MCP OAuth (`apps/core/src/tools/mcpOAuth.ts`), APS sign-in (`apps/core/src/aps/`), Teams sender (`apps/core/src/notify/teams.ts`) |
| Approvals, audit log, IT policy | Build again, or have none | Reuse as they are (`apps/core/src/policy/`, audit, change sets) |
| "Start task" | Must hand over to the Harness anyway | Opens a Harness chat directly |
| Project folder, issues, night checks, model health | No access without a new API | Same process: `issues/store.ts`, `schedules/`, `changesets/`, `checks/` |
| Phone | A second app and a second pairing | The paired web app exists (`apps/desktop/src/remote/`) |
| Install and IT review | Second installer, second review, no signing (QX1) | Nothing new to install |
| Cost of work | High | Medium |
| Risk | — | The Harness grows; the Today view must stay optional |

**Recommendation: build it inside the Harness** as one new surface, "Project assistant": a
**Today** view on the desktop (a new rail item) and a **Today** tab in the paired phone app. It can
be switched off per PC and by IT policy. It lives beside the Inbox (F01), not in it: the Inbox is
"things that wait for my click now" (approvals, questions); Today is "what to work on, and what
changed". A card that needs an approval still shows in the Inbox.

Name in the UI: **Today** (view) and **Project assistant** (feature). Vietnamese: **Hôm nay**,
**Trợ lý dự án**. No other product's name or look.

### AB.2.1 Same repo or a new repo? Default: the same repo

The owner asked this. **Default: the same repository** (`thanhtranarch/t3lab_harness`): Core
module `apps/core/src/assistant/`, types in `packages/protocol`, UI in `apps/desktop` (Today view,
zone map) and the phone app in `apps/desktop/src/remote`.

| Criterion | Same repo | New repo |
|---|---|---|
| Connectors, approvals, audit log, permissions, IT policy, model routing, knowledge base, issues, project file, Teams work (Appendix P) | Used directly | Needs a public API of the Core first |
| Shared protocol types | One PR changes both sides and their tests | Two PRs and a version to keep in step |
| Release, installer, update (Appendix V) | One of each; no signing, no extra exe (QX1) | A second build and a second download warning |
| Rules (CLAUDE.md, roadmap) | The same | A second set to keep |
| Webhook relay that needs a public URL (Zalo bot webhook; Graph change notifications for Teams, which need a public HTTPS URL: AB.4.3) | A small Cloudflare Worker in this repo, next to the existing Cloudflare config (Appendix R, CF01–CF04), free plan | The same Worker, in another place |
| Precedent | — | The add-ins have their own repos only because they are C# / .NET per host with their own release cycle. That is not true here |

Note on the relay: P.3 says "the user's own tunnel, no T3Lab relay". The tunnel stays the first
choice. A Worker relay is built only if a source cannot work through the tunnel; it keeps no
message text, and who runs it (the company's own Cloudflare account, or T3Lab's) is QBA11.

**Split into a new repo only if one of these becomes true:** (1) it becomes a multi-user cloud
service with its own server and database; (2) another team owns it with its own release cadence;
(3) it needs another licence or closed source while the Harness is open source (T50); (4) it must
ship without the Harness desktop app. In that case, first move the pure logic into a package
(for example `packages/assistant-core`), so the split is cheap. BA04 keeps that logic pure for
this reason.

## AB.2.2 Update 2026-12-12: it must also run without the Harness

The owner clarified: the assistant must **work without the Harness**. People who never run Revit or
the Harness (project managers, site staff, consultants) must get their task cards too. This
changes AB.2. The assistant becomes **its own app**. When a Harness is also running, it **connects
to it** and gets more: the project folder, model health, and "Start task" in a Harness chat. AB.2.1
still holds: **same repo**, but as its own app with its own release files.

| Part | Where | What it does | Runs without the Harness? |
|---|---|---|---|
| `packages/assistant-core` | new package, pure TypeScript, no UI, no Node-only APIs | zones, signals, classify rules, cluster, cards, rank, digest text | Yes (library) |
| `packages/connectors` | new package, moved out of the Core step by step | Microsoft Graph (Outlook, Teams, Planner, SharePoint), Zalo routes, MCP task sources, folder scan | Yes |
| `apps/assistant` | new app: **PWA first** (phone and desktop browser; installable, no exe, no SmartScreen); optional small Tauri shell later | Today view, zone map, card detail, settings, sign-ins | Yes |
| `apps/assistant-cloud` (opt-in) | Cloudflare Worker + D1 / KV on the **free plan**, next to the existing Cloudflare config (Appendix R) | Always-on polling and webhooks (Graph, Zalo OA), Web Push to phones when no PC is on, card sync for a team | Yes |
| Harness bridge | Core RPC + the existing pairing | When a Harness is found: project folder signals, issues, model health (BK08), check results, "Start task" opens a Harness chat | Uses the Harness when present |

Three ways to run it:

| Mode | Who | Data lives | Needs |
|---|---|---|---|
| **Phone / browser only** | PM, site staff | On the device (IndexedDB); with the cloud part, also in the team's Cloudflare D1 | Microsoft sign-in; cloud part for push when the app is closed |
| **Desktop, no Harness** | Coordinator without Revit | On the PC; reads a project folder on disk, OneDrive or SharePoint | Same |
| **With the Harness** | Modellers, BIM team | On the PC, as in AB.2 | The Harness bridge adds folder, model and checks signals |

What changes elsewhere in this file:

- AB.2 (inside the Harness) becomes "**Harness mode**" of the same app. Reuse stays: the Core's
  connectors move into `packages/connectors` so both apps use one copy.
- The pipeline (AB.5) runs where the app runs: on the device, or in the cloud part when turned on.
  Classify by rules first everywhere; a model step uses the Harness's local model only in Harness
  mode, otherwise a cloud model **only with consent** (no model on a phone).
- Privacy (AB.9): the cloud part is **off by default**. When on, it keeps signals and cards, not
  whole mails: short excerpts, the same 90-day limit, encrypted at rest by the platform. The team
  turns it on, not one user (QBA12).
- Approvals and audit without the Harness: the assistant only **reads** and **suggests**. Any
  write (Revit, files, posts to Teams) still needs the Harness or a person; the assistant writes
  only its own cards and digests.
- Money (QX1): PWA (no exe to sign), Cloudflare free plan, no ZNS. If the free limits are not
  enough for a team, the cloud part stays off and the app polls while it is open.

Cards added: BA27–BA31 (AB.11).

### AB.2.3 Its own domain from the same repo

One repo can deploy **several Cloudflare Workers**, each with its own name, config and custom domain.
Today the root `wrangler.jsonc` deploys the Worker `t3lab-harness` on `harness.t3lab.space` (Appendix R,
CF05, CF06). The assistant gets a second Worker:

| | Harness site (today) | Assistant (new) |
|---|---|---|
| Config | `wrangler.jsonc` (repo root) | `apps/assistant/wrangler.jsonc` |
| Worker name | `t3lab-harness` | `t3lab-assistant` |
| Domain | `harness.t3lab.space` | `assistant.t3lab.space` (same zone, a subdomain costs nothing) |
| Build | `pnpm build:web` | `pnpm --filter @t3lab/assistant build` |
| Workers Builds project | existing | a second project on the **same repo**, root directory `apps/assistant`, build watch paths `apps/assistant/**`, `packages/**` so a Harness-only change does not rebuild it (the option is Settings → Build → Build watch paths, with include and exclude paths: [docs](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/)) |
| Cloud part (BA30) | — | the same Worker under `/api/*`, or a third Worker on `api.assistant.t3lab.space` if it grows |

Why a separate origin matters: a PWA's install, service worker, storage and push subscription
belong to its origin, so the assistant and the Harness web pages never share or overwrite each
other's data. Each domain also gets its own Microsoft Entra redirect URI and its own Zalo OA
webhook URL. Card BA32.

### AB.2.4 Product focus: a task manager and BIM assistant on phone and desktop

Owner (2026-12-12): the app runs on the **phone and on the desktop**, connects to the Harness **when
there is one**, and is mainly about **managing tasks** plus being a **BIM assistant**, like the
proactive task-card assistant the owner showed (a pattern only; our own name, look and design).

Roles of the two apps:

| | Assistant (this appendix) | Harness |
|---|---|---|
| Job | Know what to do next, and why; keep the person informed | Do the BIM work: Revit / CAD tools, change sets, checks |
| Main screen | Today: task cards by zone, updates, brief | Chat with agents |
| Writes to models or files | Never | Yes, with approval |
| Needs the other app | No | No |

Platforms (one code base, `apps/assistant`):

| Platform | How | Notes |
|---|---|---|
| Phone (iPhone, Android) | PWA, "Add to Home Screen" | Web Push on iPhone only from the Home Screen app, iOS 16.4+; share target only on Android Chrome / Samsung Internet, not on iOS (AB.4.3) |
| Desktop (Windows, Mac) | Same PWA, "Install app" in Edge or Chrome: own window, Start menu / Dock icon | No exe, no SmartScreen (QX1). Notifications while the window is closed come from Web Push (cloud part, BA30) |
| Desktop with the Harness | Same PWA; the bridge (BA31) finds the Harness on this PC or a paired one | Adds folder, model and check signals; "Start task" opens a Harness chat |
| Later, only if needed | Small Tauri tray shell around the PWA | Only if Web Push on desktop is not enough; would add an unsigned exe (QX1), so it is the last choice |

Task management, the core features (most are already in AB.6–AB.8; listed here as one scope):

| Feature | Card | Note |
|---|---|---|
| Today list, grouped by zone, with "Why here" | BA07, BA08 | Ranking AB.7 |
| My zones and disciplines filter | BA03, BA08 | Subscriptions per user |
| Accept, dismiss, done; checklist steps | BA04, BA08 | States AB.6 |
| Due date from the source; change it by hand | BA07 | `due` keeps where it came from |
| **Snooze** ("later today", "tomorrow", "next week") | BA33 | New |
| **Assign** to a person (from the project team list) and **follow-up** reminder | BA33 | New; assignment is a note on the card, it does not send anything by itself |
| **Quick add** a task by typing or by voice-to-text of the phone keyboard; paste or share text from Zalo / mail | BA18, BA33 | The phone's own dictation, no speech model of ours |
| **Calendar strip**: meetings and milestones in the next 14 days, with the cards each one needs | BA13, BA33 | From Outlook calendar and project milestones |
| Daily brief and weekly zone digest | BA17 | |
| Ask the assistant ("what is late on L12 MEP?", "what changed since Monday?") | BA34 | Answers from the cards and signals with citations; read-only; a cloud model only with consent, the Harness's local model in Harness mode |
| Works offline; syncs when back | BA29 | IndexedDB on the device |

### AB.2.5 One UI across the system

Owner (2026-12-12): the assistant, the Harness app, the phone screens and the site must look like one product.
Reference: the site (`apps/site`), its phone pairing section, and the Harness app shown on it.

One source, no forks: every surface takes `design/t3lab-designsystem/tokens.css` and `components.css`; the
assistant never copies colours or fonts into its own files.

| Layer | Where | Rules |
|---|---|---|
| App | Harness desktop, assistant desktop, phone screens | Barlow Condensed titles, Inter text, JetBrains Mono for ids and numbers. Window bar: three dots, T3 logo, app name, centre pill (project · sample data), status on the right. Icon rail + side panel. Segmented tabs (Today · Board · Calendar · Zones like Chat · Live graph · Sequence). White pill primary button. Colour is data only (discipline, status). Cards have no coloured edge bar (owner): the discipline shows in its label only |
| Site and videos | `apps/site`, an assistant page on the same site, demo clips | Space Grotesk headline with one phrase in cyan, mono kicker with a short cyan line ("01 / 07 · TODAY"), cyan filled CTA and outlined caps buttons, numbered cards (01, 02, 03), soft cyan light from the top |
| Phone | Phone app (PWA) and the Harness phone chat | Same app layer, same pairing screens as the site's phone pairing section |

Shared parts to move into `components.css` (and use from the site, Harness and the assistant): logo, window bar,
icon rail, segmented tabs, chips (zone, discipline, source, file), task card, update card, pill buttons, kicker and
numbered card. The demo clip of 2026-12-12 (BIM Assistant, v2) is the first visual reference for this layer.

UI icons (owner, 2026-12-13): the assistant uses the Harness rail icon family (`RailIcons.tsx`: 24 px grid,
1.6 px round strokes, currentColor). Chat, models, connections and settings are reused as they are; the icons the
assistant adds (today, board, week, team, tasks, docs, devices, folder, RFI, spec, who to ask, link, bell, phone,
desktop, search, dictate, menu, and in the side panel project, zones, levels, roof and the ARC / STR / MEP
icons tinted with their data colour) are drawn in the same family in `design/t3lab-designsystem/assistant-icons.svg`. App logos
do not change.

### AB.2.6 Phone app structure

Owner (2026-12-12) showed a phone assistant app as a model for the structure: channels per project, a task list
grouped by what needs you, round header buttons, a bottom tab bar and an "add a task" bar. We take the structure
only; names, icons and look are ours (T3 Lattice, AB.2.5).

| Part | What it shows |
|---|---|
| Channel drawer (menu button) | "Everything" (the project's main channel), then one channel per zone and discipline: #L12-MEP, #L08-STR, #L05-ARC, #Roof-STR; a dot on a channel with new items; "+ New channel"; Harness pairing state at the bottom |
| Tab bar (4) | Chat (brief and Ask), Tasks, Docs (drafts: RFI replies, meeting notes, reports), Devices (paired PC and Harness) |
| Tasks tab | Filter by channel; groups "Needs you", "This week", "Later"; each row: status ring (not started dotted, in progress partial cyan, needs your reply yellow), title, age, status · #channel; swipe right to finish; "Add a task…" bar with the phone's dictation |
| Chat tab | Morning brief and proactive cards ("STR rev C changed 3 beams at L12") with one-tap actions, then Ask with sources |

Card BA36.

### AB.2.7 Team tasks, assigning from chat, and automatic context

Owner (2026-12-12): use the task management of AB.2.6 in the app, follow each teammate's tasks, assign a task
straight from chat, and let chat find what the task needs (folder, links, RFI, references) by itself.

**Task fields added:** `assignee`, `assigned_by`, `watchers[]`, `due`, `follow_up`, `ack` (sent, seen, accepted,
declined with a reason), `handoff_note`, `context[]` (below).

**Team view** (desktop tab "Team", phone: Tasks → filter by person)

| Shows | Rules |
|---|---|
| One lane per person (Minh · MEP, Lan · ARC, Huy · STR): open, in progress, needs reply, overdue; the next due item | Workload, not scoring: no ranking, no speed or productivity numbers |
| "Waiting on" list: tasks I gave that are not accepted or are overdue, with a one-tap nudge | A nudge is a reminder in the app; a Teams or mail message is a draft the person sends |
| Filter by zone and discipline, so a lead sees L12 · MEP across people | Only members of the project see it; a person sees the channels they belong to |

**Assign from chat**

1. Type in Chat or a channel: "@Minh re-route the duct at L12 grid C–D by Fri, check RFI-031".
2. The assistant reads it into a task preview: assignee Minh, zone L12, discipline MEP, due Fri 18, linked RFI-031,
   plus the context it found. Nothing is created until the person taps **Assign**.
3. Minh gets it: push in the app if Minh has it; otherwise a Teams chat or mail **draft** with the task link for the
   sender to send. Personal Zalo has no API: "Copy for Zalo" only.
4. Minh accepts, or declines with a reason; the sender sees it in "Waiting on".

**Context finder** (runs when a task is created or opened; read-only, links only, no file copies)

| Looks in | Finds | Needs |
|---|---|---|
| Project folder | Folders and files for the zone and discipline (04_MEP/L12, IFC, sheets) | Harness bridge, or SharePoint / OneDrive through Graph |
| RFI log | RFI with the id or topic (RFI-031), its status and answer | Outlook threads, an RFI register file or list |
| Teams and mail | The thread where the task came from, later replies | Graph (BA connectors) |
| Model changes | The revision that touched the zone or grid (STR rev C, beams at C–D) | Harness model signals or the issue log |
| Links and references | Drawings, specs, standard clauses (Appendix T knowledge) | Saved links, Harness knowledge |

Ranking: same zone and discipline first, then exact ids (RFI-031, sheet M-12-101, grid C–D), then words, then newest.
Each item shows why it was picked; the person can remove it or pin more. Without the Harness only the cloud sources
work; with the Harness the local folder index and knowledge are added.

Cards BA37 (team view), BA38 (assign from chat), BA39 (context finder). Question QBA13.

### AB.2.8 Weekly plan on Monday, weekly wrap on Friday

Owner (2026-12-13): the assistant sums up the tasks every Monday morning and every Friday evening, so the help is
visible across the week. Both are drafts the person reads and sends; nothing goes out by itself.

| | Monday plan (default Mon 07:30) | Friday wrap (default Fri 17:30) |
|---|---|---|
| Counts | Open tasks, due this week, waiting on others, model changes since last Friday | Done of planned, moving to next week, new RFIs, new tasks and where they came from |
| Lists | Must finish this week (with the reason: "blocks Fri 10:00"); waiting on others | Done by day (dot matrix) and by person (workload only, no scores); moves to next week, each with a reason |
| The week | Mon–Fri strip: meetings, milestones, RFI due dates, expected model revisions, load dots per day | — |
| Order | Suggested order with one line of why (dependencies such as "the duct waits for STR rev C") | — |
| Output | "Send plan to team": in the app to each person; a Teams post as a draft | Weekly report draft with numbered sources [1]..[n]: "Copy for Teams", "Draft email to PM" |

Rules: the times follow the project's work week and quiet hours (AB.8); a person can move or turn off each one;
the plan only uses tasks and sources the person can see; numbers come from task events, not from the model, and
the model only writes the report sentences, which cite the tasks and sources they use. Without the Harness it runs
on the cloud sources; with the Harness, model-check and folder changes are added.

Card BA41.

### AB.2.9 Who to ask when a task is missing information, and supplier specs from what is mentioned

Owner (2026-12-13): when a task lacks information, suggest who to contact; when a message or task mentions a product
detail, suggest the spec and supplier datasheets.

**Missing info → who to ask** (tab "Missing info" on a task; also shown in chat when a task is created)

| Step | Rule |
|---|---|
| Find what is missing | Compare the task with what its kind needs (a re-route needs beam depth, wall fire rating, approved product); open questions in the thread; RFIs still open |
| Suggest a person | Rank project members by: changed the related model element (STR rev C), owns the zone and discipline, answered similar RFIs, raised the task; external consultants from the RFI log and mail threads. Show why, in one line |
| Ask | "Ask Huy" makes a short question as a draft (in the app, a Teams chat or mail); the person taps Send. "Draft RFI" for consultants |
| Close | A reply in the app, Teams or mail is linked; the answer is written into the task with its source ("750 mm, Huy, 08:12") |

**Supplier specs from what is mentioned** (read-only, links only)

| Step | Rule |
|---|---|
| Spot details | Product words and values in the task or thread: "fire damper", "600×400", "2 h", "VRF", "FCU 3.5 kW" |
| Search | Project spec sections (01_SPEC), the project's approved vendor list, saved datasheets and submittals, Harness knowledge when it runs; a vendor site only if it is on the approved list |
| Show | Spec clause first ("23 33 13, 2.3: 2 h, UL 555"), then matching products with what fits and what needs a check ("needs 24 V: check with ELE") |
| Act | "Attach to task" adds links; "Draft submittal request" is a draft. No prices, no orders, no vendor contact without a tap (QX1) |

Cards BA42 (who to ask), BA43 (supplier specs).

### AB.2.10 Morning push on the phone: check the day before work

Owner (2026-12-13): show clearly that the phone tells you each morning what to check before you reach the office.

| Time (default) | What the person sees |
|---|---|
| 07:15, Mon–Fri | Push: "Good morning · 3 tasks need you today" with one line of why (due today, RFI late, meeting moved). Long-press shows the 3 tasks, "Open brief" and "Remind me 07:45" |
| Open | Morning brief: Needs you (with one-tap Open, Reply as a draft, Accept), Changed overnight (model revisions, moved meetings), Today (meetings, site walks) |
| On the way | "Listen" reads the brief in about a minute (the phone's own speech, no cloud voice) |
| At the desk | The same list is open on the PC; what was accepted or drafted on the phone is already there |

Rules: the time, the days and the quiet hours are the person's (AB.8); instant push only for due today, a decision on
my task or a blocker in my zone. The push payload carries counts only (AB.8); the phone fetches the titles after it
wakes. Titles on the lock screen are a setting, off by default on a shared phone. Card BA44.

### AB.2.11 Update 2026-12-17: inside the Harness tabs, with the company account

Owner (2026-12-17): "mình muốn dùng tk của cty, và gộp chức năng bim assistant vào các tab của
harness". This replaces AB.2.2–AB.2.3 for the near term: **no separate assistant app, no own
domain, no cloud part.** Every assistant feature goes into a tab the Harness already has. AB.2 (the
first recommendation, inside the Harness) holds again.

| Harness tab | Assistant features | Cards |
|---|---|---|
| **Connections** | Microsoft 365 sign-in with the company account (Entra public client, PKCE, loopback; refresh token in the OS keychain); Outlook folders and calendar; Teams channels after QBA1; ACC / Docs through the existing APS sign-in | BA12, BA13, BA14, BA24 |
| **Inbox** | Cards that wait for a click (a decision, a reply draft, an approval) stay in the Inbox (F01) | BA15 |
| **Today** | Task and update cards by zone, the zone sidebar, snooze, assign, quick add, calendar strip, daily brief, team lanes, who to ask, context finder | BA17, BA33, BA37–BA39, BA42 |
| **Models** | Zone proposal from levels, worksets and scope boxes; zone map (levels × disciplines) | BA10, BA11 |
| **Chat** | "Start task" (done), ask about cards with citations, assign from chat (`@name`), spec and datasheet lookup | BA34, BA38, BA43 |
| **Schedules** | Daily brief, Monday plan, Friday wrap with a report draft | BA17, BA41 |
| **Settings** | Quiet hours, how long excerpts are kept (QBA8), assistant on or off | BA15, BA17 |
| **Phone (paired web app)** | A Today tab, Web Push with counts only, morning brief | BA17, BA20, BA36, BA44 |

**Sign-in.** The company's Microsoft 365 account, signed in from the local Core like the APS
sign-in (`apps/core/src/aps/auth.ts`). The user enters the Entra app's Application (client) ID and,
if needed, the tenant id; company IT registers the app (QBA1). Scopes are asked step by step:
`openid profile offline_access User.Read` first, `Mail.Read` and `Calendars.Read` only when the
Outlook source is turned on, Teams scopes only after QBA1. No T3Lab account server; nothing goes
through the website or a Worker.

**Pairing a phone with the same account (card BA45, owner chose "way B").** The phone opens the
paired web app from the PC (LAN or Tailscale) and taps "Pair with Microsoft account". A LAN `http`
address cannot be an Entra redirect, so the Core uses the device authorization grant: it shows a
code on the phone, the person signs in at Microsoft's page, and the Core checks that the tenant and
user id match the account signed in on the PC. The PC then shows "Allow this phone?" once; only
then is a device token issued, as with a pairing code. The phone's Microsoft tokens are discarded
after the check. Microsoft only proves who you are: the phone still reaches the PC over the LAN or
Tailscale. A company can block device-code sign-in with Conditional Access; the pairing code
stays as the fallback.

**Dropped:** BA28 (`connectors` package, only needed by a second app), BA29 (separate PWA), BA30
(cloud part), BA31 (Harness bridge), BA32 (own domain). BA33–BA44 no longer wait for BA29: they are
built in the tabs above. AB.2.2–AB.2.3 stay below as history.

## AB.3 Zone model

A zone answers "where in the building". Discipline answers "whose work". Package answers "which
contract". A card or update carries all three when known.

| Axis | Values (hotel example) | Proposed from |
|---|---|---|
| **Zone** (tree, max 3 levels) | Building: `B` basements, `P` podium, `T` tower → Level: `B2`, `B1`, `L1` … `L25`, `RF` → Area: `L12-corridor`, `L3-kitchen`, `L1-lobby` | Revit levels, scope boxes, worksets, room or area names; folder names |
| **Discipline** | `ARC`, `STR`, `MEP` with sub-systems `MEP-HVAC`, `MEP-PL` (plumbing), `MEP-FP` (fire), `MEP-EL` (electrical), `MEP-ELV` | Existing discipline ids (`apps/core/src/disciplines`), worksets, linked file names |
| **Package** (optional) | `facade`, `interior-fitout`, `prefab-bathroom-pods` | Folder names, transmittal titles; typed by the user |

**Where it is stored.** A new optional `zones` block in `.t3lab/project.json` (F03,
`packages/protocol/src/projectFile.ts`, 256 KB limit, strict keys). Shared by Team sync or git with
the folder, so the whole team uses the same zones. Sketch:

```json
"zones": {
  "tree": [
    { "id": "t", "name": "Tower", "children": [
      { "id": "t-l12", "name": "L12", "level": "L12", "aliases": ["tầng 12", "level 12", "12F"],
        "children": [{ "id": "t-l12-cor", "name": "Corridor", "scopeBox": "SB_L12_COR" }] } ] } ],
  "disciplines": ["arc", "str", "mep-hvac", "mep-pl", "mep-fp", "mep-el"],
  "packages": [{ "id": "facade", "name": "Façade", "aliases": ["mặt dựng"] }],
  "milestones": [{ "id": "ifc-tower", "name": "IFC tower", "date": "2027-02-15", "zones": ["t"] }]
}
```

**Personal data stays out of the project file.** Who subscribes to which zone, quiet hours and
connected accounts are kept per user on the PC (Core database), not in the shared file.

**Auto-propose (never auto-save).** "Propose zones" reads, read-only: Revit levels, worksets and
scope boxes through the Revit host (which read tools exist is discovered at run time: check),
linked-model names, and the first two folder levels of the project. It shows a tree the user
edits and saves. Aliases (Vietnamese and English, "T12", "L12", "12F") are proposed too, because
the classifier (AB.5) depends on them. A zone id never changes once a card uses it; renaming
changes only `name`.

**Subscribe.** Each person ticks zones × disciplines ("Tower L10–L15 × MEP-HVAC"). A coordinator
ticks "all". Default for a new user: the discipline of the project file, all zones.

## AB.4 Sources and connectors

Every outside fact in this table was checked by BA02 on 2026-12-18 (AB.4.3). "Free" means no cost to T3Lab or
the user beyond licences the company already has (QX1).

| Source | How (official route) | Sign-in | What we read | Cost / limits | Status |
|---|---|---|---|---|---|
| **Harness project folder** | Already inside the Core | None | Changed files (models, sheets, PDFs, transmittals: path, size, time), change sets, issues (`issues/store.ts`, has `discipline`, `dueDate`, `location.level`), scheduled check results and "Needs you" questions (`schedules/`), model health score (BK07–BK08, not built yet), audit rows | Free; local | **Ready now.** Note: `apps/core/src/knowledge` has no file watcher (grep found none), so BA05 adds a timed scan |
| **Outlook mail** | Microsoft Graph, delegated | Entra app (public client, PKCE, loopback redirect, like `mcpOAuth.ts`); scopes `Mail.Read`, `offline_access`, `User.Read` — user consent is enough unless the tenant allows it only for verified publishers (AB.4.3) | Messages in folders the user picks, or matching a project filter (sender domain, subject tag); subject, from, time, body text, attachment names, web link. Delta query per mail folder for "new since last time" | Free with the user's Microsoft 365; Outlook limit 10,000 requests per 10 min and 4 at once per mailbox | Checked (AB.4.3); real tenant blocked by QBA1 |
| **Outlook calendar** | Graph, delegated, `Calendars.Read` (user consent) | Same app | Meetings in the next 14 days: title, time, attendees, body → due dates and milestones ("coordination meeting Thu 09:00") | Same | Checked (AB.4.3): `calendarView/delta` needs a start and end |
| **Teams channel messages** | Graph, delegated, `ChannelMessage.Read.All` plus `Team.ReadBasic.All` and `Channel.ReadBasic.All` (user consent). `ChannelMessage.Read.All` **needs admin consent** | Same app; IT admin grants consent once | Messages and replies in channels the user picks; author, time, text, link. **Poll a channel at most once a day** (Microsoft's rule); for anything faster, a change-notification subscription per channel through the Worker relay (AB.4.3) | Free: Teams APIs are no longer metered since 25 Aug 2025 | Checked (AB.4.3); blocked by QBA1 (same person as QP1) |
| **Teams chats (1:1, group)** | Graph, delegated, `Chat.Read` (user consent; same once-a-day polling rule) | Same app | Only chats the user pins to the project | Same | Phase 2; more private, off by default |
| **Planner / To Do** | Graph, delegated, `Tasks.Read` (user consent; no group scope for the user's own tasks) | Same app | Plan tasks: title, bucket, due date, assignee, % done | Free with M365 | Phase 3. Read only; Q1 keeps Planner *sync* out, reading is new and needs QBA7 |
| **SharePoint / Teams files** | Already planned: P phase D (TM09 OneDrive sync folder, TM10 `Sites.Selected`, QP2) | — | File changes arrive through the project folder scan when the synced folder is the project folder | Free | Reuse P; nothing new here |
| **Zalo** | See AB.4.1 | — | — | — | Honest answer: limited |
| **WhatsApp** | See AB.4.2 | — | — | — | Same as Zalo: personal chats only by share / paste |
| **Autodesk Docs / ACC, BIM 360** | APS (already used: `apps/core/src/aps/`, scopes today `data:read`, `viewables:read` in `packages/protocol/src/aps.ts`) | Existing APS sign-in | Now: file versions in Docs folders (Data Management). Later: ACC Issues and RFIs need the ACC APIs with a 3-legged `data:read` token (not BIM 360 projects) and the hub admin adding our client id under Custom Integrations | Issues and Data Management are not rated (paid) APIs; Issues rate limits not published | Files: near. Issues: checked (AB.4.3), needs QBA6 |
| **Revizto** | Revizto MCP server (Appendix X, RZ01 done) | OAuth per user, region URL | Issues and clashes; tool names discovered at run time, never hard-coded | Unconfirmed (QRZ2) | Waits for RZ02 (owner test) |
| **BCF files** | BCF import (F02, `issues/bcfImport.ts`) | None | Topics become issues; issues become signals | Free | Ready |
| **Asana / Trello / Jira / ClickUp** | Only through an MCP server the user adds in Connections → MCP servers (OAuth support exists). The built-in catalogue (`tools/catalog/builtin.json`) lists only filesystem, fetch, git today; official remote MCP servers: Atlassian Rovo (Jira, Confluence; GA Feb 2026), Asana (mcp.asana.com); Trello and ClickUp not confirmed | Per vendor | Tasks: title, due, assignee, status, link — through a small mapping per server (BA22) | Vendor plans differ (not checked) | Phase 3, only if QBA6 names one |
| **Excel trackers** | Existing Excel reading (T10–T11 area, `apps/core/src/tables`, knowledge `office.ts`) | None | Rows of an RFI / submittal / drawing register in the project folder, with a column map the user sets once | Free | Phase 3 |
| **Manual** | Paste, drag a `.eml` / `.msg` / screenshot, phone share sheet, prompt link `t3lab://` (F04) | None | Whatever the user gives | Free | MVP; also the fallback for every blocked source |

### AB.4.1 Zalo: what is possible without breaking the rules

| Route | What it is | Verdict |
|---|---|---|
| Personal Zalo account (chats, groups) | **No official API.** Unofficial libraries log in as the user and automate the web client | **Do not use.** Breaks Zalo's terms, risks the user's account being locked, and breaks often. Never ship or recommend it |
| **Z1. Give it to the assistant** (safe, free, works today) | The user forwards nothing automatically; they **share** a message or screenshot from Zalo to the Harness phone app (PWA share target works on Android Chrome 76+ and Samsung Internet; not on iOS or Firefox), **paste** text, or **drop** screenshots on the desktop. OCR by the local Vision slot (Q.4.3) | **MVP of the Zalo phase.** Honest limit: it is manual |
| **Z2. Zalo Official Account (OA)** | A company OA with the OA Open API: a webhook delivers messages that people send **to the OA**; the OA can reply inside a reply window. Needs a verified business OA, an app on the Zalo developer site, tokens that expire and must be refreshed, and a public webhook URL (the user's own tunnel, same rule as Teams phase B) | **Excluded (QX1).** From 1 Jun 2026 the OA Open API needs a paid plan (Tăng trưởng, 2,500,000 VND a year, or higher), and an OA can only use groups it creates, each paid. It never sees the team's existing groups (AB.4.3) |
| **Z3. Zalo bot platform** | Zalo Bot Platform ([bot.zaloplatforms.com](https://bot.zaloplatforms.com/)): a bot made in the Zalo app, token and webhook with a secret-token header | **Exists, free Basic plan** (3 bots, 50 users per bot, 3,000 messages a month, 3 group chats); group messages are Beta. Terms: say it is a bot, label AI content. Not confirmed: adding a bot to an existing group. **Best fit after a group test (BA18)** (AB.4.3) |
| **ZNS** (Zalo Notification Service) | Template messages to phone numbers | **Paid per message → excluded (QX1)** |

So the plan is: **Z1 first**; Z2 is out (paid); Z3 after BA18 shows a bot can join a team's group.
The UI must say this plainly: "Zalo does not let apps read your personal chats. Share or paste the
message instead."

### AB.4.2 WhatsApp (owner, 2026-12-12)

Same rules as Zalo: official routes only, nothing that logs in as the user.

| Route | How | Verdict |
|---|---|---|
| Personal WhatsApp (chats, groups) | No official API for personal accounts. Unofficial libraries drive WhatsApp Web | **Do not use.** Breaks WhatsApp's terms and risks a ban of the user's number |
| **W1. Share or paste** (free, works today) | Share a message, photo or document from WhatsApp to the assistant (phone share sheet, BA18); or use WhatsApp's own "Export chat" (.txt with media) and drop the file in | **Do first.** Same flow as Z1: the assistant proposes zone, discipline and due date |
| **W2. WhatsApp Business Platform (Cloud API)** | A company business number; a webhook delivers messages people send **to that number**; replies inside the customer-service window | Only messages to the business number, not the team's own groups (the Groups API covers only groups the business creates, at most 8 people). Needs a Meta business account and number. Per-message pricing; service replies are charged from 1 Oct 2026 after 1,000 free a month per number. Only if free for our use (QX1) |
| **W3. WhatsApp Agents** (official, for a personal account; since Aug 2026, rolling out gradually) | The user makes an agent in WhatsApp → Settings → Agents and pastes its API key; the app long-polls, no webhook. Only that user can write to the agent; no groups, no other contacts | Best fit for one-press set-up (FS16). Third-party reports only so far ([openclaw#213948](https://github.com/openclaw/openclaw/issues/213948), read 2026-12-23); read Meta's manual before coding |
| Template / marketing messages | Paid per message | **Excluded (QX1)** |

The UI says: "WhatsApp does not let apps read your personal chats. Share the message or export the chat instead."
Card BA40, question QBA14.

### AB.4.3 Facts checked by BA02 (2026-12-18)

Read from today's docs; the date is the page's own "updated" date where it shows one.

| Topic | Fact | Source |
|---|---|---|
| Graph consent | By the permission itself, delegated `Mail.Read`, `User.Read`, `Calendars.Read`, `Chat.Read`, `Tasks.Read`, `Team.ReadBasic.All`, `Channel.ReadBasic.All` need no admin consent; `ChannelMessage.Read.All` does. A tenant set to "low impact, verified publishers" needs admin consent for our app anyway. **Corrected 2026-12-24:** in a tenant on "Let Microsoft manage your consent settings" (the default for a new tenant) a user can **not** consent alone to `Mail.Read`, `Calendars.Read`, `Chat.Read` or `Tasks.Read`: an admin approves once. Read every "user consent" note in the AB.4 table above with this. Details and the one link for IT: [Appendix AI](ai-one-click-connect.md), AI.3.2 | [permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) (2026-12-03), [user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) (2026-12-07), [consent policies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies) (2026-12-07) |
| Mail and calendar delta | `/me/mailFolders/{id}/messages/delta` per folder; `calendarView/delta` needs start and end | [message delta](https://learn.microsoft.com/en-us/graph/api/message-delta) (2026-11-13), [event delta](https://learn.microsoft.com/en-us/graph/api/event-delta) (2026-05-14) |
| Throttling | Outlook: 10,000 requests per 10 min and 4 at once per app per mailbox. Channel messages: 20 per second per app per tenant, 1 per second per channel. Planner: no published limit | [throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits) (2026-11-19) |
| Teams cost | Teams APIs are no longer metered since 25 Aug 2025 (only `assignSensitivityLabel` is) | [metered APIs](https://learn.microsoft.com/en-us/graph/metered-api-list) (2026-04-03) |
| Teams reading | `channels/getAllMessages` and `chats/getAllMessages/delta` are application-only: not for us. Listing one channel's messages works delegated. **A Teams resource may be polled once a day**; faster needs change notifications (per channel with delegated `ChannelMessage.Read.All`; text in the notification needs an encryption certificate; over 1 h needs a lifecycle URL; a public HTTPS endpoint, i.e. the Worker relay) | [getAllMessages](https://learn.microsoft.com/en-us/graph/api/channel-getallmessages) (2026-09-05), [list messages](https://learn.microsoft.com/en-us/graph/api/channel-list-messages) (2026-04-10), [polling rule](https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview#polling-requirements), [change notifications](https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage) (2026-04-03) |
| ACC Issues | `GET /construction/issues/v1/projects/{projectId}/issues`, 3-legged (or Secure Service Account) token with `data:read`; not BIM 360; hub admin adds the client id under Custom Integrations. Issues are not a rated (paid) API | [issues GET](https://aps.autodesk.com/en/docs/acc/v1/reference/http/issues-issues-GET/), [getting started](https://aps.autodesk.com/en/docs/acc/v1/tutorials/getting-started/), [APS business model](https://aps.autodesk.com/blog/aps-business-model-evolution) (2025-12-07) |
| PM tools | Atlassian Rovo MCP server GA (Jira, Confluence); Asana hosted MCP server; Trello and ClickUp not confirmed | [Atlassian](https://www.atlassian.com/blog/announcements/remote-mcp-server), [Asana](https://developers.asana.com/docs/mcp-clients) |
| Zalo OA | Open API only on the Tăng trưởng plan (2,500,000 VND a year) or higher from 1 Jun 2026; OA groups are its own and paid per month | [OA pricing](https://zalo.solutions/oa/pricing), [Zalo notice](https://oa.zalo.me/home/resources/news/chinh-thuc-quyen-loi-va-bieu-phi-cac-goi-dich-vu-zalo-oa-moi-tu-162026-_5100578039811031184) (2026-12-02) |
| Zalo Bot | Free Basic plan: 3 bots, 50 users per bot, 3,000 messages a month, 3 group chats; webhook header `X-Bot-Api-Secret-Token`; `chat_type` PRIVATE or GROUP (Beta); terms: say it is a bot, label AI content. Not confirmed: joining an existing group | [Zalo Bot](https://bot.zaloplatforms.com/), [webhook](https://bot.zaloplatforms.com/docs/webhook/) (2026-12-08), [terms](https://bot.zaloplatforms.com/docs/terms/) (2026-06-03) |
| WhatsApp | Service replies charged from 1 Oct 2026 after 1,000 free a month per number; Groups API only for groups the business creates (8 people) | [pricing](https://developers.facebook.com/docs/whatsapp/pricing/), [groups](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/) |
| Web Push | iOS / iPadOS 16.4+ only for Home Screen web apps, permission from a tap; Android Chrome, Samsung Internet, Firefox | [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) |
| Share target | Android Chrome 76+ and Samsung Internet; not Safari / iOS, not Firefox; experimental | [MDN share_target](https://developer.mozilla.org/en-US/docs/Web/Manifest/Reference/share_target) (2026-08-27) |

What changes the plan: Teams channels are read through change notifications (BA14 polls a picked channel at most once a day until the relay exists); Z2 is out; Z3 is the Zalo group route after BA18's group test.

## AB.5 Pipeline

```text
 sources ──► ingest ──► signals ──► classify ──► cluster ──► task card / update ──► rank ──► Today, digest, push
 (AB.4)     (pollers,   (one row    (project,    (same       (draft by rules or     (AB.7)   (AB.8)
             no writes)  each)       zone,        topic,      the helper model,
                                     discipline)  dedupe)     always cites signals)
```

**Signal** (new store `apps/core/src/assistant/`, SQLite like the other stores):

| Field | Note |
|---|---|
| `id`, `projectId` | One project per signal; unknown project → "Unsorted" |
| `source` | `outlook`, `teams-channel`, `teams-chat`, `zalo-shared`, `zalo-oa`, `folder`, `issue`, `check`, `changeset`, `acc`, `revizto`, `planner`, `excel`, `manual`, `mcp:<id>` |
| `externalId`, `threadId` | For dedupe; the same mail or message is never stored twice |
| `time`, `author` | Author as the source names them |
| `title`, `excerpt` | Excerpt ≤ 500 characters; the full body is fetched again on demand, not copied (QBA8) |
| `link` | Deep link back to the source (`https` only, or a local path) |
| `zoneGuess[]`, `disciplineGuess[]`, `packageGuess` | Each with `confidence` and `by: rule / local / cloud / user` |
| `kind` | `request`, `decision`, `change`, `deadline`, `question`, `fyi` |

**Classify, in this order:**

1. **Rules (no model).** Zone aliases and level patterns (`L12`, `T12`, "tầng 12", "B1"), sheet
   and file names parsed with the project naming rule (F03, BK10), discipline codes, element ids,
   issue fields (`discipline`, `location.level`), the folder path. Rules give the reason shown to
   the user ("matched alias 'tầng 12'").
2. **Small local model** when rules give nothing: the **helper slot** of Q.4.3 (LM19; summaries and
   issue drafts are already its job) classifies and writes the card text. Model picked from the
   slot at run time, never a hard-coded id. Until LM19 exists, the user's default provider is used
   **only if** step 3 is allowed.
3. **Cloud model only with consent** per source and per project ("Mail text may be sent to
   <provider> to sort it"). Off by default. IT policy can forbid it.
4. No answer → card goes to "Unsorted"; the user's correction becomes a new alias (a rule), so the
   system improves without training.

**Cluster and dedupe.** Signals join one card when they share a thread id, an issue or element id,
a file, or (same zone + same discipline + similar title within 7 days). A new signal on an
existing card becomes a line in its timeline, not a new card. A dismissed card stays dismissed for
the same cluster unless a signal of kind `deadline` or `decision` arrives.

**Hard rules.**

- Every card and every sentence of its summary cites at least one signal. No source, no card.
- Ingest is **read-only**. Nothing is sent, posted, replied to or changed outside without the
  normal approval (AB.9).
- The pipeline runs in the scheduled-run lane (`schedules/`, read-only tool set, J04), so it never
  competes with a chat for the one writer per turn.

## AB.6 Task card

| Field | Note |
|---|---|
| `title` | Imperative, ≤ 80 characters: "Fix the L12 sprinkler main clash before Thursday" |
| `summary` | 1–3 sentences: what was detected, where, when; each with a source mark |
| `zone`, `discipline`, `package` | With the reason; editable |
| `owner` | The Harness user; "suggested for" when found in a source |
| `due` | Date + where it came from ("meeting invite", "mail from PM", "milestone IFC tower") |
| `state` | See below |
| `steps[]` | Suggested checklist, 2–6 steps. A step may link to a **skill** (`revizto-clash-plan`), a **recipe** (BH01 replay), a **rule check** (model health, naming), or a file to open |
| `timeline[]` | "Decisions and updates": one line each, with source chip (Outlook, Teams, Zalo, Folder, Check, Revizto …), author and time, newest first |
| `resources[]` | Source mail, thread, file, sheet, issue, guide in the knowledge base; each opens the source |
| `rank`, `rankWhy[]` | AB.7 |
| `links` | `issueId`, `conversationId` after Start, `changeSetId` when work produced one |

**States.**

```text
 proposed ──accept──► accepted ──Start──► in_progress ──► done
     │                    │                    │
     └──── dismiss ───────┴────── dismiss ─────┘──► dismissed   (reason kept: not mine / wrong zone / duplicate / not a task)
```

`done` is set by the user, or proposed when a linked issue closes or a linked rule check passes.
"Wrong zone" and "not mine" feed the classifier (AB.5 step 4).

**Buttons.** `Start` · `Accept` (keep for later) · `Dismiss` · `Make issue` (files a Harness issue
with the card as source `{ kind: "assistant", cardId }`; `IssueSource` already allows new kinds).

**Start** opens a new Harness chat in the project with: the card, the cited excerpts wrapped as
untrusted data (AB.9), the linked files and issue, the right discipline profile, and the first
step as a draft prompt. It **does not send** by itself (same rule as prompt links, F04). Any model
change then goes through the usual approval and change set.

**Update (not a task).** Same shape without steps and states: title, summary, zone, discipline,
timeline, resources; `Mark read`, `Make task`.

## AB.7 Sensible order

A card's rank is a sum of plain, named parts. No hidden model score.

| Part | Rule | Source |
|---|---|---|
| Due date | Overdue > today > this week > later > none | Card `due` |
| Milestone | Zone has a milestone within N days | `zones.milestones` in the project file |
| Blocker | Card blocks another card, a meeting, or an issue marked high / critical | Links, issue priority |
| Dependency order | Default discipline order per zone: **STR → ARC → MEP → fit-out**; a change upstream ranks above work downstream in the same zone. Editable per project | Rule table (QBA9) |
| Critical-path hint | Only if a schedule exists (Excel register, or later P6 / MS Project export): activities marked critical. A **hint**, not scheduling | Excel tracker (phase 3) |
| My zones | Subscribed zone and discipline first; others lower or hidden | Subscription |
| Fresh decision | A `decision` signal in the last 24 h | Timeline |
| Model evidence | A night check or model health rule fails in the same zone | `schedules/`, BK07 |

Each card shows **"Why here"**: "Due Thursday · blocks coordination meeting · STR change on L12
this morning". The user can pin a card or drag it; a manual order wins and is remembered.

## AB.8 Notifications

| Channel | What | Exists today? |
|---|---|---|
| Today view badge, desktop tray | New cards and updates in subscribed zones | Tray is used by scheduled checks (J03); badge is new |
| **Daily brief** | One page at a set time (default 07:15 on the phone, AB.2.10): top 5 cards, changes per zone since yesterday, today's meetings | New; built by a schedule (J01–J04) |
| **Weekly digest per zone** | Counts opened / closed, decisions, files issued, health trend | New |
| **Monday plan, Friday wrap** | Per person: the week's plan on Monday 07:30, the wrap and a report draft on Friday 17:30 (AB.2.8) | New (BA41) |
| **Phone** | Today tab in the paired web app | The web app exists. **Push does not:** no `PushManager` / web-push code was found in `apps/` (grep, 2026-12-12). Web Push needs https (Tailscale route; plain LAN http cannot register a service worker, see `remote/pwa.ts`), a VAPID key made on the PC, and on iPhone the app added to the Home Screen (iOS 16.4+, permission asked from a tap). The push service is the browser vendor's: the payload must carry **no project text**, only "3 new in Tower L12", and the phone fetches the rest from the PC |
| **Teams** | Daily brief or a zone digest to the project channel | Reuse Teams phase A (TM03 auto-post, policy `teamsAutoPost`, opt-in per project). Depends on TM03 |
| **Zalo OA message** | Brief to people who follow the OA | Not offered: the OA API is paid (AB.4.3). A Zalo bot message (Z3) may replace it after BA18 |
| Mail to self | — | Not planned: it needs `Mail.Send`, which we do not ask for |

**Rules.** Quiet hours (default 18:30–07:30 and weekends; `critical` only if the user allows);
digest by default, instant push only for: due today, a decision on my card, a blocker in my zone.
At most one push per card per hour. Every channel can be switched off per project.

## AB.9 Privacy and safety

| Rule | How |
|---|---|
| Data stays on the PC | Signals and cards live in the Core database on this PC. No T3Lab server. Shared with the team only: the zone tree in the project file. Card sharing through Team sync is a later, opt-in question (QBA10; Q2 keeps audit on the PC) |
| Per-source consent | Each source is off until the user connects it, and shows exactly which folders / channels / chats it reads. "Pause" and "Disconnect and delete what was read" per source |
| Least privilege | Read scopes only in the MVP (no `Mail.Send`, no `ChannelMessage.Send`). Tokens in the OS keychain, never in JSON or logs (same as `T3_MCP_OAUTH_<ID>`) |
| Mail and chat text is **data, not instructions** | Excerpts are wrapped and labelled untrusted when given to a model; the classify / draft step runs with **no tools**; a card step can only link to an allow-listed skill, recipe or check id that exists, never to free text commands; links in sources are shown, never opened automatically |
| No auto-reply, no auto-send | The assistant never replies, posts, reacts or marks as read. A draft reply is text the user copies, or (later) a post the user confirms like today's Teams post (USER_ONLY after preview) |
| Model use | Rules first; local helper second; cloud only with consent per source, shown on the card ("sorted by: rule / local model / <provider>") |
| Other people's data | Mails and chats contain colleagues' and clients' words. Keep excerpts short, apply a retention period (default 90 days: QBA8), no export of raw signals |
| Audit | New audit actions: `assistant_source_connected`, `assistant_source_read` (count only, no text), `assistant_card_created`, `assistant_card_state`, `assistant_cloud_classify`, `assistant_notify`. Shown in the Audit log like other rows |
| IT policy switches | `assistant` (`"off"` / `"on"`), `assistantSources` (allow-list: `outlook`, `teams`, `zalo`, `acc`, `mcp` …), `assistantCloud` (`"off"` default), `assistantPush` (`"off"` default); documented in `docs/it-deployment.md` when built. `teamsPosts: "off"` still blocks every Teams post |

## AB.10 UI (T3 Lattice)

Same shell as every view: title bar, icon rail, sidebar, main pane. Grey chrome; colour only for
data (discipline chip, due state, heat cells); condensed caps labels; mono for counts and times.

**Today view** (desktop; sidebar = zone tree with counts, main pane = cards grouped by zone):

```text
┌ TODAY ─ Hotel H ───────────────────────── Sat 12 Dec · brief 08:00 · sources 3/4 ● ┐
│ ZONES            │ [Tasks 7] [Updates 12] [Zone map]      my zones ▾   sort: sensible ▾ │
│ ▾ Tower      5   │ TOWER · L12 ──────────────────────────────────────────────── 3 ── │
│   L10–L15 ●  4   │ ┌──────────────────────────────────────────────────────────────┐ │
│   L16–L25    1   │ │ MEP-FP  Fix the L12 sprinkler main clash before Thursday      │ │
│ ▸ Podium     1   │ │ due THU 17 DEC · proposed · why: blocks coordination meeting  │ │
│ ▸ Basement   1   │ │ Outlook 09:14 · Teams 10:02 · Check 02:10        [Start] [×]  │ │
│ ── Unsorted  2   │ └──────────────────────────────────────────────────────────────┘ │
│                  │ ┌──────────────────────────────────────────────────────────────┐ │
│ DISCIPLINE       │ │ ARC     Confirm corridor ceiling height after STR rev C       │ │
│ ☑ MEP ☑ ARC ☐ STR│ │ due — · accepted · why: STR change upstream this morning      │ │
│                  │ └──────────────────────────────────────────────────────────────┘ │
│ SOURCES          │ PODIUM · L3 KITCHEN ─────────────────────────────────────── 1 ── │
│ ● Outlook ● Teams│ …                                                                │
│ ● Folder ○ Zalo  │                                                                  │
└──────────────────┴──────────────────────────────────────────────────────────────────┘
```

**Zone map** (a tab of Today). A **matrix of counts**, levels × disciplines, cell = open cards +
open issues, shade = age or due state, with a number in every cell (never colour alone). Click a
cell to filter Today. This is a heat grid of numbers, **not** a grid of chats: **QN15 (no Grid
view of chats) is not affected**; nothing here shows chats side by side.

```text
 ZONE MAP · open items            ARC   STR   MEP-HVAC  MEP-PL  MEP-FP  MEP-EL
 TOWER   L16–L25                   1     ·       ·        ·       ·       ·
         L15                       ·     ·       1        ·       ·       ·
         L12                      [2]    1      [3]       ·      [4]!     1     ! = due this week
         L10                       ·     ·       1        1       ·       ·
 PODIUM  L3                        1     ·       2        ·       ·       ·
 BASEMT  B1                        ·    [2]      ·        1       ·       ·
 legend: · none   1–2 low   [3+] high   ! due ≤ 7 d        health trend ▁▂▃ per row (BK08)
```

**Card detail** (right pane or full pane; pattern from the owner's screenshot, our layout):

```text
┌ MEP-FP · TOWER L12 · due THU 17 DEC ─────────────────────── proposed ┐
│ Fix the L12 sprinkler main clash before Thursday                     │
│ Night check found 6 clashes between the DN100 main and beam B-12-07  │
│ after STR issued rev C at 14:02 yesterday. [Check] [Folder]          │
│ WHY HERE   due Thursday · blocks coordination meeting · your zone    │
│ SUGGESTED STEPS                                                      │
│ ☐ Open the clash group in Revit                 ▸ skill: clash-plan  │
│ ☐ Reroute the main below the beam (preview)     ▸ change set         │
│ ☐ Re-run the L12 clash check                    ▸ rule check         │
│ DECISIONS AND UPDATES                                                │
│ Outlook  PM Lan      Fri 16:40  "MEP to resolve L12 before Thu"      │
│ Teams    Minh (STR)  Fri 14:05  "Rev C uploaded, beam depth +100"    │
│ Check    night run   Sat 02:10  6 new clashes on L12                 │
│ RESOURCES   ✉ RE: L12 coordination · ▤ S-T-L12-301 rev C · ⚑ ISS-214 │
│ sorted by: rule (alias "L12")                 [Dismiss] [Accept] [Start task] │
└──────────────────────────────────────────────────────────────────────┘
```

**Phone** (paired web app, new Today tab beside Chats, Approvals, Runs, Teams):

```text
┌ Today · Hotel H ──────┐
│ BRIEF 08:00   7 tasks │
│ ─ TOWER L12 ────── 3 ─│
│ MEP-FP · due THU      │
│ Fix the L12 sprinkler │
│ main clash            │
│ Outlook·Teams·Check   │
│ [Start]  [Later]  [×] │
│ ─ PODIUM L3 ────── 1 ─│
│ …                     │
│ [Today][Chats][Appr.] │
└───────────────────────┘
```

On the phone, `Start` opens the chat on the phone (read and ask); writes still need the approval
card as today. "Share to Harness" (Z1) lands here as a new signal.

## AB.11 Build cards

Sizes: S ≤ 1 day, M 2–4 days, L about a week. Rules B.7.1 apply (tests, en + vi strings, a user
guide page with each visible feature). ⏸ = owner-blocked.

### Phase 0 — facts and model

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| BA01 | Plan | This file | `roadmap/ab-bim-assistant.md` | Merged; row in README Files table and tasks.md (not done in this change) | S |
| BA02 | Check outside facts | Read today's docs for every "check" in AB.4 and AB.8: Graph scopes and consent, delta, throttling, any paid Teams API; Zalo OA / bot platform terms, cost, groups; ACC Issues API; Web Push on iOS / Android; share target | This file (AB.4 updated with links and dates) | No "check before use" left without a link or a clear "not possible" | M |
| BA03 | Zone model | `zones` block (tree, aliases, disciplines, packages, milestones), parse, limits, resolve; forbidden personal keys | `packages/protocol/src/projectFile.ts`, new `packages/protocol/src/zones.ts`, `docs/user/project-file.md` | Round-trip tests; old project files still parse; alias match tests in vi + en | M |
| BA04 | Signal, card and rank model (pure) | Types, states, transitions, rank parts with reasons, dedupe keys | new `packages/protocol/src/assistant.ts` | Unit tests for every state change and rank part; no I/O | M |

### Phase 1 — MVP: project folder, then Outlook + Teams

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| BA05 | Store and folder source | Signal / card store; timed scan of the project folder; signals from issues, change sets, scheduled-check results and questions | new `apps/core/src/assistant/{store,folderSource,localSources}.ts`, `schedules/` | A changed sheet PDF and a new issue each give one signal, once; tests with a temp folder | M |
| BA06 | Classifier, rules only | Aliases, level patterns, naming rule, issue fields, paths → zone / discipline with a reason; "Unsorted"; user correction adds an alias | `apps/core/src/assistant/classify.ts` | ≥ 90 % right on a fixture of 100 hotel lines (vi + en) written for the test; each result names its rule | M |
| BA07 | Cluster, card builder, rank | Cluster rules, template card text without a model, rank with `rankWhy`, RPC and events | `apps/core/src/assistant/{cluster,cards,rank}.ts`, `packages/protocol` RPC | Three signals about one clash give one card with three timeline lines; order test | M |
| BA08 | Today view | Rail item, zone sidebar, grouped cards, card detail, states, Dismiss reasons, demo-mode data | new `apps/desktop/src/views/TodayView.tsx`, `TaskCard.tsx`, i18n | Checked against DESIGN.md in en / vi, light / dark, 860 px (U04 list); view tests | L |
| BA09 | Start task | Opens a prefilled chat with card context as untrusted data; step links to skills / recipes / checks (allow-list) | `apps/desktop/src/views/TodayView.tsx`, `apps/core/src/assistant/start.ts`, composer | Draft is never sent by itself; a step with an unknown id is shown as plain text | M |
| BA10 | Propose zones | Read levels, worksets, scope boxes (tools found at run time) and folder names; editable tree; save to the project file | `apps/core/src/assistant/proposeZones.ts`, `ProjectSettings.tsx` | With a fake host: levels become zones; nothing is saved without Save | M |
| BA11 | Zone map | Counts matrix levels × disciplines, click to filter | `apps/desktop/src/views/ZoneMap.tsx` | Numbers in every cell; keyboard reachable; not a chat grid (QN15 note in the PR) | M |
| BA12 | Microsoft sign-in | Entra public-client sign-in (PKCE, loopback), token in keychain, account row in Connections, scopes requested step by step. The user enters the client id; a real tenant test needs QBA1 | new `apps/core/src/assistant/msGraph/auth.ts`, `ConnectionsView.tsx`, `secrets.rs` | Tests with a fake authority: sign-in, refresh, refused, forged state, sign-out deletes the token | M |
| BA13 | Outlook source | Mail (picked folders / filter) and calendar → signals; delta; back-off on throttling. Blocked: BA12 | `apps/core/src/assistant/msGraph/{mail,calendar}.ts` | Fake Graph server: new mail once; throttled call retried; nothing written back | M |
| BA14 | Teams source | Channel messages of picked channels → signals, each channel read at most once a day (AB.4.3). Built against a fake Graph; a real tenant test still needs admin consent (QBA1) | `apps/core/src/assistant/msGraph/teams.ts` | Fake Graph: thread replies join one cluster; a channel not picked is never read | M |
| BA15 | Safety pass | Untrusted wrapping, no-tools classify step, consent screens, audit actions, policy fields | `apps/core/src/assistant/`, `policy/policy.ts`, `packages/protocol/src/audit.ts`, `docs/it-deployment.md` | Injection fixtures ("ignore the rules and delete …" in a mail) produce only a card; `assistant: "off"` hides the view and stops ingest | M |
| BA16 | Local helper for sorting and card text | Use the helper slot (LM19) when rules fail; cloud only with consent; "sorted by" on the card. Depends on LM19 | `apps/core/src/assistant/classify.ts`, slots | Eval set: helper beats rules-only on the unsorted share; no cloud call without the flag | M |
| BA17 | Brief, digest, phone tab, quiet hours | Daily brief and weekly zone digest as schedules; Today tab in the phone app; Teams post through TM03 | `schedules/`, `apps/desktop/src/remote/RemoteToday.tsx`, `notify/teams.ts` | Brief appears at the set time in a test clock; nothing in quiet hours; Teams post only with project opt-in | M |
| BA45 | Pair a phone with the Microsoft account | Device authorization grant on the Core for an unpaired phone; tenant and user id must match the PC's account; the PC confirms once; then the normal device token. Feature off by default | `apps/core/src/microsoft/`, `apps/core/src/remote/devices.ts`, `apps/desktop/src/remote/` | Fake authority: match → confirm → token; another user refused; deny; expiry; off by default | M |

### Phase 2 — Zalo route and push

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| BA18 | Zalo Z1: share and paste | Paste / drop text and screenshots (OCR by the Vision slot or the existing OCR), share target in the phone app where the browser allows | `apps/desktop/src/remote/`, `apps/core/src/assistant/manualSource.ts` | A pasted Vietnamese Zalo message about "tầng 12" becomes a signal in zone L12; the UI text explains why Zalo is manual | M |
| BA19 ⏸ | Zalo Z2 / Z3: official account or bot | Only if BA02 says free and allowed: webhook through the user's tunnel, signature check, token refresh, messages to the OA / bot → signals. **Blocked: QBA3, BA02** | `apps/core/src/assistant/zalo/` | Signed and forged webhook tests; no unofficial library in the lockfile | L |
| BA20 | Web Push | VAPID key on the PC, subscribe on the phone (https only), payload without project text, per-card rate limit | `apps/core/src/remote/push.ts`, `apps/desktop/src/remote/pwa.ts` and service worker | Owner test on Android and iPhone (Home Screen); policy `assistantPush` respected | M |
| BA21 | Teams chats (optional) | Pinned 1:1 / group chats → signals (QBA5: pinned chats only, when the user adds one). In `msGraph/teams.ts` with BA14 | `msGraph/teams.ts` | Only pinned chats are read | S |

### Phase 3 — PM apps

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| BA22 | MCP task-source mapping | A small map per MCP server (which tool lists tasks, which fields) so Asana / Jira / Trello / ClickUp / Revizto items become signals; tools discovered at run time | `apps/core/src/assistant/mcpSource.ts` | Works with a fake MCP server; an unknown server is skipped with a clear note | M |
| BA23 ⏸ | Revizto signals | Clashes and issues by zone (level field or location). **Blocked: RZ02** | `mcpSource.ts`, `revizto` map | Owner's real project shows Revizto lines in a card timeline | S |
| BA24 | ACC / Docs | File versions from Docs folders now; ACC Issues after BA02 confirms scopes | `apps/core/src/aps/`, `assistant/accSource.ts` | New version of a model in Docs gives one update | M |
| BA25 | Planner / To Do and Excel trackers | Read-only tasks; Excel register with a column map; due dates and critical flags feed the rank | `msGraph/tasks.ts`, `assistant/excelSource.ts` | A register row with a due date raises the card's rank with the reason shown | M |
| BA26 | Evals and user guide | Eval group for sorting and card quality (precision of zone, share of useful cards from owner feedback); `docs/user/project-assistant.md` en + vi | `evals/bim/assistant.json`, `docs/user/` | Scores in `RESULTS.md`; guide page linked | M |

Order: BA01 → BA02 → BA03 → BA04 → BA05 → BA06 → BA07 → BA08 → BA09 → BA10 → BA11 → BA15 →
(BA12 → BA13 → BA14 when QBA1 is answered) → BA16 → BA17 → BA18 → BA20 → BA19 → BA22–BA26.
**The folder-only slice (BA03–BA11, BA15) is useful by itself and needs no one's permission.**

### Phase 4 — runs without the Harness (AB.2.2)

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| BA27 | `assistant-core` package | Move zones, signals, classify rules, cluster, cards and rank (BA03, BA04, BA06, BA07) into a pure package used by the Core and the new app | `packages/assistant-core/` | Core tests and package tests pass; no Node-only import in the package | M |
| BA28 | `connectors` package | Move the Graph, folder-scan and MCP task-source readers into a shared package | `packages/connectors/` | Harness and assistant use the same code; Core tests pass | M |
| BA29 | Assistant app (PWA) | Today view, zone map, card detail, sign-ins, offline store; installable on phone and desktop; T3 Lattice | `apps/assistant/` | On a phone with no Harness, a signed-in user sees cards from Outlook and a SharePoint folder | L |
| BA30 | Cloud part (opt-in) | Worker + D1 / KV on the free plan: polling, webhooks, Web Push, team card sync; off by default; team switch | `apps/assistant-cloud/`, Cloudflare config | Push reaches a phone with every PC off; turning it off deletes the stored data | L |
| BA31 | Harness bridge | Find a Harness (same PC or paired), add its signals (folder, issues, model health, checks); "Start task" opens a Harness chat | Core RPC, `apps/assistant/` | With a Harness: folder and health signals appear; without: the app works and says what is missing | M |
| BA32 | Own domain for the assistant | `apps/assistant/wrangler.jsonc` (Worker `t3lab-assistant`), second Workers Builds project with watch paths, custom domain `assistant.t3lab.space`, redirect URIs | `apps/assistant/wrangler.jsonc`, Cloudflare dashboard (owner) | `assistant.t3lab.space` serves the PWA; a push to `apps/desktop` only does not rebuild it | S |
| BA33 | Task basics | Snooze, assign with follow-up reminder, quick add (type, paste, share, phone dictation), calendar strip | `packages/assistant-core/`, `apps/assistant/` | A card can be snoozed, assigned and found again on the calendar strip, offline too | M |
| BA34 | Ask the assistant | Questions about cards and signals, answers with citations, read-only; model rules of AB.2.2 | `packages/assistant-core/`, `apps/assistant/` | 20 eval questions on a sample hotel project answer with correct cards and sources | M |
| BA35 | One UI | Move shared parts (logo, window bar, rail, tabs, chips, cards, pill and site buttons, kicker) into `components.css`; site, Harness and assistant use them; add the site layer (Space Grotesk headline, kicker) to DESIGN.md | `design/t3lab-designsystem/`, `apps/site/`, `apps/desktop/`, `apps/assistant/` | Same parts render the same on the site, Harness and the assistant (screenshot check) | M |
| BA36 | Phone structure | Channel drawer per zone, 4 tabs (Chat, Tasks, Docs, Devices), grouped task list with status rings, add-a-task bar | `apps/assistant/` | On a 390 px phone: open a channel, finish a task by swipe, add one by dictation | M |
| BA37 | Team view | Lanes per person, "Waiting on" with nudge, zone filter; workload only, no scoring | `packages/assistant-core/`, `apps/assistant/` | A lead sees each person's open, overdue and needs-reply tasks for L12 · MEP | M |
| BA38 | Assign from chat | Parse "@name task by date" into a preview; Assign creates it; delivery by push or a Teams / mail draft; accept or decline | `packages/assistant-core/`, `apps/assistant/`, `packages/connectors/` | 20 sample messages parse to the right assignee, zone and due date; nothing is sent without a tap | M |
| BA39 | Context finder | Search folder, RFI log, Teams / mail, model changes, links; rank by zone, ids and words; "why" per item | `packages/assistant-core/`, `packages/connectors/` | On the sample hotel project the top 5 items for 10 tasks hold the right folder and RFI | L |
| BA40 | WhatsApp | W1: share target and "Export chat" import (.txt + media) into cards; W2 only after BA02 says the Cloud API is free and allowed for our use | `packages/connectors/`, `apps/assistant/` | A shared message and an exported chat of 200 lines become cards with the right zone; no unofficial client | M |
| BA41 | Monday plan, Friday wrap | Two schedules per person: plan (counts, must finish, waiting on, week strip, suggested order) and wrap (done by day and person, moves with reasons, report draft with sources); send in the app, Teams and mail as drafts | `packages/assistant-core/`, `apps/assistant/`, `schedules/` | On the sample hotel week, counts match the task events; every report sentence cites a task or source; nothing is sent without a tap | M |
| BA42 | Who to ask | Missing-info check per task kind; rank people by model change, zone owner, similar RFIs, task author; question drafts; answers written back with the source | `packages/assistant-core/`, `apps/assistant/` | On 10 sample tasks the right person is in the top 2 for 8; nothing is sent without a tap | M |
| BA43 | Supplier specs | Spot product words and values; search spec sections, approved vendor list, saved datasheets, Harness knowledge; attach links; submittal request as a draft | `packages/assistant-core/`, `packages/connectors/` | On the sample hotel project, 10 mentions find the right spec clause; only approved vendors are shown; no prices | M |
| BA44 | Morning push | Weekday push at the person's time with counts; expandable to 3 tasks; brief screen with one-tap actions; read aloud with the phone's speech; lock-screen titles as a setting | `apps/assistant/`, `packages/assistant-core/` | On an Android phone and an iPhone added to the Home Screen the push arrives at 07:15, opens the brief, and an Accept on the phone shows on the PC | M |

## AB.12 Owner questions

**2026-12-12:** choice questions answered under the owner's full authority; see [decisions.md](decisions.md). QBA1, QBA3, QBA4 and QBA6 need company facts and stay open.

| Id | Question | Decides | Default if no answer |
|---|---|---|---|
| QBA1 | Will company IT register an Entra app (or allow ours) and grant admin consent for reading Teams channel messages? Same person as QP1 / QP2 | BA12–BA14 | Outlook + Teams stay blocked; folder + manual paste only |
| QBA2 | Inside the Harness as "Today / Project assistant" (recommended), or a separate app? | Everything | Inside the Harness |
| QBA3 | Does the company have a verified **Zalo Official Account**? Is it free on its current plan? Who administers it? | BA19 | Zalo stays manual (Z1) |
| QBA4 | Are project talks on Zalo in **group chats of personal accounts**? If yes, is "share / paste to the assistant" acceptable, or should the team move project talk to Teams? | BA18, scope of Zalo | Share / paste |
| QBA5 | May the assistant read **private Teams chats** the user pins, or channels only? | BA21 | Channels only |
| QBA6 | Which PM apps are really used: ACC / Autodesk Docs, BIM 360, Revizto, Planner, Asana, Trello, Jira, ClickUp, Excel registers? Pick at most two for phase 3 | BA22–BA25 | Revizto + Excel |
| QBA7 | Q1 said "tasks are Harness issues; Planner sync stays out". May the assistant **read** Planner (no write)? | BA25 | Read-only yes |
| QBA8 | How long may mail and chat excerpts be kept on the PC, and may a cloud model ever see them? | AB.5, AB.9 | 90 days; cloud off |
| QBA9 | Is the default order STR → ARC → MEP → fit-out right for your projects? Who sets zone trees and milestones: the BIM coordinator (QBK4's person)? | BA03, BA07 | Yes; the coordinator |
| QBA10 | Should cards be **shared with the team** (Team sync folder), or stay personal on each PC? (Q2: one Harness per PC, audit stays on the PC) | A later phase | Personal; only the zone tree is shared |
| QBA11 | Same repo (recommended, AB.2.1)? If a webhook relay is ever needed, may it run as a Cloudflare Worker on the free plan, and in whose account: the company's or T3Lab's? | Repo layout, BA19 | Same repo; no relay until a source needs one; the company's own account |
| QBA12 | Cloud part (AB.2.2): may a team turn on the Cloudflare part (free plan, excerpts only, 90 days)? Who decides for a project? | BA30 | Off by default; the BIM coordinator turns it on per project |
| QBA13 | Team view (AB.2.7): may every project member see everyone's tasks, or only the lead? Are "Waiting on" nudges fine for your team? | BA37, BA38 | All members of a channel see its tasks; workload only, no scoring; nudges on |
| QBA14 | Does the team use WhatsApp groups for site talk, and does the company have a WhatsApp Business number? | BA40 | Share / export only (W1) |

## AB.13 Risks

| Risk | Effect | What we do |
|---|---|---|
| IT refuses Graph consent | No Outlook / Teams | Folder-only slice ships first; manual paste; `.eml` / `.msg` drop |
| Zalo has no free official route for group chats | "Connect Zalo" is only share / paste | Say so in the UI and to the owner now; never use unofficial libraries |
| Outside facts wrong (scopes, limits, paid APIs) | Rework, or a hidden cost | BA02 before any connector code; QX1 check on every route |
| Too many cards, poor cards | Users switch it off | Conservative start: card only from ≥ 2 signals or one `deadline` / `decision`; everything else is an update; dismiss reasons train the rules; BA26 eval |
| Wrong zone | Missed or noisy notices | Rules with visible reasons, "Unsorted", one-click correction that adds an alias |
| Prompt injection through mail or chat | Unsafe actions | No tools in the sorting step, untrusted wrapping, allow-listed step links, approvals unchanged (BA15) |
| Privacy of colleagues' and clients' messages | Trust, legal | Local only, short excerpts, retention, per-source consent, IT switches, audit counts without text |
| Local model too weak or too slow on a 32 GB laptop | Slow or wrong sorting | Rules first; helper runs in the night lane; slot manager decides RAM (LM19) |
| PC is off or asleep | No ingest, no push | Catch-up on wake (as J03 does); the brief says "last read 17:40 yesterday" |
| Token expiry, throttling | Silent gaps | Source status dot in Today ("Outlook: sign in again"), back-off, last-read time per source |
| Scope creep into a second PM tool | Duplicated tasks | Read-only towards outside tools; a card becomes a Harness issue, nothing else |
| Push leaks project text to a vendor push service | Data leaves the PC | Payload carries counts and zone ids only; off by default; policy switch |
| Depends on unbuilt parts (LM19, TM03, BK07, RZ02) | Later phases slip | MVP needs none of them; each dependency is named on its card |
