# t3-desktop-control

The helper behind the `desktop.*` tools (roadmap/ad-desktop-control.md). The Core starts the Shell's
own exe with `--t3-desktop-control` and talks to it in JSON lines (`src/server.rs`).

## From Freefall

Taken from <https://github.com/walidboulanouar/freefall> at commit
`67d375713405aab12cea4bc5eadab121d822af71` (MIT, `LICENSE-freefall`), folder `clients/`:

| File | Origin | Changed |
|---|---|---|
| `src/lines.rs`, `src/plan.rs` | `core/src/` | module paths |
| `src/safety.rs` | `core/src/` | without session modes and the confirm policy |
| `src/hooks.rs`, `src/keys.rs` | `windows/src/` | module paths |
| `src/frame.rs` | `windows/src/` | without the Private-mode composite |
| `src/win/monitor.rs`, `src/win/jpeg.rs` | `windows/src/win/` | module paths |
| `src/win/capture.rs`, `src/win/input.rs`, `src/win/probe.rs` | `windows/src/win/` | monitors only; Drive mode only; the guard's window check |

Ours: `src/server.rs` (the JSON-lines session), `src/guard.rs` (windows and shortcuts the agent never
reaches), `src/win/mod.rs`.
