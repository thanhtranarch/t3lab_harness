# T3Lab Harness user guide

This guide explains how to use T3Lab Harness, one page at a time. It describes what the app does today. For how it is built, see [docs/architecture.md](../architecture.md); for plans and status, see [roadmap/](../../roadmap/README.md).

The same pages are on the web at https://harness.t3lab.space/docs/ (built from these files by `scripts/build-docs.mjs`).

Pages marked "(not written yet)" are planned and have no link yet.

## Getting started

- [Welcome page](welcome-page.md)
- [Features: one switch for each function, what OFF does and why a switch can be locked](features.md)
- [Install and update: the one-line install, automatic updates and Restart to update](install-and-update.md)
- [Add a model: API keys, local servers and cloud accounts](models-and-providers.md) (also: [Sign in with ChatGPT, off until T3Lab registers with OpenAI](models-and-providers.md#sign-in-with-chatgpt-off-for-now))
- [Free local model: packs, loading, model slots and local-only projects](local-model.md)
- [Retrain and roll back the local model](local-model-retrain.md)

## Everyday work

- [Agents: the Assistant, Your Codex, Your Claude Code and others](agents.md)
- [Agent teams: a lead, its members and the BIM coordination template](agent-teams.md)
- [Chat and the composer: commands, mentions and keyboard shortcuts](chat.md)
- [Several agents in one chat: Ask each, Compare, Lead decides, Pipeline](several-agents.md)
- [Permissions and approvals (Auto, Accept edits)](permissions-and-approvals.md)
- [Desktop control: let an agent see the screen and use the mouse and keyboard (Windows)](desktop-control.md)
- [Change sets: review before anything is written](change-sets.md)
- [Prompt links: open a draft from a t3lab:// link](prompt-links.md)
- [Improve the harness: better instructions and tool guidance, with evidence](improve-harness.md)
- [Activity (audit log)](audit-log.md)
- Knowledge and memory (not written yet)
- [Teams and SharePoint files as a knowledge source (OneDrive sync folder)](teams-files-as-knowledge.md)

## BIM programs (Revit, AutoCAD ...)

- The Revit and AutoCAD add-ins (not written yet)
- [Issues: a task board for problems in a model](issues.md)
- [Model health: rules, score and trend for a Revit model](model-health.md)
- [File naming and CDE states (ISO 19650)](naming-and-cde.md)
- [IDS: information requirements on IFC models](ids.md)
- [ISO 19650 checklists and templates](iso19650.md)
- [Import Model Checker check sets](model-checker.md)
- [Vietnam BIM pack](vietnam-bim.md)
- [Revizto: read clashes and make a fix plan](revizto.md)
- Drawings, models and clashes (not written yet)

## Projects and skills

- Projects and project folders (not written yet)
- Skills (not written yet)
- [Artifacts: reports, tables, charts and pages made in a chat](artifacts.md)
- [Drawing-set skills (Revit views and sheets)](drawing-set-skills.md)
- [Scheduled checks and "Needs you"](scheduled-checks.md)
- [Project file: settings the team shares](project-file.md)
- [Share what you learn with the team](team-learning.md)
- [Project assistant: Today, zones and task cards](project-assistant.md)

## Phone and sharing

- [Phone: pair a device and approve from it](phone-pairing.md)
- [Microsoft 365: sign in, Outlook in Today, and phone pairing](microsoft-365.md)
- [Ask a project from a Teams channel (outgoing webhook, read-only)](teams-questions.md)
- [Hỏi dự án từ một kênh Teams (tiếng Việt)](teams-questions-vi.md)
- Team sync (not written yet)

## Desktop remote (claude.ai, ChatGPT, Gemini)

- [Desktop remote: turn on, public address, Allow, Read-only and Ask, Revoke](web-chats.md)
- [Gemini custom apps](gemini-custom-apps.md)

## Other agents and apps

- [The t3lab command: let other agents and apps use T3Lab tools](t3lab-cli.md)

## Problems

- [Diagnostics: logs, DevTools and the artifact sandbox check](diagnostics.md)

## Admin (IT policy)

- IT deployment and the policy file (not written yet; see [docs/it-deployment.md](../it-deployment.md))
