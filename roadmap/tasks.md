# Tasks

One row per task. **To change a status, edit only that row** (and add a line to [done.md](done.md)
when the work is pushed or merged). Marks: see [README.md](README.md). Card = where the full task
is written. "SUB" = PR #45 (`subagents_run`) is merged. Tiers: haiku = mechanical, sonnet = normal
feature work, opus/fable = design-heavy.

The rows are grouped by area. Every table has the same eight columns. To find a task, search for
its id (`grep -n "T07" roadmap/tasks.md`): each id is on one line only. A new row goes at the end
of the table of its area.

**Phase column.** `Now`, `1`, `2`, `3` are the four phases of the first plan ([b-bim-focus.md](b-bim-focus.md), B.6): Now = first run and project tools; 1 = "the gateway can show its work"; 2 = "four teams, one model, one task list"; 3 = "the gateway works while you sleep". Later plan files also use 1–3 for their own steps (for example HX), and `—` means no phase was given.
`4` and `5` are not defined in any file [ASSUMPTION, read from the rows]: `4` = work added after the first plan (from 2026-12-08), `5` = a later step of such work, most often gated on a `4` row or on the owner.

Areas: [Install and update](#install-and-update), [Connect](#connect), [Hosts and MCP](#hosts-and-mcp), [Chat and agents](#chat-and-agents), [Models and speed](#models-and-speed), [BIM knowledge](#bim-knowledge), [Assistant](#assistant), [UI](#ui), [Web](#web), [Base (2026-12, all done)](#base-2026-12-all-done).

## Install and update

Plans: [g-deploy](g-deploy.md) (D), [v-install-update](v-install-update.md) (V), [ws-web-shell](ws-web-shell.md) (WS), [ah-one-click-install](ah-one-click-install.md) (OC).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T51 | Plan: install without admin rights and without download warnings (study T3 Code) | Now | fable | — | ✅ Appendix G | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [G](g-deploy.md) |
| D01 | Signature audit of every shipped PE file | 1 | sonnet | — | ✖ dropped (QX1) | `claude/deploy-d01-d02-signing`, [#67](https://github.com/thanhtranarch/t3lab_harness/pull/67) | [G.6](g-deploy.md) |
| D02 | General `signCommand` signing mode | 1 | sonnet | — | ✖ dropped (QX1) | `claude/deploy-d01-d02-signing`, [#67](https://github.com/thanhtranarch/t3lab_harness/pull/67) | [G.6](g-deploy.md) |
| D03 | Choose the publisher and buy the OV certificate (owner) | 1 | owner | QD1, QD2, QD3 | ✖ dropped (QX1) | — | [G.6](g-deploy.md) |
| D04 | First unsigned release, tested end to end on a clean PC (owner, release PC) | 2 | sonnet | — | ⏸ owner: a clean Windows PC (the dev-PC test passed 2026-12-18, see [done.md](done.md)) | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [G.6](g-deploy.md) |
| D05 | Download page: unsigned build, what you will see (SmartScreen "More info → Run anyway"), channels | 2 | sonnet | — | ✅ | `claude/deploy-d05-download-page`, [#97](https://github.com/thanhtranarch/t3lab_harness/pull/97) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [G.6](g-deploy.md) |
| D06 | Microsoft Store build (EXE listing) | 2 | sonnet | D04, QD4 | ✖ dropped (QX1: EXE listing needs our signature) | — | [G.6](g-deploy.md) |
| D07 | Store account (only if free) and the MSIX no-warning proof (owner) | 2 | owner | D09 | ✖ merged into D14 | — | [G.6](g-deploy.md) |
| D08 | winget manifest script (the pull request is the owner's) | 2 | sonnet | — | ✅ | `claude/deploy-d08-d09-free-channels`, [#80](https://github.com/thanhtranarch/t3lab_harness/pull/80) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [G.6](g-deploy.md) |
| D09 | Design: Store MSIX package | 3 | opus/fable | — | ✅ | `claude/deploy-d08-d09-free-channels`, [#80](https://github.com/thanhtranarch/t3lab_harness/pull/80) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [G.6](g-deploy.md) |
| D10 | Docs sync: unsigned install and free channels | 2 | haiku | D05, D14 | ⏸ on hold (owner 2026-12-08: Store later) | — | [G.6](g-deploy.md) |
| D11 | Spike: MSIX by hand on Windows 11 (app, Core, add-in install options, loopback, side by side with NSIS); go or no-go in G.8.8 | 2 | owner | D09 | ⏸ on hold (owner 2026-12-08: Store later) | — | [G.8](g-deploy.md) |
| D12 | `scripts/build-msix.ps1`, `AppxManifest.xml` template, Store Tauri config, version rule (QD9) | 2 | sonnet | D11 = go | ⏸ on hold (owner 2026-12-08: Store later); built, never run | `main` (`scripts/build-msix.ps1`) | [G.8](g-deploy.md) |
| D13 | Packaged build: detection, updater off, data folder outside AppData, chosen add-in install path | 2 | sonnet | D11 = go | ⏸ on hold (owner 2026-12-08: Store later) | — | [G.8](g-deploy.md) |
| D14 | Store account (free), listing, first submission, no-warning proof on a clean PC (owner) | 2 | owner | D12, D13 | ⏸ on hold (owner 2026-12-08: Store later) | — | [G.8](g-deploy.md) |
| V01 | Release workflow on GitHub Releases, updater endpoint and beta channel on GitHub | 4 | opus | — | ✅ | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | [V](v-install-update.md) |
| V02 | Automatic update: check at start and daily, background download, Restart to update | 4 | opus | — | ✅ | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | [V](v-install-update.md) |
| V03 | Install scripts `install.ps1` and `install.sh` (one line, no admin) | 4 | sonnet | — | ✅ | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | [V](v-install-update.md) |
| V04 | Docs for V | 4 | haiku | V01–V03 | ✅ | [#122](https://github.com/thanhtranarch/t3lab_harness/pull/122) | [V](v-install-update.md) |
| V05 | Owner: updater key, secrets, first tag | 4 | owner | V01 | ⏸ owner: Actions secrets for the updater key, then the first stable tag. 2026-12-24: no stable release (`releases/latest` → 404); the beta feed serves 0.2.1-beta.3. [UNVERIFIED] the secrets cannot be read from here (last seen empty 2026-12-18) | — | [V](v-install-update.md) |
| V06 | Set up everything: add-ins, file reader and search model in one click on the setup screen | 4 | opus | — | ✅ | [#167](https://github.com/thanhtranarch/t3lab_harness/pull/167) | [V.5](v-install-update.md) |
| V07 | Use on desktop on the site: dialog, newest per-user installer from GitHub, `t3lab://open` (dialog replaced by `/app` in WS06) | 4 | opus | — | ✅ | [#167](https://github.com/thanhtranarch/t3lab_harness/pull/167) | [V.5](v-install-update.md) |
| WS01 | Core: web token for one origin, CORS and PNA, port range, `/health` with `webApi` and `webId` | 4 | opus | — | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS02 | Keys through the Core to the Shell's keychain; Update now from the page | 4 | opus | WS01 | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS03 | Web shell at `/app`: setup steps, find the Core, pairing link, full app when connected | 4 | opus | WS01 | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS04 | Notices: new page build (Reload), new Core release (Update now) | 4 | sonnet | WS03 | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS05 | Shell as Core host: UI mode web or window, tray, start at login, `t3lab://web` | 4 | opus | WS01 | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS06 | Site and Worker: Use on desktop → `/app`, manifest start at `/app`, service worker v2 | 4 | sonnet | WS03 | ✅ | [#169](https://github.com/thanhtranarch/t3lab_harness/pull/169) | [WS.4](ws-web-shell.md) |
| WS07 | Owner: Cloudflare preview build command `pnpm build:web`; release tag with web support | 4 | owner | WS06, V05 | ⏸ owner: push tag `v0.2.1-beta.4` (the `/app` page is live, checked 2026-12-24). [UNVERIFIED] which Cloudflare build command is set: the owner confirms `pnpm build:web` | — | [WS.5](ws-web-shell.md) |
| WS08 | Mac: `/app` picks the .dmg, Shell LaunchAgent and menu bar only, macOS release job, macOS CI | 4 | opus | WS05 | ✅ | [#170](https://github.com/thanhtranarch/t3lab_harness/pull/170) | [WS.6](ws-web-shell.md) |
| WS09 | Connect with a code: the Core shows a 6-digit code on this PC (Shell dialog), the page sends it and gets its pairing; for a web app installed from a browser that is not the default one | 4 | opus | WS03, WS05 | ✅ | [#189](https://github.com/thanhtranarch/t3lab_harness/pull/189) | [WS.4](ws-web-shell.md) |
| WS10 | `/app` on Windows: PowerShell install command to copy, `/install.ps1` on the site, how to keep a held-back file | 4 | — | WS06 | ✅ | [#201](https://github.com/thanhtranarch/t3lab_harness/pull/201) | [WS.4](ws-web-shell.md) |
| OC01 | Loopback permission: ask after the click; "the browser is blocking" screen | 4 | opus/fable | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC02 | Release index `/release.json` on the site; `/app` and `install.ps1` stop calling api.github.com | 4 | sonnet | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC03 | Installer download keeps the user gesture; honest Edge and Windows text | 4 | sonnet | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC04 | **Install as app** button in the web shell | 4 | sonnet | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC05 | Mac: honest "not published yet" state; site serves `/install.sh` | 4 | sonnet | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC06 | IT page: browser loopback policies, `node.exe` publisher rule, managed installer and Constrained Language Mode notes | 4 | sonnet | — | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |
| OC07 | Spike: signed-only light Core (`node.exe` + JS) on a Smart App Control PC; go or no-go for OC11 | 4 | owner | QOC5 | ⏸ owner: clean Windows 11 PC | — | [AH.10](ah-one-click-install.md) |
| OC08 | Store route: take D11–D14 off hold; Store web installer badge on `/app` | 4 | owner + opus/fable | QOC1, QOC2, D11–D14 | ⏸ owner: decision QOC1, Company account | — | [AH.10](ah-one-click-install.md) |
| OC09 | winget as a visible second door on `/app` | 4 | owner + sonnet | D08, QOC7, V05 | ⏸ owner: pull request to winget-pkgs | — | [AH.10](ah-one-click-install.md) |
| OC10 | Clean-PC click count with screenshots (extends D04) | 4 | owner | QOC5 | ⏸ owner: clean Windows 11 PC, a Mac later | — | [AH.10](ah-one-click-install.md) |
| OC11 | Light Core install: `install.ps1 -Light`, no unsigned exe | 4 | opus/fable | OC07 = go, QOC6 | ⏸ waits for OC07 | — | [AH.10](ah-one-click-install.md) |
| OC12 | Split download: `install-manifest.json`, SHA-256 per part, Node from nodejs.org, Core from GitHub, resume | 4 | opus/fable | OC02, OC11 | ⏸ waits for OC11 | — | [AH.10](ah-one-click-install.md) |
| OC13 | Connect in the same tab with a `t3lab://` link or a one-time code; no second tab, no 6 digits | 4 | opus/fable | OC01, QOC4 | ⏸ owner: QOC4 | — | [AH.10](ah-one-click-install.md) |
| OC14 | One consent at first connect runs **Set up everything**; clear "restart Revit" line | 4 | sonnet | QOC3 | ⏸ owner: QOC3 | — | [AH.10](ah-one-click-install.md) |
| OC15 | Web app links: `web+t3lab` protocol handler (low priority) | 4 | sonnet | OC04 | 🟢 | claude/one-click-install-wave-1, [#233](https://github.com/thanhtranarch/t3lab_harness/pull/233) | [AH.10](ah-one-click-install.md) |

## Connect

AI accounts, web chats, Teams, Revizto, Microsoft 365 and other sign-ins. Plans: [h-providers](h-providers.md) (P), [f-web-chats](f-web-chats.md) and [l-chatgpt-tunnel-cimd](l-chatgpt-tunnel-cimd.md) (W), [p-teams](p-teams.md) (TM), [x-revizto](x-revizto.md) (RZ), [af-fewer-steps](af-fewer-steps.md) (FS), [ai-one-click-connect](ai-one-click-connect.md) (CN).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T22 | Teams card builder (pure) | 2 | sonnet | T16 | ✅ | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T23 | Teams webhook sender and settings | 2 | sonnet | T22 | ✅ | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T24 | Teams in the UI | 2 | sonnet | T23 | ✅ | `claude/bim-t22-t24-teams`, [#102](https://github.com/thanhtranarch/t3lab_harness/pull/102) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T49 | Design: Harness as a connector for web chats (claude.ai, ChatGPT, Gemini) | Now | fable | — | ✅ Appendix F | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [F](f-web-chats.md) |
| T50 | "Sign in with ChatGPT" in Connections (OpenAI's official route) | 2 | sonnet | open-source release, OpenAI registration | ✅ main (#116), switched off (QX4) | `claude/t50-sign-in-chatgpt` | [F](f-web-chats.md) |
| T52 | Design: provider management as list and detail (Providers and Agents) | Now | fable | — | ✅ Appendix H | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [H](h-providers.md) |
| P01 | Providers: `ListDetail` component and status helper | Now | sonnet | — | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P02 | Providers: Core rename an account, runtime settings of an agent | Now | sonnet | — | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P03 | Providers section: list and detail | Now | sonnet | P01 | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P04 | Agents section: list and detail | Now | sonnet | P01 | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P05 | Providers: display name, Runtime group, use numbers | Now | sonnet | P02, P03, P04 | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P06 | Providers: docs sync | Now | haiku | P03, P04, P05 | ✅ | `claude/providers-list-detail`, [#55](https://github.com/thanhtranarch/t3lab_harness/pull/55) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [H.6](h-providers.md) |
| P07 | Usage panel: tokens and calls per account and agent, last 5 hours and 7 days (used only, no plan limits: QP5; owner 2026-12-18) | Now | sonnet | P05 | ✅ | [#187](https://github.com/thanhtranarch/t3lab_harness/pull/187) | [H.6](h-providers.md) |
| P08 | Providers and apps: one line per account or app with live status; double-click opens its settings (owner 2026-12-18) | Now | sonnet | P03 | ✅ | [#188](https://github.com/thanhtranarch/t3lab_harness/pull/188) | [H.6](h-providers.md) |
| W01 | Web connector: proof with real accounts and a tunnel (note) | Now | sonnet + owner | owner accounts (QW3, QW4 answered) | ⏸ owner accounts | — | [F.10.2](f-web-chats.md) |
| W02 | Web connector: protocol (settings, grants, tool filter, verdict, limits) | 1 | sonnet | — | ✅ | `claude/web-w02-w04-protocol`, [#66](https://github.com/thanhtranarch/t3lab_harness/pull/66) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W03 | Web connector: OAuth server and grant store | 1 | opus/fable | W02 | ✅ | `claude/web-w03-oauth`, [#86](https://github.com/thanhtranarch/t3lab_harness/pull/86) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W04 | Web connector: IT policy field `webConnector` | 1 | haiku | — | ✅ | `claude/web-w02-w04-protocol`, [#66](https://github.com/thanhtranarch/t3lab_harness/pull/66) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W05 | Web connector: public address helpers (Funnel, self-test) | 1 | sonnet | — | ✅ | `claude/web-w05-public-address`, [#70](https://github.com/thanhtranarch/t3lab_harness/pull/70) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W06 | Web connector: listener and MCP endpoint (read tools) | 1 | sonnet | W02, W03, W04 | ✅ | `claude/web-w06-listener`, [#103](https://github.com/thanhtranarch/t3lab_harness/pull/103) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W07 | Web connector: service, RPC and wiring | 1 | sonnet | W05, W06 | ✅ | `claude/web-w07-service`, [#108](https://github.com/thanhtranarch/t3lab_harness/pull/108) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W08 | Web connector: "Web chats" panel and strings | 1 | sonnet | W07 | ✅ | `claude/web-w08-panel`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W09 | Web connector: security tests (another agent) | 1 | opus/fable | W06, W07 | ✅ | `claude/web-w09-security`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); fixed 3 bugs | [F.10.2](f-web-chats.md) |
| W10 | Web connector: writes (Ask, approval, change set, `harness_status`) | 2 | sonnet | W07, W09 (Revit writes: T12) | ✅ | `claude/web-w10-writes`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [F.10.2](f-web-chats.md) |
| W11 | Web connector: docs sync for phase 1 | 1 | haiku | W01–W09 | ✅ | `claude/web-w11-docs`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114); real-account steps wait for W01 | [F.10.2](f-web-chats.md) |
| W12 | Research note: ChatGPT Secure MCP Tunnel, IP ranges, CIMD | 3 | sonnet | W01 | ✅ | `claude/web-w12-research`, [#95](https://github.com/thanhtranarch/t3lab_harness/pull/95) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [F.10.2](f-web-chats.md) |
| W13 | Web connector: Gemini custom apps (pre-registered client id and secret made at the PC, setup steps, user guide page) | 1 | sonnet | W03, W06, W08 | ✅ | `claude/web-w13-gemini`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); needs a real US Google account to test | [QW9](decisions.md), [F.2.3](f-web-chats.md) |
| W14 | Web connector: CIMD client ids and RFC 9207 `iss` (W03 and W06 changes) | 1 | opus/fable | W03, W06 | ✅ | `claude/web-w14-cimd`, [#111](https://github.com/thanhtranarch/t3lab_harness/pull/111) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [L](l-chatgpt-tunnel-cimd.md) |
| W15 | Web connector: optional OpenAI IP range filter, off by default | 3 | sonnet | W01, W06 | ✅ | `claude/web-w15-ip-filter`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); panel switch still to add | [L](l-chatgpt-tunnel-cimd.md) |
| W16 | Spike: ChatGPT Secure MCP Tunnel | — | — | — | ✖ dropped (QX1: needs a paid workspace) | — | [L](l-chatgpt-tunnel-cimd.md) |
| TM01 | Teams plan: phases A–E, security, owner questions | 4 | opus | — | ✅ | `claude/peaceful-feynman-99ahnr`, [#134](https://github.com/thanhtranarch/t3lab_harness/pull/134) | [P](p-teams.md) |
| TM02 | Teams: check open facts (Azure Bot free tier, Workflows wait-for-response, outgoing webhook in private channels) | 4 | sonnet | TM01 | ✅ P.2.1 | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [P](p-teams.md) |
| TM03 | Teams phase A: scheduled-run auto-post (opt-in, policy `teamsAutoPost`) | 4 | sonnet | TM01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [P](p-teams.md) |
| TM04 | Teams phase A: "approval waiting" card with deep link and `/pair` link | 4 | sonnet | TM01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [P](p-teams.md) |
| TM05 | Teams phase B: `/teams/outgoing` endpoint (HMAC, replay guard, 5 s ack, read-only turn) | 5 | opus | TM02 | ✅ | [#178](https://github.com/thanhtranarch/t3lab_harness/pull/178) | [P](p-teams.md) |
| TM06 | Teams phase B: save outgoing key per project + user guide EN/VI | 5 | sonnet | TM05 | ✅ | [#178](https://github.com/thanhtranarch/t3lab_harness/pull/178) | [P](p-teams.md) |
| TM07 | Owner: try phase B in a real team; report HMAC and tunnel result | 5 | owner | TM06 | ⏸ owner: a real team and tunnel | — | [P](p-teams.md) |
| TM08 | Teams phase C design (after QP1/QP3): manifest, identity map, `Action.Execute` | 5 | opus | TM07 | ⏸ after TM07 and the answers to QP1, QP3 | — | [P](p-teams.md) |
| TM09 | Teams phase D step 1: guide for OneDrive sync folder as a knowledge source | 4 | haiku | TM01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [P](p-teams.md) |
| TM10 | Teams phase D step 2: Graph `Sites.Selected` source (after QP2) | 5 | opus | TM09 | ⏸ after TM09 and the answer to QP2 | — | [P](p-teams.md) |
| RZ01 | Revizto: OAuth sign-in for URL MCP servers, Revizto preset, `revizto-clash-plan` skill, issues with a Revizto source | 4 | opus | — | ✅ | [#125](https://github.com/thanhtranarch/t3lab_harness/pull/125) | [X](x-revizto.md) |
| RZ02 | Owner: try a real Revizto account and region; report tool names and sign-in result | 4 | owner | RZ01 | ⏸ owner: a real Revizto account | — | [X](x-revizto.md) |
| RZ03 | Revizto tool hints and default trusted read tools (after RZ02) | 5 | sonnet | RZ02 | ⏸ after RZ02 (owner's Revizto account) | — | [X](x-revizto.md) |
| RZ04 | Revizto comments written back as one reviewed batch | 5 | opus | RZ02 | ⏸ after RZ02 (owner's Revizto account) | — | [X](x-revizto.md) |
| FS01 | Fewer steps: start a chat at once | 3 | sonnet | — | ✅ | [#202](https://github.com/thanhtranarch/t3lab_harness/pull/202) | [AF](af-fewer-steps.md) |
| FS02 | Fewer steps: Today, Inbox and phone approvals | 3 | sonnet | — | ✅ | [#202](https://github.com/thanhtranarch/t3lab_harness/pull/202) | [AF](af-fewer-steps.md) |
| FS03 | Fewer steps: review a Revit change set | 3 | sonnet | — | ✅ | [#202](https://github.com/thanhtranarch/t3lab_harness/pull/202) | [AF](af-fewer-steps.md) |
| FS04 | Fewer steps: clashes to issues to export | 3 | sonnet | — | ✅ | [#202](https://github.com/thanhtranarch/t3lab_harness/pull/202) | [AF](af-fewer-steps.md) |
| FS05 | Fewer steps: status refresh and links to the account | 3 | sonnet | FS01 | ✅ | [#204](https://github.com/thanhtranarch/t3lab_harness/pull/204) | [AF](af-fewer-steps.md) |
| FS06 | Fewer steps: first key and first agent in the wizard | 3 | sonnet | FS05 | ✅ | [#204](https://github.com/thanhtranarch/t3lab_harness/pull/204) | [AF](af-fewer-steps.md) |
| FS07 | Fewer steps: retry, edit and resend | 3 | sonnet | FS01 | ✅ | [#204](https://github.com/thanhtranarch/t3lab_harness/pull/204) | [AF](af-fewer-steps.md) |
| FS08 | Fewer steps: run a batch or recipe again | 3 | sonnet | FS01 | ✅ | [#204](https://github.com/thanhtranarch/t3lab_harness/pull/204) | [AF](af-fewer-steps.md) |
| FS09 | Fewer steps: Ctrl+K and search in Settings | 3 | sonnet | FS01 | ✅ | [#206](https://github.com/thanhtranarch/t3lab_harness/pull/206) | [AF](af-fewer-steps.md) |
| FS10 | Fewer steps: scheduled checks and Knowledge | 3 | sonnet | — | ✅ | [#206](https://github.com/thanhtranarch/t3lab_harness/pull/206) | [AF](af-fewer-steps.md) |
| FS11 | Fewer steps: scanned tables in bulk | 3 | sonnet | — | ✅ | [#206](https://github.com/thanhtranarch/t3lab_harness/pull/206) | [AF](af-fewer-steps.md) |
| FS12 | Fewer steps: Microsoft and Autodesk app ids from IT policy | 3 | opus/fable | — | ✅ | [#206](https://github.com/thanhtranarch/t3lab_harness/pull/206) | [AF](af-fewer-steps.md) |
| FS13 | Fewer steps: T3Lab Lite connects with one press | 4 | opus/fable | Try on a PC with Revit | 🟢 | `claude/one-press-connect` | [AF](af-fewer-steps.md) |
| FS14 | Fewer steps: sign-in apps shipped with the build | 4 | opus/fable | Owner registers the Entra and APS apps and sets the two repository variables | 🟢 | `claude/one-press-connect` | [AF](af-fewer-steps.md) |
| FS15 | Fewer steps: open a task message in WhatsApp | 4 | opus/fable | — | 🟢 | `claude/one-press-connect` | [AF](af-fewer-steps.md) |
| FS16 | WhatsApp chat with the assistant through WhatsApp's own Agents (Settings → Agents, API key, long poll) | 4 | opus/fable | The developer manual (PDF) from the owner: the request and answer formats are not verified | ⏸ | — | [AB](ab-bim-assistant.md) AB.4.2 |
| CN01 | Owner: register the T3Lab Entra app (multi-tenant public client) and the APS app; set `T3_MS_CLIENT_ID` and `T3_APS_CLIENT_ID` | 4 | owner | QCN4; QCN2 before the scope list is fixed | ⏸ owner: an Entra tenant with a work account and an Autodesk account | — | [AI](ai-one-click-connect.md) |
| CN02 | One Connect for Microsoft 365: basic sign-in first, then one request for all read scopes; true labels per source; fix the consent comment in `microsoft.ts` | 4 | opus/fable | FS14 | 🟢 | `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | [AI](ai-one-click-connect.md) |
| CN03 | "Ask IT" card: detect a consent refusal, Copy link for IT (admin consent link), ready message EN/VI, Check again | 4 | sonnet | CN02 | 🟢 | `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | [AI](ai-one-click-connect.md) |
| CN04 | Owner: test on a real tenant (sign-in, admin link, mail, calendar, chats, tasks, Teams channels) | 4 | owner | CN01, CN03, FS14 | ⏸ owner: a work account and a Global Administrator (QBA1) | — | [AI](ai-one-click-connect.md) |
| CN05 | IT page: approve T3Lab Harness in one step (`docs/it-deployment.md`) | 4 | haiku | CN03 | 🟢 | `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | [AI](ai-one-click-connect.md) |
| CN06 | Owner: publisher verification for the Entra app | 4 | owner | CN01, QCN5 | ⏸ owner: a Partner Program account (QCN5) | — | [AI](ai-one-click-connect.md) |
| CN07 | MCP client: CIMD first, DCR second, typed id last; static `client.json` on the site; fixed loopback ports; `iss` check | 4 | opus/fable | — | 🟢 | `claude/mcp-cimd-and-meetings`, [#237](https://github.com/thanhtranarch/t3lab_harness/pull/237) | [AI](ai-one-click-connect.md) |
| CN08 | Catalogue entries for remote MCP servers with OAuth; Revizto with a region picker | 4 | sonnet | CN07; RZ02 for the Revizto addresses | ⏸ entry kind built; first real entry and Revizto regions after RZ02 | `claude/mcp-cimd-and-meetings`, [#237](https://github.com/thanhtranarch/t3lab_harness/pull/237) | [AI](ai-one-click-connect.md) |
| CN09 | Autodesk: short list of callback ports; "ask your ACC admin" text when the hub list is empty | 4 | sonnet | CN01 | ⬜ | — | [AI](ai-one-click-connect.md) |
| CN10 | WhatsApp and Zalo rows in Connections (share, paste, export); check the WhatsApp Agents claim before FS16 | 4 | sonnet | FS15 | ⏸ rows built; FS16 waits for Meta's own manual (owner) | `claude/microsoft-one-connect`, [#239](https://github.com/thanhtranarch/t3lab_harness/pull/239) | [AI](ai-one-click-connect.md) |
| CN11 | Meetings without approval: join link from calendar events; drop a transcript file (.vtt, .docx) | 4 | sonnet | — | 🟢 | `claude/mcp-cimd-and-meetings`, [#237](https://github.com/thanhtranarch/t3lab_harness/pull/237) | [AI](ai-one-click-connect.md) |
| CN12 | Teams meeting transcripts through Graph | 4 | opus/fable | QCN2, CN04, CN11 | ⏸ after QCN2 | — | [AI](ai-one-click-connect.md) |
| CN13 | Personal Microsoft accounts (mail and calendar only) | 4 | sonnet | QCN1, CN01 | ⏸ after QCN1 | — | [AI](ai-one-click-connect.md) |
| CN14 | Zoom / Google Meet: facts first (public client without a secret, scope classes, review time) | 4 | sonnet | QCN3 | ⏸ after QCN3 | — | [AI](ai-one-click-connect.md) |

## Hosts and MCP

Revit, AutoCAD, SketchUp, Archicad, Tekla. Plans: [i-drawing-sets](i-drawing-sets.md) (S), [k-review-before-apply-hosts](k-review-before-apply-hosts.md) (K, R01, AC01, SU01, AR01, TK01), [u-host-adapter](u-host-adapter.md) (HA), [y-bim-harness](y-bim-harness.md) (BH), [z-family-in-chat](z-family-in-chat.md) (FM), [ag-one-mcp-repo](ag-one-mcp-repo.md) (MR).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T12 | Pin a Revit MCP release with review before apply (`preview_token`) | 1 | haiku | R01, owner release | ✅ | `claude/bim-t12-review-before-apply`, [#101](https://github.com/thanhtranarch/t3lab_harness/pull/101) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T36 | Design: review before apply and audit for AutoCAD, SketchUp, Archicad and Tekla | 3 | opus/fable | T38 (done) | ✅ | `claude/design-t34-t36`, [#87](https://github.com/thanhtranarch/t3lab_harness/pull/87) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T37 | Tekla in the host lists (planned entry, drawing rule) | 2 | sonnet | — | ✅ | [#46](https://github.com/thanhtranarch/t3lab_harness/pull/46) | [B.7.3](b-task-cards.md) |
| T38 | Research note: Tekla Open API | 1 | sonnet | — | ✅ Appendix C.2 | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [B.7.3](b-task-cards.md) |
| T39 | Pin the first SketchUp and Archicad releases | 2 | sonnet | owner releases | ✅ released entries with install commands (no SHA pin; the lock covers Revit and AutoCAD only) | #53 | [B.7.3](b-task-cards.md) |
| T40 | Built-in Tekla skills for CnS and Prefab | 3 | sonnet | T03, a Tekla release | ✅ | `claude/bim-t40-tekla-skills`, [#68](https://github.com/thanhtranarch/t3lab_harness/pull/68) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T53 | Design: drawing-set skills (toilet, staircase, unit, overall …) | Now | opus | — | ✅ Appendix I | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [I.5](i-drawing-sets.md) |
| T58 | Install the newest MCP release by default (QM1): latest + GitHub digest; the lock only as offline fallback | Now | sonnet | — | ✅ | `claude/mcp-latest-release`, [#72](https://github.com/thanhtranarch/t3lab_harness/pull/72) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [QM1](decisions.md) |
| R01 | Revit add-in: review before apply (`preview_token`) on the write tools (in `t3lab_mcp-revit`) | 1 | opus/fable | — | ✅ (needs a host test + release) | merged [t3lab_mcp-revit#9](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/9) 2026-12-08 | [Q3](decisions.md) |
| S01 | Drawing-set skills: seven built-in skills and a tool-name guard test | Now | sonnet | T03 | ✅ | `claude/bim-drawing-set-skills`, [#56](https://github.com/thanhtranarch/t3lab_harness/pull/56) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [I.5](i-drawing-sets.md) |
| S02 | Revit add-in: create sections, interior elevations and callouts (in `t3lab_mcp-revit`) | 2 | sonnet + owner | — | ✅ (needs a host test + release) | merged [t3lab_mcp-revit#8](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/8) 2026-12-08 | [I.5](i-drawing-sets.md) |
| S03 | Drawing-set skills make interior elevations and stair sections | 2 | sonnet | S01, S02 pinned | ✅ | `claude/bim-s03-sections-elevations`, [#94](https://github.com/thanhtranarch/t3lab_harness/pull/94) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [I.5](i-drawing-sets.md) |
| S04 | Eval scenarios for drawing sets on the fake Revit add-in | 3 | sonnet | S01, T35 | ✅ | `claude/bim-s04-drawing-set-evals`, [#107](https://github.com/thanhtranarch/t3lab_harness/pull/107) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [I.5](i-drawing-sets.md) |
| S05 | Drawing sets: docs sync | Now | haiku | S01 | ✅ | `claude/bim-s05-drawing-sets-docs`, [#74](https://github.com/thanhtranarch/t3lab_harness/pull/74) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [I.5](i-drawing-sets.md) |
| K01 | Host-neutral preview types and parsing (pure) | 3 | sonnet | — | ✅ | `claude/k01-host-preview-types`, [#100](https://github.com/thanhtranarch/t3lab_harness/pull/100) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K02 | Review before apply for AutoCAD over the wire | 3 | sonnet | K01, AC01 | ✅ | `claude/k02-autocad-previews`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K03 | Review before apply over MCP for SketchUp, Archicad and Tekla | 3 | opus/fable | K01 | ✅ | `claude/k03-mcp-host-previews`, [#110](https://github.com/thanhtranarch/t3lab_harness/pull/110) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K04 | Review panel for every host | 3 | sonnet | K02 or K03 | ✅ | `claude/k04-review-panel`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K05 | Audit rows for host change sets | 3 | sonnet | K01, T10 | ✅ | `claude/k05-host-audit`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [K](k-review-before-apply-hosts.md) |
| K06 | Contract tests and pins per host | 3 | haiku | K02, K03, host releases | ✅ | `claude/k06-host-contracts`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [K](k-review-before-apply-hosts.md) |
| AC01 | `t3lab_mcp-cad`: wire token, then `dry_run` / `preview_token` on transaction tools | 3 | opus/fable | R01 | ✅ (needs a host test + release) | merged [t3lab_mcp-cad#15](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/15) 2026-12-08 | [K](k-review-before-apply-hosts.md) |
| SU01 | `t3lab_mcp-sketchup`: wire token, previews by `abort_operation`, bridge guard | 3 | opus/fable | R01 | ✅ (needs a host test + release) | merged [t3lab_mcp-sketchup#3](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/3) 2026-12-08 | [K](k-review-before-apply-hosts.md) |
| AR01 | `t3lab_mcp-archicad`: previews through Tapir `ExecuteCommands` (≥ 2.2.0) | 3 | opus/fable | R01 | ✅ (needs a host test + release) | merged [t3lab_mcp-archicad#3](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/3) 2026-12-08 | [K](k-review-before-apply-hosts.md) |
| TK01 | `t3lab_mcp-tekla`: commit or discard on error, wire token, computed previews, bridge guard | 3 | opus/fable | R01 | ✅ (needs a host test + release) | merged [t3lab_mcp-tekla#2](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/2) 2026-12-08 | [K](k-review-before-apply-hosts.md) |
| HA01 | `t3lab-host.json` host descriptor in the 5 MCP repositories | 4 | sonnet | — | 🟢 [UNVERIFIED] check: is `t3lab-host.json` in `t3lab_mcp` 1.3.x? If yes ✅; if no, move the work to `t3lab_mcp` (it replaced the five repositories on 2026-12-24, MR02) | `claude/host-descriptor`; was five PRs in the old t3lab_mcp-revit, -cad, -sketchup, -archicad, -tekla; now `t3lab_mcp` | [U](u-host-adapter.md) |
| HA02 | Host specs from the descriptor; `HostAdapter` with `WireTransport` and `McpTransport` | 4 | opus | HA01 | ✅ main | `claude/host-adapter` | [U](u-host-adapter.md) |
| HA03 | `HostToolServer` on `HostAdapter` | 4 | sonnet | HA02 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [U](u-host-adapter.md) |
| HA04 | One review-before-apply path for wire and MCP hosts | 5 | opus | HA03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [U](u-host-adapter.md) |
| HA05 | SketchUp, Tekla and Archicad started from the installed descriptor and shown in Design apps | 5 | sonnet | HA03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [U](u-host-adapter.md) |
| BH01 | BIM Harness design spec in the roadmap (Appendix Y) and the BH rows | 5 | haiku | — | ✅ main | `claude/bim-harness-spec` | [Y](y-bim-harness.md) |
| BH02 | Owner: real Revit test of review before apply (`set_parameter`, `rename_elements`, `create_walls`: preview, Apply, Ctrl+Z) | 5 | owner | — | ⏸ owner: a real Revit session | — | [Y](y-bim-harness.md) |
| BH03 | Recipe schema `t3lab.recipe/1` and store `.t3lab/recipes/` | 5 | opus | BH01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Y](y-bim-harness.md) |
| BH04 | `recipe.run`: Code Mode sandbox, no model call, actor `recipe:<id>`, `clientRequestId`, drift check | 5 | opus | BH03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Y](y-bim-harness.md) |
| BH05 | "Save as recipe" in the run summary (user only, QBH2) and the input form | 5 | sonnet | BH04 | ✅ main (b74410b3) | — | [Y](y-bim-harness.md) |
| BH06 | `send_code_to_revit` dry run + `preview_token` + static check (t3lab_mcp-revit) | 5 | opus | BH02 | ⏸ after BH02; code in t3lab_mcp-revit (other repo) | — | [Y](y-bim-harness.md) |
| BH07 | Family spec `t3lab.familyspec/1` and artifact type `family` (form + plan / elevation SVG) | 5 | fable | BH01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Y](y-bim-harness.md) |
| BH08 | Owner: spike the IronPython family builder through `send_code_to_revit` on every supported Revit version | 5 | owner | — | ⏸ owner: every supported Revit version | — | [Y](y-bim-harness.md) |
| BH09 | Skill `$revit-family`: intent, artifact first, maker's spec with sources; 5 eval items | 5 | sonnet | BH07 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [Y](y-bim-harness.md) |
| BH10 | Cost estimate before a run and "Recipe · 0 tokens" in the run summary | 5 | sonnet | BH04 | ✅ main (b74410b3) | — | [Y](y-bim-harness.md) |
| FM01 | Family in chat: design card (Appendix Z) | 5 | opus | — | ⏸ owner: approve card FM01 | — | [Z.3](z-family-in-chat.md) |
| FM02 | Family in chat: spike, box family Width / Depth / Height with 3 types, on every Revit version installed | 5 | owner | FM01 | ⏸ after FM01 (owner approves Appendix Z); owner + Revit. [UNVERIFIED] check the overlap with BH08 | — | [Z.3](z-family-in-chat.md) |
| FM03 | Family in chat: schema `t3lab.familyspec/1` and validator | 5 | sonnet | FM01 | ⏸ after FM01 (owner approves Appendix Z). [UNVERIFIED] check what BH07 ✅ already covers | — | [Z.3](z-family-in-chat.md) |
| FM04 | Family in chat: Core turns a spec into IronPython from the FM02 template, sent with `send_code_to_revit` | 5 | sonnet | FM02, FM03 | ⏸ after FM01 (owner approves Appendix Z) | — | [Z.3](z-family-in-chat.md) |
| FM05 | Family in chat: artifact type `family` (form, types, sources, plan / front SVG, Build preview / Apply) | 5 | opus | FM03 | ⏸ after FM01 (owner approves Appendix Z). [UNVERIFIED] check what BH07 ✅ already covers | — | [Z.3](z-family-in-chat.md) |
| FM06 | Family in chat: skill `$revit-family` and an eval group of 5 prompts (2 in Vietnamese) | 5 | sonnet | FM05 | ⏸ after FM01 (owner approves Appendix Z). [UNVERIFIED] check what BH09 ✅ already covers | — | [Z.3](z-family-in-chat.md) |
| FM07 | Family in chat: add-in tool `build_family_from_spec` with `dry_run` and `preview_token` (add-in repo) | 5 | opus | FM02 | ⏸ after FM01 (owner approves Appendix Z); code in the add-in repo (other repo) | — | [Z.3](z-family-in-chat.md) |
| FM08 | Family in chat: spec lookup, PDF first, sources on every value | 5 | sonnet | FM06, owner pick (Z.5) | ⏸ after FM01 (owner approves Appendix Z) | — | [Z.3](z-family-in-chat.md) |
| FM09 | Family in chat: check after apply (read loaded types back, ≤ 0.5 mm) | 5 | sonnet | FM07 | ⏸ after FM01 (owner approves Appendix Z) | — | [Z.3](z-family-in-chat.md) |
| MR01 | Connect writes to the config file each AI app really reads, with a backup | 3 | sonnet | — | ✅ | [#228](https://github.com/thanhtranarch/t3lab_harness/pull/228) | [AG](ag-one-mcp-repo.md) |
| MR02 | One repository `t3lab_mcp` with shared code and the five hosts | 3 | opus/fable | QMR1 | ✅ | [t3lab_mcp#1](https://github.com/thanhtranarch/t3lab_mcp/pull/1) | [AG](ag-one-mcp-repo.md) |
| MR03 | One release with five zips, read by the Harness and the updater | 3 | opus/fable | MR02 | ✅ | [t3lab_mcp#2](https://github.com/thanhtranarch/t3lab_mcp/pull/2), [#229](https://github.com/thanhtranarch/t3lab_harness/pull/229) | [AG](ag-one-mcp-repo.md) |
| MR04 | Last release in the five old repositories, then archive them | 3 | sonnet + owner | MR03, MR05 | ⏸ owner: archive the five old repositories. [UNVERIFIED] check that the last releases are out and which repositories are archived already | [revit#31](https://github.com/thanhtranarch/t3lab_mcp-revit/pull/31), [cad#33](https://github.com/thanhtranarch/t3lab_mcp-cad/pull/33), [sketchup#20](https://github.com/thanhtranarch/t3lab_mcp-sketchup/pull/20), [archicad#20](https://github.com/thanhtranarch/t3lab_mcp-archicad/pull/20), [tekla#19](https://github.com/thanhtranarch/t3lab_mcp-tekla/pull/19) | [AG](ag-one-mcp-repo.md) |
| MR05 | One installer and `t3lab-mcp` commands for every host, without the Harness | 3 | opus/fable | MR03 | ✅ | [t3lab_mcp#2](https://github.com/thanhtranarch/t3lab_mcp/pull/2) | [AG](ag-one-mcp-repo.md) |
| MR06 | One list of AI apps, shared by the installer and the Harness | 3 | sonnet | MR02 | ⬜ Harness side: read the list from `t3lab_mcp` (the list itself is in t3lab_mcp#2) | [t3lab_mcp#2](https://github.com/thanhtranarch/t3lab_mcp/pull/2) | [AG](ag-one-mcp-repo.md) |
| MR07 | One MCP server with a short tool list | 3 | opus/fable | MR05 | ⬜ | — | [AG](ag-one-mcp-repo.md) |
| MR08 | Shared C# source for the hosts | 3 | opus/fable | MR04 | ⬜ | — | [AG](ag-one-mcp-repo.md) |

## Chat and agents

Plans: [e-artifacts](e-artifacts.md) (A), [j-scheduled-checks](j-scheduled-checks.md) (J), [n-agent-teams](n-agent-teams.md) and [n-agent-teams-plan](n-agent-teams-plan.md) (N, NP), [w-chat-ux](w-chat-ux.md) (CX), [ac-harness2](ac-harness2.md) (HX), [ad-desktop-control](ad-desktop-control.md) (DC), [aj-roles](aj-roles.md) (RL), [al-tasks-assistant-switches](al-tasks-assistant-switches.md) (FT).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T13 | Rule tests for `subagents_run` | 1 | sonnet | SUB | ✅ | `claude/bim-t13-subagent-rules`, [#59](https://github.com/thanhtranarch/t3lab_harness/pull/59) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T34 | Design: scheduled model checks with questions | 3 | opus/fable | — | ✅ | `claude/design-t34-t36`, [#87](https://github.com/thanhtranarch/t3lab_harness/pull/87) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T41 | Hub tool `subagents_run` and its chat row | — | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | Appendix A.1, row "Subagents" |
| T48 | Artifacts: design and task list | Now | fable | — | ✅ Appendix E | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [E](e-artifacts.md) |
| A01 | Artifacts: protocol types, limits, patch, events | Now | sonnet | — | ✅ | `claude/artifacts-a01-protocol`, [#69](https://github.com/thanhtranarch/t3lab_harness/pull/69) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A02 | Artifacts: Markdown to safe HTML (pure) | Now | sonnet | — | ✅ | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A03 | Artifacts: CSV parser (pure) | Now | haiku | — | ✅ | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A04 | Artifacts: frame shell in the Core + WebView proof | Now | opus/fable | — | ✅ (WebView2 proof on Windows open) | `claude/artifacts-a04-frame-shell`, [#84](https://github.com/thanhtranarch/t3lab_harness/pull/84) | [E.8.2](e-artifacts.md) |
| A05 | Artifacts: frame theme values (pure) | Now | haiku | — | ✅ | `claude/artifacts-a02-a03-a05`, [#71](https://github.com/thanhtranarch/t3lab_harness/pull/71) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A06 | Artifacts: Core store, service and tool server | Now | sonnet | A01 | ✅ | `claude/artifacts-a06-core`, [#77](https://github.com/thanhtranarch/t3lab_harness/pull/77) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A07 | Artifacts: RPC, route wiring and device scopes | Now | sonnet | A04, A06 | ✅ | `claude/artifacts-a07-rpc`, [#98](https://github.com/thanhtranarch/t3lab_harness/pull/98) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A08 | Artifacts: `ArtifactFrame` component | Now | sonnet | A01, A04, A05 | ✅ | `claude/artifacts-a08-frame`, [#104](https://github.com/thanhtranarch/t3lab_harness/pull/104) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A09 | Artifacts: panel and card components, strings | Now | sonnet | A02, A03, A08 | ✅ | `claude/artifacts-a09-panel`, [#109](https://github.com/thanhtranarch/t3lab_harness/pull/109) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A10 | Artifacts: thread state and `ChatView` wiring | Now | sonnet | A07, A09 | ✅ | `claude/artifacts-a10-thread`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); adds `artifact.restore` | [E.8.2](e-artifacts.md) |
| A11 | Artifacts: Mermaid in the frame | Now | sonnet | A04, A08, QA3 | ✅ | `claude/artifacts-a11-mermaid`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); mermaid 12.3.0 | [E.8.2](e-artifacts.md) |
| A12 | Artifacts: security tests (another agent) | Now | opus/fable | A04, A08 | ✅ | `claude/artifacts-a12-security`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); fixed 2 holes | [E.8.2](e-artifacts.md) |
| A13 | Artifacts: sandbox probe in Diagnostics | Now | sonnet | A10, A12 | ✅ | `claude/artifacts-a13-probe`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114); Windows WebView2 run is the owner's | [E.8.2](e-artifacts.md) |
| A14 | Artifacts: docs sync for phase 1 | Now | haiku | A01–A13 | ✅ | `claude/artifacts-a14-docs`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [E.8.2](e-artifacts.md) |
| A15 | Artifacts: Hub tools for external agents | 2 | sonnet | A06 | ✅ | `claude/artifacts-a15-a19`, [#91](https://github.com/thanhtranarch/t3lab_harness/pull/91) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A16 | Artifacts: "Open as artifact" on code blocks | 2 | sonnet | A10 | ✅ | `claude/artifacts-a16-open-code`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [E.8.2](e-artifacts.md) |
| A17 | Artifacts: export through the change set, PDF | 2 | sonnet | A06, A10 | ✅ | `claude/artifacts-a17-export`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [E.8.2](e-artifacts.md) |
| A18 | Artifacts: phone view | 2 | sonnet | A10, A13 | ✅ | `claude/artifacts-a18-phone`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114); phone probe run is the owner's | [E.8.2](e-artifacts.md) |
| A19 | Artifacts: run summary and audit rows | 2 | sonnet | A06, T01 | ✅ | `claude/artifacts-a15-a19`, [#91](https://github.com/thanhtranarch/t3lab_harness/pull/91) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| A20 | Artifacts: delete removes text from stored tool calls | 2 | opus/fable | A06 | ✅ | `claude/artifacts-a20-delete-scrub`, [#88](https://github.com/thanhtranarch/t3lab_harness/pull/88) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [E.8.2](e-artifacts.md) |
| J01 | Schedule and question model (pure) | 3 | sonnet | — | ✅ | `claude/sched-j01-model`, [#99](https://github.com/thanhtranarch/t3lab_harness/pull/99) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J02 | Schedule and question store | 3 | sonnet | J01 | ✅ | `claude/sched-j02-store`, [#106](https://github.com/thanhtranarch/t3lab_harness/pull/106) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J03 | Schedule service: timer, preconditions, catch-up, tray | 3 | opus/fable | J02 | ✅ | `claude/sched-j03-service`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63); Rust not compiled | [J](j-scheduled-checks.md) |
| J04 | Scheduled run: read-only tool set, `ask_later`, lane `auto` | 3 | opus/fable | J02 | ✅ | `claude/sched-j04-run`, [#112](https://github.com/thanhtranarch/t3lab_harness/pull/112) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J05 | Checks step without a model | 3 | sonnet | J02, T29 | ✅ | `claude/sched-j05-checks`, [#113](https://github.com/thanhtranarch/t3lab_harness/pull/113) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J06 | Answers and follow-up runs, RPC and scopes | 3 | sonnet | J04, T25 | ✅ | `claude/sched-j06-answers`, in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [J](j-scheduled-checks.md) |
| J07 | Schedules editor and "Needs you" list | 3 | sonnet | J06 | ✅ | `claude/sched-j07-ui`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [J](j-scheduled-checks.md) |
| J08 | End-to-end night run test and user guide page | 3 | sonnet | J03, J05, J07 | ✅ | `claude/sched-j08-e2e`, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114) | [J](j-scheduled-checks.md) |
| N01 | Team map: teams of agents with a lead, roles, tool scope; Builder → Team; BIM coordination template | 4 | fable | — | ✅ main (#117) | see N01a… | [N](n-agent-teams.md) |
| N01a | Contract for all of N: protocol types, scopes, events, policy fields, RPC stubs, marked i18n/CSS sections | 4 | opus | — | ✅ main (#117) | `claude/n01a-contract` | [NP](n-agent-teams-plan.md) |
| N01b | Team store, service, template, `agentTeams.*` RPC | 4 | sonnet | N01a | ✅ main (#117) | `claude/n01b-store` | [NP](n-agent-teams-plan.md) |
| N01c | Builder → Team tab (list, map, member form, template dialog) | 4 | sonnet | N01a | ✅ main (#117) | `claude/n01c-team-tab` | [NP](n-agent-teams-plan.md) |
| N01d | Docs for N01 | 4 | haiku | N01b, N01c | ✅ main (#117) | `claude/n01d-docs` | [NP](n-agent-teams-plan.md) |
| N02 | Lead runs the team: delegate only to members, change lead, live member status, @team | 4 | fable | N01 | ✅ N02a–N02f | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [N](n-agent-teams.md) |
| N02a | Chat binding (`team_json`), `TeamRuns.forChat`, Runner changes | 4 | opus | N01a, N01b | ✅ main (#117) | `claude/n02a-runner` | [NP](n-agent-teams-plan.md) |
| N02b | Hub limits for teams, durable member chat | 4 | opus | N02a | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N02c | `teamChat.*`, status service and push, suggestions | 4 | sonnet | N01b, N02a | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N02d | Team chat on the desktop (bar, chips, change lead, `@`, notes) | 4 | sonnet | N01a, N02c | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N02e | Live status on the team map | 4 | sonnet | N01c, N02d | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N02f | Docs for N02 | 4 | haiku | N02b–N02d | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N03 | Planner session: plan artifact, proposed team, follows the lead until done | 4 | fable | N01, N02 | ✅ N03a–N03e | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [N](n-agent-teams.md) |
| N03a | Planner core: migration, state machine, driver, `planner.*`, inbox | 4 | opus | N02a, N02c | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N03b | `plan_propose` tool and planner run scope | 4 | opus | N03a, N02b | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N03c | Planner on the desktop (cards, Inbox kind Plans) | 4 | sonnet | N01c, N02d, N03a | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N03d | End-to-end team scenario test, demo fixture re-record | 4 | opus | N02b, N02c, N03b | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N03e | Docs for N03 | 4 | haiku | N03c | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N04 | Grid view: several chats side by side (2/4/6), team in one click, one pane at a time on phone | 4 | sonnet | — | ✖ dropped (QN15: owner removed Grid); N04a and the phone team view N04c stay for teams | see N04a, N04c | [N](n-agent-teams.md) |
| N04a | Shared chat subscription (`CoreClient.watchChat`) | 4 | sonnet | — | ✅ main (#117) | `claude/n04a-watchchat` | [NP](n-agent-teams-plan.md) |
| N04b | Grid view on the desktop | 4 | sonnet | N04a | ✖ dropped (QN15: owner removed Grid); reverted from the working branch | `claude/n04b-grid` | [NP](n-agent-teams-plan.md) |
| N04c | Phone and tablet team view (team list, member chats one at a time; no grid) | 4 | sonnet | N04a, N02c, U08 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| N04d | "Open in grid" buttons | 4 | sonnet | N04b, N02d | ✖ dropped (QN15: owner removed Grid) | — | [NP](n-agent-teams-plan.md) |
| N04e | Docs for the phone team view (no grid) | 4 | haiku | N04c | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [NP](n-agent-teams-plan.md) |
| NP | Plan for N01–N04: routes (RPC, events, Hub, UI), flows and state machines, data model, safety, build breakdown with model tiers | 4 | fable | — | ✅ main (#117) | `claude/n-plan` | [N](n-agent-teams.md) |
| CX01 | Measure the chat (long-chat fixture, budgets) | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [W](w-chat-ux.md) |
| CX02 | Split ChatView into header, message list, composer | 4 | opus | DL01, DL03 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX03 | Slim composer foot (one Agent · model chip, + menu) | 4 | sonnet | DL01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [W](w-chat-ux.md) |
| CX04 | One status line | 4 | sonnet | DL02 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX05 | Compact thread (clamp long output, no card-in-card) | 4 | sonnet | DL03 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX06 | Keyboard shortcuts | 4 | haiku | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [W](w-chat-ux.md) |
| CX07 | Slash menu and @agent clean-up | 4 | sonnet | — | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX08 | Empty state with BIM suggestions | 4 | sonnet | DL04 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX09 | Long chats stay smooth | 4 | sonnet | CX02 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX10 | Core: agent set and user fan-out | 4 | opus | — | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX11 | Agent bar and mode switch | 4 | opus | CX03, CX10 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX12 | Agent lanes in one thread | 4 | opus | DL02, DL03, CX10 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX13 | Compare card | 4 | sonnet | CX10 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX14 | One approval queue with agent names | 4 | sonnet | DL03 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX15 | One writer per turn, enforced in the Core | 4 | opus | CX10 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX16 | Local model and cost guard for several agents | 4 | sonnet | CX11, CX12 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX17 | Phone and tablet layout | 4 | sonnet | CX11, CX12 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX18 | Words (en / vi) and user guide | 4 | haiku | CX11 | ✅ | [#174](https://github.com/thanhtranarch/t3lab_harness/pull/174) | [W](w-chat-ux.md) |
| CX19 | Spare agent session on the new-chat screen: an ACP or process agent starts in the project's folder while the first message is typed, and the new chat takes it (Hub token moves with it); first tool call 15 s → 2.3 s on this PC | 3 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [W](w-chat-ux.md) |
| HX01 | Harness²: `HarnessBundle` protocol (editable parts, versions, diff) | 1 | opus/fable | — | ✅ | [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | [AC](ac-harness2.md) |
| HX02 | Harness²: probe runner (read tools, dry-run writes, no web, caps) | 1 | sonnet | HX01 | ✅ | [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | [AC](ac-harness2.md) |
| HX03 | Harness²: Propose, invariant and BIM-domain candidates | 1 | opus/fable | HX01 | ✅ | [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | [AC](ac-harness2.md) |
| HX04 | Harness²: contrast and Compose with evidence | 1 | opus/fable | HX02, HX03 | ✅ | [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | [AC](ac-harness2.md) |
| HX05 | Harness²: Improve view, bundle proposal, apply with undo, cost estimate | 1 | sonnet | HX04 | ✅ | [#199](https://github.com/thanhtranarch/t3lab_harness/pull/199) | [AC](ac-harness2.md) |
| HX06 | Harness²: width k with a blind selector | 2 | sonnet | HX04 | ⏸ HX11 numbers | — | [AC](ac-harness2.md) |
| HX07 | Harness²: hidden split of the BIM eval set | 1 | sonnet | — | ✅ | [#198](https://github.com/thanhtranarch/t3lab_harness/pull/198) | [AC](ac-harness2.md) |
| HX08 | Harness²: lesson library per domain with evidence | 2 | opus/fable | HX04 | ⏸ HX11 numbers | — | [AC](ac-harness2.md) |
| HX09 | Harness²: flagged real runs become candidate cases | 3 | sonnet | HX08 | ⏸ HX11 numbers | — | [AC](ac-harness2.md) |
| HX10 | Harness²: share library entries through the Team sync folder | 3 | sonnet | HX08, LM28 | ⏸ HX11 numbers | — | [AC](ac-harness2.md) |
| HX11 | Harness²: measure base vs bundle (3 runs), go / stop for phase 2 | 1 | sonnet | HX05, HX07 | ⏸ owner: a real model and a cost limit (button built) | — | [AC](ac-harness2.md) |
| DC01 | Desktop control: Windows helper crate from Freefall, with its guard | 3 | opus/fable | — | ✅ | [#191](https://github.com/thanhtranarch/t3lab_harness/pull/191) | [AD](ad-desktop-control.md) |
| DC02 | Desktop control: Core session, tools, approval in every mode, IT policy | 3 | opus/fable | DC01 | ✅ | [#191](https://github.com/thanhtranarch/t3lab_harness/pull/191) | [AD](ad-desktop-control.md) |
| DC03 | Desktop control: Settings section with Stop (en, vi) | 3 | sonnet | DC02 | ✅ | [#191](https://github.com/thanhtranarch/t3lab_harness/pull/191) | [AD](ad-desktop-control.md) |
| DC04 | Desktop control: user guide, IT guide, licence notice | 3 | haiku | DC02 | ✅ | [#191](https://github.com/thanhtranarch/t3lab_harness/pull/191) | [AD](ad-desktop-control.md) |
| DC05 | Desktop control: try it on a real Windows PC (displays, scaling, Revit, Esc, UAC) | 3 | owner | DC01–DC04 | ⏸ owner: a real Windows PC | — | [AD](ad-desktop-control.md) |
| DC06 | Desktop control: UI Automation elements and background windows | 3 | opus/fable | DC05 | ⏸ after DC05 (owner 2026-12-22) | — | [AD](ad-desktop-control.md) |
| DC07 | Desktop control: private windows left out of the picture | 3 | sonnet | DC05 | ⏸ after DC05 (owner 2026-12-22) | — | [AD](ad-desktop-control.md) |
| DC08 | Desktop control: ask before send, delete, pay or share | 3 | opus/fable | DC06 | ⏸ after DC05 (owner 2026-12-22) | — | [AD](ad-desktop-control.md) |
| RL01 | Roles: decision note Appendix AJ and questions QRL1–QRL4 | 3 | opus/fable | — | 🟢 | this PR | [AJ](aj-roles.md) |
| RL02 | Roles: person (`by.account`) in team items when signed in | 3 | sonnet | — | 🟢 | `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | [AJ](aj-roles.md) |
| RL03 | Roles: `roles/roles.json` schema, loader, `tests` block, fail soft to Member | 3 | opus/fable | RL02 | 🟢 | `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | [AJ](aj-roles.md) |
| RL04 | Roles: followers take a team item only from a Lead or Owner | 3 | sonnet | RL02, RL03 | 🟢 | `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | [AJ](aj-roles.md) |
| RL05 | Roles: role ceiling in the Core (Viewer read-only, Member limits, Agent ≤ human) | 3 | opus/fable | RL03 | 🟢 | `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | [AJ](aj-roles.md) |
| RL06 | Roles: Entra group ids through `/me/memberOf` (`User.Read`) as a source | 3 | sonnet + owner | RL03, a real tenant (QBA1) | ⬜ | — | [AJ](aj-roles.md) |
| RL07 | Roles: project people in `.t3lab/project.json`, file on the protected list | 3 | sonnet | RL03 | 🟢 | `claude/roles-wave-2`, [#236](https://github.com/thanhtranarch/t3lab_harness/pull/236) | [AJ](aj-roles.md) |
| RL08 | Roles: one Read / Propose / Apply chip per connector and web chat | 3 | sonnet | RL05 | 🟢 | `claude/roles-wave-2`, [#236](https://github.com/thanhtranarch/t3lab_harness/pull/236) | [AJ](aj-roles.md) |
| RL09 | Roles: Ask lead, request and approval records through the team folder | 3 | opus/fable | RL07, QRL3 | ⬜ | — | [AJ](aj-roles.md) |
| RL10 | Roles: UI (role chip, Settings → Team → People, lock + "Lead only", EN + VI) | 3 | sonnet | RL03 | 🟢 | `claude/roles-wave-1`, [#235](https://github.com/thanhtranarch/t3lab_harness/pull/235) | [AJ](aj-roles.md) |
| RL11 | Roles: one Activity view over the four audit tables; optional export to the team folder | 3 | sonnet | RL02, QRL4 for the export | ⏸ view built, export waits for QRL4 | `claude/roles-wave-2`, [#236](https://github.com/thanhtranarch/t3lab_harness/pull/236) | [AJ](aj-roles.md) |
| RL12 | Roles: optional signature on `roles.json` with the catalogue signer | 3 | sonnet + owner | RL03, owner key | ⬜ | — | [AJ](aj-roles.md) |
| RL13 | Roles: optional, later: Entra app roles (`roles` claim) as a source | 3 | sonnet | RL03, QBA1 | ⬜ | — | [AJ](aj-roles.md) |
| RL14 | Roles: IT and user guide, how to lock the `roles/` folder; tested on one SharePoint library | 3 | sonnet + owner | RL03, a SharePoint test | ⬜ | — | [AJ](aj-roles.md) |
| FT01 | Features: registry and resolver (policy > role > parent > project > user) | 4 | opus/fable | — | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT02 | Features: Core store (`features.json`), gate in `handle()`, `features.get` / `features.set`, audit row | 4 | opus/fable | FT01 | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT03 | Features: the assistant off is really off (gate holes closed, timers stop, `tasks` tool server leaves) | 4 | opus/fable | FT02 | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT04 | Features: Settings → Features page, `useFeature` hook, demo data | 4 | sonnet | FT02 | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT05 | Features: hide everywhere (rail, Go to, slash, Settings, Connections, phone tab), deep-link card | 4 | sonnet | FT04 | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT06 | Features: master switches for schedules, agent teams, Builder tools, external agents, local model, knowledge packs, Teams posts, batch | 4 | sonnet | FT02 | 🟢 | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT07 | Features: assistant sources, one switch per family (pause, keep what was read) | 4 | sonnet | FT03, FT04 | 🟢 | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT08 | Features: assistant parts (brief, calendar, Team, week, quick add, helpers, Updates, Inbox cards, phone Today) | 4 | sonnet | FT03, FT04 | 🟢 | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT09 | Features: Labs and artifact scripts move from localStorage into the Core | 4 | sonnet | FT04 | 🟢 | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT10 | Features: IT policy field `features` for every feature, Rust list, IT guide table | 4 | sonnet | FT02 | 🟢 | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT11 | Features: per-project off list in `.t3lab/project.json` | 4 | sonnet | FT06, FT08 | ⏸ built for the assistant (parts, sources) and schedules; waits for: per-project off of agent teams, Teams posts, knowledge packs and artifacts | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT12 | Features: roles reach features and the assistant (`minRole`, Owner's team-wide off list, assistant methods in the role table) | 4 | opus/fable | FT02, FT08; built on the assumption of QFT1 | ⏸ built on the assumption of QFT1; waits for: the owner's answer to QFT1, the Owner's off list for team sync, phones, CLI, learning and week reminders, locks on the card detail, an editor for the list | `claude/feature-switches-all`, [#242](https://github.com/thanhtranarch/t3lab_harness/pull/242) | [AL](al-tasks-assistant-switches.md) |
| FT13 | Features: user guide page and README | 4 | haiku | FT05 | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| FT14 | Owner: check the switches on a real Windows PC with a machine policy, and on a real tenant | 4 | owner | FT05, FT06; a Windows PC and a tenant | ⏸ owner: a real Windows PC and tenant | — | [AL](al-tasks-assistant-switches.md) |

## Models and speed

Plans: [o-rust-perf](o-rust-perf.md) (OP, O), [q-local-model](q-local-model.md) (LM).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| OP | Rust for speed: measure where time goes, judge Rust vs TypeScript fixes, plan (Appendix O) | 4 | fable | — | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O01 | Benchmarks in the repo (events, Excel, clash, vectors, walk+hash, PDF, cold start) | 4 | sonnet | — | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O02 | Event replay in pages (`limit`, `beforeSeq`), `synchronous=NORMAL`, last-seq cache | 4 | sonnet | O01 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O03 | One fast XML scanner for Excel and clash XML | 4 | sonnet | O01 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O04 | Faster Core start (V8 compile cache, lazy SDKs) | 4 | sonnet | O01 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O05 | PDF text cache on disk by file hash | 4 | sonnet | O01 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O06 | One folder walker; stream SHA-256 over 16 MB | 4 | sonnet | O01 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O07 | Knowledge index speed (batches, `fold`, skip unchanged chunks, ONNX threads) | 4 | sonnet | O06 | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O08 | Myers line diff without the size limit | 4 | sonnet | — | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O09 | Large MCP results (`maxBufferSize`, error not disconnect) | 4 | sonnet | — | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O10 | Desktop startup JS back under budget | 4 | sonnet | — | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O11 | Gate: owner runs the bench on Windows with real files; Go for O12 only if Excel/XML still > 2 s | 4 | owner | O02–O07 | ⏸ owner: the bench with the owner's real Excel/XML files on Windows | — | [O](o-rust-perf.md) |
| O12 | `@t3lab/native` WASM skeleton (only if O11 = go) | 4 | opus | O11 | ⏸ gated on O11 = go | — | [O](o-rust-perf.md) |
| O13 | Excel read through WASM | 4 | opus | O12 | ⏸ gated on O11 = go (O12) | — | [O](o-rust-perf.md) |
| O14 | Vector scan through WASM SIMD (only over 200,000 chunks, on request) | 4 | opus | O12 | ⏸ gated on O11 = go (O12) | — | [O](o-rust-perf.md) |
| O15 | Docs for O | 4 | haiku | each task | ✅ | [#118](https://github.com/thanhtranarch/t3lab_harness/pull/118) | [O](o-rust-perf.md) |
| O16 | Rust probe and RAM watcher in the Tauri shell | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [O.9](o-rust-perf.md) |
| O17 | Spike: llama.cpp from Rust (same exe, child process) vs Python worker | 4 | opus | LM15 | ⏸ needs a multi-GB model download and a llama.cpp build on a GPU PC (owner's OK); the owner then picks Rust or Python | — | [O.9](o-rust-perf.md) |
| O18 | Local inference settings (threads, mmap, KV cache reuse, Vulkan on iGPU) | 4 | sonnet | LM15 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [O.9](o-rust-perf.md) |
| O19 | Point-cloud core in Rust WASM (gated: QO11 = not now) | 4 | opus | O12 | ⏸ gated: QO11 = not now, and O12 | — | [O.9](o-rust-perf.md) |
| O20 | Shell set-up doctor (Rust, in the shell): "Check set-up" with one Fix per failed check | 4 | sonnet | — | 🟢 | `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238) | [O.10](o-rust-perf.md) |
| O21 | Study: what of the add-in install belongs in the shell (no code) | 4 | opus/fable | — | 🟢 | `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238) | [O.10](o-rust-perf.md) |
| O22 | Bench rows for the tray-hosted Core on Windows, and "how to run O11" in O.6 | 4 | sonnet | — | 🟢 | `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238) | [O.10](o-rust-perf.md) |
| O23 | Decision note: Rattle and Bun (two rows in decisions.md) | 4 | haiku | QO12 | 🟢 | `claude/setup-doctor-and-bench`, [#238](https://github.com/thanhtranarch/t3lab_harness/pull/238) | [O.10](o-rust-perf.md) |
| LM01 | Re-check the open model list (names, licences, tool calling) | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM02 | Baseline eval of local models on real laptops | 3 | sonnet | LM01, QLM1 | ⏸ needs the real laptops of QLM1 | — | [Q](q-local-model.md) |
| LM03 | First-run "AI" step with local model packs | 3 | opus | LM04, LM16 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM04 | Hardware probe and model advice file | 3 | sonnet | LM01 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM05 | Context and warm-up (built-in and Ollama) | 3 | sonnet | LM15 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM06 | RAM guard next to Revit | 3 | sonnet | LM04 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM07 | Constrained JSON-schema output | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM08 | "Local first" preset and cascade consent check | 3 | opus | LM05 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM09 | Small-model profile (fewer tools, lean schemas, few-shot) | 3 | opus | LM02 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM10 | Training consent and scrubber | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM11 | Training-data export and hold-out eval | 3 | sonnet | LM10 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM12 | First QLoRA run (spike) | 3 | opus | LM11 | ⏸ needs a GPU PC and the LM11 export of real chats (owner) | — | [Q](q-local-model.md) |
| LM13 | Ship a tuned model (GGUF + Modelfile) | 3 | sonnet | LM12 | ⏸ after LM12 | — | [Q](q-local-model.md) |
| LM14 | User guide and retrain loop | 3 | haiku | LM05 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM15 | Built-in runtime in the knowledge worker (no extra app) | 3 | opus | LM01 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM16 | Model pack manifest and resumable downloader | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM17 | Offline and team-share model packs | 3 | sonnet | LM16 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM18 | LoRA add-on packs | 3 | sonnet | LM12, LM16 | ⏸ after LM12 | — | [Q](q-local-model.md) |
| LM19 | Model slot manager (one small model per function, RAM order) | 3 | opus | LM06, O16 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM20 | Built-in reranker slot | 3 | sonnet | LM15 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM21 | Local vision OCR (Vision pack) | 3 | opus | LM15, LM16 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM22 | OCR eval group and a score per slot | 3 | sonnet | — | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM23 | Learning review on the free local helper | 3 | sonnet | LM19 | ✅ | [#177](https://github.com/thanhtranarch/t3lab_harness/pull/177) | [Q](q-local-model.md) |
| LM24 | Refine a skill while in use (patch, versions, roll back) | 3 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM25 | Skill and recipe scorecard | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM26 | Suggest "Save as recipe" after repeated runs | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [Q](q-local-model.md) |
| LM27 | Optimise skill text on evals | 3 | opus | LM25 | ✅ code (`eval:bim --skill`, tested on a fake model); ⏸ owner: the numbers need a real model run | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [Q](q-local-model.md) |
| LM28 | Team learning through the Team sync folder | 3 | sonnet | LM24 | ✅ | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [Q](q-local-model.md) |

## BIM knowledge

Disciplines, evals and rule packs. Plans: [b-task-cards](b-task-cards.md) (T), [t-bim-knowledge](t-bim-knowledge.md) (BK).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T03 | Built-in skills per discipline | 1 | sonnet | — | ✅ | [#49](https://github.com/thanhtranarch/t3lab_harness/pull/49) | [B.7.3](b-task-cards.md) |
| T04 | Eval group "disciplines" | 1 | sonnet | — | ✅ | [#50](https://github.com/thanhtranarch/t3lab_harness/pull/50) | [B.7.3](b-task-cards.md) |
| T07 | Discipline profile schema | 1 | sonnet | — | ✅ | `claude/bim-t07-discipline-schema`, [#64](https://github.com/thanhtranarch/t3lab_harness/pull/64) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T08 | Discipline store, RPC, "make agents" | 1 | sonnet | T07 | ✅ | `claude/bim-t08-discipline-store`, [#78](https://github.com/thanhtranarch/t3lab_harness/pull/78) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T09 | Disciplines tab in Builder | 1 | sonnet | T08 | ✅ | `claude/bim-t09-t15-disciplines-ui`, [#93](https://github.com/thanhtranarch/t3lab_harness/pull/93) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T14 | `/discipline-review` skill | 2 | sonnet | SUB, T03, T08, T17 | ✅ | `claude/bim-t14-discipline-review`, [#105](https://github.com/thanhtranarch/t3lab_harness/pull/105) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T15 | Discipline badge and group in the agent lists | 2 | sonnet | SUB, T08 | ✅ | `claude/bim-t09-t15-disciplines-ui`, [#93](https://github.com/thanhtranarch/t3lab_harness/pull/93) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T29 | Discipline check packs in project checks | 2 | sonnet | T07 | ✅ | `claude/bim-t29-t33-checks-summary`, [#89](https://github.com/thanhtranarch/t3lab_harness/pull/89) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T30 | Eval baseline compare | 2 | sonnet | — | ✅ | `claude/bim-t30-eval-baseline`, [#73](https://github.com/thanhtranarch/t3lab_harness/pull/73) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T35 | Scenario eval harness on the fake Revit add-in | 3 | opus/fable | — | ✅ | `claude/bim-t35-scenario-evals`, [#96](https://github.com/thanhtranarch/t3lab_harness/pull/96) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T60 | Draft 10 real BIM questions for `pnpm eval:bim`; the owner runs them on a local model (Q6) | 1 | sonnet + owner | — | ✅ | `claude/bim-t60-eval-questions`, [#82](https://github.com/thanhtranarch/t3lab_harness/pull/82) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [Q6](decisions.md) |
| BK01 | Licence register for every knowledge source | 3 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK02 | Rule format `t3lab.rules/1` | 3 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK03 | Rule engine (no model; check kind `rule_pack`) | 3 | opus | BK02 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK04 | Knowledge pack format and loader | 3 | sonnet | BK02 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK05 | Rule tools `rules.list` / `rules.run` / `rules.explain` | 3 | sonnet | BK03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK06 | Health facts in Revit (`model_health_stats`, add-in repo) | 3 | sonnet | — | ⏸ code in t3lab_mcp-revit (other repo); the 30 s check needs a real Revit model | — | [T](t-bim-knowledge.md) |
| BK07 | Core BIM pack v1 (model health rules MH-xxx) | 3 | opus | BK03, BK04, BK06, QBK4 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK08 | Health score, history and trend | 3 | sonnet | BK07 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK09 | Issues and BCF from rule results | 3 | sonnet | BK03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK10 | ISO 19650 naming checker | 3 | opus | BK03, QBK2 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK11 | Status, revision and CDE state | 3 | sonnet | BK10 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK12 | ISO 19650 pack v1 (own checklists and templates) | 3 | opus | BK01, QBK1 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK13 | Audit mapping for rules and CDE states | 3 | sonnet | BK03 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK14 | IDS import and IFC check | 3 | opus | BK01, BK03 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK15 | IDS to Revit checks, IDS writer | 3 | opus | BK14, QBK8 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK16 | Autodesk Model Checker XML import | 3 | sonnet | BK03, QBK6 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK17 | Vietnam pack v1 | 3 | sonnet | BK04, QBK3 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK18 | Company pack and Team sync | 3 | sonnet | BK04 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |
| BK19 | Knowledge evals and freshness | 3 | sonnet | BK07, QBK7 | ✅ | [#176](https://github.com/thanhtranarch/t3lab_harness/pull/176) | [T](t-bim-knowledge.md) |
| BK20 | Pack updates without an app release | 3 | sonnet | BK04 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [T](t-bim-knowledge.md) |

## Assistant

Tasks by zone, Today, brief; inside the Harness tabs. Plans: [ab-bim-assistant](ab-bim-assistant.md) (BA01–BA45), [al-tasks-assistant-switches](al-tasks-assistant-switches.md) (TK11–TK22, BA46–BA49; `TK01` is the Tekla card of Appendix K).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| BA01 | Assistant: Plan | 4 | sonnet | — | ✅ | this PR | [AB](ab-bim-assistant.md) |
| BA02 | Assistant: Check outside facts | 4 | sonnet | — | ✅ AB.4.3 | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [AB](ab-bim-assistant.md) |
| BA03 | Assistant: Zone model | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA04 | Assistant: Signal, card and rank model (pure) | 4 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA05 | Assistant: Store and folder source | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA06 | Assistant: Classifier, rules only | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA07 | Assistant: Cluster, card builder, rank | 4 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA08 | Assistant: Today view | 4 | opus | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA09 | Assistant: Start task | 4 | sonnet | — | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA10 | Assistant: Propose zones | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA11 | Assistant: Zone map | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA12 | Assistant: Microsoft sign-in | 4 | sonnet | QBA1 for a real tenant | ✅ | [#172](https://github.com/thanhtranarch/t3lab_harness/pull/172) | [AB](ab-bim-assistant.md) |
| BA13 | Assistant: Outlook source | 4 | sonnet | BA12 | ✅ | [#172](https://github.com/thanhtranarch/t3lab_harness/pull/172) | [AB](ab-bim-assistant.md) |
| BA14 | Assistant: Teams source | 4 | sonnet | QBA1, BA12 | ✅ on a fake Graph; ⏸ owner: a real tenant (QBA1) | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [AB](ab-bim-assistant.md) |
| BA15 | Assistant: Safety pass | 4 | opus | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA16 | Assistant: Local helper for sorting and card text | 4 | sonnet | LM19 | ✅ sorting; card text stays rule-built (every sentence cites a signal); the real-model eval needs a local model | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [AB](ab-bim-assistant.md) |
| BA17 | Assistant: Brief, digest, phone tab, quiet hours | 4 | sonnet | TM03 (Teams post) | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA18 | Assistant: Zalo Z1: share and paste | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA19 | Assistant: Zalo Z2 / Z3: official account or bot | 4 | sonnet | QBA3, BA02 | ⏸ QBA3 / QBA4 (company Zalo account) | — | [AB](ab-bim-assistant.md) |
| BA20 | Assistant: Web Push | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA21 | Assistant: Teams chats (optional) | 4 | sonnet | BA14 | ✅ | [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) | [AB](ab-bim-assistant.md) |
| BA22 | Assistant: MCP task-source mapping | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA23 | Assistant: Revizto signals | 4 | sonnet | RZ02 | ⏸ after RZ02 (owner's Revizto account) | — | [AB](ab-bim-assistant.md) |
| BA24 | Assistant: ACC / Docs | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA25 | Assistant: Planner / To Do and Excel trackers | 4 | sonnet | — | ✅ Planner / To Do on a fake Graph | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) (MCP, Docs, register), [#184](https://github.com/thanhtranarch/t3lab_harness/pull/184) (Planner / To Do) | [AB](ab-bim-assistant.md) |
| BA26 | Assistant: Evals and user guide | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA27 | Assistant: `assistant-core` package (pure) | 4 | opus | BA04 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [AB](ab-bim-assistant.md) |
| BA28 | Assistant: shared `connectors` package | 4 | sonnet | BA13 | ✖ dropped (owner 2026-12-17: inside the Harness tabs, AB.2.11) | — | [AB](ab-bim-assistant.md) |
| BA29 | Assistant app (PWA) that runs without the Harness | 4 | opus | BA27, BA28 | ✖ dropped (owner 2026-12-17: inside the Harness tabs, AB.2.11) | — | [AB](ab-bim-assistant.md) |
| BA30 | Assistant cloud part, opt-in (Cloudflare free plan) | 4 | opus | BA29, QBA12 | ✖ dropped (owner 2026-12-17: inside the Harness tabs, AB.2.11) | — | [AB](ab-bim-assistant.md) |
| BA31 | Assistant: Harness bridge | 4 | sonnet | BA29 | ✖ dropped (owner 2026-12-17: inside the Harness tabs, AB.2.11) | — | [AB](ab-bim-assistant.md) |
| BA32 | Assistant: own domain `assistant.t3lab.space` (second Worker, same repo) | 4 | haiku | BA29; owner adds the domain | ✖ dropped (owner 2026-12-17: inside the Harness tabs, AB.2.11) | — | [AB](ab-bim-assistant.md) |
| BA33 | Assistant: snooze, assign, quick add, calendar strip | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA34 | Assistant: ask questions about cards, with citations | 4 | opus | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA35 | One UI across site, Harness and assistant (shared parts in components.css) | 3 | sonnet | — | ⏸ the shared parts go into the t3lab-designsystem repo first (the copies here are never edited); apps/assistant was dropped (BA29) | — | [AB](ab-bim-assistant.md) |
| BA36 | Assistant phone: channel drawer, 4 tabs, grouped tasks with status rings | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA37 | Assistant team view: lanes per person, waiting on, nudge | 4 | sonnet | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA38 | Assistant: assign a task from chat (@name), accept or decline | 4 | opus | BA37 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA39 | Assistant context finder: folder, RFI, threads, model changes, links | 4 | opus | — | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA40 | Assistant: WhatsApp share and chat export import (W1); Business Cloud API only if free | 4 | sonnet | BA18 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA41 | Assistant: Monday plan and Friday wrap with a weekly report draft | 4 | sonnet | BA17, BA37 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA42 | Assistant: who to ask when a task is missing information | 4 | sonnet | BA37, BA39 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA43 | Assistant: spec and supplier datasheets from what a task mentions | 4 | sonnet | BA39 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA44 | Assistant: morning push on the phone with the day's brief | 4 | sonnet | BA17, BA36 | ✅ | [#175](https://github.com/thanhtranarch/t3lab_harness/pull/175) | [AB](ab-bim-assistant.md) |
| BA45 | Assistant: pair a phone with the Microsoft account (PC confirms) | 4 | opus | BA12 | ✅ | [#172](https://github.com/thanhtranarch/t3lab_harness/pull/172) | [AB](ab-bim-assistant.md) |
| TK11 | Today: demo data for the whole assistant (no red demo error) | 4 | sonnet | — | 🟢 | `claude/feature-switches-core`, [#241](https://github.com/thanhtranarch/t3lab_harness/pull/241) | [AL](al-tasks-assistant-switches.md) |
| TK12 | Today: edit a card (`assistant.edit`: title, due date, tick a step) | 4 | sonnet | — | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK13 | Today: fix zone and discipline, pin and move (wires `assistant.correct`, `assistant.order`) | 4 | sonnet | TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK14 | Today: the detail has the row's actions, plus my note | 4 | sonnet | TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK15 | Today: closed at the source closes the card (only on a positive "closed", with Undo) | 4 | sonnet | FT01, TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK16 | Today: one Done for card and issue; "Open task" on the issue row | 4 | sonnet | TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK17 | Today: task from chat (tool `tasks.add`, staged; "Make a task" in the answer menu) | 4 | opus/fable | FT02 | 🟢 | `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | [AL](al-tasks-assistant-switches.md) |
| TK18 | Today: my tasks across projects | 4 | sonnet | TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK19 | Today: quick filters and search | 4 | sonnet | TK12 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK20 | Today: first-run guide and a true lead text | 4 | sonnet | FT07 | 🟢 | `claude/today-task-cards`, [#243](https://github.com/thanhtranarch/t3lab_harness/pull/243) | [AL](al-tasks-assistant-switches.md) |
| TK21 | Today: shared tasks through the team folder (team item kind `task`) | 4 | opus/fable | QTK1, RL02 | ⏸ owner: QTK1 (colleagues' text would leave the PC into the team folder) | — | [AL](al-tasks-assistant-switches.md) |
| TK22 | Today: write back to To Do and Planner (`Tasks.ReadWrite`) | 4 | sonnet + owner | QTK2, CN01, CN04 | ⏸ owner: QTK2, the Entra app (CN01) and a real tenant (CN04) | — | [AL](al-tasks-assistant-switches.md) |
| BA46 | Assistant: "Why here" in the user's language (reason codes, locale dates) | 4 | sonnet | — | 🟢 | `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | [AL](al-tasks-assistant-switches.md) |
| BA47 | Assistant: ask box in Today (`assistant.ask` with citations) | 4 | sonnet | FT08 | 🟢 | `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | [AL](al-tasks-assistant-switches.md) |
| BA48 | Assistant: reply draft (rule-built, never sent), "Make issue", "Make task" | 4 | opus/fable | FT01, TK12 | 🟢 | `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | [AL](al-tasks-assistant-switches.md) |
| BA49 | Assistant: user guide and README for the new Today | 4 | haiku | TK12–TK20, BA46–BA48 | 🟢 | `claude/assistant-chat-and-ask`, [#244](https://github.com/thanhtranarch/t3lab_harness/pull/244) | [AL](al-tasks-assistant-switches.md) |

## UI

Plans: [d-welcome-project-menu](d-welcome-project-menu.md) (T43–T47, T54–T56), [m-app-features](m-app-features.md) (F, U), [s-design-language](s-design-language.md) (DL), [ae-less-text](ae-less-text.md) (UX), [ak-ui-review](ak-ui-review.md) (UI).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T43 | Welcome screen: Core (`project.discover`, `hostName`, `welcomeDone`) | Now | sonnet | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.1](d-welcome-project-menu.md) |
| T44 | Welcome screen: UI | Now | sonnet | T43 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.1](d-welcome-project-menu.md) |
| T45 | Project menu: protocol types | Now | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T46 | Project menu: Core RPCs | Now | sonnet | T45 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T47 | Project menu: UI | Now | sonnet | T45 | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | [D.2](d-welcome-project-menu.md) |
| T54 | Welcome page: **Open sign-in page** button per agent (opens the vendor page only) | Now | sonnet | — | ✅ | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [D.3](d-welcome-project-menu.md) |
| T55 | Welcome page: **Install all** for the agents T3Lab can install | Now | sonnet | — | ✅ | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [D.3](d-welcome-project-menu.md) |
| T56 | Welcome page: `t3lab` CLI on PATH, **Add to PATH** per user | Now | sonnet | — | ✅ | `claude/welcome-t54-t56`, [#85](https://github.com/thanhtranarch/t3lab_harness/pull/85) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [D.3](d-welcome-project-menu.md) |
| F01 | Inbox: approvals, questions and finished subagent runs in one list | 4 | opus/fable | T34 | ✅ main (#116) | `claude/f01-inbox` | [M](m-app-features.md) |
| F02 | BCF import into the issue board | 4 | sonnet | T16 | ✅ main (#116) | `claude/f02-bcf-import` | [M](m-app-features.md) |
| F03 | Project file `.t3lab/project.json` | 4 | sonnet | — | ✅ main (#116) | `claude/f03-project-file`, `claude/f03-defaults` | [M](m-app-features.md) |
| F04 | Prompt links `t3lab://new?prompt=…` (never send by themselves) | 4 | sonnet | — | ✅ main (#116) | `claude/f04-prompt-links` | [M](m-app-features.md) |
| U01 | Artifacts: frame height with scripts off, "Open as artifact" after reload, Vietnamese probe rows | 4 | sonnet | A13, A16, A18 | ✅ main (#116) | `claude/u01-artifact-fixes` | [M](m-app-features.md) |
| U02 | Web connector: change mode after Allow; staged `issues.add` | 4 | sonnet | W10 | ✅ main (#116) | `claude/u02-web-mode-issues` | [M](m-app-features.md) |
| U03 | Scheduled checks: live updates, Select in every host | 4 | sonnet | J07 | ✅ main (#116) | `claude/u03-schedules-live` | [M](m-app-features.md) |
| U04 | UI review pass against DESIGN.md (all views, en / vi, light / dark, 860 px) | 4 | sonnet | F01–U03 | ✅ main (#116) | `claude/u04-ui-review` | [M](m-app-features.md) |
| U05 | UI follow-ups from U04: raw px spacing to tokens, composer picker names cut short, outlined warning cards (design call), middle dots built in code, light-theme red error contrast (token), tab rows at 860 px give no sign they scroll | 4 | sonnet | U04 | ✅ | [#164](https://github.com/thanhtranarch/t3lab_harness/pull/164) | [M](m-app-features.md) |
| U06 | Connections list: three groups, 32 px rows, one status rule, live and cached status; fixes for Agents, MCP, Design apps and Web chats status | 4 | fable | U04 | ✅ main (#117) | `claude/conn-list` (#116), `claude/view-shell` | [M](m-app-features.md) |
| U07 | One view shell for all rail views (fixed header, one content column, one side-list width, stable scroll gutter), keep-alive views with timers paused while hidden | 4 | fable | U04 | ✅ main (#117) | `claude/view-shell`, `claude/view-arrange` | [M](m-app-features.md) |
| U08 | Responsive paired-device web app and pairing flow for phones and iPads (portrait and landscape) | 4 | fable | U07 | ✅ main (#117) | `claude/responsive-remote` | [M](m-app-features.md) |
| U09 | Connections list: Providers + Agents + Other apps in one item, Design apps + MCP servers in one item, Web chats renamed Desktop remote; one summary per row | 4 | sonnet | — | ✅ | [#121](https://github.com/thanhtranarch/t3lab_harness/pull/121) | [M](m-app-features.md) |
| U10 | Paired-phone navigation, glass composer, device preferences and website pairing walkthrough | 4 | — | U08 | ✅ | [#136](https://github.com/thanhtranarch/t3lab_harness/pull/136) | [M](m-app-features.md) |
| U11 | Connections in three groups (AI, Tools, Sharing): Design apps and MCP servers as separate rows, All tools a tab of MCP servers, each T3Lab bridge once (under Design apps), Remove asks once everywhere, Desktop remote tab Sessions | 4 | — | U09 | ✅ | [#178](https://github.com/thanhtranarch/t3lab_harness/pull/178) | [M](m-app-features.md) |
| U12 | Controls follow the T3Lab design system (pill buttons and segmented controls, borderless inputs, cyan switch, grey chips, tinted approval card, solid composers); fix `--t3-text-1` and the `--t3-row-height` fallback; DESIGN.md colours match tokens.css | 4 | — | — | ✅ | [#178](https://github.com/thanhtranarch/t3lab_harness/pull/178) | [M](m-app-features.md) |
| DL01 | Light motion tokens, menus and dialogs fade in, composer and chat corners, smooth stream | 4 | opus | — | ✅ main | `claude/dl34-motion-tokens` | [S](s-design-language.md) |
| DL02 | Shimmer on the running step label (one loop, off with reduced motion) | 4 | sonnet | DL01 | ✅ main | `claude/dl35-run-shimmer` | [S](s-design-language.md) |
| DL03 | Tool card and approval card rewrite | 4 | opus | DL01 | ✅ main | `claude/dl36-tool-approval-cards` | [S](s-design-language.md) |
| DL04 | First run in four steps, steps in the sidebar, all versions of each design app | 4 | opus | DL01 | ✅ main | `claude/dl37-first-run-setup` | [S](s-design-language.md) |
| DL05 | Connector catalogue and detail in the MCP services main pane, per-tool permissions | 4 | opus | DL01, Connections UI (ConnRow) | ✅ main | — | [S](s-design-language.md) |
| MW1 | Mini chat window: Shrink a chat to a small window (progress and tasks beside the chat) that moves anywhere on the screen; no close button, only Expand back to the chat | 4 | opus | DL01 | ✅ main | `claude/mini-chat-window` | — |
| UX01 | Less text: explanations behind an ⓘ button | 3 | sonnet | — | ✅ | [#192](https://github.com/thanhtranarch/t3lab_harness/pull/192) | [AE](ae-less-text.md) |
| UX02 | Set up everything adds local model servers, also in Settings | 3 | sonnet | UX01 | ✅ | [#192](https://github.com/thanhtranarch/t3lab_harness/pull/192) | [AE](ae-less-text.md) |
| UX03 | Less text: hints beside controls in Settings | 3 | sonnet | UX01 | ✅ | [#193](https://github.com/thanhtranarch/t3lab_harness/pull/193) | [AE](ae-less-text.md) |
| UX04 | Less text: Today, Models, Batch, Checks, Builder, Improve, Skills, phone | 3 | sonnet | UX03 | ✅ | [#195](https://github.com/thanhtranarch/t3lab_harness/pull/195) | [AE](ae-less-text.md) |
| UX05 | Agents: install and sign in from one button | 3 | opus/fable | UX02 | ✅ | [#196](https://github.com/thanhtranarch/t3lab_harness/pull/196) | [AE](ae-less-text.md) |
| UX06 | Empty states with the button that fixes them | 3 | sonnet | UX02 | ✅ | [#194](https://github.com/thanhtranarch/t3lab_harness/pull/194) | [AE](ae-less-text.md) |
| UX07 | Connect a phone with one button | 3 | opus/fable | UX02 | ✅ | [#197](https://github.com/thanhtranarch/t3lab_harness/pull/197) | [AE](ae-less-text.md) |
| UI01 | UI review: provider rows keep their status at any window width (960 px) | 3 | sonnet | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI02 | UI review: Microsoft 365 page never empty (reason and "Check again") | 3 | sonnet | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI03 | UI review: web shell, right label and a readable code field when the app already runs | 3 | sonnet | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI04 | UI review: web shell first screen with brand, steps, size and language switch | 3 | sonnet | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI05 | UI review: web shell install step as a short numbered list | 3 | sonnet | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI06 | UI review: inputs visible inside cards (Teams, Microsoft 365) | 3 | haiku | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI07 | UI review: Today picker uses the app's select | 3 | haiku | — | 🟢 | claude/ui-review-wave-1, [#232](https://github.com/thanhtranarch/t3lab_harness/pull/232) | [AK](ak-ui-review.md) |
| UI08 | UI review: one-click Microsoft sign-in (screen side of Appendix AI) | 3 | opus/fable | Appendix AI cards; owner registers one Entra app | ⏸ waits for the Appendix AI cards (default app id in the Core) and the owner's Entra app | — | [AK](ak-ui-review.md) |
| UI09 | UI review: Teams, pick a channel when Microsoft 365 is signed in | 3 | opus/fable | UI08; a check of what the Core can post through Graph | ⬜ | — | [AK](ak-ui-review.md) |
| UI10 | UI review: no ⓘ alone on a line | 3 | sonnet | — | 🟢 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | [AK](ak-ui-review.md) |
| UI11 | UI review: Sessions table fits at 960 px | 3 | haiku | — | 🟢 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | [AK](ak-ui-review.md) |
| UI12 | UI review: Devices rules as a short list | 3 | sonnet | — | 🟢 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | [AK](ak-ui-review.md) |
| UI13 | UI review: phone pairing page follows DESIGN.md, Microsoft first | 3 | sonnet | — | 🟢 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | [AK](ak-ui-review.md) |
| UI14 | UI review: "Use in chat" on a skill | 3 | sonnet | — | 🟢 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) | [AK](ak-ui-review.md) |
| UI15 | UI review: middle dot rule and vi welcome meta | 3 | haiku | QUI1 for the dot rule | ⏸ (a) built, (b) waits for QUI1 | `claude/ui-review-wave-2`, [#234](https://github.com/thanhtranarch/t3lab_harness/pull/234) for (a) | [AK](ak-ui-review.md) |

## Web

Site, demo and docs on Cloudflare. Plan: [r-cloudflare-web](r-cloudflare-web.md) (CF).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T42 | Site: three check points under the hero | — | — | — | ✅ | [#45](https://github.com/thanhtranarch/t3lab_harness/pull/45) | — |
| T59 | Vercel builds paused (`git.deploymentEnabled: false` in `apps/desktop/vercel.json`); remove it when all tasks are done | Now | haiku | all open tasks | ✅ | in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114): `git.deploymentEnabled` removed; builds resume when #114 merges (main still has the pause) | owner request 2026-12-07 |
| CF01 | Cloudflare: check docs (headers, SPA, run_worker_first, Builds, free limits) | 4 | sonnet | — | ✅ | `claude/sweet-hypatia-zzngr2` | [R](r-cloudflare-web.md) |
| CF02 | `scripts/build-web.mjs` + `pnpm build:web` | 4 | haiku | — | ✅ | `claude/sweet-hypatia-zzngr2` | [R](r-cloudflare-web.md) |
| CF03 | `wrangler.jsonc` + Worker for `/` redirect and headers, tests | 4 | sonnet | CF01 | ✅ | `claude/sweet-hypatia-zzngr2` | [R](r-cloudflare-web.md) |
| CF04 | Remove Vercel (`apps/desktop/vercel.json`, docs) | 4 | haiku | — | ✅ | `claude/sweet-hypatia-zzngr2` | [R](r-cloudflare-web.md) |
| CF05 | Owner: create the Worker, connect the repo in Workers Builds, delete the Vercel project | 4 | owner | CF03 | ✅ | — | [R](r-cloudflare-web.md) |
| CF06 | Owner: custom domain (only if QCF1 = yes) | 4 | owner | CF05 | ✅ | — | [R](r-cloudflare-web.md) |
| CF07 | Web pages: site at `/`, demo at `/demo`, pairing page at `/pair`; old links 301; other paths 404 | 4 | sonnet | CF05 | ✅ | `claude/sweet-hypatia-zzngr2` | [R](r-cloudflare-web.md) |
| CF08 | Demo: a clear "Back to site" button in the demo note | 4 | haiku | CF07 | ✅ | [#125](https://github.com/thanhtranarch/t3lab_harness/pull/125) | [R](r-cloudflare-web.md) |
| CF09 | Web user guide at `/docs` from `docs/user/*.md`: sidebar, on this page, search, previous / next, Edit on GitHub, Copy as Markdown; Docs link on the site | 4 | sonnet | CF07 | ✅ | [#125](https://github.com/thanhtranarch/t3lab_harness/pull/125) | [R](r-cloudflare-web.md) |

## Base (2026-12, all done)

Audit log, Excel, issues, change sets, docs. Plan: [b-task-cards](b-task-cards.md) (T01–T40).

| Id | Title | Phase | Tier | Depends on | Status | Branch / PR | Card |
|---|---|---|---|---|---|---|---|
| T01 | Audit log model (pure) | 1 | sonnet | — | ✅ | [#47](https://github.com/thanhtranarch/t3lab_harness/pull/47) | [B.7.3](b-task-cards.md) |
| T02 | Excel read tool | 1 | sonnet | — | ✅ | [#48](https://github.com/thanhtranarch/t3lab_harness/pull/48) | [B.7.3](b-task-cards.md) |
| T05 | XLSX writer (pure) | 1 | sonnet | — | ✅ | [#51](https://github.com/thanhtranarch/t3lab_harness/pull/51) | [B.7.3](b-task-cards.md) |
| T06 | Docs sync after wave 1 | 1 | haiku | T01–T05 merged | ✅ | `claude/bim-t06-docs-sync`, [#57](https://github.com/thanhtranarch/t3lab_harness/pull/57) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T10 | Audit RPC in the Core | 1 | sonnet | T01 | ✅ | `claude/bim-t10-audit-rpc`, [#60](https://github.com/thanhtranarch/t3lab_harness/pull/60) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T11 | Audit log view and CSV export | 1 | sonnet | T10 | ✅ | `claude/bim-t11-audit-view`, [#65](https://github.com/thanhtranarch/t3lab_harness/pull/65) (on #60) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T16 | Issues as tasks: fields and `issues.update` | 2 | sonnet | — | ✅ | `claude/bim-t16-issues-tasks`, [#76](https://github.com/thanhtranarch/t3lab_harness/pull/76) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T17 | `issues.add` tool for agents | 2 | sonnet | T16 | ✅ | `claude/bim-t17-t18-issues-tool-board`, [#92](https://github.com/thanhtranarch/t3lab_harness/pull/92) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T18 | Issues board view | 2 | sonnet | T16 | ✅ | `claude/bim-t17-t18-issues-tool-board`, [#92](https://github.com/thanhtranarch/t3lab_harness/pull/92) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T19 | Excel export tool and report format | 2 | sonnet | T05 | ✅ | `claude/bim-t19-excel-export`, [#61](https://github.com/thanhtranarch/t3lab_harness/pull/61) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T20 | Skill "Excel → Revit parameters" | 2 | sonnet | T02 | ✅ | `claude/bim-t20-excel-to-revit`, [#58](https://github.com/thanhtranarch/t3lab_harness/pull/58) (on #56) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T21 | XLSX and DOCX as chat attachments | 2 | sonnet | — | ✅ | `claude/bim-t21-office-attachments`, [#79](https://github.com/thanhtranarch/t3lab_harness/pull/79) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T25 | Who on events: device and Windows user | 2 | sonnet | SUB, T01 | ✅ | `claude/bim-t25-who-on-events`, [#62](https://github.com/thanhtranarch/t3lab_harness/pull/62) (on #60) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T26 | Overlap of open change sets | 2 | sonnet | — | ✅ | `claude/bim-t26-t27-changeset-review`, [#83](https://github.com/thanhtranarch/t3lab_harness/pull/83) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T27 | Review guide for change sets (pure) | 2 | sonnet | — | ✅ | `claude/bim-t26-t27-changeset-review`, [#83](https://github.com/thanhtranarch/t3lab_harness/pull/83) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T28 | Review guide in the Revit change set panel | 2 | sonnet | T27 | ✅ | `claude/bim-t28-review-guide-panel`, [#90](https://github.com/thanhtranarch/t3lab_harness/pull/90) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T31 | Labs switch for non-BIM screens | 2 | sonnet | — | ✅ | `claude/bim-t31-labs-switch`, [#81](https://github.com/thanhtranarch/t3lab_harness/pull/81) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T32 | Tool rows in chat: all / failed / none | 2 | sonnet | — | ✅ | `claude/bim-t32-tool-rows`, [#75](https://github.com/thanhtranarch/t3lab_harness/pull/75) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T33 | Run summary: naming checks and discipline | 2 | sonnet | SUB, T08 | ✅ | `claude/bim-t29-t33-checks-summary`, [#89](https://github.com/thanhtranarch/t3lab_harness/pull/89) → in [#63](https://github.com/thanhtranarch/t3lab_harness/pull/63) | [B.7.3](b-task-cards.md) |
| T57 | User guide (`docs/user/`): Welcome page, then one page per feature as it ships | Now | haiku / sonnet | — | ✅ | 15 pages, in [#114](https://github.com/thanhtranarch/t3lab_harness/pull/114); one page per feature from now on | [docs/user/README.md](../docs/user/README.md) |

**Later, no full task yet** ([b-bim-focus.md](b-bim-focus.md), B.7.4): L1 Inbox · L2 BCF import · L3 project file
`.t3lab/project.json` · L4 audit log to the team folder · L5 review before apply for AutoCAD,
SketchUp, Archicad, Tekla · L6 prompt links. From the older plan ([a-product-status.md](a-product-status.md), A.6): P1 "Import
Claude Code subagents" is still open; P4 (Inbox) became L1; P2, P3, P5 and P6 are replaced by the
discipline profiles (B.4.3).
