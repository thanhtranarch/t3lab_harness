# Appendix D — Welcome screen and project menu (T43–T47)

Asked by the owner on 2026-12-07 ("add this function, as T3 Code"), from screenshots of another
app. We take the ideas only: no names, logos or text from that app.

### D.1 Welcome screen (first run): T43, T44

**What the user sees.** A page in the chat's place until they press Start:

- **Agents.** The native Assistant with "Details"; a grid "Add more agents" where each agent has
  "Turn on" (or "Set up" when it needs a program first); "More agents" opens Connections → Agents.
- **BIM programs.** The T3Lab add-ins (Revit, AutoCAD, …) with "Set up", which opens Connections at
  the add-ins.
- **Projects.** "Find my projects" lists folders the user worked in with Claude Code or Codex; the
  user ticks the ones to add as projects. "Or choose a folder" picks one by hand.
- **Phone.** Pair a phone over Wi-Fi or Tailscale: a QR code, a pairing code and short steps.
- **Start** and **Start without an agent.** Both close the page. Settings → General has "Show the
  welcome screen" to open it again.

**Decisions.**

- No "share usage stats" checkbox: it would mean reading other apps' sign-in data, which the
  vendor terms forbid (`docs/architecture.md` 4.3).
- No vendor logos and no other product's names or text.
- Phone pairing uses the existing pairing (Settings → Devices) over Wi-Fi or Tailscale. No cloud
  sign-in.
- Shown once: the `welcomeDone` UI setting. An install that already has chats counts as done, so
  current users do not see it.

**"Find my projects" (`project.discover`, Core).** Reads the session history that Claude Code
(`~/.claude/projects/*/*.jsonl`, or under `CLAUDE_CONFIG_DIR`) and Codex
(`~/.codex/sessions/**/rollout-*.jsonl`, or under `CODEX_HOME`) keep on this PC,
only to learn the folders and each folder's git remote. Limits: 3000 files per source, the first
64 KiB of each file, 200 folders. It returns folder, name, sources, session count, last used,
whether the folder exists, the Harness project that already has it, and the git remote without
user name, password, query or fragment. No prompts, answers or sign-in data are kept or returned,
and nothing leaves the PC. UI only: phones and the CLI cannot call it (`DEVICE_NEVER_METHODS`).

**Files.** `packages/protocol/src/welcome.ts`, `ui.ts` (`welcomeDone`), `api.ts`
(`project.discover`, `core.info.hostName`); `apps/core/src/projects/discover.ts`,
`apps/core/src/ui/settings.ts`; `apps/desktop/src/views/WelcomeView.tsx`, `WelcomeParts.tsx`,
`App.tsx`, `core/appState.ts`, `SettingsView.tsx`, `app.css`, `i18n/en.ts`, `i18n/vi.ts`. Tests:
`apps/core/test/projectDiscover.test.ts`, `uiLanguage.test.ts`,
`apps/desktop/src/views/WelcomeView.test.tsx`.

### D.2 Project menu (title bar): T45, T46, T47

**What the user sees.** The folder chip in the title bar opens a menu with:

- the PC name and the project folder;
- **Open in** File Explorer (Finder, the file manager), VS Code or a terminal, as a split item: the
  main button uses the last program, the arrow lists the others. Only programs found on this PC
  are offered;
- **project scripts:** "+ Add project script" saves a named command (for example a pyRevit or
  Dynamo command, or a build); a click runs it.

**Rules.**

- The Core opens only the project's own folder, never a path from the request.
- A script runs only on the user's click, in a new, visible terminal window in the project folder.
  Agents never see or run scripts; paired phones and the CLI cannot call any project menu method.
- The IT policy `userTools: "off"` turns scripts off (no save, no run).
- Limits: 20 scripts per project, name 60 characters, command 2000 characters, one line.

**RPCs.** `project.openers`, `project.openIn`, `project.scripts`, `project.saveScript`,
`project.removeScript`, `project.runScript`. Scripts are kept in `project-scripts.json` in the data
folder; deleting a project drops its scripts.

**Open points.** The Windows command forms (Windows Terminal and Command Prompt quoting) are
tested in code only; a test on a real Windows PC is still needed.

**Files.** `packages/protocol/src/projectMenu.ts`; `apps/core/src/projects/menu.ts`,
`apps/core/src/api/server.ts`, `apps/core/src/app.ts`; `apps/desktop/src/views/ProjectMenu.tsx`,
`ProjectBar.tsx`, `app.css`, `i18n/en.ts`, `i18n/vi.ts`, `i18n/GLOSSARY.md`. Tests:
`apps/core/test/projectMenu.test.ts`, `apps/desktop/src/views/ProjectMenu.test.tsx`.

### D.3 Gaps against the T3 Code Welcome page (2026-12-07)

Compared with T3 Code's user guide page "Welcome page". Our page is described for users in
[docs/user/welcome-page.md](../docs/user/welcome-page.md). Vendor rules: `docs/architecture.md` 4.3.

| T3 Code has | We have | Task | Vendor rules |
|---|---|---|---|
| Per agent **Set up**: Install → Sign in (**Open** opens the vendor's page) → paste the code | **Install** (commands shown first, live log); the sign-in step is shown for the user's own terminal | T54: an **Open sign-in page** button that only opens the vendor's own page in the browser | Opening the vendor page is allowed. Pasting a code into T3Lab would relay the vendor's sign-in (rule 1): not planned |
| **Set up all** | One agent at a time | T55: **Install all** for the agents T3Lab can install (Install already takes a list); each notice is still read one by one (rule 5) | Allowed |
| **Add to PATH** for its CLI | The `t3lab` CLI exists, but nothing on the Welcome page | T56: show whether `t3lab` is on PATH and offer **Add to PATH** (per user, no admin) | Allowed |
| Import past conversations (30 days, 200 messages, 100 conversations per pass) | Projects only: folders and git remotes | QU1 first | Reading vendor session content sits next to their sign-in files (rule 2): only with a strict file allowlist, if at all |
| **Start without an agent**, reopen from Settings, phone QR | Same (Settings → General; Wi-Fi or Tailscale, no hosted route) | — | — |
