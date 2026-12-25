# Appendix AK — UI review of 2026-12-24 (screenshots in en and vi, light and dark, 1440 and 390 px)

Owner request, 2026-12-24: review the UI and make it better. The app was run on recorded data and
every screen was photographed: 313 screenshots, in English and Vietnamese, dark and light, at
1440 and 390 px (one extra sweep at 960 px, the smallest desktop window). Status of each card is
in [tasks.md](tasks.md) (ids UI01–UI15).

The screenshots are not in the repository. A card names its screenshot as
`<screen>-<width>-<theme>-<lang>.png`, so anyone can make the same picture again with AK.2.

## AK.1 Verdict

The base is good: contrast, focus rings, the view shell and the empty states pass (AK.3). The weak
places are few and clear:

1. **The web shell at `/app`**, the first page a new user sees: almost empty, and its install step is a wall of text (UI03, UI04, UI05).
2. **Connections**: rows are cut in a narrow window, the Microsoft 365 page can be empty, inputs in cards cannot be seen (UI01, UI02, UI06).
3. **Microsoft 365 and Teams set-up** asks the user to type ids and paste secrets (UI08, UI09). This needs the Core and the owner.

There are 15 cards. **Wave 1 is UI01–UI07**: seven small fixes with no Core change and no new
design token. They are built in the next PR, right after the one that adds this file.

## AK.2 How to run the UI for a review

No Core, no Windows PC and no account are needed.

```text
pnpm install --frozen-lockfile
pnpm --filter @t3lab/protocol build
cd apps/desktop
VITE_DEMO=1 npx vite --port 5391 --strictPort
```

This is the "desktop-demo" entry of `.claude/launch.json`, on another port. Three pages work without a Core:

| Page | What it shows | Source |
|---|---|---|
| `/demo` | The full desktop app on recorded data | `apps/desktop/src/main.tsx:20-22`, `src/demo/start.ts` |
| `/app` | The web shell with "Use on desktop" | `src/webshell/pairing.ts:13-17`, `src/webshell/WebShellApp.tsx` |
| `/?web` | The pairing screen of the phone web app | `src/remote/pwa.ts:8-11`, `src/remote/RemoteApp.tsx:82` |

How the review was made:

- Playwright with Chromium, device scale 1, at 1440x900 and 390x844, dark and light, en and vi.
- Vietnamese comes from the browser locale `vi-VN`, because the demo's language setting is "system".
- The states of `/app` that need a Core were made with network mocks: a fake GitHub release list
  and `/download` for the install step, and a fake `http://127.0.0.1:47381/health` (`webApi`,
  `webPair`) for the "not paired" screen and the code screen.

**Not checked — [UNVERIFIED]:**

| What | Why |
|---|---|
| The real Windows install: the browser holding the file back, SmartScreen, the installer, the Shell's pairing tab | Only the page was seen, not a Windows PC |
| The Tauri window itself: title bar buttons, tray, mini window | The review ran in a browser |
| Microsoft 365, Outlook and Teams screens with a real account | The demo has no `microsoft.status` data; these were read from the code only |
| Contrast of placeholder text | The check reads real text nodes only |
| Text that comes from the Core. Example: "The Revit add-in installs on Windows only." stays English in the vi welcome screen | It is demo data, not the catalogue |
| Connections at 390 px in vi | The run timed out. The desktop window cannot be 390 px anyway: its minimum is 960 px (`apps/desktop/src-tauri/tauri.conf.json:20`) |

## AK.3 What is good already (measured)

| Area | Result |
|---|---|
| Contrast | On the web shell, phone pairing, Chat, Inbox, Today, Knowledge, Skills, Agents, Connections and 4 Settings sections, in dark and light, every text node is 4.5:1 or better. The only lower ones are disabled buttons (2.7:1 to 3.8:1), which WCAG leaves out |
| Focus | Every control reached with Tab has a 2 px outline with a 2 px offset (dark `#3FD0E8`, light `#0B8FAA`), as DESIGN.md "Elevation" says |
| Labels and size | No clipped button label at 1440 px in en or vi. No text under 11 px |
| View shell | The same on every rail view. The empty states of Knowledge name what is missing and give the button |
| Chat start | 1 click on a starter card, then Enter, to the first run |
| 390 px | The web shell set-up and the phone app both fit with no sideways scroll. Only these two matter at this width |

