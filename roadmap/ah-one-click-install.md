# Appendix AH — Install and connect with one click

Owner request, 2026-12-24: make **Use on desktop** install and connect with one click, and say whether
the parts can be hosted in several places. Two studies were made on 2026-12-24: a trace of the code, and a
reading of vendor pages with a separate fact check. This file is the merged plan. Status of each card is
in [tasks.md](tasks.md) (ids OC01–OC15).

Fixed rules used here: no paid signing and no money (QX1); keys and personal data stay on the PC in the
local Core, no key proxy on a server (QV6, QV7); per-user install, no admin; company Microsoft 365
account; one scope per pull request.

Marks: **[UNVERIFIED]** = not checked on a vendor page or on a real PC. **[ASSUMPTION]** = a design idea
or a conclusion of ours, not a sentence from a source. **Nothing in this file was run on a Windows PC or a
Mac.** Every number of clicks in an OS or browser dialog is [UNVERIFIED] until OC10.

## AH.1 Verdict

1. **Today it is not one click.** A new Windows user in Edge meets about 11 to 13 clicks and 3 warnings
   between `/app` and a connected app (AH.3).
2. **No wording, no page design and no way of splitting the download removes the warnings.** Only a
   trusted signature or the Microsoft Store does (AH.5). We have no signature (QX1).
3. **The one free route that Microsoft itself documents as free of SmartScreen warnings is the Store
   (MSIX)**, with the Store web installer badge on our page. It is on hold today (D11–D14). The expected
   count is 3 clicks; that count and "no browser hold" for the Store's small installer are [UNVERIFIED].
4. **A second free idea:** install only files that someone else already signed (`node.exe` from OpenJS)
   plus our JavaScript ("light Core"). It needs one pasted command. Whether it passes Smart App Control
   has no source for or against: one test on a real PC decides (OC07).
5. **The cheapest fix is not about the download.** Chrome asks a new permission before a page may reach
   `127.0.0.1`. Our page asks at page load, with no text, and cannot tell "blocked" from "not installed".
   Every route needs this fixed first (OC01).
6. **Yes, the parts can be hosted in several places** (AH.4). It gives a smaller first download, a retry
   per part and a faster "connected". It does not remove a warning.

## AH.2 How it works today (code, read 2026-12-24)

| Step | What happens | Where |
|---|---|---|
| Site → `/app` | Three plain links | `apps/site/index.html:559`, `:580`, `:595` |
| `/app` opens | Looks for a Core at once and every 3 s: `fetch("http://127.0.0.1:<port>/health")` on the saved port, 47381 and 47391–47399. Any failure counts as "no Core" | `apps/desktop/src/webshell/WebShellApp.tsx:19`, `:26-36`; `pairing.ts:73-98` |
| Find the installer | In the browser, from GitHub's public API (`releases/latest`, then the list) | `webshell/release.ts:8-10`, `:49-72` |
| **Use on desktop** | Downloads through the site (`/download/<tag>/<file>`, the Worker streams from GitHub Releases) with a progress bar, then saves a Blob with a scripted click. On failure the tab goes to the GitHub file | `WebShellApp.tsx:97-120`; `install.ts:28-66`; `cloudflare/routes.mjs:31`; `worker.mjs:43-56` |
| Command (WS10) | Windows only, folded: `$env:T3LAB_VERSION='<v>'; irm https://harness.t3lab.space/install.ps1 \| iex`. The script reads GitHub's API, checks SHA-256, runs the setup with `/S` | `install.ts:77-79`; `scripts/install/install.ps1:25`, `:37-66`, `:86` |
| Installer | One unsigned NSIS file, per user, no admin: Shell, Core, Node, CLI, uv, knowledge worker, offline UI. 0.2.1-beta.3 is 50,587,624 bytes | `src-tauri/tauri.conf.json:34-40`; `tauri.bundle.conf.json:4-13` |
| First start | Turns on start at login, shows no window, waits for the Core, opens `https://harness.t3lab.space/app#core=<pairing>` in the **default browser** | `src-tauri/src/lib.rs:346-368`, `:634-646`; `webshell.rs:59-69` |
| Pairing | The new tab saves the pairing; the first tab picks it up at its next look. Result: **two tabs**. Another browser or profile: a 6-digit code (WS09) | `pairing.ts:47-56`; `CodePair.tsx` |
| After | **Set up everything** (V06) is one click; add-ins come from `t3lab_mcp` releases "only on the user's click"; Revit and AutoCAD are restarted by the user | `views/setupAll.ts`; `apps/core/src/hosts/install.ts:1-24` |
| Pin as app | No button in the web shell. `beforeinstallprompt` is used only by the phone page | `apps/desktop/src/remote/pwa.ts:39` |
| Mac | No release has a `.dmg`, so the button ends in "No installer is published yet". The site does not serve `/install.sh` | `WebShellApp.tsx:100-105`; `scripts/build-web.mjs:58` |

