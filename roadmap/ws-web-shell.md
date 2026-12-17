# Appendix WS — Web shell at /app with a local Core

Owner's ask (2026-12-17, after V.5): "use on desktop mode tức là app web nhưng được pin như 1 app trên desktop
… web app chỉ là vỏ, muốn sử dụng thì phải click use on desk và down core và setup core … tiện cho việc tôi
update bản mới và thông báo bản update dễ hơn mà ko phải tải gói cài và khoá cứng".

Decision (QV7, replaces the "desktop only" half of QV6): the app's screens are a web app at
`https://harness.t3lab.space/app` that you can install (pin) like a desktop app. It is only the shell. The work
runs in the **local Core** on the PC, which **Use on desktop** downloads and sets up (per user, no admin). Keys
and work data stay on the PC, as QV6 said.

## WS.1 How it fits together

| Part | Where it runs | What it does |
|---|---|---|
| Web shell (`/app`) | Browser or installed PWA, served by the Cloudflare Worker | All screens. New UI ships on every deploy; no installer |
| Local Core | The PC, `127.0.0.1`, ports 47381 and 47391–47399 (not 47382, 47383, 47390: other listeners), then any free port | Chats, models, files, Revit and AutoCAD bridges, keys in use |
| Tauri Shell | The PC, in the background (tray, starts at login) | Starts and watches the Core, keeps keys in the OS keychain, installs Core updates, offline window as a fallback |

Pairing: the Shell opens `https://harness.t3lab.space/app#core=<base64url {id, token, port}>`. The fragment is
never sent to the server. The page keeps the pairing in `localStorage` (`t3lab.core`) and removes the fragment
from the address bar. Next time it finds the Core by asking `/health` on the known port, then on 47381 and 47391–47399, and
matches `webId`.

## WS.2 Security

- The web token (`t3ws_…`, in `<dataDir>/web-shell.json`) is accepted only:
  - from the origin `https://harness.t3lab.space` (plus `T3_WEB_ORIGINS`, https or loopback http, for tests);
  - on loopback.
- It gives the UI scope. The CLI token is refused from a web origin.
- CORS and the Private Network Access preflight are answered only for that origin.
- Keys:
  - The page sends a key once to the Core (`keychain.set`) over 127.0.0.1.
  - The Core passes it to the Shell (`T3_SECRET_SET`), and the Shell saves it in the OS keychain.
  - The key is never sent to the Worker, and the page cannot read it back (only `keychain.has`).
- The four new methods (`keychain.*`, `shell.updateNow`) are user-only and never allowed for a paired device.
- Known limit: the UI code comes from the web. If the site were taken over, its code could ask the Core to use
  the keys. The Cloudflare account and the repo are the trust root (2FA, protected `main`). The offline window
  (Tray → Open in a window) runs only the code shipped in the installer.

## WS.3 Updates

- **Web shell:** every deploy is live at once. The page checks `/version.json` every 30 minutes and shows
  **Reload** when the build changed.
- **Core and Shell:** the page reads the newest GitHub release every 6 hours. When it is newer than the Core,
  it shows **Update now**, which asks the Shell to download and install it (`shell.updateNow` →
  `T3_SHELL_CMD {"cmd":"update"}` → `updates::update_now`).
- The installer still exists, but you install it once. After that, updates come through **Update now**.

## WS.4 Tasks

| Id | What | Where |
|---|---|---|
| WS01 | Core: web token, CORS and PNA for the web origin, port range, `/health` with `webApi` and `webId`, pairing in the READY line | `packages/protocol/src/webShell.ts`, `apps/core/src/webShell/`, `api/server.ts`, `app.ts` |
| WS02 | Keys through the Core to the Shell's keychain; **Update now** from the page | `api.ts` (`keychain.*`, `shell.updateNow`), `webShell/relay.ts`, `core_process.rs`, `updates.rs` |
| WS03 | Web shell at `/app`: setup steps (download, connect, install the app), finding the Core, pairing from the link, the full app when connected | `apps/desktop/src/webshell/`, `main.tsx`, `core/client.ts`, `core/secrets.ts` |
| WS04 | Notices: new page build (Reload), new Core release (Update now) | `webshell/WebShellNotices.tsx`, `vite.config.ts` (`version.json`) |
| WS05 | Shell as Core host: UI mode web or window (default web), tray, starts at login (`--background`), `t3lab://web` | `src-tauri/src/webshell.rs`, `lib.rs` |
| WS06 | Site and Worker: Use on desktop → `/app`, PWA manifest starts at `/app`, service worker v2; the V07 dialog is removed | `apps/site/index.html`, `cloudflare/routes.mjs`, `scripts/build-web.mjs`, `public/sw.js` |
| WS07 | Owner: Cloudflare preview build command `pnpm build:web`; push a release tag so the installed Core has web support | — |
| WS08 | Mac: `/app` offers the `.dmg` and Mac steps on a Mac (AppImage on Linux); the Shell starts at login with a LaunchAgent (XDG autostart on Linux) and lives in the menu bar only; `release.yml` builds the Apple silicon `.dmg` and updater package again; `ci.yml` runs Shell and Core tests on macOS | `webshell/release.ts`, `WebShellApp.tsx`, `src-tauri/src/webshell.rs`, `lib.rs`, `.github/workflows/` |

## WS.5 Owner steps

1. Cloudflare → Workers Builds → the harness Worker → **Non-production branch build command**: `pnpm build:web`
   (the production one already is). Previews of PR branches fail until then.
2. Push a `v*` tag when ready (V05). Until a Core with `webApi` 1 is released, `/app` shows "Update T3Lab on
   this PC" for older installs.
3. Existing installs switch to the web shell by default. Tray → **Open in a window (offline)** keeps the old way.

## WS.6 Mac (owner, 2026-12-17)

Owner's ask: "app này có thể dùng cho mac ko?, tôi cần update cả giao diện và core cho mac".

- **Screens:** `/app` is the same web app on a Mac. On a Mac it offers the `.dmg` (Apple silicon, M1 or newer)
  and the Mac steps; on Linux the AppImage. No Intel Mac build (the knowledge worker has no x86_64 wheels).
- **Core and Shell:** the `.app` holds the Core with its own Node, as on Windows. In web mode it lives in the
  menu bar only (no Dock icon) and starts at login with `~/Library/LaunchAgents/vn.t3lab.harness.plist`. Keys
  go to the Mac Keychain. **Update now** installs the `.app.tar.gz` from `latest.json` (`darwin-aarch64`).
- **Revit and AutoCAD:** Windows only; the Mac shows them as "Windows only". APS / ACC works.
- **Release:** `release.yml` job `macos`. Without Apple secrets the app is unsigned: the first open needs
  System Settings → Privacy & Security → **Open Anyway** (macOS 15 and newer no longer
  take right-click → Open). Keychain items are tied to the app's signature: an unsigned app may ask for the
  Mac password to read its keys again after each update.
- **Not checked yet:** nothing here ran on a Mac. The CI job `mac` compiles and tests it on `macos-15`; the
  first tag builds the `.dmg`. Safari may block a `https` page from reaching `http://127.0.0.1`; Chrome and
  Edge allow it and can install `/app` as an app. Test on Safari before telling Mac users it works there.