## AK.4 Rules

1. **Wave 1 stays inside `apps/desktop/src`**: TSX, `app.css`, `i18n/en.ts`, `i18n/vi.ts`. No Core or protocol change. Only tokens that exist.
2. **Never edit `design/t3lab-designsystem/`.** UI06 puts its rule in `app.css` with an existing token.
3. **Every new or changed string goes into both `en.ts` and `vi.ts`.**
4. **960 px is the smallest desktop window.** A card that fixes a width problem has a test or a manual check at 960 px.
5. **What is not allowed stays in view** (AE.2). UI12 may shorten the device rules; the "Never" line stays visible.
6. **Keys and sign-in stay on the PC.** UI08 and UI09 change how the user starts a sign-in, not where tokens are kept. No server-side key proxy.
7. **Nothing costs money** (QX1). The Entra app of UI08 is a free registration.
8. **One scope per PR.** Wave 1 is one PR ("UI review, wave 1"). UI08 and UI09 each get their own.

## AK.5 Cards

Size: **S** = under 1 hour of code, **M** = half a day to a day, **L** = more, or needs the Core.
Paths are under `apps/desktop/src/` unless they start with another folder.

### Wave 1: UI01–UI07 (built on branch `claude/ui-review-wave-1`; no Core change, no new token)