Already automatic: finding the installer, the download, the per-user install, starting the Core, opening
the pairing tab, saving the pairing, start at login, later updates.

## AH.3 Clicks, today and by route

Counted from "the user is on `/app`" to "the app screens are connected" (add 1 for the link on the site).
"Allow" is the browser's one-time permission for `127.0.0.1` (AH.6).

**Today, button, Edge, first visit:**

| # | Step | Clicks |
|---|---|---|
| 1 | Browser permission prompt, shown at page load before any text explains it | 1 |
| 2 | **Use on desktop**; 50 MB download with a bar | 1 |
| 3 | Edge holds the file: ⋯ → Keep → Show more → Keep anyway | 3–4 [UNVERIFIED] |
| 4 | Open the file from the downloads list | 1 |
| 5 | SmartScreen "Windows protected your PC": More info → Run anyway | 2 |
| 6 | Installer pages (Next, Install, Finish), no UAC | 3–4 [UNVERIFIED] |
| 7 | App starts, pairing tab opens, pairing saved | 0 (a second tab) |
| | **Total** | **about 11–13 clicks, 3 warnings** |

After that, outside the count: the code (2 clicks and 6 digits) when the page's browser is not the default
one; **Set up everything** (1); restart Revit or AutoCAD; Revit's question about an unsigned add-in
(1 per add-in [UNVERIFIED, not in this repo]); an AI key; pinning `/app` from the browser menu
(2–3 [UNVERIFIED]).

**Routes compared:**

| Route | Actions to "connected" | Warnings | On a Smart App Control PC | State |
|---|---|---|---|---|
| A. Today: button, Edge | 11–13 | 3 (permission, browser hold, SmartScreen) | Blocked | Built |
| A. Today: button, Chrome | Fewer at step 3 (one Keep or none) [UNVERIFIED] | 2–3 | Blocked | Built |
| B. Today: command (WS10): open the block, Copy, open PowerShell, paste, Enter, Allow | about 6 | 1 (permission). No browser hold. No SmartScreen, because the file has no Internet mark [ASSUMPTION, G.3 fact 12; D04 tests it] | Blocked | Built, folded under "Browser warning?" |
| After wave 1 (OC01–OC06) | Same counts as A and B | Same, but the permission is asked after the click with one line of text, and a block has its own screen | Blocked | Proposed |
| C. Store + web installer badge: button, open the small Microsoft installer, Allow | 3 [UNVERIFIED] | 0 from SmartScreen for the app (documented). Whether Edge holds the small installer on a first visit is **not documented** [UNVERIFIED] | Passes (Microsoft signs the package) | On hold (D11–D14) |
| D. Light Core by command: Copy, open PowerShell, paste, Enter, Allow | about 5 | 1 (permission) [UNVERIFIED] | Unknown until OC07 | Idea |
| E. winget: Copy, open a terminal, paste, Enter, Allow | about 5 [UNVERIFIED]; winget may ask to accept its terms the first time [UNVERIFIED] | Probably none [UNVERIFIED] | Blocked (same unsigned setup) | Script exists (D08); no listing |
| F. Company PC: IT pushes the app and two browser policy lines | 0 for the user, after one IT ticket | 0 | — | Guide exists; lacks the browser lines (OC06) |
| Mac today | Nothing to install | — | — | No `.dmg` in any release |
| Mac with a `.dmg`: button, open the `.dmg`, drag, open the app, **Open Anyway** + password, Allow | about 8–9 [UNVERIFIED] | Gatekeeper | — | Waits for V05 |

Wave 3 changes the end of every route: no second tab, and another browser connects with one click or a
link, not 6 digits (OC13); the add-ins follow from one consent (OC14).

## AH.4 What is hosted where

**Today** (GitHub API and `curl -I`, 2026-12-24):

| Place | What |
|---|---|
| GitHub Releases, `thanhtranarch/t3lab_harness` | `v0.2.1-beta.3` (pre-release, 2026-12-18): setup exe 50.6 MB, `.sig`, `latest.json`, `SHA256SUMS.txt`, `BUILD-INFO.txt`. `channel-beta`: `latest.json`. `v0.2.0-local.20261209.2344`: setup exe, `.sig`, MSI. **No stable release, no `.dmg`, no AppImage, no portable zip, no `install.ps1` or `install.sh` file.** The repo is already at `0.2.1-beta.4`, with no tag and no published files for it |
| GitHub Actions | `ci.yml`, `release.yml` (on `v*` tags). The repo had no Actions secrets when last seen (2026-12-18; they cannot be read from the study session [UNVERIFIED]) (V05), so probably no tag was built there. The beta.3 files look like a local build [UNVERIFIED] |
| Cloudflare Worker, `harness.t3lab.space` | Site, `/demo`, `/pair`, `/app`, `/docs/`, `/install.ps1` (200), `/version.json` (200), `/download/<tag>/<file>` (a stream of the GitHub file, cached one day). No database, no keys |
| GitHub Releases, `thanhtranarch/t3lab_mcp` | Add-in zips; the Core downloads them on a click. The release list was not reachable from the study session [UNVERIFIED] |
| Hugging Face, PyPI (through `uv`) | Search model; Python packages of the knowledge worker; on a click |
| The PC | Core, keys (OS keychain), data, `web-shell.json` |

