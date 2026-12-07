# Decisions

Questions for the owner. **When one is answered, move its row to "Answered"** with the date and the
answer, and change the rows it blocks in [tasks.md](tasks.md). Full text of Q1–Q8:
[b-bim-focus.md](b-bim-focus.md), B.9.

## Open, most urgent first

| # | Question | Blocks | Default if no answer |
|---|---|---|---|
| Q3 | When will a Revit MCP release with **review before apply** come out (`preview_token` on write tools)? v1.0.0, pinned on `main`, has only report-only `dry_run` on 7 tools. | T12; review before apply for Revit writes | — |
| QU1 | Welcome page: import past Claude Code / Codex conversations (not only project folders)? It means reading their session files next to their sign-in files (vendor rule 2). | — (a future task) | No; projects only |
| QS1 | Drawing sets: what is the office naming for view names and sheet numbers? (I.3) | S01 defaults | Defaults in I.3; every skill takes them as arguments |
| QS2 | May we add section, interior elevation and callout creation to the Revit add-in (`t3lab_mcp-revit`), and in which release? | S02, S03 | Yes, in the release after 1.2.0 |
| QW3 | Web connector: which public address first: Tailscale Funnel, own domain with Cloudflare Tunnel, or a company reverse proxy? | W01, W05 | Tailscale Funnel, plus the field "an address I have" |
| QW4 | Web connector: which plans will you test with? (ChatGPT: Pro is read only, Business has writes, Plus not verified) | W01 | Claude first; ChatGPT with the plan you have, read tools only |
| QP1 | Providers page: one list for model accounts and agents together, or two sections with the same layout? | P03, P04 | Two sections |
| QP3 | Providers page: may it start checks by itself when it opens? | P03, P04 | No; on a click ("Check all") |
| QP4 | Agent runtime: generic "program path + environment variables", or named rows per vendor program? | P02, P05 | Generic rows only |
| QP5 | Do you need plan limits or "credits left" on the providers page? | P05 | No (vendor rule 2); we show our own run and token numbers |
| QD1 | Publisher shown to users: the company (legal name) or you as an individual? | D03 | The company |
| QD2 | Budget per year for code signing? | D03 | About US$400 a year, one OV certificate, no EV |
| QD3 | Signing key on a USB token at the release PC, or the CA's cloud signing? | D03, D04 | Cloud signing if the price is close; else the token |
| QD4 | List the app in the Microsoft Store? | D06, D07, D09 | Yes: EXE listing first; MSIX only if D09 says go |
| QD5 | May the installer be listed in winget (public) while the repository is private? | D08 | Yes, after the first signed release |
| Q1 | "Teams + tasks": is a Microsoft Teams channel webhook enough at first? Where do tasks live? | T22–T24 | Webhook posts; tasks are Harness issues with Excel and BCF export |
| Q7 | Which programs does each team use, which versions, which first? | T07 (`hosts`) | ARC → Revit, Archicad, SketchUp, AutoCAD; CnS → Revit, Tekla, AutoCAD; MEP → Revit, AutoCAD; Prefab → Tekla, Revit, AutoCAD |
| QA1 | Artifacts: may `html` artifacts run model-written JavaScript inside the sandbox? | A04, A08 | Yes, with a Settings switch |
| QA2 | Artifacts: should the tools ask before making an artifact? | A06 | No, in every mode; a deny rule still works |
| QA3 | Artifacts: is Mermaid worth about 3 MB more in the installer? | A11 | Yes, loaded only when a diagram is shown |
| QA4 | Artifacts: per chat, or one list per project from the start? | A06 | Per chat now (project id is stored) |
| QA5 | Artifacts: keep the word "Artifact" in Vietnamese? | A09 | Keep "Artifact" |
| QA6 | Artifacts: add Playwright as a dev-only tool to run the probe in CI? | A13 | Not now; probe by hand before each release |
| Q2 | One Harness per PC, or one shared server? May the audit log go to the team folder? | L4 | One per PC; audit stays on the PC |
| Q4 | Agree with the freeze list (A2A, group chat, router screen, vector map behind "Labs")? | T31 | Freeze as in B.4.3 |
| Q5 | Are the four disciplines right? Which Revit categories and parameters does each team own? | T07, T29 | Our guesses |
| Q6 | Can you run `pnpm eval:bim` on one cloud and one local model, and add 10 real questions? | Phase 1 measure (d) | — |
| QW5 | May a website ever propose changes, or read-only for good? | W10 | Read-only now; writes later, Ask only |
| QW6 | May a paired phone approve a website's write? (A new connection is always allowed at the PC only) | W10 | Yes |
| QW7 | Web connector: which tool sets are on at first? | W02 | Knowledge, drawings/PDF, Excel, issues on; project files and Revit read off |
| QW8 | Web connector: daily data limit per connection | W02 | 2,000,000 characters |
| QW9 | Gemini: wait, or work on it now? | — | Wait; keep the API key route |
| QW10 | Web connector: name in the UI | W08 | "Web chats" / "Chat trên web" |
| QP2 | Should a model account have an on/off switch too (keep the key, hide it from the model picker)? | later task | Not now |
| QP6 | Per-project provider settings (the "for project … on PC …" line)? | — | Later, with L3; now a caption with the PC name |
| QD6 | Also a PowerShell one-line install for the desktop app? | — | No; winget covers it |
| QD7 | Is there a group legal entity in a country that Artifact Signing accepts? | G option A | No. If yes, use Artifact Signing (about US$120 a year) instead of OV |
| QD8 | When the repository opens: apply to SignPath Foundation (free signing for open source)? | G option I | Decide at the open-source release |

## Answered

| # | Question | Answer | Date |
|---|---|---|---|
| QM1 | Pin each T3Lab MCP to one release, or install the newest? | Install the **newest release** of each MCP repo (Revit, AutoCAD, SketchUp, Archicad, Tekla), tracked continuously; no fixed pin. Safety kept: GitHub's published SHA-256 digest, zip checks, the protocol handshake. `addins.lock.json` stays only as the offline / no-network fallback. Task T58 | 2026-12-07 |
| QL1 | Sign in to T3Lab with a Google account? | No. The app stays local with no user accounts and no sign-in. Gemini keeps using an API key (no vendor sign-in, rules 1 and 9). Revisit only if a shared server (Q2) is chosen | 2026-12-07 |
| Q3a | First releases of SketchUp, Archicad and Tekla MCP? | Released; all five T3Lab MCP are v1.0.0 (#52, #53). Q3 now asks only about review before apply | 2026-12-07 |
| QW2 | Is T3Lab Harness open source or a commercial product? | Open source, opened when the product is finished (until then the repository stays private) | 2026-12-07 |
| Q8 | May we plan the repository `thanhtranarch/t3lab_mcp-tekla`? | Yes: the repository exists; its catalogue entry (T37) is on `main` through #46 | 2026-12-07 |
| D1 | Push the five wave-1 code branches (T01–T05) as five draft PRs? | Yes: PRs #47–#51 | 2026-12-07 |
| QW1 | Web chats: (a) chat on claude.ai / chatgpt.com and let the site use the Harness tools (connector), or (b) pick those plans as a model inside the Harness? | (a) connector. Design in Appendix F; build W01–W12 | 2026-12-07 |
