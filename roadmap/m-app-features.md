# Appendix M — App features and UI, after all waves (2026-12-08)

Owner request (2026-12-08): **hold the Store install (D10–D14) and focus on the app's features and
UI first; test later.** This wave takes the "later" items of B.7.4 that need no owner decision and
the open items the wave 8–9 agents reported. Rules: B.7.1; UI follows `DESIGN.md`; en + vi strings.

| Id | Title | From | Size | Tier |
|---|---|---|---|---|
| F01 | **Inbox**: one list of approvals, questions and finished subagent runs across chats and projects | L1, I2 | M | opus/fable |
| F02 | **BCF import**: issues from other tools (BCF 2.1 / 3.0 zip) into the issue board, with viewpoints and element ids | L2 | M | sonnet |
| F03 | **Project file** `.t3lab/project.json` in the project folder: discipline defaults, naming rule, checks; resolve order project → setting → default | L3, I6 | M | sonnet |
| F04 | **Prompt links** `t3lab://new?prompt=…`: open a prefilled draft in the app, never send by themselves | L6, I7 | S | sonnet |
| U01 | Artifacts: a frame with scripts off fills its space on the desktop; "Open as artifact" remembers its artifact after a reload; Vietnamese text for the sandbox check rows | A18, A16, A13 reports | S | sonnet |
| U02 | Web connector: change a connection's mode (Read-only / Ask) after Allow; `issues.add` from a website staged in the change set | W10 report | M | sonnet |
| U03 | Scheduled checks: live updates from Core events instead of polling; "Select in host" for every host that has a select tool | J07 report | S | sonnet |
| U04 | UI review pass: every view in demo mode (en / vi, light / dark, 860 px), checked against `DESIGN.md`; fix what is off | — | M | sonnet |
| U05 | Follow-ups U04 left open: spacing tokens, composer pickers, outlined warning cards (design decision), middle dots built in code, light-theme error red (token), scrolling tab rows at 860 px | U04 | M | sonnet |
| U06 | Connections list: grouping, short titles, one status rule, status logic fixes (owner: "messy") | owner 2026-12-08 | M | fable |
| U07 | Same layout in every tab, no jump on switch; tabs stay loaded, Connections shows last known status (owner) | owner 2026-12-08 | M | fable |
| U08 | Responsive phone and iPad: paired web app and pairing flow (owner) | owner 2026-12-08 | M | fable |

L4 (audit log to the team folder) waits for Q2 (privacy). U04 runs after the others.