**Proposed.** One rule: the site holds only small text files that say where each part is and what its
SHA-256 is. Large files stay on hosts that are free and made for them.

| Part | Host | Why there | Card |
|---|---|---|---|
| Page `/app`, `install.ps1`, later `install.sh` | Site (Worker) | Already there; a user can read the script in the browser | — |
| `/release.json`: newest stable and beta version, file names, sizes, SHA-256 | Site (Worker, cached) | `/app` and `install.ps1` stop calling `api.github.com` | OC02 |
| `install-manifest.json`: every part with URL, size, SHA-256 | Site | One list for the split download | OC12 |
| Node runtime (about 30 MB) | nodejs.org | Official file, signed by OpenJS, hash already pinned in `src-tauri/runtime.json` | OC11, OC12 |
| Core bundle (JavaScript, a few MB [ASSUMPTION on size]) | GitHub Releases, `t3lab_harness` | Free, large files are fine | OC11, OC12 |
| Shell setup, `latest.json`, `SHA256SUMS.txt` | GitHub Releases, `t3lab_harness` | As today | — |
| Add-ins | GitHub Releases, `t3lab_mcp` | As today; also installable without the Harness (Appendix AG) | — |
| Store package (MSIX) and its small web installer | Microsoft Store, `get.microsoft.com` | Microsoft signs, hosts and updates it | OC08 |
| winget | `microsoft/winget-pkgs` | A manifest only; it points at the GitHub file | OC09 |
| Models, Python packages | Hugging Face, PyPI | As today | — |
| Keys, chats, projects | The PC only | QV6 | — |

Host limits: Cloudflare Workers static assets take **25 MiB per file** and 20,000 files per version on
the free plan ([Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/), confirmed).
So the site cannot hold the Node zip or the setup as static files. Cloudflare R2's free allowance and
GitHub Releases' size limits were not opened [UNVERIFIED]; a mirror on R2 is not planned, only possible
if a company blocks GitHub.

## AH.5 Why no wording and no split removes the warning

Three guards are often mixed up:

| Guard | When | What it looks at | Can the user pass it? |
|---|---|---|---|
| Browser download check (Edge, Chrome) | While downloading | File type, user gesture, earlier visits, reputation | Yes: Keep → Keep anyway |
| SmartScreen "Windows protected your PC" | When a file with the Internet mark is started | Publisher (certificate) and file-hash reputation | Yes: More info → Run anyway. IT can remove that button |
| Smart App Control (Windows 11, when on) | Every time code is loaded, with or without the mark | Signature, or cloud reputation | No per-app setting. The source says "no override" only for marked scripts and shortcuts; that it holds for every block is [ASSUMPTION] |

Facts checked on vendor pages (2026-12-24):

1. **Edge and `.exe`.** `.exe` and `.msi` are "allow on user gesture". The download goes on by itself only
   with a user gesture **and** a recorded earlier visit to the referring site "before the most recent
   midnight", or when SmartScreen says the file is safe. "Save link as" and typing the address also go
   through. Otherwise Edge says the download "was blocked", with Keep and Delete.
   [Microsoft Learn: download interruptions](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-security-downloads-interruptions) (2026-06-15).
   - That a first-day visitor **always** gets the hold is our conclusion from that rule, not a sentence
     on the page [ASSUMPTION].
   - Our scripted click comes after a 50 MB fetch; the gesture may be gone by then [UNVERIFIED]. Whether
     a Blob save gets the same hold and the same Internet mark as a normal download: [UNVERIFIED].
   - The page says IT can exempt a Blob download per domain with `ExemptFileTypeDownloadWarnings`
     (whether `exe` is an allowed value: [UNVERIFIED]).
2. **SmartScreen.** "When a file is not signed, SmartScreen reputation must build for each new version of
   your files, starting with zero reputation." It takes "several weeks and hundreds of clean installs".
   EV certificates no longer skip it. There is no way to ask for a review for consumer PCs. The Store is
   the only "no warning" row in Microsoft's table.
   [Microsoft Learn: SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) (2026-08-17).
