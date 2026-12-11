# Appendix S — design language: motion, chat cards, first run and connectors

The owner's call on 2026-12-11: yes to all four proposals below. They change styling, corners and
motion only, inside the current window: title bar, icon rail, sidebar and main pane stay as they are
(the owner's rule, 2026-12-11). Colours, fonts and layout stay T3 Lattice ([DESIGN.md](../DESIGN.md)).
The ideas were studied from public material on chat apps; nothing is copied (no logos, fonts, CSS or
images of another product).

## S.1 Cards

| Card | What | Main files |
|---|---|---|
| DL01 | Motion tokens (`--t3-dur-enter` 160 ms, `--t3-dur-exit` 100 ms, `--t3-dur-disclose` 180 ms, `--t3-dur-panel` 200 ms); DESIGN.md Motion section; menus, popovers and dialogs fade + scale .97 → 1; composer radius 20 px, round send button, user message in a 14 px block; smooth stream (40 ms batches, each fades in 120 ms, auto-scroll stops when the user scrolls up). CSS and the Web Animations API only. | tokens.css, DESIGN.md, app.css, ComposerParts.tsx, ChatView.tsx |
| DL02 | One loop: the "running" label of the current step has a 1.6 s shimmer while the agent runs; it stops when the run ends and is off with reduced motion. | app.css, RunSteps.tsx |
| DL03 | Tool card: one 32 px row with a status dot, a verb sentence ("Read 14 doors in Revit 2"), count and time; runs of steps grouped; opens in 180 ms with args as a key/value table and raw JSON under "Raw". Approval card: a plain sentence, the scope, Details, keys A (Allow once) and D (Deny) only while the card has focus; no amber border round the card, no middle dot. | RunSteps.tsx, core/steps.ts, PermissionCard.tsx, ApprovalsDock.tsx, i18n |
| DL04 | First run in four steps (AI, Design apps, Project, Start) with the steps in the sidebar and the current step in the main pane; every installed version of each design app is found and connected, with no version picker. | WelcomeView.tsx, WelcomeParts.tsx, i18n |
| DL05 | Connector catalogue and detail page in the main pane of Connections → MCP services (no dialog), Connecting → Connected states, per-tool permissions Always allow / Ask / Block. Built on the ConnRow of the Connections UI work. | McpCatalogPanel.tsx, HostAddinsPanel.tsx, PermissionsSettings.tsx |
