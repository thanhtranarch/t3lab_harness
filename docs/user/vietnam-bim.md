# Vietnam BIM pack

A built-in knowledge pack with what T3Lab could confirm about BIM documents in Vietnam: a short summary in Vietnamese and English, a title index, a Vietnamese / English glossary of project terms, and a table of thresholds (when BIM is required) for a reviewer to fill.

It is a **draft**: a Vietnamese reviewer has not read it yet. Settings, Knowledge packs shows its review state, the day its sources were checked and the sources that are not confirmed.

## What is in it

- **Summary** (`documents/summary.md`): Decision 258/QĐ-TTg (17 March 2023, the BIM roadmap), Decision 348/QĐ-BXD (2 April 2021, Ministry of Construction guidance, which replaced 1057/QĐ-BXD of 2017), and TCVN 14177-1:2024 and -2:2024 (ISO 19650-1 and -2 adopted). Each with its source and the day it was checked.
- **Title index** (`documents/title-index.md`): the documents, who issued them, the date, and whether the number and date are confirmed.
- **Thresholds** (`documents/thresholds.md`): which projects must use BIM, from when. **Empty on purpose**: the numbers come from documents T3Lab could not read in the original. Until a reviewer fills it, the agent answers "not confirmed" and names the document to read.
- **Glossary** (`glossary/vn-terms.json`): abbreviations such as CĐT, TKCS, TKKT, TKBVTC, QĐ, NĐ-CP, with English expansions, and synonyms such as "chủ đầu tư" / "client". Knowledge search uses it to widen a question with the terms of the other language.

## Not included

Some claims were found in one source only and are **not** written as facts: Decision 1986/QĐ-BXD (said to be new general guidance, November 2026), Decree 217/2026/NĐ-CP (said to require BIM for some new works), and the dates of stage 2 of Decision 258/QĐ-TTg. The summary lists them under "Not included"; the agent says they are not confirmed.

## Ask the agent

In a chat, ask for example "Lộ trình BIM của Việt Nam là gì?" or "Which Vietnamese documents cover BIM?". The agent reads the pack with `rules.documents` and gives the pack version, its review state and the day the sources were checked. Legal documents are checked again every 6 months; when that day passes, the pack shows as stale and the agent says so.

TCVN standards are sold: the pack gives their numbers only. Load a bought copy into a company pack if you need the text.

## Fill the thresholds (reviewer)

Read the original documents, then copy the pack into your Team sync folder or the project's `.t3lab/packs/vietnam/` folder (a later layer replaces the built-in pack), fill the table in `documents/thresholds.md` with the document and article, the day you read it and your name, and set `review` in `pack.json` to `reviewed` with your name and the day.
