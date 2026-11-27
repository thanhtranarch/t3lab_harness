# Changelog

All notable changes to T3Lab Harness. Versions follow [semantic versioning](https://semver.org/).
The section of a version is its release notes: the release workflow copies it into `latest.json`,
so the app shows it in Settings → Updates. How to release: [docs/release.md](docs/release.md).

## [0.1.0] - 2026-11-27

First release: the MVP, "one useful chat with Revit".

- **Install and update without admin rights.** Per-user Windows installer and a portable zip, with a pinned Node runtime, the Core and the `t3lab` CLI inside. Settings → Updates checks for a new version only when you ask, or once a day if you turn that on; installing always needs a click and the app restarts afterwards. Updates are signed (Ed25519) and checked before they install. No telemetry; Settings → Network calls lists every kind of traffic.
- **Revit, read and write with review.** Add-in for Revit 2024–2027 over a named pipe: levels, grids, categories, families, parameters, sheets, views, schedules and the selection; select and zoom in Revit. Write tools (set instance parameters, rename sheets and views) only stage: a dry run shows each element and parameter before → after with Revit warnings, and Apply runs them as one Undo item. Several open Revit documents per chat, and batch runs over closed Revit files.
- **Phone approvals.** Pair a phone in Settings → Devices and use the installable web app to follow runs and answer approvals; off until you pair a device.
- **Drawings.** PDF sheet viewer with a sheet list from page labels, bookmarks and title blocks; pan, zoom, highlight a hit and send a marked region to the chat. OCR for scanned sheets with a local Python worker, installed only when you ask.
- **Knowledge.** Knowledge bases from project files and folders: keyword search, optional embeddings with hybrid search, citations that open the right page.
- **Providers.** Anthropic, OpenAI, Gemini, Ollama, LM Studio and any OpenAI-compatible server by URL, including an office GPU server. Models are listed from each provider at run time. A queue per local server with priorities.
- **External agents.** Your own Codex or Claude Code over ACP, off until you turn them on; their permission requests go through the same approvals. An opt-in `t3lab` CLI lets agents use the Harness tools.
- **Safety.** Run guards stop loops, repeating output, idle streams and runs that take too long. File change sets stage writes for review with a diff, Apply, Discard and Undo.
- **Chat.** Run summary and timeline per run, memories and a context meter with compaction, `/` commands and `@` mentions for project files and knowledge documents, image and PDF attachments.

Known limits: the installer and the exe are not code-signed yet, so Windows SmartScreen warns on the first install. The Revit add-in is a separate zip per Revit year; close Revit before you replace it.