3. **Smart App Control.** "Smart App Control will block execution of unsigned files unless the file has a
   positive reputation. Smart App Control signature checks apply to all executable files, not just those
   downloaded from the Internet." (same page). So removing the Internet mark does not help there. In
   principle an unsigned file with a good reputation passes; in practice a new build has none.
   - More detail comes from a personal blog of a Microsoft Defender engineer, **not a vendor page**: it
     checks DLLs and script engines, blocks unsigned native messaging hosts, and from Windows 11 25H2 can
     be turned on again after being turned off.
     [textslashplain.com, 2026-04-28](https://textslashplain.com/2026/04/28/smart-app-control/).
     The blog does not name `node.exe`. How many of our users have it on: [UNVERIFIED].
4. **Store EXE listing** needs a certificate from a public CA on the installer "and all of its PE files",
   so it is not free and stays dropped (D06).
   [Microsoft Learn: MSI/EXE package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements) (2026-08-24).
5. **`ms-appinstaller:` links** are off by default since 2023-12-12; only IT can turn them on
   (`EnableMSAppInstallerProtocol`). Dead end.
   [Microsoft Learn: distribution feature status](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/distribution-feature-status) (2026-08-24).
6. **Azure Artifact Signing** "starts at $9.99/month" (price read on the SmartScreen page; the Azure
   price page showed no figure) and is open to organisations in the US, Canada, the EU, the UK,
   Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway and Israel, and to
   individuals in the US or Canada. Vietnam is not listed.
   [Microsoft Learn: Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) (2026-11-20).
7. **SignPath Foundation** signs open source for free, as "SignPath Foundation", with MFA, an OSI licence
   and verifiable automated builds ([terms](https://signpath.org/terms)). The owner said No (QD8, QX1).

What each trick does:

| Trick | Browser hold | SmartScreen | Smart App Control |
|---|---|---|---|
| Better text on the page | Stays | Stays | Stays |
| Portable zip from the browser | Stays (the zip has the mark; Explorer passes it on) | Stays | Blocked |
| Split into small parts fetched by our own unsigned exe | Stays for that exe | Stays for that exe | Blocked |
| File fetched by PowerShell, BITS or curl (no browser) | None | None: these tools set no Internet mark, "by design" ([blog](https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web/), not a vendor page; `Invoke-WebRequest` is not named there [UNVERIFIED]) | Blocked |
| Node single executable | — | — | Blocked: our code changes the file, so the OpenJS signature no longer holds ([Node docs](https://nodejs.org/api/single-executable-applications.html); the "remove the signature" step is optional on Windows) |
| GitHub artifact attestations | No effect | No effect | No effect (Windows does not read them [UNVERIFIED]; useful only for our own check) |
| Only files signed by others (`node.exe`) + our `.js` | None (command) | None | Unknown, OC07 |
| Microsoft Store MSIX | See AH.7 route 1 | Never | Passes |
| A trusted signature | Until reputation builds | Until reputation builds | Passes |

**A pasted command has a people problem too.** "ClickFix" attacks tell users to paste a command into
PowerShell, and security training now says to stop when a site asks for that
([Microsoft Security blog, 2025-08-21](https://www.microsoft.com/en-us/security/blog/2025/08/21/think-before-you-clickfix-analyzing-the-clickfix-social-engineering-technique)).
A figure of "1.1 million devices in early 2026" is repeated on other sites but was not found on a
Microsoft page [UNVERIFIED]. So the command stays a second choice, with the script readable on the site.
IT and EDR tools may block it.

## AH.6 The connect step: a public page that talks to `127.0.0.1`

Today: the Core answers CORS for one origin and still sends the old Private Network Access header
(`apps/core/src/webShell/access.ts:95-104`). The page uses plain `fetch` and `ws://127.0.0.1`. No code
asks for or reads the browser permission. `docs/it-deployment.md` has no line about it.

| Fact | Source | Checked |
|---|---|---|
| Chrome 142 shipped the **Local Network Access** prompt; it covers loopback (`127.0.0.0/8`) | [Chrome blog](https://developer.chrome.com/blog/local-network-access) | Confirmed |
| Ask the state with `navigator.permissions.query({ name: 'loopback-network' })`. Never query `'local-network-access'`: it crashes the renderer in older Chrome | [Chrome guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access.md) | Confirmed |
| The permission was split into `local-network` and `loopback-network` in Chrome 145; WebSockets are behind it from M147 | [blink-dev thread, 2026-01-27](https://groups.google.com/a/chromium.org/g/blink-dev/c/lRnFRIfzDMU) | A plan on a mailing list, not a release note. Whether M147 shipped it: [UNVERIFIED] |
| On a `TypeError` from the query, treat it as `prompt`; `http://127.0.0.1` needs no `targetAddressSpace` | Study notes | Not found in the fetched text [UNVERIFIED] |
| Old Private Network Access preflights are deprecated; new code should not add them | Chrome guide | Read in the study, not in the fact check |
| Edge follows Chromium; IT policies `LocalNetworkAccessAllowedForUrls` (Edge 140+) and `LoopbackNetworkAllowedForUrls` | [Microsoft Learn](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/LocalNetworkAccessAllowedForUrls) | The loopback policy page was not opened [UNVERIFIED]; Edge's prompt wording [UNVERIFIED] |
| Firefox asks too, rolled out "beginning with Firefox 151", with a `LocalNetworkAccess` policy | [Mozilla support](https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox), [policy](https://firefox-admin-docs.mozilla.org/reference/policies/localnetworkaccess/) | The support page did not load [UNVERIFIED] |
| Safari is not reliable for https → `http://127.0.0.1`; Safari 26.2 throws when `targetAddressSpace: 'loopback'` is passed | WebKit bugs [171934](https://bugs.webkit.org/show_bug.cgi?id=171934), [279249](https://bugs.webkit.org/show_bug.cgi?id=279249), [304164](https://bugs.webkit.org/show_bug.cgi?id=304164) | Read in the study, not in the fact check |
| A page cannot ask "is `t3lab://` registered?" | [WICG thread](https://discourse.wicg.io/t/detect-external-url-handler/1145), [Old New Thing](https://devblogs.microsoft.com/oldnewthing/20230308-04/?p=107915) | Read in the study |
| `getInstalledRelatedApps()` tells a page that a related UWP app is installed (Chrome, Edge 85+) or the PWA itself (desktop Chrome, Edge 140+). It needs a `windows-app-web-link` file on the site and a `Windows.appUriHandler` entry in the package | [Chrome docs](https://developer.chrome.com/docs/capabilities/get-installed-related-apps) | Confirmed. For a Win32 app in an MSIX: the page says nothing [UNVERIFIED] |
| A PWA can register only `web+…` link schemes; it cannot start a program, install anything or run at login | [Chrome docs](https://developer.chrome.com/docs/web-platform/best-practices/url-protocol-handler) | Read in the study |

What it means: handle the permission by **feature detection, never by version number**. Do not add
`targetAddressSpace` (the first study proposed it; the vendor reading says loopback does not need it and
Safari throws on it). Whether an installed PWA keeps its own permission, apart from the browser tab:
[UNVERIFIED].

Other ways to connect, judged:

| Way | Verdict |
|---|---|
| Keep loopback and handle the permission well | **Do this** (OC01, OC06) |
| The Core serves the page itself on `127.0.0.1` (same origin, no prompt) | The Shell's offline window already works like this; keep it as the fallback for Safari and for a blocked permission |
| Browser extension + native messaging | No: a listing per browser, and an unsigned host is blocked under Smart App Control (from the blog in AH.5, not a vendor page [UNVERIFIED]) |
| Relay through our Worker | No: prompts and data would cross our server (against QV6). Only the phone remote keeps its own design |
| `t3lab://` link with a one-time code | Keep and extend (OC13) |

## AH.7 Routes, ranked (per user, no admin, no money)

**1. Microsoft Store (MSIX) + Store web installer badge. Best result, most work.**

- The badge with launch mode "Direct" downloads a small installer made by Microsoft. It installs the app
  "without opening the Microsoft Store app", then starts it. It works for free MSIX apps. If a
  prerequisite fails (architecture, market, age) it opens the Store app instead.
  [Microsoft Learn: Store web installer](https://learn.microsoft.com/en-us/windows/apps/distribute-through-store/how-to-use-store-web-installer-for-distribution) (2026-09-15).
- **Not on that page:** that Edge does not hold this small installer on a first visit, or that it shows
  no SmartScreen prompt. It is an `.exe`; by the Edge rule in AH.5 it passes on day one only if
  SmartScreen rates it safe. So "3 clicks, 0 warnings" is [UNVERIFIED] until D14's proof on a clean PC.
- **The account is free, with conditions.** Free only through the new sign-up at
  `storedeveloper.microsoft.com`; other entry points show the old flow. An **Individual** account is for
  apps "not in relation to their business, trade, or profession". A business must take a **Company**
  account: a work email on the company domain, plus a D-U-N-S number or official business papers, with a
  manual review of 2–5 business days. Individual → Company conversion is not supported. Whether Vietnam
  is in the market list: named on neither page [UNVERIFIED].
  [Open a developer account](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account) (2026-10-29),
  [company post, 2026-05-07](https://blogs.windows.com/windowsdeveloper/2026/05/07/publish-to-microsoft-store-as-a-company-now-with-free-registration-and-faster-onboarding/),
  [individual post, 2025-09-10](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/).
- Open points, all in the D11 spike list: Tauri makes no MSIX and `scripts/build-msix.ps1` was never run
  (D12); MSIX redirects new `AppData` files (G.3 fact 17), so add-in install paths and the shared data
  folder may break; the page reaching the packaged Core on loopback [UNVERIFIED]; each release is a Store
  submission with a review; IT may block the Store or `get.microsoft.com` (`RequirePrivateStoreOnly` and
  `RemoveWindowsStore` alone do not block the web installer, per the same page).

**2. Light Core: only files signed by others, by one command. May pass Smart App Control without the Store.**

- From the repo: the Core's dependencies are pure JavaScript and WASM, no native module
  (`apps/core/package.json:22-41`). Node is the official build with a pinned SHA-256
  (`src-tauri/runtime.json`), and `node.exe` keeps the OpenJS signature (G.3 fact 13).
- So a Core can run with no unsigned exe or DLL. Whether Smart App Control leaves our `.js` files alone
  when `node.exe` runs them has **no source for or against** [UNVERIFIED]; OC07 tests it.
- Missing without the Tauri Shell, each with a signed-only replacement [ASSUMPTION, design ideas]: start
  at login (a per-user Run key that starts `node.exe`); the `t3lab://` handler (HKCU, on `node.exe`);
  key storage (Windows DPAPI through `powershell.exe`); updates (swap the JavaScript bundle). No tray.
- Limits that stay: the Revit and AutoCAD add-in DLLs are ours and unsigned, and Windows may block them
  inside Revit on such a PC [UNVERIFIED]; whether `uv.exe` is signed [UNVERIFIED].
- Cost: two install shapes to test and update. Company PCs with AppLocker or Constrained Language Mode
  block the command (AH.8).

**3. Today's unsigned setup, made honest. Already built.**

- By command (WS10) or winget (D08): no browser hold; blocked under Smart App Control.
- By the button: the warnings stay. Wave 1 makes the page tell the truth about them. Do not spend more
  on making an unsigned download look calm; it cannot be.

**Order:** wave 1 now (every route needs it) → the owner decides on the Store and lends a clean PC for
the spikes (wave 2) → build what the spikes allow (wave 3).

## AH.8 Company PCs

For a company PC the honest answer is: one IT ticket, then zero clicks for users.

| Control | Effect on us | What IT can do |
|---|---|---|
| AppLocker (default rules) | Only `Program Files` and `Windows` may run; our per-user install and a `node.exe` in `%LOCALAPPDATA%` are blocked ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/understanding-applocker-default-rules)) | A publisher rule for OpenJS `node.exe`; hash rules for our exe per version; or the MSI into `Program Files` (`docs/it-deployment.md`) |
| App Control for Business | Unsigned code is blocked; PowerShell drops to Constrained Language Mode, so `irm … \| iex` fails ([Microsoft Learn](https://learn.microsoft.com/en-us/powershell/scripting/security/app-control/how-app-control-works)) | Deploy through a managed installer. "App Control, based on managed installer, doesn't support applications that self-update", so IT pushes each version, or names our updater as a managed installer, or adds rules for the app ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/design/configure-authorized-apps-deployed-with-a-managed-installer), 2026-11-17) |
| Smart App Control | Usually off on managed PCs [UNVERIFIED]; no setting per app | Store or signed code only |
| SmartScreen by policy | IT can remove "Run anyway" | `ExemptFileTypeDownloadWarnings` for our domain [UNVERIFIED for `exe`] |
| Browser permission for loopback | IT can allow or block it per site | Edge / Chrome `LocalNetworkAccessAllowedForUrls` and `LoopbackNetworkAllowedForUrls` = `https://harness.t3lab.space`; Firefox `LocalNetworkAccess` |
| EDR rules against pasted commands | `irm \| iex` may be flagged | Offer winget, the MSI or Intune instead |

## AH.9 Rules

- Nothing here signs code, costs money, or sends a key, a prompt or a file through a server of ours.
- The page never says a warning will not appear unless a clean-PC test in this roadmap proved it.
- The page does not touch `127.0.0.1` before the user's click, unless a pairing is already saved or the
  permission is already granted.
- Browser behaviour is found by feature detection, never by version number.
- A failed look-up says "could not reach"; it never says "no installer".
- A download is used only after its SHA-256 matched a list served by the site.
- The button stays the first choice wherever it can work; the command is a second choice and its script
  can be read on the site.
- One consent may start several installs only if the screen names each of them (QOC3).
- The add-ins stay installable without the Harness (Appendix AG); nothing here ties them to it.
- One card, one pull request.

## AH.10 Cards

The two studies both used OC01–OC10 for different cards. This is the one merged list, in build order.

**Wave 1 — web-shell fixes, no owner needed**

| Id | What | Done when | Needs the owner |
|---|---|---|---|
| OC01 | Loopback permission: ask after the click; a "the browser is blocking the connection" screen | `/app` reads `permissions.query({name:'loopback-network'})` with feature detection, never the old name; with state `prompt` and no saved pairing it does not ping until the user clicks **Use on desktop** or **Connect**; one line says to choose Allow; with `denied` the page shows how to allow it again (Chrome, Edge, Firefox) and **Open in a window**, not the install steps; no `targetAddressSpace`; tests cover granted, prompt, denied and not supported | No. The real prompt is seen in OC10 |
| OC02 | Release index on the site: `/release.json` | The Worker serves the newest stable and beta version with file names, sizes and SHA-256, cached; `/app` and `install.ps1` no longer call `api.github.com`; `install.ps1` without a version works when only a beta exists; a failed look-up says "could not reach" | No |
| OC03 | Download keeps the user gesture; honest text | The save starts from a real click (a plain link, or a **Save** button when the fetch ends), with a tested fallback; the text says that Edge holds an unsigned file and Windows asks again, and names the steps; on Edge the command block is open on the first screen | No. The exact Edge steps are corrected after OC10 |
| OC04 | **Install as app** button in the web shell | After connecting, one button pins `/app` (Chrome, Edge, through `beforeinstallprompt`); hidden when already installed or not supported | No |
| OC05 | Mac: an honest state | On a Mac, `/app` says "not published yet" before any click while no `.dmg` exists, and says to use Chrome or Edge; the site serves `/install.sh`; the `curl … \| sh` line is shown only once a release has a `.dmg` | No. The command path is tested on a Mac after V05 |
| OC06 | IT page: browser policies and rule options | `docs/it-deployment.md` section 6 gains the Edge / Chrome and Firefox policy lines for `https://harness.t3lab.space`, the AppLocker publisher rule for `node.exe`, the managed installer note with its two options, and the Constrained Language Mode note, each with its source | No |

**Wave 2 — spikes and decisions, on the owner's clean Windows 11 PC**

| Id | What | Done when | Needs the owner |
|---|---|---|---|
| OC07 | Spike: signed-only Core on a Smart App Control PC | A note in this file says, from a real Windows 11 PC with Smart App Control on: does `node.exe` + the Core's JavaScript start; does `/app` connect; are the add-in DLLs blocked in Revit; is `uv.exe` signed; go or no-go for OC11 | **Yes:** a clean Windows 11 PC (the same need as D04) |
| OC08 | Store route: take D11–D14 off hold; web installer badge | QOC1 and QOC2 answered. If yes: D11 gives go or no-go; then the MSIX is in the Store, `/app` on Windows shows the Store badge (launch mode Direct) as the first button, the page knows "installed" through `related_applications` if that works for our package, and D14's clean-PC proof records the real clicks and warnings | **Yes:** the decision; a free Company account (work email, business papers or D-U-N-S); the first submission |
| OC09 | winget as a visible second door | The owner's pull request to `microsoft/winget-pkgs` is merged (the D08 script makes the manifest); `/app` shows `winget install …` above the PowerShell line once `wingetId` is set; the Internet mark and prompts are noted in OC10 | **Yes:** the pull request (QOC7) |
| OC10 | Clean-PC click count (extends D04) | A table of real clicks with screenshots replaces every [UNVERIFIED] count in AH.3: Edge and Chrome on Windows 11, Smart App Control on and off, button, command and winget; the permission prompt's wording; Safari and Chrome on a Mac when a `.dmg` exists | **Yes:** a clean Windows 11 PC; a Mac later (QOC5) |

**Wave 3 — builds that depend on wave 2**

| Id | What | Done when | Needs the owner |
|---|---|---|---|
| OC11 | Light Core install (no unsigned exe) | `install.ps1 -Light` installs Node and the Core for the user, adds start at login and a `t3lab://` handler on `node.exe`, keeps keys with DPAPI, opens `/app` paired; an uninstall script; unit tests; documented as beta | After OC07 = go and QOC6 |
| OC12 | Split download with a manifest and SHA-256, from several hosts | The site serves `install-manifest.json`; the script takes Node from nodejs.org and the Core from GitHub with resume (BITS, then a fallback) and a hash check per part; a broken part can be retried alone; the Shell and add-ins come after "connected", with progress in the page | No (after OC02, OC11) |
| OC13 | Connect in the same tab, with a `t3lab://` link or a one-time code | After the install, the tab the user clicked in becomes the app and no second tab opens; another browser or profile connects with a link or one confirm, not 6 typed digits; a Core on a random port is still found; the way chosen in QOC4 | **Yes:** QOC4 |
| OC14 | One consent: **Set up everything** | The first connect shows one screen that names the add-ins, the file reader and the search model, with one button; rows show progress; a running Revit or AutoCAD gets a clear "restart" line; AI keys are not part of it | **Yes:** QOC3 |
| OC15 | Web app links: `web+t3lab` | The manifest has `protocol_handlers` for `web+t3lab`; Copy as link offers it when the web shell is installed (low priority) | No |

Blockers that already have ids: **V05** (updater key, Actions secrets, first stable tag: until then
`releases/latest` answers 404 and no `.dmg` is built), **WS07** (Cloudflare preview build command, release
tag), **D04** (clean-PC test), **D11–D14** (Store, on hold since 2026-12-08). WS10 (the command on `/app`)
is done and merged ([#201](https://github.com/thanhtranarch/t3lab_harness/pull/201)).

## AH.11 Risks

| Risk | Answer |
|---|---|
| The user blocks or ignores the loopback permission; the page shows "Use on desktop" for ever and the user downloads again | OC01 |
| GitHub's API limit for a shared office IP (60 requests an hour without a token [UNVERIFIED]) makes the page say "No installer is published yet" | OC02 |
| No stable release: `releases/latest` is 404, `install.ps1` without a version fails | OC02 covers the page and the script; V05 is the real fix |
| The Store spike fails (AppData redirect, add-in paths), or the review rejects the app | D11 is a go / no-go before any build; routes 2 and 3 stay |
| The Store's small installer is itself held by Edge on a first visit | Not documented either way; D14's clean-PC proof. Do not promise "no warning" on the page before it |
| The Company account takes time (papers, review), or Vietnam is not in the market list | QOC2 early; the owner sees the list at sign-up |
| The light Core does not pass Smart App Control | OC07 before OC11; if no-go, OC11 is dropped and OC12 keeps only the manifest and hash work |
| Two install shapes double the test and update work | QOC6; the light Core is "beta" until D04 and OC10 are done |
| Users are trained not to paste commands; EDR flags `irm \| iex` | The button and the Store come first; the script is readable on the site; winget and the IT page as other doors |
| Auto-pair lets another program or another Windows user on the PC connect | QOC4; the Core accepts the web token only from the site's origin on loopback (WS.2); the proposed default keeps a confirm on the PC |
| One consent installs add-ins the user did not mean to install | QOC3; the screen names every part; add-ins only for the hosts found on the PC |
| The pairing tab opens in another browser than the one in use | OC13 |
| Chrome, Edge or Firefox change the permission again | Feature detection; the IT policy lines; the offline window as the fallback |
| The site is the trust root for the UI code and now also for the release list | Known limit (WS.2). The script still checks SHA-256, and the updater still needs its Ed25519 signature |
| A Mac user finds nothing to install | OC05 says so before the click; the `.dmg` waits for V05 |

## AH.12 Not checked

- Any behaviour on a real Windows PC or Mac: every dialog count, SmartScreen after a PowerShell download,
  Smart App Control with `node.exe` and JavaScript, the Edge hold after our Blob save, whether the NSIS
  finish page starts the app.
- Whether `Invoke-WebRequest` and current winget set the Internet mark.
- Store: Vietnam in the market list, review time, `getInstalledRelatedApps` for a packaged Win32 app,
  loopback from a packaged app, the web installer under Edge's first-visit rule.
- Chrome's 145 and M147 milestones as shipped; the Firefox 151 page; Edge's prompt wording; whether an
  installed PWA keeps its own permission.
- Cloudflare R2's free allowance; GitHub Releases' size limits; GitHub's API limit number.
- macOS: curl without the quarantine flag and Gatekeeper on macOS 26; Safari and loopback.
- The `t3lab_mcp` release list (not reachable from the study session).
- How other apps (Zoom, Teams, VS Code, Tailscale, Docker Desktop, Ollama, 1Password) do it today: only
  from general knowledge. The pattern is the same as ours: a page with "Open the app" and "Download", and
  an app that opens the browser with a one-time code. Their downloads are quiet because they are signed.

## AH.13 Open questions for the owner

| # | Question | Blocks | Proposed |
|---|---|---|---|
| QOC1 | Go for the Store route now: take D11–D14 off hold (the owner said "Store later" on 2026-12-08)? | OC08, D11–D14 | Yes, the D11 spike first; it is the only free route documented as free of SmartScreen warnings |
| QOC2 | Store account: a free **Company** account needs a work email on the company domain and business papers or a D-U-N-S number. Which legal name is the publisher, and can the owner give these? (also QD1) | OC08, D14 | The company; an Individual account is not allowed for business work and cannot be converted |
| QOC3 | May one consent screen at first connect also install the Revit and AutoCAD add-ins (today "only on the user's click")? | OC14 | Yes, when the screen names each part and installs only for the hosts found on the PC |
| QOC4 | Pairing: may the Core pair by itself with the tab that started the install (one-time code made by the page), or must there always be a confirm on the PC? | OC13 | Auto-pair only for the tab that carries the one-time code, within a few minutes of the install; every other browser gets one native "Connect?" click |
| QOC5 | When can a clean Windows 11 PC (Smart App Control on, then off) be used for one day, and a Mac later? | OC07, OC10, D04, D11 | One session covers D04, OC07 and OC10 |
| QOC6 | If OC07 says go: is a second install shape (light Core, no tray, beta) worth its test and update cost? | OC11, OC12 | Yes, as beta, only if the Store route is no-go or slow |
| QOC7 | Will the owner send the winget pull request (a public catalogue entry; QD5) before a stable release exists? | OC09 | After the first stable tag (V05) |
