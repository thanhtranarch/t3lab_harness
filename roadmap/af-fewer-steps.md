# Appendix AF — Fewer steps: less clicking and typing in daily work

Owner request, 2026-12-23: review every part of the app, then split the work so that using it takes
fewer steps. Appendix AE was about less text; this one is about clicks, typing and page switches.

## AF.1 Review

Four reviews read the code and counted clicks and typed fields per common job (chat; set-up and
connections; BIM work; planning, automation and phone). The counts come from the code, not from
watching users. Not read closely: MCP catalogue, extensions, disciplines, Knowledge settings, and the
Network, Permissions, Team and Assistant settings.

## AF.2 Rules

- AE.2 still holds: one click never adds an AI key, opens this PC to the network or turns on a cloud
  service.
- Approvals stay a click of the user's own. Nothing approves, applies, sends or answers by itself.
- Remembered values stay on this PC, and a remembered cloud model never wins in a "local only" project.
- Run again and Duplicate open a filled form; they do not start the work.

## AF.3 Cards

| Id | Wave | What | Steps before → after |
|---|---|---|---|
| FS01 | 1 | Chat: message box has focus, last project, no empty chats, last model for a new chat, project name from the folder | Open and type in the usual project: 3 clicks → 0 |
| FS02 | 1 | Today: Accept and Done on the row, Mark all read. Inbox: type an answer, Open goes to the card. Phone: count on Approvals | Finish a task: 3 clicks → 1 |
| FS03 | 1 | Revit review: select failed elements, remember the guide, leave out a stop in one request | Find a failed element: about 4 actions → 1 |
| FS04 | 1 | Clashes: select all shown, export only the issues made. Issues: suggestions and bulk edit | 200 clashes without groups: 200 ticks → 1 |
| FS05 | 2 | Status refreshes when the window comes back; provider links open the right account | Check an add-in: 2 clicks → 0 |
| FS06 | 2 | First set-up: add the first key in the wizard; turn an agent on where its install ends | First key: about 6 clicks, 2 pages → 1 click and a paste |
| FS07 | 2 | Chat: Retry a failed run, edit and resend the last message | 4–5 actions → 1 |
| FS08 | 2 | Batch and recipes: Run again with the last values; Batch starts in the project folder | Batch: 4–6 clicks and 1–3 fields → 2 clicks |
| FS09 | 3 | Ctrl+K: go to a project, chat or view; search in Settings | Old chat: 3 clicks → a few letters |
| FS10 | 3 | Scheduled checks: title made for you, last agent step, Duplicate. Knowledge: ask in chat from the search | Schedule: 1 typed field → 0 |
| FS11 | 3 | Scanned tables: accept all with nothing to check, export in one file | 30 tables: 60 clicks → 2 |
| FS12 | 3 | Microsoft 365 and Autodesk app ids from the IT policy file | 2 typed fields for each user → 0 |
| FS13 | 4 | T3Lab Lite (pyRevit, with the T3Lab Assistant) in Design apps: bridge and Python found by themselves | MCP server typed by hand → 1 click |
| FS14 | 4 | Microsoft and Autodesk sign-in apps shipped with the build (`core/sign-in-apps.json`, written from the variables `T3_MS_CLIENT_ID` and `T3_APS_CLIENT_ID`); order: policy, user, build | 1–2 typed fields → 0 |
| FS15 | 4 | Open in WhatsApp (wa.me) for the message of an assigned task; the person sends it | Copy, switch, paste → 1 click |
