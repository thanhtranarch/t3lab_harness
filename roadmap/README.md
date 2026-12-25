# T3Lab Harness — Roadmap

**This folder is the only place for plans and progress.** Start here; open another file only when you need it.

| | |
|---|---|
| Updated | 2026-12-24 (checked against merged PRs up to #230; one open PR: [#227](https://github.com/thanhtranarch/t3lab_harness/pull/227), draft) |
| Version | 0.2.1-beta.4 in the repo, with no tag. Newest published build: `v0.2.1-beta.3` (pre-release, 2026-12-18). No stable release yet (V05). Notes: [CHANGELOG.md](../CHANGELOG.md) |
| How work lands | Short `claude/...` branches off `main`, one scope and one draft PR per wave. The owner reviews and merges |
| Repository | Public, GPL-3.0-or-later |

## Board

The row of each task in [tasks.md](tasks.md) names its gate. A task not named here is ✅ merged, ✖ dropped, or waits for the gate in its row.

| | What | Tasks |
|---|---|---|
| **Now** | Draft PR [#227](https://github.com/thanhtranarch/t3lab_harness/pull/227): connect with one press (T3Lab Lite, sign-in apps shipped with the build, open a task in WhatsApp). Waits for the owner's review | FS13–FS15 |
| | Four new plans, written 2026-12-24: one-click install ([AH](ah-one-click-install.md)), one-press connect ([AI](ai-one-click-connect.md)), roles ([AJ](aj-roles.md)), UI review ([AK](ak-ui-review.md)). Plans only, nothing built | RL01 |
| | UI review wave 1, built on branch `claude/ui-review-wave-1` (no Core change, no new token; seen in the demo UI only). Waits for the owner's review | UI01–UI07 |
| | One-click install wave 1, built on branch `claude/one-click-install-wave-1` (web shell, `/release.json`, install scripts, IT page; tested with a faked browser permission and fake servers, not deployed, no real Windows PC or Mac). Waits for the owner's review | OC01–OC06, OC15 |
| | UI review wave 2, built on branch `claude/ui-review-wave-2` (one small Core change: the phone pairing page asks whether Microsoft pairing is offered; seen in the demo UI only, no real phone or tenant). Waits for the owner's review | UI10–UI14, UI15 (a) |
| | Roles wave 1, built on branch `claude/roles-wave-1` (person in team items, `roles/roles.json`, the publish gate on followers, role ceiling in the Core, chip, People and locks; built on the assumptions for QRL1 and QRL2; tested with a faked Microsoft sign-in, seen in the demo UI only, no real tenant, OneDrive folder or Windows PC). Waits for the owner's review | RL02–RL05, RL10 |
| | Roles wave 2, built on branch `claude/roles-wave-2` (project people in `.t3lab/project.json` and the file protected from agents; the Read / Propose / Apply chip on connector and web chat rows; the Activity view with a Role column, without the export to the team folder, which waits for QRL4; no screen edits project people yet; seen in the demo UI only, no real tenant or Windows PC). Waits for the owner's review | RL07, RL08, RL11 (view) |
| | MCP sign-in with CIMD and meetings without approval, built on branch `claude/mcp-cimd-and-meetings` (the MCP client sends our `client.json` address as client id first, then registers, then a typed id; fixed loopback ports and the `iss` check; join link and organiser on calendar cards; a dropped `.vtt` / `.docx` transcript becomes cards; the catalogue can hold remote OAuth servers, but no real entry ships. Tested against fake servers and fixture files, seen in the demo UI only; the site must be deployed before a Core with this ships). Waits for the owner's review | CN07, CN11; CN08 (entry kind only) |
| | Set-up doctor, bench rows and Rust notes, built on branch `claude/setup-doctor-and-bench` (**Check set-up** in the Shell with one Fix per failed check, opened from the tray, the error screen, Diagnostics and the web app's link `t3lab://check`; `cold-start.mjs --o11` prints the O11 table; study O.11 says no shell helper for the add-in install; QO12 as two PROPOSED rows. Unit tests only: not compiled for Windows, not tried on a Windows PC, the bench not run with a real Core). Waits for the owner's review | O20–O23 |
| | One Connect for Microsoft 365 and the "Ask IT" card, built on branch `claude/microsoft-one-connect` (one **Connect**: the sign-in, then one request for every read source in the same browser tab; each source says what it waits for; a refusal for want of admin consent gives **Copy link for IT**, a ready message in English and Vietnamese, and **Check again**; section 5a of the IT guide; also the WhatsApp and Zalo rows in Connections. Tested against a fake sign-in server, seen in the demo UI and a render of the card only: no real tenant, no T3Lab app id yet, no Windows PC). Waits for the owner's review | CN02, CN03, CN05; CN10 (rows only) |
| | Feature switches wave 1 ([AL](al-tasks-assistant-switches.md)), built on branch `claude/feature-switches-core` (the registry, the Core gate with `features.json` and the audit row, the assistant really off, Settings → Features, hiding in the rail, Go to, slash commands, Settings, Connections, Builder and the phone, demo data for the whole assistant, the guide page. Tested with an in-memory Core and fakes, seen in the demo UI only: no real Windows PC, phone, policy file or tenant). Waits for the owner's review | FT01–FT05, FT13, TK11 |
| | Feature switches wave 2 ([AL](al-tasks-assistant-switches.md)), built on branch `claude/feature-switches-all`: off stops the background work of every function, one switch per source and per part of the assistant, Labs moved into the Core, the IT policy's `features` field. Built in part: the per-project off list (the assistant and schedules only) and roles (built on the assumption of QFT1; the Owner's list does not hold five functions). Tested with an in-memory Core and fakes, seen in the demo UI only. Waits for the owner's review | FT06–FT10; part of FT11, FT12 |
| | Task cards wave 3 ([AL](al-tasks-assistant-switches.md)), built on branch `claude/today-task-cards`: edit a card (title, due date, steps), fix zone and discipline, pin and move, my note, closed at the source closes the card (switch `assistant.closeAtSource`), Done with its issue and "Open task" on the issue board, all projects, search and quick filters, first-run steps. Tested with an in-memory Core and a fake Graph, seen in the demo UI only: no real Windows PC, phone or tenant. Waits for the owner's review | TK12–TK16, TK18–TK20 |
| | Chat and ask wave 4 ([AL](al-tasks-assistant-switches.md)), built on branch `claude/assistant-chat-and-ask`: task from chat (tool `tasks.add` that always asks, "Make a task", `/task`, chips; switch `assistant.chatTasks`), the ask box in Today, reply draft with Make issue and Make task (switch `assistant.replyDraft`), "Why here" in the user's language, the user guide. Tested with an in-memory Core and fakes, seen in the demo UI only: no real Windows PC, phone or tenant; the approval card of `tasks.add` was not seen in a browser. Waits for the owner's review | TK17; BA46–BA49 |
| **Next** (Claude can build, no owner needed) | The rest of FT11 (per-project off for agent teams, Teams posts, knowledge packs, artifacts) | FT11 |
| | The Harness reads the list of AI apps from `t3lab_mcp`; one MCP server; shared C# source | MR06, then MR07, MR08 |
| **Later** (gated) | One-click install waves 2 and 3: light Core, Store, winget, split download, connect in the same tab | OC07–OC14 |
| | Connect: the first real catalogue card and Revizto regions (after RZ02), Autodesk ports; FS16 after Meta's own manual; three cards wait for QCN1–QCN3 | CN08, CN09; CN10 (FS16 check); CN12–CN14 |
| | Roles: the Activity export to the team folder (QRL4); the rest is optional or needs a real tenant | RL11 (export); RL06, RL09, RL12–RL14 |
| | Tasks: shared tasks through the team folder (QTK1); write back to To Do and Planner (QTK2, CN01, CN04); the switches checked on a real PC and tenant | TK21, TK22, FT14 |
| | UI: one-click Microsoft sign-in screen, Teams channel picker, middle dots (QUI1) | UI08, UI09, UI15 (b) |
| | Older gated work: Rust / WASM after the Windows bench; local model tuning; Harness² phase 2; desktop control after DC05; Teams app, Revizto, Zalo; Revit family in chat; Microsoft Store (on hold since 2026-12-08, see QOC1) | O12–O14, O17, O19; LM12, LM13, LM18; HX06, HX08–HX10; DC06–DC08; TM08, TM10, RZ03, RZ04, BA19, BA23; FM01–FM09; D10–D14 |
| **Waiting for the owner** | The list below | |

Nothing in the four new plans was tried on a real PC, Mac or company tenant. Each plan marks such points `[UNVERIFIED]` or `[ASSUMPTION]`.

## What only the owner can do (most useful first)

The order is a proposal, not an owner decision.

| # | Action | Unlocks | Tasks |
|---|---|---|---|
| 1 | **Release chain.** Put the updater key in the repository's Actions secrets. Push tag `v0.2.1-beta.4`. Then push the first stable tag. Set the Cloudflare preview build command to `pnpm build:web` | In-app update for everyone; `releases/latest` stops answering 404; the install command works without a version; a Mac `.dmg` can exist | V05, WS07 |
| 2 | **Register the one T3Lab Entra app** (multi-tenant public client, with a work account) and one APS app (both free). Answer QCN4 and QCN2 first. Set the repository variables `T3_MS_CLIENT_ID` and `T3_APS_CLIENT_ID` (names from PR #227) | Sign in to Microsoft 365 and Autodesk with one click, no id to paste | CN01 → FS14, CN04, CN06, CN09, UI08 |
| 3 | Review and merge draft PR #227. It was not tried on Windows, in Revit, or with a real Entra or APS app | Connect with one press | FS13–FS15 |
| 4 | **A clean Windows 11 PC for one day** (Smart App Control on, then off). One session covers the clean install test, the light-Core spike, the real click count and the Store spike. On any Windows PC: desktop control, the set-up doctor, the Excel bench with the QO4 file sizes | Proof that a new user gets through without admin rights; go or no-go for the light Core | QOC5 → D04, OC07, OC10, D11; DC05, O20, O11 |
| 5 | **Store decision** (QOC1): take D11–D14 off hold or not. If yes: open the free Company account (work email on the company domain, business papers or a D-U-N-S number; check that Vietnam is in the market list) (QOC2) | The only free route Microsoft documents as free of SmartScreen warnings | OC08, D11–D14 |
| 6 | Test on a real company tenant with a Global Administrator: sign in, press the admin consent link, try each source. Ask IT about Teams channel messages, outgoing webhooks and `Sites.Selected` | Microsoft 365 and Teams on real data; group ids for roles | CN04, RL06; QBA1, QP1, QP2, QP5 → TM07, TM08, TM10 |
| 7 | Answer the short questions in [decisions.md](decisions.md): QOC4 and QOC3 (pairing, one consent), QRL1 and QRL2 (role names, Member applies alone), QUI1 (middle dots), QO12 (no Rattle, Bun not now), QCN5, QCN1, QCN3, QRL3, QRL4, QOC6, QFT1–QFT3, QTK1, QTK2 | The cards that wait for an answer, or are built on the assumption in its row | OC13, OC14, RL03, RL05, RL10, UI15, O23, CN06, CN13, CN14, RL09, RL11, OC11, FT12, TK21, TK22 |
| 8 | One Revit session: review before apply, then the family spike on each Revit version | Code preview in Revit, families in chat | BH02, BH08 → BH06, FM01–FM09 |
| 9 | Test the folder lock on one real SharePoint library: write on `roles/` for Owners only, then try a local edit on a Member's PC | The one real lock of the roles plan; it is untested | RL14 |
| 10 | Archive the five old `t3lab_mcp-*` repositories. After the first stable tag: send the winget pull request (QOC7) | One place for the add-ins; winget as a second door | MR04, OC09 |
| 11 | When there is time: a Revizto account and region (RZ02, also for CN08); real laptops for the local model (LM02); a model run for the numbers (HX11, LM27); claude.ai and ChatGPT accounts (W01); OpenAI registration (T50); a Mac test once a `.dmg` exists (OC05, OC10); Meta's own manual for "WhatsApp Agents", if you have it (FS16 rests on a third-party report); a signing key only if RL12 is wanted | The gated rows under Later | |

## Areas

Find the area, then the file. Card ids do not follow the file letter, so both are listed.

| Area | State | Plan files (card ids) |
|---|---|---|
| **Install and update** | ✅ built; ⬜ one-click plan; ⏸ owner 1, 4, 5 | [g-deploy](g-deploy.md) (D), [v-install-update](v-install-update.md) (V), [ws-web-shell](ws-web-shell.md) (WS), [ah-one-click-install](ah-one-click-install.md) (OC) |
| **Connect** (AI accounts, AI apps, Microsoft 365, Teams, Revizto, web chats) | ✅ built; 🟢 #227; ⬜ CN; ⏸ owner 2, 6 | [h-providers](h-providers.md) (P), [f-web-chats](f-web-chats.md) (W), [l-chatgpt-tunnel-cimd](l-chatgpt-tunnel-cimd.md) (W12–W15), [p-teams](p-teams.md) (TM), [x-revizto](x-revizto.md) (RZ), [af-fewer-steps](af-fewer-steps.md) (FS), [ai-one-click-connect](ai-one-click-connect.md) (CN) |
| **Hosts and MCP** (Revit, AutoCAD, SketchUp, Archicad, Tekla) | ✅ built; ⬜ MR06–MR08; ⏸ owner 8, 10 | [ag-one-mcp-repo](ag-one-mcp-repo.md) (MR), [u-host-adapter](u-host-adapter.md) (HA), [k-review-before-apply-hosts](k-review-before-apply-hosts.md) (K, R01, AC01, SU01, AR01, TK01), [y-bim-harness](y-bim-harness.md) (BH), [z-family-in-chat](z-family-in-chat.md) (FM), [i-drawing-sets](i-drawing-sets.md) (S), [c-host-research](c-host-research.md) |
| **Chat, agents and team** | ✅ built; ⬜ roles plan; 🟢 feature switches FT01–FT10, FT13; ⏸ FT11, FT12 (built in part), DC05, HX11, FT14 | [w-chat-ux](w-chat-ux.md) (CX), [n-agent-teams](n-agent-teams.md) (N), [n-agent-teams-plan](n-agent-teams-plan.md) (NP), [e-artifacts](e-artifacts.md) (A), [j-scheduled-checks](j-scheduled-checks.md) (J), [ac-harness2](ac-harness2.md) (HX), [ad-desktop-control](ad-desktop-control.md) (DC), [aj-roles](aj-roles.md) (RL), [al-tasks-assistant-switches](al-tasks-assistant-switches.md) (FT) |
| **Models and speed** | ✅ built; 🟢 O20–O23; ⏸ O11 bench | [q-local-model](q-local-model.md) (LM), [o-rust-perf](o-rust-perf.md) (O) |
| **BIM knowledge** | ✅ built; ⏸ BK06 (Revit side) | [t-bim-knowledge](t-bim-knowledge.md) (BK) |
| **Assistant** (tasks by zone, Today, brief) | ✅ built on a fake Graph; 🟢 TK11–TK20, BA46–BA49; ⏸ owner 2, 6; ⏸ TK21, TK22 (QTK1, QTK2) | [ab-bim-assistant](ab-bim-assistant.md) (BA), [al-tasks-assistant-switches](al-tasks-assistant-switches.md) (TK11–TK22, BA46–BA49) |
| **UI** | ✅ built; 🟢 review cards UI01–UI07 and UI10–UI14, ⏸ UI15 ((a) built, (b) waits for QUI1), ⬜ UI08, UI09 | [s-design-language](s-design-language.md) (DL), [ae-less-text](ae-less-text.md) (UX), [m-app-features](m-app-features.md) (F, U), [d-welcome-project-menu](d-welcome-project-menu.md) (T43–T47), [ak-ui-review](ak-ui-review.md) (UI) |
| **Web** (site, demo, docs on Cloudflare) | ✅ live at harness.t3lab.space (HTTP 200 on 2026-12-24) | [r-cloudflare-web](r-cloudflare-web.md) (CF) |
| **History** | closed | [a-product-status](a-product-status.md) (up to 2026-11-30), [b-bim-focus](b-bim-focus.md) (plan, Q1–Q8), [b-task-cards](b-task-cards.md) (T01–T40), [History](#history-to-2026-12-11) below, [done.md](done.md) |

## Rules (keep each update small)

- **A task changes state:** edit its one row in [tasks.md](tasks.md); add one row to
  [done.md](done.md) when it is pushed or merged. Edit a line of the Board, the owner list or the
  Areas table above only if the task moves between them.
- **The owner answers a question:** move its row to "Answered" in [decisions.md](decisions.md).
- **New plan, design or research:** a new letter file here (`j-<topic>.md`), one row in the
  Files table and one cell in the Areas table. Never a plan file under `docs/`.
- **Find, don't read everything:** search for an id (`grep -n "T07" roadmap/*.md`) and read only
  that card.
- **Which file is "Appendix X.n":** the file whose name before the first `-` is that letter or
  letter pair, in small letters (Appendix G.6 → `g-deploy.md`, Appendix AH.10 → `ah-one-click-install.md`,
  Appendix WS → `ws-web-shell.md`). A two-letter appendix (AB–AL, WS) never means a one-letter file.
  Two letters have two files:
  - **B:** B.7.3 and the cards T01–T40 are in [b-task-cards.md](b-task-cards.md); every other B section is in [b-bim-focus.md](b-bim-focus.md).
  - **N:** "NP" and the build tasks N01a–N04e are in [n-agent-teams-plan.md](n-agent-teams-plan.md); every other N section is in [n-agent-teams.md](n-agent-teams.md).
- These stay where they are, because they describe the product, not the plan:
  [docs/architecture.md](../docs/architecture.md), [docs/plugins-and-addins.md](../docs/plugins-and-addins.md),
  [docs/it-deployment.md](../docs/it-deployment.md), [docs/release.md](../docs/release.md),
  [README.md](../README.md), [DESIGN.md](../DESIGN.md). The dated reviews (`docs/review-*.md`)
  are background.

| Mark | Meaning |
|---|---|
| ✅ | Done and merged into `main` |
| 🟢 | Done, in a PR (waits for the owner's review) |
| 🔵 | Built and tested on a local branch, not pushed yet |
| 🟡 | Being built or written now |
| ⏸ | Blocked: waits for what the row names |
| ⬜ | Not started |
| ❄ | Frozen: kept in the code, no new work |
| ✖ | Dropped (the row names the decision) |

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** T3Lab Harness là **một cổng (gateway)** cho 4 nhóm **CnS, ARC, MEP, Prefab**: dùng
  chung skills, phê duyệt (approval) và nhật ký (audit log); nối tới Revit, AutoCAD, Tekla,
  SketchUp, Archicad, PDF + Excel, Teams + tasks.
- **Tình trạng (2026-12-24):** repo đã công khai, giấy phép GPL-3.0. Gần như mọi task Claude tự làm được
  đã merge vào `main`. Bản trong repo là 0.2.1-beta.4 (chưa gắn tag); bản đã phát hành mới nhất là
  `v0.2.1-beta.3` (pre-release). Chưa có bản stable.
- **Đang mở:** một PR nháp, [#227](https://github.com/thanhtranarch/t3lab_harness/pull/227): kết nối bằng một lần bấm (FS13–FS15), chờ owner xem.
- **Mới hôm nay (mới là kế hoạch, chưa build):**
  - **Cài bằng một lần bấm** ([AH](ah-one-click-install.md), OC01–OC15): bớt số lần bấm khi cài và kết nối; chỉ chữ ký hoặc Microsoft Store mới bỏ được cảnh báo.
  - **Kết nối bằng một lần bấm** ([AI](ai-one-click-connect.md), CN01–CN14): Outlook, Teams, họp, WhatsApp; một app Entra của T3Lab, IT mỗi công ty duyệt một lần, người dùng bấm một nút, không cần key. Đã build trên nhánh `claude/microsoft-one-connect`, chưa merge: một nút **Kết nối**, thẻ **Nhờ IT** và trang cho IT (CN02, CN03, CN05), cùng hàng WhatsApp, Zalo trong Kết nối (CN10); chỉ thử với máy chủ đăng nhập giả, chưa có tenant thật.
  - **Vai trò trong nhóm** ([AJ](aj-roles.md), RL01–RL14): Chủ, Trưởng nhóm, Thành viên, Xem, Agent. Trên PC của người dùng, vai trò là quản trị và nhật ký, không phải bảo mật.
  - **Rà soát giao diện** ([AK](ak-ui-review.md), UI01–UI15): đợt 1 (UI01–UI07) đã build trên nhánh `claude/ui-review-wave-1`, đợt 2 (UI10–UI14 và UI15 phần a) trên nhánh `claude/ui-review-wave-2`, cả hai chưa merge; UI08, UI09 và UI15 phần b mới là kế hoạch.
- **Kế hoạch 2026-12-25** ([AL](al-tasks-assistant-switches.md); đợt 1 đã build trên nhánh `claude/feature-switches-core`: trang Cài đặt → Tính năng, Core từ chối chức năng đã tắt, tắt trợ lý là tắt thật, ẩn khỏi menu, demo đủ dữ liệu trợ lý (FT01–FT05, FT13, TK11); đợt 2 đã build trên nhánh `claude/feature-switches-all`, chờ duyệt: tắt là dừng cả phần chạy nền, công tắc cho từng nguồn và từng phần của trợ lý, Labs chuyển vào Core, chính sách IT tắt được mọi chức năng (FT06–FT10), tắt theo dự án và theo vai trò mới xong một phần (FT11, FT12); đợt 3 đã build trên nhánh `claude/today-task-cards`: thẻ task sửa được, ghim, ghi chú, đóng theo nguồn, lọc và tìm (TK12–TK16, TK18–TK20); đợt 4 đã build trên nhánh `claude/assistant-chat-and-ask`, chờ duyệt: tạo việc từ chat, ô hỏi trong Hôm nay, nháp trả lời, "Vì sao" bằng tiếng Việt (TK17, BA46–BA49)): **bật / tắt từng chức năng** ở một trang Cài đặt → Chức năng (chính sách IT thắng vai trò, vai trò thắng công tắc của người dùng; TẮT = ẩn, Core từ chối, dừng chạy nền, không xoá dữ liệu); **thẻ task** sửa được, đóng một lần, lọc và tìm, tạo task từ chat; **trợ lý**: ô hỏi trong Hôm nay, nháp trả lời, "Vì sao" bằng tiếng Việt (FT01–FT14, TK11–TK22, BA46–BA49).
- **Add-in:** 5 MCP nằm trong một repo `t3lab_mcp`, cài được không cần Harness.
- **Chờ owner (xếp theo giá trị):** (1) chuỗi phát hành: khóa updater vào Actions secrets, tag
  `v0.2.1-beta.4`, rồi tag stable đầu tiên (V05, WS07); (2) đăng ký một app Entra của T3Lab và một app
  APS (CN01); (3) xem PR #227; (4) một PC Windows 11 sạch trong một ngày (D04, OC07, OC10, D11);
  (5) quyết định về Microsoft Store (QOC1); (6) thử trên tenant công ty thật (CN04).
- **Chưa kiểm chứng:** các kế hoạch mới chưa được thử trên PC, Mac hay tenant thật.
- **Không ký code, không chi tiền** (QX1). AI key và dữ liệu cá nhân chỉ nằm trên PC, trong Core.
  Web host: Cloudflare Workers free plan (Appendix R).

## Goal

```text
        CnS        ARC        MEP        Prefab          (the four teams)
          \          \        /          /
     ┌──────────────────────────────────────────────┐
     │  T3Lab Harness — one gateway                 │
     │  shared skills · approval · audit log        │
     └──────────────────────────────────────────────┘
          /       /       |        \          \
   Revit  AutoCAD  Tekla  SketchUp  Archicad   PDF + Excel   Teams + tasks
```

One Harness runs on each PC, next to Revit. The teams share skills, checks and discipline profiles
through the Team sync folder (Q2, answered: one Harness per PC). Every program joins through the same host
contract (B.4.4).

## Files

The full list, in the order the files were added. The Areas table above is the faster way in.

| File | What is in it |
|---|---|
| [README.md](README.md) | This page: board, what only the owner can do, areas, rules, marks, this file list, history |
| [tasks.md](tasks.md) | Every task, one row each, in tables by area: status, branch / PR, where its card is |
| [decisions.md](decisions.md) | Questions for the owner: open (most urgent first) and answered |
| [done.md](done.md) | Done log, newest first |
| [a-product-status.md](a-product-status.md) | Appendix A — product status up to 2026-11-30, the first 18 steps, MVP / v1 / v2 scope |
| [b-bim-focus.md](b-bim-focus.md) | Appendix B — BIM focus plan, task rules (B.7.1), owner questions Q1–Q8 (B.9) |
| [b-task-cards.md](b-task-cards.md) | Appendix B.7.3 — task cards T01–T40 |
| [c-host-research.md](c-host-research.md) | Appendix C — SketchUp and Archicad (C.1), Tekla (C.2) |
| [d-welcome-project-menu.md](d-welcome-project-menu.md) | Appendix D — welcome screen and project menu (T43–T47) |
| [e-artifacts.md](e-artifacts.md) | Appendix E — artifacts as in Claude, cards A01–A20 (E.8.2) |
| [f-web-chats.md](f-web-chats.md) | Appendix F — claude.ai and ChatGPT use the Harness as a connector, cards W01–W12 (F.10.2) |
| [g-deploy.md](g-deploy.md) | Appendix G — install without admin and without download warnings, cards D01–D10 (G.6) |
| [h-providers.md](h-providers.md) | Appendix H — provider management as list and detail, cards P01–P06 (H.6) |
| [l-chatgpt-tunnel-cimd.md](l-chatgpt-tunnel-cimd.md) | Appendix L — research note W12: ChatGPT Secure MCP Tunnel, OpenAI egress ranges, CIMD; proposes W13–W15 |
| [i-drawing-sets.md](i-drawing-sets.md) | Appendix I — drawing-set skills (overall, unit, toilet, staircase …), cards S01–S05 (I.5) |
| [j-scheduled-checks.md](j-scheduled-checks.md) | Appendix J — scheduled model checks that leave questions in one list (T34), cards J01–J08 (J.6) |
| [m-app-features.md](m-app-features.md) | Appendix M — app features and UI after all waves: Inbox, BCF import, project file, prompt links, fixes, UI review (F01–F04, U01–U04) |
| [n-agent-teams.md](n-agent-teams.md) | Appendix N — agent teams: team map with a lead, lead runs the team, planner session (N01–N03); grid view N04 dropped (QN15) |
| [n-agent-teams-plan.md](n-agent-teams-plan.md) | Appendix N plan (NP) — build-ready design for N01–N04: routes (RPC, events, Hub tools, UI), flows and state machines, data model, safety rules, build tasks N01a–N04e with model tiers, open questions |
| [k-review-before-apply-hosts.md](k-review-before-apply-hosts.md) | Appendix K — review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla (T36): one contract with Revit, cards K01–K06 and host-repository items (K.6) |
| [v-install-update.md](v-install-update.md) | Appendix V — install from the command line and update with one button: GitHub Releases as host, release workflow, automatic update with Restart to update, install scripts (V01–V05) |
| [o-rust-perf.md](o-rust-perf.md) | Appendix O — Rust for speed: measured hot spots, verdict per area (TypeScript fix first; a WASM module only after a Windows test), integration options, build tasks O01–O15, open questions QO1–QO8; O.9 (2026-12-12): Go and Rust in the right places with a local model, O16–O19, QO9–QO11; O.10 (2026-12-24): Rust, Rattle and Bun, cards O20–O23, question QO12 |
| [r-cloudflare-web.md](r-cloudflare-web.md) | Appendix R — web preview and product site on Cloudflare (Workers + Static Assets); Vercel removed; facts checked in Cloudflare docs, cards CF01–CF06, owner questions QCF1–QCF3 |
| [x-revizto.md](x-revizto.md) | Appendix X — Revizto MCP server: OAuth sign-in for URL MCP servers, Revizto preset, `revizto-clash-plan` skill, issues with a Revizto source; cards RZ01–RZ04, questions QRZ1–QRZ2 |
| [y-bim-harness.md](y-bim-harness.md) | Appendix Y — BIM Harness: recipe replay without a model, preview for `send_code_to_revit`, Revit families made in chat from a maker's spec; cards BH01–BH10, questions QBH1–QBH7 |
| [p-teams.md](p-teams.md) | Appendix P — Microsoft Teams: what exists (T22–T24), checked facts, phases A–E (auto-post, ask from Teams via outgoing webhook, Teams app or Copilot Studio, SharePoint files, tab); cards TM01–TM10, questions QP1–QP5 |
| [z-family-in-chat.md](z-family-in-chat.md) | Appendix Z — create a Revit family in chat: family spec `t3lab.familyspec/1`, `family` artifact form, `$revit-family` skill, builder (spike script, then `build_family_from_spec`), check after apply; cards FM01–FM09, spike results per Revit version |
| [u-host-adapter.md](u-host-adapter.md) | Appendix U — one HostAdapter for every T3Lab host: `t3lab-host.json` descriptor in each MCP repository, `WireTransport` (Revit, AutoCAD, SketchUp, Tekla) and `McpTransport` (Archicad); cards HA01–HA05 |
| [s-design-language.md](s-design-language.md) | Appendix S — design language: light motion tokens, run shimmer, tool and approval cards, first run in the sidebar, connector catalogue in the main pane (DL01–DL05) |
| [q-local-model.md](q-local-model.md) | Appendix Q — free local model on a 32 GB laptop: built-in runtime (no extra app), model packs downloaded in stages at first run, models per hardware tier (iGPU included), hybrid routing, improve without training, then QLoRA; model slots (one small model per function) and a Vision pack for OCR; self-improving loop like Hermes Agent (Q.7.1); cards LM01–LM28, questions QLM1–QLM12 |
| [t-bim-knowledge.md](t-bim-knowledge.md) | Appendix T — construction and BIM knowledge: five layers (RAG text, rules, skills, glossaries, evals), rule format and engine, model health checks with a score, ISO 19650 as features (naming, status codes, CDE), IDS, Model Checker import, knowledge packs (Core BIM, ISO 19650, Vietnam, company); licence of every source; cards BK01–BK20, questions QBK1–QBK9 |
| [w-chat-ux.md](w-chat-ux.md) | Appendix W — leaner chat and several agents at once: audit of today's chat panel, slimmer composer, one status line, faster long chats, agent bar with modes (Ask each, Compare, Lead decides, Pipeline) in one thread with lanes (no grid, QN15), one approval queue, one writer per turn; cards CX01–CX18, questions QCX1–QCX8 |
| [ws-web-shell.md](ws-web-shell.md) | Appendix WS — web shell at `/app` (installable PWA) with a local Core: pairing link, web token for one origin, keys through the Core to the OS keychain, Reload and Update now notices, Shell as a background Core host; cards WS01–WS07, decision QV7 |
| [ab-bim-assistant.md](ab-bim-assistant.md) | Appendix AB — BIM project assistant and task manager inside the Harness tabs, with the company Microsoft 365 account (owner 2026-12-17, AB.2.11; the separate PWA, own domain and cloud part are dropped): task cards and updates by zone (building, level, area × discipline) from the project folder, Outlook, Teams, Zalo (official routes only), Revizto, ACC and PM apps; ranking with a reason, daily brief and zone digest; own domain from the same repo (AB.2.3); cards BA01–BA45, questions QBA1–QBA14 |
| [ac-harness2.md](ac-harness2.md) | Appendix AC — Harness² (Google Research, 2026): frozen model, editable harness, Propose–Probe–Compose per task and a lesson library; verdict (port the method into Improve, not the Python code), safety rules for probes, cards HX01–HX11, questions QHX1–QHX5 |
| [ad-desktop-control.md](ad-desktop-control.md) | Appendix AD — desktop control on Windows, from Freefall (MIT): an agent sees the screen and uses the mouse and keyboard; dry run, Esc twice, one approval per session, IT policy; cards DC01–DC08 |
| [ae-less-text.md](ae-less-text.md) | Appendix AE — less text, buttons first, set up with one click: review of the UI text, rules, cards UX01–UX07 |
| [af-fewer-steps.md](af-fewer-steps.md) | Appendix AF — fewer steps in daily work: review by clicks and typing, rules, cards FS01–FS12 in three waves |
| [ag-one-mcp-repo.md](ag-one-mcp-repo.md) | Appendix AG — one repository, one installer and one server for the five T3Lab MCPs, usable without the Harness, and the set-up of each AI app: measurements, a trial, cards MR01–MR08, questions QMR1–QMR3 |
| [ah-one-click-install.md](ah-one-click-install.md) | Appendix AH — install and connect with one click: today's click count and each route, what is hosted where (today and proposed split), why only a signature or the Store removes the warning, the browser's loopback permission, ranked routes, cards OC01–OC15 in three waves, questions QOC1–QOC7 |
| [ai-one-click-connect.md](ai-one-click-connect.md) | Appendix AI — connect Outlook, Teams, meetings and WhatsApp with one press: how Claude's Microsoft 365 connector does it (vendor-owned app, one admin approval per tenant), what "one click" can honestly mean for us (one T3Lab multi-tenant public client, one admin consent link per company, one button per user, no key), facts checked with sources, a table per service, routes we do not take; builds on FS13–FS16 (PR #227); cards CN01–CN14, questions QCN1–QCN5 |
| [aj-roles.md](aj-roles.md) | Appendix AJ — roles and sharing rights in a team: the honest limit (on a PC the user owns, roles are governance and audit, not security; the real free locks are folder permission, machine `policy.json` and Microsoft sign-in), five roles (Owner, Lead, Member, Viewer, Agent), permission matrix, Read / Propose / Apply per connector, `roles/roles.json` in the Team folder, ties to the connector scope tiers of Appendix AI and to the pencil-agent decision of 2026-12-23; facts checked 2026-12-24; cards RL01–RL14, questions QRL1–QRL4 |
| [ak-ui-review.md](ak-ui-review.md) | Appendix AK — UI review of 2026-12-24: how to run the demo UI, what is good already, 15 cards UI01–UI15 (wave 1 = UI01–UI07), question QUI1 |
| [al-tasks-assistant-switches.md](al-tasks-assistant-switches.md) | Appendix AL — feature switches, task cards and the assistant (2026-12-25): one registry and one Core gate for every function, precedence IT policy > role > user, what OFF means (hidden, refused, background stopped, nothing deleted), storage in the Core; then editable task cards, close at the source, filters, task from chat, ask box, reply draft; cards FT01–FT14, TK11–TK22, BA46–BA49 in four waves, questions QFT1–QFT3, QTK1, QTK2 |

The user guide is [../docs/user/](../docs/user/README.md) (how to use the app, one page per feature). It is not a plan.

## History (to 2026-12-11)

The three tables below are the old top of this page, kept unchanged from 2026-12-11. They are **not** the
current state: use the Board above. They name the merge PRs #63 and
[#114](https://github.com/thanhtranarch/t3lab_harness/pull/114). Later work (waves after 12, PRs after #164) is in [done.md](done.md) and
[CHANGELOG.md](../CHANGELOG.md). In [tasks.md](tasks.md) every row of the phases Now, 1, 2 and 3 is ✅ or ✖,
or waits for the owner or a gate.

### Status at a glance

| Area | Status | Tasks | Next |
|---|---|---|---|
| Base product: install, providers, chat, agents, knowledge, drawings, change sets, phone, IT policy, team sync | ✅ release 0.2.0 (Appendix A) | — | Owner tests on a real Windows PC with Revit |
| Subagents, welcome screen, project menu | ✅ #45 | T41, T43–T47, T54–T56 | Owner test on Windows |
| User guide (`docs/user/`) | ✅ 15 pages (#114) | T57 | A page with each new feature |
| Drawing sets (overall, unit, toilet, staircase …) | ✅ skills; ✅ Revit sections / elevations / callouts (t3lab_mcp-revit#8) | T53, S01–S05 | Revit release, then a Revit test |
| Disciplines, profiles, evals | ✅ | T03, T04, T07–T09, T30, T35, T60 | Owner: a real eval run (T60) |
| Audit log, Excel, approval, issues, Teams + tasks | ✅ (#63) | T01, T02, T05, T10–T29, T31–T33 | Owner test on Windows |
| Review before apply in the hosts | ✅ Harness side (#63); ✅ add-ins merged (Revit #9, CAD #15, SketchUp #3, Archicad #3, Tekla #2) | T12, T36, K01–K06, R01, AC01, SU01, AR01, TK01 | ✅ K06 (#114); owner tests in each host |
| Artifacts (as in Claude) | ✅ A01–A20 (#63, #114) | A01–A20 | Owner: WebView2 probe on Windows, phone probe |
| Web chats as a connector (claude.ai, ChatGPT, Gemini) | ✅ W02–W13, W15 · ✖ W16 | W01–W16, T49, T50 | ⏸ W01 owner accounts; T50 at the open-source release |
| Scheduled checks | ✅ J01–J08 | J01–J08, T34 | Owner test on Windows |
| Install without admin, no download warning | ✅ per-user installer, winget, free channels · ✖ paid signing (QX1) | D01–D14 | ⏸ D04, D11 on a clean Windows PC; D14 Store |
| Provider management: list and detail | ✅ | P01–P06 | — |
| Product site | ✅ check points · ❄ otherwise · Vercel removed, Cloudflare config in repo (CF01–CF04) | T42, T59, CF01–CF06 | ⏸ CF05 owner: connect the repo in Cloudflare |

### Next steps, in order

Owner request (2026-12-07): **build every task in this roadmap, wave by wave, and keep this folder up to date.**
All waves are built. Everything Claude can do is merged (#63) or in the one draft PR #114 (QX2).

| Wave | Tasks | Status |
|---|---|---|
| 1–7 | P, S, T, A01–A12, A15, A19, A20, W02–W09, W12, W13, W15, J01–J06, K01–K05, D05, D08–D10 | ✅ merged in #63 |
| 8–9 | A04, A13, A14, A16–A18, J07, J08, W10, W11, K06 | ✅ merged in #114 |
| Host repos | R01, S02, AC01, SU01, AR01, TK01 | ✅ merged by the owner in the add-in repositories |
| Last | T57, T59 | ✅ merged in #114; Vercel builds back on |
| 10 | F01–F04, U01–U04 (Appendix M), T50 (off); Store install D10–D14 on hold (owner) | ✅ main (#116) |
| 11 | U06–U08 (Appendix M); agent teams N01–N03 + phone team view (Appendix N; Grid dropped, QN15) | ✅ main (#117, #118) |
| 12 | BIM assistant BA03–BA09, BA27; hosts HA03–HA05; knowledge BK01–BK05, BK09, BK13, BK18, BK20; local model LM01, LM04, LM06, LM07, LM10, LM16, LM24–LM26; chat CX01, CX03, CX06, CX19; BH03, BH04, BH07, TM03, TM04, TM09, U05, O16 | ✅ main (#164) |

**Still needs the owner (cannot be done by Claude):** a test of the new previews in each host; real claude.ai /
ChatGPT accounts (W01); a clean Windows PC for D04, D11 and the WebView2 probes (A04, A13); one iPhone and one
Android phone for the A18 probe; `cargo test` on Windows (Linux run: 69/69 pass, 2026-12-08); the Microsoft Store listing (D14); a real eval run
(T60). T50 waits for the open-source release.

### Phases

| Phase | Until | Goal | Done when (details in B.6) | Status |
|---|---|---|---|---|
| Now | 2026-12 | First run and project tools: welcome screen, project menu, artifacts phase 1, provider pages, drawing-set skills; plans for web chats and signed installs | T43–T47 merged (#45); T49, T51, T52, T53 written (done); artifacts phase 1; P01–P06; S01 | 🟡 |
| 1 | 2026-12-21 | "The gateway can show its work": audit log, Excel read and write, discipline profiles and skills, discipline evals, docs in line with the code; web connector read-only | (a) one day's audit log as CSV with every Revit write and its approval; (b) "read `doors.xlsx` …" works in a chat; (c) `pnpm eval:bim --check` passes with 90 items; (d) 2 real rows in `RESULTS.md` | 🟡 wave 1 merged (#47–#51); T06–T11 next |
| 2 | 2027-01-18 | "Four teams, one model, one task list": one agent per discipline, issues as tasks, Excel and Teams out, review guide, Labs switch, Tekla in the catalogue, signed releases | `/discipline-review` gives one issue list with a discipline on each row; 10 issues assigned, exported and posted in under 5 minutes; Revit 1.2.0 pinned and tested | ⬜ |
| 3 | later | "The gateway works while you sleep": scheduled checks that wait for answers, scenario evals, BCF import, project file, review before apply for AutoCAD, SketchUp, Archicad and Tekla | A nightly check leaves questions in one list by morning | ⬜ |
