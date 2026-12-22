# Appendix AD — Desktop control (from Freefall)

Plan and cards, 2026-12-22. The owner asked to add the features of Freefall
(<https://github.com/walidboulanouar/freefall>, MIT, read at commit `67d3757`) to the Harness, and
allowed reusing its source.

## AD.1 What Freefall has, and what the Harness takes

| Freefall | Harness |
|---|---|
| Several models (GPT, Claude, Gemini), offline through Ollama | Already there |
| Sees the screen, uses the mouse and keyboard | **DC01–DC04**, Windows |
| Dry run | **DC01**, **DC02**: the default of every session |
| Instant emergency stop | **DC01**: Esc twice; also Stop in the chat and in Settings |
| UI elements by number instead of pixels, work in a background window | DC06 |
| Private mode (some windows left out of the picture) | DC07 |
| Confirm before send, delete, pay | DC08 |
| Drawing on the screen, voice, Linux and macOS | Not planned (voice was dropped before, QLM11) |

## AD.2 How it is built

- **Helper** (`apps/desktop/src-tauri/crates/desktop-control`, Rust): the Shell's exe started with
  `--t3-desktop-control --mode dry-run|live`, JSON lines on stdin and stdout. Capture, input, hooks,
  the line grammar and the plan come from Freefall (table in the crate's README). Ours: the session
  (`server.rs`) and the list of windows and shortcuts it never reaches (`guard.rs`).
- **Core** (`apps/core/src/desktop/control.ts`, `tools/desktopControl.ts`): one session at a time,
  bound to the run that started it. Tools `desktop_control.start`, `screenshot`, `act`, `stop`.
- **Approval:** `start` is on Auto's hard list, so it asks in every mode; that approval covers the
  session. `act` does not ask again: a card per click would make people press Allow without reading.
- **Who may not:** scheduled runs, A2A callers, websites, the CLI, phones (setting and Stop).
- **Off by default**; IT policy field `desktopControl`.

## AD.3 Known limits (said in the user guide)

- Screenshots go to the chat's model and stay in the chat's history.
- Nothing checks what a button does; the agent is only told to ask before it sends or deletes.
- A password field inside an ordinary program is not recognised.
- An elevated window cannot be controlled.

## AD.4 Cards

| Id | What | Done when |
|---|---|---|
| DC01 | Windows helper crate from Freefall, with its guard | Crate tests pass on Linux and Windows builds |
| DC02 | Core session, tools, approval, IT policy | Tests with a fake helper pass |
| DC03 | Settings → Desktop control (en, vi) with Stop | The section shows mode, session and last end |
| DC04 | User guide, IT guide, licence notice | In `docs/user/desktop-control.md` |
| DC05 | Try it on a real Windows PC: two displays, 125 % and 150 % scaling, Revit in front, Esc twice, a UAC prompt, a terminal | Every row of the test list passes, or has a fix |
| DC06 | UI Automation: elements by number, and work in a window that is not in front | An agent presses a button by its element |
| DC07 | Private windows: leave chosen programs out of the picture | A blocked window is black in the screenshot |
| DC08 | Ask before a click on send, delete, pay or share (from the element's name, needs DC06) | The card shows the button's name |

Next: DC05, on the owner's PC, before DC06 starts.