| Id | What is wrong | Where | Change | Size |
|---|---|---|---|---|
| UI01 | Connections, AI services: the status ("No key", "Connected") and the open arrow of every provider row are outside the window when it is under about 1250 px wide. Cause: one row with a long "Failed · …" status has `white-space: nowrap`; `.rl` is a grid with an `auto` column, so the column grows to 867 px and the main tile cuts it (`overflow: hidden`). Screenshots: `connections-01-ai-services-960-dark-en.png`, `connections-01-ai-services-390-dark-en.png` | `app.css:3100` (`.rl`), `:3101` (`.rl-group`), `:3115` (`.rl-status`); row markup `views/RowList.tsx:85` | `.rl { grid-template-columns: minmax(0, 1fr); }`, `.rl-group { min-width: 0; }`, `.rl-status { min-width: 0; }`. Add a test at 960 px with a long failed status | S |
| UI02 | Connections, Microsoft 365 is an empty page when `microsoft.status` does not answer: only the title and "Not available". No reason, no button. Screenshot: `connections-03-microsoft-365-1440-dark-vi.png` | `views/MicrosoftPanel.tsx:335` (the error is swallowed), `:398` (`if (!st) return null`) | Keep the error. Show one line ("Microsoft 365 did not answer" and the message) and a "Check again" button. Show a loading row while the first answer is on its way | S |
| UI03 | Web shell, app already running but the page is not paired: the main button still says "Use on desktop" (the app is installed; the action is "connect"). It is underlined like a link. The 6-digit field is too narrow: the placeholder shows "123 45". The disabled "Connect" beside it is hard to read. Screenshots: `webshell-05-unpaired-1440-dark-en.png`, `webshell-06-codepair-390-dark-vi.png` | `webshell/WebShellApp.tsx:141-143`; `webshell/CodePair.tsx:68-78`; `app.css:1404` (`width: 9ch` with 12 px side padding and letter spacing); strings `i18n/en.ts:4537`, `i18n/vi.ts:4534` | A new label for this state ("Connect" / "Kết nối"); `text-decoration: none` on `a.t3-btn` in `.webshell-setup`; field width `calc(7ch + 0.6em + 2 * var(--t3-sp-5))` or wider; send the code by itself when 6 digits are in | S |
| UI04 | Web shell first screen, the page a new user lands on: a 15 px title, one grey line and one small button in the middle of an empty 1380x840 tile. An empty 58 px strip at the left and 44 px at the top are the app's rail and title bar with nothing in them. No T3 mark, no word about what happens after the click, no file size or version, no language or theme switch (the phone pairing page has both). Screenshots: `webshell-01-idle-1440-dark-en.png`, `webshell-01-idle-1440-light-en.png`, `webshell-03-idle-windows-1440-dark-en.png` | `webshell/WebShellApp.tsx:66` (wraps in `.app`), `:132-155` (idle screen); `app.css:1386-1388`; the switch to reuse is in `remote/RemoteApp.tsx:86` | A full-page layout without the empty rail and title bar; the T3 mark (`views/Brand.tsx`); the title in `t3-display`; under the button the three steps that are already drawn later (Download, Install, Connect) and "v{version}, {size} MB, no admin rights"; EN / VI and theme switch in a corner. Version and size are already known (`latestInstaller()`, `WebShellApp.tsx:89-91`) | M |
| UI05 | Web shell "Open the installer" step is a wall of centred text: 6 blocks, about 95 words in en. The PowerShell text opens by itself, and the Edge "Keep" hint shows in every browser. The one thing the user must do (open the file in the downloads) does not stand out. In vi the block is 10 lines tall at 390 px. Screenshots: `webshell-04-install-1440-dark-en.png`, `webshell-04-install-390-dark-vi.png` | `webshell/WebShellApp.tsx:176-196`, `:213-225`; strings `i18n/en.ts:4544`, `:4559`, `:4561` | A left-aligned numbered list: 1 "Open {file} from your downloads", 2 "If the browser holds it back: menu, Keep" (shown only on Windows), 3 "T3Lab starts and this page connects by itself". "Download it again" and "Already installed? Open T3Lab" become two secondary buttons. The PowerShell command stays folded until the user opens it | M |
| UI06 | Inputs inside a card cannot be seen: `.t3-input` and `.t3-card` both use `--t3-surface-2`, and inputs have no border. On the Teams page the webhook field shows only its placeholder, and the security key field is an empty gap. The Microsoft 365 card uses the same classes [UNVERIFIED on screen: no demo data]. Screenshot: `connections-04-teams-1440-dark-en.png` | `views/TeamsPanel.tsx:80`, `:97`, `:158`, `:184`; `views/MicrosoftPanel.tsx:53`, `:62`, `:66`; the design-system rule is `design/t3lab-designsystem/harness.css:48`, `:90-93` (do not edit) | In `app.css`: `.t3-card .t3-input, .t3-card .t3-select, .t3-card .t3-textarea { background: var(--t3-surface-3); }` (an existing token) | S |
| UI07 | Today: the "Typed or dictated" picker is a raw browser `<select>` (a white box in the dark theme). It is the only unstyled control seen. Screenshots: `today-01-1440-dark-en.png`, `today-01-1440-light-vi.png` | `views/TodayBasics.tsx:54`; `app.css:2506` | `className="t3-select"` and `width: auto` in `.today-add-row` | S |

### Later: UI08–UI15

