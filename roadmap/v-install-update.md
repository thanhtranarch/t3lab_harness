# Appendix V — Install from the command line, and update with one button

Owner request (2026-12-09): "cho phép cài app qua cli, ngoài ra cần nút update hoặc restart to
update để tự động cài bản mới nhất". The user wants to:

1. install the app with one command;
2. have the app get the newest version by itself and show an **Update** / **Restart to update** button.

## V.1 What exists

- **Updater in the shell:** `apps/desktop/src-tauri/src/updates.rs` and `views/UpdatesPanel.tsx`.
  - It already has Check for updates, Download and install, the Ed25519 check, the stop-runs-first rule, the stable/beta channels, the policy switch and the portable link.
  - It is **off in every build**. There is no endpoint (`plugins.updater.endpoints: []`) and the public key is the placeholder `REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY`.
- **Release scripts:** `scripts/release-lib.mjs`, `release-manifest.mjs` (makes `latest.json`), `release-check.mjs`, `release-local.ps1` and `winget-manifest.mjs`.
  - They assume a web host (R2) that was never set up.
  - The repository has **no GitHub Release yet**.
- **The repository is public now** (checked 2026-12-09). Two things follow:
  - GitHub-hosted Actions minutes are free.
  - Release assets download without a token.
  - So GitHub Releases can be the update host at no cost. This changes the 2026-12-02 decision "no release workflows", which was about paid minutes and a private repository.

## V.2 Decisions (full delegation, defaults taken; see decisions.md QV1–QV5)

| Id | Question | Default |
|---|---|---|
| QV1 | Where do updates and installers live? | **GitHub Releases of this repository.** Stable endpoint: `https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json`. Beta: the assets of one moving pre-release with the tag `channel-beta`. No R2, no cost. |
| QV2 | Who builds a release? | **A release workflow on a `v*` tag** on GitHub-hosted runners. The Windows job comes first; macOS and Linux follow as later jobs. `release-local.ps1` stays as the fallback. Builds stay unsigned (Authenticode, QX1). Update packages are always Ed25519-signed with the updater key from repository secrets; without the key the workflow stops. |
| QV3 | How automatic is an update? | **Check at start and every 24 h, on by default.** The download runs in the background, and when it is verified the app shows **Restart to update**. Installing always needs that one click. It never interrupts a run: the existing wait/stop rule applies. Settings has a switch "Update automatically", and the IT policy `updates` can turn it off. Portable builds only show a link. This replaces "off by default, a check needs consent": the owner asked for automatic updates. |
| QV4 | What is "install from the CLI"? | **One line per OS, no admin.** Windows: `irm https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/install.ps1 \| iex` (per-user silent install after a SHA-256 check; `-Portable` unzips instead). macOS and Linux: `curl -fsSL …/install.sh \| sh`. Both scripts are release assets and also live in `scripts/install/`. winget (D08) stays a later option. |
| QV5 | Owner steps | (1) Make the updater key with `pnpm --filter @t3lab/desktop tauri signer generate`. (2) Add the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and the variable `TAURI_UPDATER_PUBKEY`. (3) Push a tag such as `v0.2.1`. |

## V.3 Flow

```
tag v0.2.1 ──► release.yml (windows-latest)
                 build-windows.ps1 (+ updater signatures from secrets)
                 release-manifest.mjs → latest.json (asset URLs on github.com/…/releases/download/v0.2.1/)
                 GitHub Release v0.2.1: setup.exe, setup.exe.sig, .msi, portable zip,
                                        latest.json, install.ps1, install.sh, SHA256SUMS.txt

user PC: irm …/latest/download/install.ps1 | iex  → setup.exe /S → app

app start / every 24 h ──► GET …/releases/latest/download/latest.json
   newer? ──► download + verify Ed25519 in background ──► "Restart to update" (rail + Settings)
   click  ──► wait for or stop runs ──► install ──► relaunch on the new version
```

## V.4 Tasks

| Id | Task | Model | Needs |
|---|---|---|---|
| V01 | Release workflow on GitHub Releases: `release.yml` on `v*` tags; `latest.json` with GitHub asset URLs; the updater endpoint and the beta channel point at GitHub; `allowed_link` accepts the github.com release download and its asset redirect; release-check refuses a release without the key | opus | — |
| V02 | Automatic update in the app: check at start and daily (on by default, policy can turn it off), background download and verify, **Restart to update** in the rail and in Settings → Updates, install and relaunch | opus | — |
| V03 | Install scripts `scripts/install/install.ps1` and `install.sh` (latest or `-Version`, SHA-256 check, per user, `-Portable`), tests, attached to the release by V01 | sonnet | — |
| V04 | Docs: user page "Install and update", README install section, release.md, it-deployment.md, CHANGELOG | haiku | V01–V03 |
| V05 | Owner: updater key, secrets and variable, first tag | owner | V01 |

## V.5 Desktop only, two buttons (owner, 2026-12-17)

> Changed the same day: QV7 makes the app a web shell at `/app` with a local Core, and the V07 dialog is
> replaced by `/app`. Keys still stay on the PC. See [ws-web-shell.md](ws-web-shell.md).

Owner's ask: "khi click use on desktop sẽ tải và cài toàn bộ gói cài đặt và chỉ hoạt động trên desktop,
ko dụng đến web nữa", and "đặt key ai hay mọi thứ ở desktop, ko đưa lên web, vì nó là cá nhân".

Decision (QV6): the harness stays a desktop app. It does **not** become a web app with keys on the
Cloudflare Worker (the t3lab_communication way). AI keys stay in the OS keychain (`src-tauri/src/secrets.rs`);
projects, chats and models stay on the PC. The website is only the site, the demo, the docs and the way in.
After the install the app does not need the website, and it adds no Worker requests: installers, add-ins and
updates come from GitHub Releases, the search model from Hugging Face.

| Id | What | Where |
|---|---|---|
| V06 | **Set up everything** under the setup steps: one click installs, one after another, the Revit and AutoCAD add-ins (missing or old), the knowledge worker (file reader) and the local search model; a row per part (waiting, installing with %, ready, skipped with the reason, failed); a failure does not stop the next part. AI keys are not part of it | `views/setupAll.ts` (+ test), `views/SetupEverything.tsx`, `SetupNav` |
| V07 | **Use on desktop** on the site (nav, hero, statement): a dialog with three steps, **Download for Windows** (the per-user setup exe of the newest release, read in the browser from GitHub's public API; the releases page when there is none) and **Open the app** (`t3lab://open`, which only brings the app to the front) | `apps/site/desktop.js` (+ `scripts/test/site-desktop.test.mjs`), `apps/site/index.html`, `core/navLink.ts` |

Until V05 (the first `v*` release) is done, **Download for Windows** opens the releases page.

