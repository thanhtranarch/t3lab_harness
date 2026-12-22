# Appendix AE — Less text, buttons first, set up with one click

Owner request, 2026-12-22: review every function, show less text, work mainly with buttons, and
replace set-up by hand with a button that does it.

## AE.1 Review

- The English UI has 478 strings of 16 words or more. 36 page leads and about 60 fixed hints only
  explained how something works.
- Words in view, before → after UX01 and UX02: General 713 → 544, Local model 490 → 327,
  Assistant 362 → 247, Knowledge packs 439 → 364, Network 701 → 639, Devices 202 → 165.

## AE.2 Rules

- How it works: behind ⓘ (`<Info>`). States, errors, warnings, what leaves this PC and what cannot
  be undone: always in view, one short line.
- If the app can do a step, it is a button. An instruction stays only for what the app cannot do
  (a sign-in, a consent by the IT admin, a page of another company).
- One click never adds an AI key, opens this PC to the network, or turns on a cloud service. Those
  keep their own button and their own question.

## AE.3 Cards

| Id | What | Done when |
|---|---|---|
| UX01 | ⓘ button for page leads and fixed hints, in Settings, Connections and the panels | No page lead takes a line; warnings still show |
| UX02 | Set up everything also adds the model servers that run on this PC, and is in Settings → General | One click, a row per part, nothing added twice |
| UX03 | Second text pass: hints beside checkboxes and fields (Team, Local model, Network, Assistant, Permissions) and tables of guards | At most one line under a control |
| UX04 | Third text pass: Today, Models, Batch, Scheduled checks, Builder, Improve, Skills, phone app | Same rule |
| UX05 | Agents: install, with Node.js or uv when they are missing, then sign in, from one button | No "install it yourself" for an agent the catalogue knows |
| UX06 | Empty states get the button that fixes them (no rerank pack, no embedding model, no OCR, connector off) | No "go to Settings, then" text without a button |
| UX07 | Connect a phone: one button that picks Wi-Fi or Tailscale, starts it and shows the QR code | One click after the user agrees to open the PC to the network |

Next: UX03, then UX06.