| Id | What is wrong | Where | Change | Size |
|---|---|---|---|---|
| UI08 | Microsoft 365 sign-in is not "one click". Unless an IT policy file sets them, the card asks the user to type an Entra client id (a GUID) and a tenant before Sign in is enabled, and shows a redirect URI to register. This is the main gap against "connect like Claude does". Read from the code only | `views/MicrosoftPanel.tsx:49` (`ready` needs a GUID), `:57-72`, `:83` | UI: one primary "Sign in with Microsoft" button; client id and tenant move under "Use your company's own app". It needs a default app id from the Core or the protocol, so it is a Core change. **The plan for this is in Appendix AI ([ai-one-click-connect.md](ai-one-click-connect.md)); UI08 is only the screen side of it and is built with the Appendix AI cards, not alone.** FS12 ([af-fewer-steps.md](af-fewer-steps.md)) covers only the IT policy file | L, owner |
| UI09 | Teams sharing needs two pasted secrets (a Power Platform webhook URL and a security key) and a public address of the PC. The page does not say that a signed-in Microsoft 365 account can already list channels and chats (Outlook card). Screenshot: `connections-04-teams-1440-dark-en.png` | `views/TeamsPanel.tsx:95-99`, `:158-190`; channel picker `views/MicrosoftPanel.tsx:187` | When Microsoft 365 is signed in, offer "Pick a channel" first and fold the webhook form under "Other way: webhook". Whether the Core can post through Graph is [UNVERIFIED]; a Core check comes first | L |
| UI10 | Lone ⓘ buttons: an ⓘ alone on its own line, with no label, in at least 8 places. DESIGN.md says the ⓘ sits "inside the heading, label or row it explains" (`DESIGN.md:481`). Screenshots: `connections-01-1440-dark-en.png` (above "CLAUDE"), `connections-01-ai-services-row-open-1440-dark-en.png` (under "KEY"), `settings-06-network-1440-dark-en.png` (under "In use now" and "Test a connection"), `connections-05-desktop-remote-1440-dark-en.png` | `views/ProvidersPanel.tsx:110`, `:589`; `views/KeyProviders.tsx:66`; `views/NetworkSettings.tsx:207`, `:214`; `views/AgentsPanel.tsx:393`; `views/WebChatsPanel.tsx:144`, `:231` | Move each ⓘ into the nearest heading or label (`<span className="t3-label">…<Info/></span>`), as `NetworkSettings.tsx:121` already does | M |
| UI11 | Connections, Desktop remote, Sessions: at 960 px the table is 40 px wider than the tile; the "Revoke" button and the "From" column are cut. Found by the 960 px sweep (no screenshot) | `views/WebChatsPanel.tsx:431` (`<table className="t3-table">`) | Wrap the table in a box with `overflow-x: auto`, or drop the "From" column under 1100 px | S |
| UI12 | Settings, Devices: the rules for a paired device are one grey paragraph of 3 lines (5 lines on a phone) with "Send: … Approve: … Never: …". The page head has a 40 px empty band. The summary line uses a hard-coded middle dot. Screenshots: `settings-07-devices-1440-dark-vi.png`, `settings-07-devices-390-dark-en.png` | `views/DevicesSettings.tsx:342-344` (`dev.scopesNote`), `:228` | A list of 3 label and value rows (Send, Approve, Never), or behind an ⓘ on "Paired devices"; "Never" stays in view (rule 5) | S |
| UI13 | Phone pairing page: the title is in capitals ("PAIR WITH YOUR PC"; DESIGN.md allows capitals only in `label-caps`). The instruction uses arrows as separators ("Settings → Devices", against `DESIGN.md:633`). "Pair with Microsoft account" is a plain text button under the code form, although the company account is the wanted way in. Screenshot: `remote-01-pair-390-dark-en.png` | `remote/RemoteApp.tsx:84`, `:102-118`; `i18n/en.ts:3161` | Sentence-case title; "open Settings, then Devices"; when the Core offers Microsoft pairing, show it as the first, bordered button and the code form second | S |
| UI14 | Skills: a skill's page has Duplicate, Edit and Delete, but no button to use it. The user must go to Chat and type `/name` (2 clicks and typing). Screenshot: `skills-01-1440-dark-vi.png` | `views/SkillsView.tsx:166-170`; the app state already has `setDraft` and `setView` (`App.tsx:384`) | A primary "Use in chat" button that opens Chat with `/name ` in the box. 1 click. No Core change | S |
| UI15 | Two small text issues. (a) Welcome side list in vi: the step meta is cut to "Mọi p…". (b) Middle dots: DESIGN.md says no middle dots (`DESIGN.md:633`), but the code has a shared `DOT` helper and uses it widely ("2 accounts · 2 apps", "Assistant · Mock"). One of the two must change (QUI1). Screenshots: `welcome-01-1440-dark-vi.png`, `chat-02-new-1440-dark-en.png` | `views/WelcomeView.tsx:311` (`welcome.metaAllVersions`); `views/Dots.tsx:1-3`, `views/ChatView.tsx:1496`, `views/ProjectBar.tsx:112` | (a) a shorter vi meta, or let the name wrap. (b) after QUI1: update DESIGN.md to allow one dot between facts, or replace the dots with commas | S, owner for (b) |

### Done when

| Id | Title | Done when | Needs the owner |
|---|---|---|---|
| UI01 | Provider rows keep their status at any window width | At 960 px every row of AI services shows its status and arrow; a test covers a long failed status | No |
| UI02 | Microsoft 365 page never empty | A failed or slow `microsoft.status` shows a reason and "Check again" | No |
| UI03 | Web shell: right label and a readable code field when the app already runs | The button says Connect, has no underline, 6 digits fit, and the code is sent at 6 digits | No |
| UI04 | Web shell first screen with brand, steps, size and language switch | `/app` with no Core shows the mark, 3 steps, version and size, EN / VI and theme; no empty strips | No |
| UI05 | Web shell install step as a short numbered list | At most 3 one-line steps in view; the Keep hint only on Windows; the command folded | No |
| UI06 | Inputs visible inside cards | Teams and Microsoft 365 fields have a visible box in both themes | No |
| UI07 | Today picker uses the app's select | No raw `<select>` in Today | No |
| UI08 | One-click Microsoft sign-in (screen side of Appendix AI) | With no IT policy, Sign in works with no typed id | Yes: register one multi-tenant Entra app (free); a default id in the Core. See Appendix AI |
| UI09 | Teams: pick a channel when signed in | Signed-in users set Teams up with no pasted URL | A check of what the Core can post comes first; then the owner decides |
| UI10 | No ⓘ alone on a line | Every ⓘ sits in a heading, label or row | No |
| UI11 | Sessions table fits at 960 px | Revoke is reachable at the smallest window | No |
| UI12 | Devices rules as a short list | No paragraph over one line under Paired devices | No |
| UI13 | Phone pairing page follows DESIGN.md, Microsoft first | Sentence-case title, no arrows, Microsoft button first when offered | No |
| UI14 | "Use in chat" on a skill | 1 click from a skill to the chat box with `/name` | No |
| UI15 | Middle dot rule and vi welcome meta | DESIGN.md and `Dots.tsx` agree; no cut meta in vi | Yes, for the dot rule (QUI1) |

### Order

| Wave | Cards | Needs |
|---|---|---|
| 1 (built, branch `claude/ui-review-wave-1`) | UI01–UI07 | Nothing |
| 2 | UI10, UI11, UI12, UI13, UI14, UI15 (a) | Nothing. Built with one small Core answer for UI13: the pairing page asks whether Microsoft pairing is offered |
| With Appendix AI | UI08 | The owner's Entra app and the Core's default id |
| After a Core check | UI09 | The answer to "can the Core post to Teams through Graph" [UNVERIFIED] |
| After QUI1 | UI15 (b) | The owner's choice |

## AK.6 Notes by screen (not ranked, no card)

| Screen | Note |
|---|---|
| Welcome | Four steps in the side list, one primary button per step, "Set up everything" in the side list. Clear. On a PC that is not Windows every design app row says "Windows only", five times; one line for the group would do. Not ranked: Windows is the target |
| Web shell | The flow is right: one button, then a bar with three steps. Clicks to a connected app on a new PC: 1 on the page, then open the installer from the browser's downloads, then nothing: the page follows by itself (`webshell/WebShellApp.tsx:19`, a poll every 3 s). The browser's "Keep" and Windows' own warning come on top [UNVERIFIED] |
| Chat | The start screen is clean. The placeholder is one long sentence (22 words) |
| Today | Dense but readable; the row buttons of FS02 are in place |
| Inbox | Fine |
| Connections | The list of 20 providers is clear at 1440 px. Apps & MCP is fine |
| Settings | 13 sections, search on top. General and Network start with an empty band of 40 to 80 px under the title when the page has no sub-line |
| Agents, Skills, Knowledge | Consistent |
| Desktop app at 390 px | Not ranked: the window's minimum is 960 px |

## AK.7 Open question for the owner

| Id | Question | Default if no answer |
|---|---|---|
| QUI1 | Middle dots. DESIGN.md says "Don't use middle dots or arrows as separators in text" (`DESIGN.md:633`). The code has a shared helper for exactly that dot (`apps/desktop/src/views/Dots.tsx:1-3`, "Ready · 3 members") and uses it in many places. Which one is right: (a) keep the dot between short facts on one line and change DESIGN.md, or (b) keep DESIGN.md and replace the dots with commas? DESIGN.md comes from the design-system repository, so (a) is a change there first | No change; UI15 (b) waits |
