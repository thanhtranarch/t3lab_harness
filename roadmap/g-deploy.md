# Appendix G — Deploy without admin rights and without download warnings (T51)

> **Decision QX1 (2026-12-07):** no code signing and no paid services. Options that need a certificate or money (B, C, D, the signed EXE Store listing, paid or free signing services) are dropped; D01–D03 and D06 are dropped. Kept: per-user unsigned installer, Store MSIX (Microsoft signs it; D09), winget (D08). See [tasks.md](tasks.md).

Asked by the owner on 2026-12-07: "Study how T3 Code deploys, to make a deploy plan that needs no
admin rights and does not warn when downloaded from the web." This appendix is the study and the
plan. Web pages were read on **2026-12-07**; each fact has its link. "Not verified" means I could
not confirm it on a vendor page. Not legal advice.

**Short answer.**

- **No admin rights: already done.** The per-user NSIS installer and the portable zip need no
  admin rights, and the updater installs per user. Nothing to change.
- **No warning: not possible from day one with a signed EXE alone.** Microsoft says a signed
  file (OV, EV or its own signing service) still warns "until reputation accumulates". The only
  channel that Microsoft says never warns is the **Microsoft Store**.
- **Microsoft's cheap signing service is closed to Vietnam** (company or individual). T3 Code
  uses it; we cannot copy that part.
- **[DECISION] Plan:** (1) buy one OV code-signing certificate and sign every release; (2) list
  the app in the Microsoft Store as an EXE listing, so users have a way to install with no
  warning; (3) add winget; (4) keep the web download, which gets quieter as reputation grows.

### G.1 What T3 Code does (ideas only)

Checkout `/home/user/thanhtranarch/t3code`, commit `0df5a442`. Paths are in their repository. We
take ideas only: no code, names or logos.

| Topic | What they do | Where |
|---|---|---|
| App shell | Electron 44 with electron-builder 26.16.1 and electron-updater 6.8.9 | `apps/desktop/package.json` |
| Installer kind | **NSIS** only on Windows (`defaultTarget: "nsis"`). No MSI, no MSIX, no Squirrel | `scripts/build-desktop-artifact.ts` (lines 174, 3030), `.github/workflows/release.yml` (`target: nsis`) |
| Per user? | `oneClick` and `perMachine` are **not set**, so electron-builder's defaults apply: a one-click, per-user install with no UAC prompt. **[inferred]** from the defaults, not written in their repo | `scripts/build-desktop-artifact.ts` (`buildConfig.nsis`), `apps/desktop/resources/installer.nsh` |
| Code signing | **Azure Trusted Signing** (now "Artifact Signing"). On a Windows build host: electron-builder `win.azureSignOptions`. On a Linux host (cross build): `jsign` with store type `TRUSTEDSIGNING` | `scripts/build-desktop-artifact.ts` (lines 1642–1651, 3040–3052), `scripts/lib/windows-jsign.ts`, `.github/workflows/release-desktop.yml` ("Install jsign") |
| What is signed | The app exe, the installer and uninstaller, and also every `.node` and `.dll` (`signExts`), because "Smart App Control validates unpacked native libraries independently". The Windows `t3` CLI exe is signed the same way | `scripts/build-desktop-artifact.ts` (line 3037), `scripts/build-cli-archive.ts` (lines 510–560) |
| Where the secret lives | GitHub Actions secrets of an Entra service principal: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, plus endpoint, account, profile and publisher name. No certificate file: the key stays in Microsoft's HSM. Without the secrets the build is unsigned | `docs/operations/03_release.md` ("Azure Trusted Signing (Windows)"), `.github/workflows/release-desktop.yml` (lines 24–36, 665–679) |
| Updates | electron-updater reads **GitHub Releases** (channels `latest` and `nightly`), NSIS differential packages (`differentialPackage: true`). The update is trusted by the SHA-512 in the manifest and by the Authenticode publisher name (`publisherName`). **[inferred]** from electron-updater's normal behaviour; there is no separate update key like our Ed25519 key | `scripts/build-desktop-artifact.ts` (`resolveGitHubPublishConfig`, line 2740), `scripts/merge-update-manifests.ts`, `patches/electron-updater@6.8.9.patch` |
| Package managers | `winget install T3Tools.T3Code`, `scoop install extras/t3code`. The manifests are not in their repository **[inferred: kept in the winget and scoop repositories]**. Their NSIS script has a special case for winget's silent install | `README.md` (line 49), `docs/user/install.md` (line 54), `apps/desktop/resources/installer.nsh` (`customInstall`) |
| CLI without a browser | `irm https://t3.codes/install.ps1 \| iex` downloads the CLI archive from GitHub Releases, checks `SHA256SUMS`, and unpacks it under the user's home folder (no admin). Also `npx t3@latest` (npm, published with provenance) | `scripts/install.ps1`, `scripts/npm-launcher/`, `docs/operations/03_release.md` ("npm OIDC trusted publishing") |
| Microsoft Store | Not used | — |
| Builds | GitHub Actions for everything (stable, nightly every few hours, preview) | `.github/workflows/release.yml`, `docs/operations/03_release.md` |

**Ideas worth taking:**

1. Sign **every** PE file we ship, not only the installer (Smart App Control checks each one).
2. Offer ways to install that do **not** go through a browser download: winget, and a
   PowerShell one-line install. A file that the browser did not download has no "from the web"
   mark, so SmartScreen is not asked (G.3).
3. Keep signing optional in the build: no secret → an unsigned build that still works. We
   already do this.
4. A managed signing service means no certificate file to protect. We cannot use Microsoft's,
   but some certificate authorities sell cloud signing that works the same way (G.4).

**What we cannot copy:** Azure Trusted Signing itself (closed to Vietnam, G.3), and their
nightly volume: many installs per build give reputation fast **[ASSUMPTION about their
volume]**. We have a small audience.

### G.2 What we have today

| Topic | Today | Where |
|---|---|---|
| Installer | Tauri 2 NSIS bundle, `installMode: currentUser`: no UAC, files under `%LOCALAPPDATA%`, registry only in `HKCU` | `apps/desktop/src-tauri/tauri.conf.json` (`bundle.targets`, `bundle.windows.nsis`), `docs/architecture.md` 10.1 |
| Portable zip | Unzip and run; `portable.flag` keeps data next to the exe; never installs updates by itself | `scripts/build-windows.ps1` (`-Portable`), `docs/release.md` "On the user's PC" |
| MSI for IT | Per machine, needs admin, in-app updates off. Only for IT | `apps/desktop/src-tauri/tauri.msi.conf.json`, `docs/release.md` "Per-machine MSI (IT)", `docs/it-deployment.md` 1–3 |
| Updates | Tauri updater plugin; the update is the NSIS installer with an **Ed25519** signature (`requireSignedVersion`), installed per user in passive mode; only on a click | `tauri.conf.json` (`plugins.updater`), `apps/desktop/src-tauri/src/updates.rs`, `docs/architecture.md` 10.2 |
| Hosting | Cloudflare R2 (any static HTTPS host): `latest.json`, a download page, files per version, `SHA256SUMS.txt` | `docs/release.md` "Files on the web host", `scripts/release-manifest.mjs`, `scripts/build-site.mjs` |
| Where releases are built | On the owner's release PC, no GitHub Actions (owner decision, 2026-12-02) | `scripts/release-local.ps1`, `scripts/build-windows.ps1`, `docs/release.md` "Release from this PC" |
| Code signing | **Built but not used with a trusted certificate.** Two modes: a certificate in the user's store by thumbprint (`-CertificateThumbprint`), or Azure Artifact Signing through Tauri's `signCommand`. A script makes a free self-signed certificate, which only company-managed PCs trust | `scripts/signing.mjs`, `scripts/signing-lib.mjs`, `scripts/new-signing-certificate.ps1`, `docs/release.md` "Code signing (Authenticode), optional" |
| What Tauri signs | The app exe, the NSIS uninstaller, the NSIS installer (and the MSI) | `docs/release.md` "Code signing" |
| Other programs inside | `node.exe` (Core and CLI) and `uv.exe` are shipped as resources with their vendor signatures (`uv.exe`: [VERIFY whether signed]). The `t3lab` CLI is `t3lab.mjs` plus a `t3lab.cmd` shim, so it is **not** a PE file and cannot carry an Authenticode signature | `apps/desktop/src-tauri/tauri.bundle.conf.json`, `scripts/package-resources.mjs`, `docs/it-deployment.md` 6 |
| Already decided | Vietnam is not eligible for Artifact Signing; EV gives no SmartScreen bonus; "the owner still has to choose and buy one" | `docs/architecture.md` 10.3, `docs/release.md` "Which one to choose" |
| Not done | A signed build was never run end to end on Windows; no real update from one version to the next | `docs/release.md` "Not done" |

So goal (1), no admin rights, is met. Goal (2), no warning, is open: every public build is
unsigned today, so the browser may warn and SmartScreen shows "Windows protected your PC".

### G.3 Why the warning appears and what removes it

**Three separate checks can warn:**

| Check | When | What it looks at | What removes it |
|---|---|---|---|
| **Browser download warning** (Edge: "isn't commonly downloaded"; Chrome: "not commonly downloaded") | During the download | Edge asks SmartScreen for the file's reputation. Chrome asks Google Safe Browsing (a different service) | Reputation of the file or the certificate; or no browser download at all (Store, winget) |
| **SmartScreen "Windows protected your PC"** | When the user starts a file that has the "from the web" mark (Mark-of-the-Web) | Publisher reputation (the certificate) and file hash reputation | The same; or the file has no mark because the Store, winget or the app's own updater downloaded it |
| **Smart App Control** (Windows 11, when on) | Every time any executable file loads, with or without the mark | Signature and reputation of each file | A trusted signature on every PE file |

**Facts, with sources:**

1. **Two signals.** SmartScreen looks at "publisher reputation" (the signing certificate) and
   "file hash reputation". "Even when signed, a newly created binary could still show a
   SmartScreen warning until its hash or publisher certificate accumulates sufficient evidence of
   positive reputation." An unsigned file starts from zero with every new version.
   [Microsoft Learn: SmartScreen reputation for Windows app developers](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
   (page dated 2026-05-04).
2. **EV no longer helps.** Same page: "EV certificates no longer bypass SmartScreen … Paying a
   premium for EV solely to avoid SmartScreen warnings is no longer justified." Tauri's guide
   says the same and dates it to 2024:
   [Tauri: Windows code signing](https://v2.tauri.app/distribute/sign/windows/). The exact month
   of the change is not verified.
3. **How long.** Same Microsoft page: "There is no exact threshold, but it can take several
   weeks and hundreds of clean installs from a wide audience." There is no way to ask for a
   review for consumer PCs. After that, new versions signed with the **same** certificate can
   start with the certificate's reputation.
4. **The Store never warns.** Same page: "Store-distributed apps are signed by a Microsoft
   certificate and are never subject to SmartScreen download warnings." This is said for apps the
   Store signs (MSIX). For an EXE listing in the Store it is **not verified**; a Microsoft
   Defender engineer writes that "SmartScreen does not evaluate the installer because the Store
   app itself handles the installation"
   ([textslashplain.com, 2024-11-15](https://textslashplain.com/2024/11/15/best-practices-for-smartscreen-apprep/),
   a personal blog, not a vendor page).
5. **What starts the check.** Same blog: SmartScreen runs for an executable with the Internet
   mark that is started from the Windows shell, and Edge also asks during the download. It checks
   **only the entry file**, but "you should sign all files" because Smart App Control checks
   loaded code. A renewed certificate should keep the **same subject** so reputation carries over.
6. **Edge download rules.** `.exe` and `.msi` download without a block when the user clicked a
   link, or when "Microsoft Defender SmartScreen indicates that the file is safe".
   [Microsoft Learn: Identify and interrupt downloads](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-security-downloads-interruptions).
7. **Chrome.** How Chrome scores "not commonly downloaded" and whether a signature helps is
   **not verified** (no Google page found that explains it).
8. **Smart App Control.** "Smart App Control will block execution of unsigned files unless the
   file has a positive reputation … checks apply to all executable files, not just those
   downloaded from the Internet." (Microsoft page of fact 1.)
9. **Artifact Signing (was Trusted Signing).** "Public Trust certificates are available to
   organizations in the United States, Canada, the European Union, the United Kingdom, Australia,
   New Zealand, Japan, South Korea, Singapore, Switzerland, Norway, and Israel. Individual
   developers must be located in the United States or Canada."
   [Quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) (updated
   2026-11-20). **Vietnam is not listed, for companies or for individuals.** It needs a paid
   Azure subscription; identity checks take 1 to 30 business days; it issues no EV certificates;
   the user never gets the certificate file; its signatures also build reputation over time
   ("The prompt stops appearing once the file hash has sufficient download history").
   [FAQ](https://learn.microsoft.com/en-us/azure/artifact-signing/faq) (dated 2026-11-17). The
   FAQ names a 3-day certificate life only for one certificate kind; the life of the normal
   Public Trust certificate is not verified. Price: "Starts at $9.99/month" (Microsoft page of
   fact 1); the Azure price page showed no numbers when read, so the price of the bigger plan is
   not verified.
10. **Classic certificates.** Since 2023 the key of an OV or EV certificate must be on a
    hardware token or in a cloud HSM (our `docs/release.md`; SSL.com says it issues only on FIPS
    tokens or its cloud signing service). Since 2026-03-01 a certificate lives at most 460 days
    ([CA/Browser Forum ballot CSC-31](https://cabforum.org/2025/11/17/ballot-csc-31-maximum-validity-reduction)),
    so it is a purchase **every year**.
11. **Tauri.** `certificateThumbprint`, `digestAlgorithm`, `timestampUrl` for a certificate in
    the Windows store; `signCommand` with `%1` for "any codesign tool that can sign Windows
    executables" (Tauri guide of fact 2). The guide does not say which files are signed; from our
    docs the bundler signs the app exe, the uninstaller and the installer.
12. **Our updater is not affected.** The app downloads the update itself, so the file has no
    Internet mark and SmartScreen is not asked **[ASSUMPTION, from fact 5; test in D04]**. The
    updater checks our Ed25519 signature, not Authenticode. The update is the same installer
    file, so it is Authenticode-signed anyway once we sign. Order matters: Authenticode first,
    then the `.sig` (signing again later changes the file and breaks the `.sig`).
13. **Our sidecars.** `node.exe` keeps the OpenJS signature. SmartScreen does not ask about it
    (fact 5: entry file only). Smart App Control does look at it, and at `uv.exe`. The Core
    listens only on `127.0.0.1`, so Windows Firewall should not ask
    **[ASSUMPTION: loopback only; test in D04]**.
14. **Portable zip.** A zip from the browser has the Internet mark, and Windows passes the mark
    to the files it unpacks (not verified today on a vendor page). So the exe inside the zip must
    be signed too. `build-windows.ps1` already packs the exe that Tauri signed.
15. **Store rules for an EXE listing.** "The binary and all of its Portable Executable (PE)
    files must be digitally signed with a code signing certificate that chains up to a
    certificate issued by a Certificate Authority (CA) that is part of the Microsoft Trusted Root
    Program"; silent install; no download during setup; a versioned HTTPS address on our own
    host. With MSIX instead: "Free Microsoft code signing and CDN hosting".
    [Microsoft Learn: App package requirements for MSI/EXE app](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements)
    and Store policy 10.2.9 in
    [Microsoft Store Policies 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies).
    A developer account has "no registration fees for either account type"
    ([Open a developer account](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account),
    dated 2026-10-29).
16. **Tauri and the Store.** "Currently Tauri only generates EXE and MSI installers"; the Store
    build must use the offline WebView2 installer and install silently; the publisher name must
    differ from the product name.
    [Tauri: Microsoft Store](https://v2.tauri.app/distribute/microsoft-store/).
17. **MSIX and `AppData`.** In a packaged app, "New files and folders created under" `AppData`
    (`Local`, `Roaming`) "are redirected to a per-user, per-package private location" (Windows 10
    1903 and later); packages install per user.
    [Microsoft Learn: How packaged desktop apps run](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes)
    (dated 2026-09-30). That page says this applies to "virtualized apps"; how to turn it off for
    our case is not verified (D09).
18. **winget.** A manifest needs the installer's HTTPS address and SHA-256; `nullsoft` (NSIS) is
    a supported type; the installer must be silent and must "install and uninstall correctly for
    both administrators and non-administrators"; Microsoft scans it with several antivirus
    programs. The pages do not ask for a signature.
    [Create your package manifest](https://learn.microsoft.com/en-us/windows/package-manager/package/manifest),
    [Submit your manifest](https://learn.microsoft.com/en-us/windows/package-manager/package/repository).

### G.4 Options compared

Prices are per year, in US dollars, and **indicative**. CA prices come from reseller pages and
were not confirmed on the CA's own price list.

| Option | No admin? | Warning gone? | From day one? | Cost per year | Open to Vietnam? | Work on the release PC | Risks |
|---|---|---|---|---|---|---|---|
| **A. Microsoft Artifact Signing** (T3 Code's way) | Yes | Publisher name shown; warning until reputation | No, after reputation | About $120 ($9.99 a month) | **No** (company or individual). Only through a legal entity in a listed country | Small: the `signCommand` mode exists | Not available to us |
| **B. OV certificate** (key on a USB token, or the CA's cloud signing) | Yes | Publisher name shown; warning until reputation | No: "several weeks and hundreds of clean installs" | About $200–400 (not verified); a new certificate every 460 days | Company: CAs validate companies in most countries; **not verified per CA for Vietnam**. Individual: some CAs sell "individual validation"; not verified | Token: works today with `-CertificateThumbprint` (a PIN prompt per file is possible). Cloud: needs a `signCommand` mode for the CA's tool (D02) | Slow reputation with a small audience; the token can be lost; identity checks can take weeks |
| **C. EV certificate** | Yes | Same as OV | No (no bonus since 2024) | About $300–600 (not verified) | Company only | Same as B | Pays more for nothing, unless a customer's IT asks for EV |
| **D. Microsoft Store, EXE listing** (the Store links to our signed NSIS installer on R2) | Yes (per-user NSIS; "a UAC dialog is allowed" but we do not need one) | Yes for Store installs **[not verified for EXE listings, G.3 fact 4]** | Yes, for users who install from the Store | Store account: free. **Needs option B first** (fact 15) | Free account for individuals and companies; Vietnam on the country list: **not verified** | A Store build config (offline WebView2, silent install), a versioned address per release typed into Partner Center | Store review time; a rejected submission; one more manual step per release |
| **E. Microsoft Store, MSIX** (Microsoft signs and hosts) | Yes (packages install per user) | **Yes** ("never subject to SmartScreen download warnings") | **Yes** | Free; **no certificate needed** | Same as D | Large: Tauri makes no MSIX; new `AppData` files go to a private place (fact 17), which can break the Revit add-in install and the shared `data` folder; in-app updater off (the Store updates) | High engineering risk; needs a design first (D09) |
| **F. winget** | Yes (NSIS per user, `Scope: user`) | No browser, so no browser warning; no Internet mark **[inferred, not on a Microsoft page]** | Yes for winget users | Free | Yes (a pull request to a public GitHub repository) | A manifest per release (script, D08) | A public listing of a private-repo product; the antivirus scan may refuse an unsigned file |
| **G. Unsigned, wait for reputation** (today) | Yes | No. "Unknown publisher", and reputation starts from zero with every version | Never in practice | Free | Yes | None | Blocked on PCs with Smart App Control or strict IT; looks unsafe |
| **H. Self-signed certificate** (built) | Yes | Only on PCs where IT trusts our certificate | Yes on those PCs | Free | Yes | Built | Counts as unsigned everywhere else |
| **I. SignPath Foundation** (free signing for open source) | Yes | Publisher shown is "SignPath Foundation"; warning until reputation | No | Free | Yes, if the project is open source (QW2) with an OSI licence and no closed parts | Signed files "must be built from source code in a verifiable way" by automated builds: does not fit "no GitHub Actions" | Depends on QW2; the publisher is not T3Lab ([signpath.org/terms](https://signpath.org/terms), a draft text) |

**Reading the table:** only D and E remove the warning on day one, and only for people who
install from the Store. For the plain web download, B is the best we can buy, and it gets quiet
only after reputation. F helps IT people and power users at no cost.

### G.5 The recommended plan

**[DECISION] What stays as it is:** the per-user NSIS installer, the portable zip, the per-machine
MSI for IT, the Tauri updater with the Ed25519 key, Cloudflare R2, releases built on the release
PC, and unsigned builds for anyone without the certificate. No GitHub Actions come back.

**Phase A — now, no purchase (roadmap phase 1).**

- D01: a signature audit that lists every PE file we ship and who signed it. It finds unsigned
  files before users do.
- D02: a general `signCommand` mode, so any CA tool (cloud signing or token) can sign without
  new code later.
- The owner answers QD1–QD4 and starts the identity check with a CA (D03). This is the slow
  part: start it first.

**Phase B — the first signed release (roadmap phase 2).**

- D03: buy the OV certificate **[DECISION NEEDED: QD1–QD3]**.
- D04: the first signed release, tested end to end on a clean Windows PC: download in Edge and
  Chrome, install, update from the last unsigned version, portable zip, Smart App Control on.
- D05: the download page says who the publisher is and what the user will see.
- From here, **every** release is signed with the same certificate, so reputation adds up.
  **[ASSUMPTION]** With our small audience the "unrecognized app" prompt can stay for months on
  the web download. The page must say so honestly.

**Phase C — channels without a browser download (roadmap phase 2, after D04).**

- D06 + D07: the Microsoft Store EXE listing. The download page then shows "Get it from
  Microsoft Store" first and "Download the installer" second. D07 includes the proof on a clean
  PC that a Store install shows no warning; if it does warn, stop and go to D09.
- D08: winget.

**Phase D — later (roadmap phase 3).**

- D09: design for a Store MSIX package (the only option that needs no certificate and is
  documented as "never" warning). Build it only if the design shows the add-in install and the
  data folder can work.
- If the group gets a legal entity in a listed country, move from the OV certificate to Artifact
  Signing (cheaper, no token); the `signCommand` mode is already there.

D10 (product docs in line) runs after D04 and again after D07.

**Not planned.** An EV certificate. Removing the Internet mark from files by a trick. Asking
users to turn SmartScreen off. A PowerShell one-line install for the desktop app (QD6).

**Cost [ASSUMPTION].** About $200–400 a year for the OV certificate, every year. Store account
and winget: free. R2: unchanged.

### G.6 Tasks

Rules: Appendix B.7.1 (one task = one branch = one draft PR; STD checks; DOCS lines). These
tasks do not touch protocol, Core or UI code, so I18N, API and WIRE do not apply. Tasks marked
**OWNER** need the owner in person. Sizes and tiers as in B.7.1.

| Id | Title | Size | Tier | Depends on | Phase | Owner? |
|---|---|---|---|---|---|---|
| D01 | Signature audit of every shipped PE file | S | sonnet | — | 1 | — |
| D02 | General `signCommand` signing mode | S | sonnet | — | 1 | — |
| D03 | Choose the publisher and buy the OV certificate | S | owner | QD1, QD2, QD3 | 1 | **OWNER** |
| D04 | First signed release, tested end to end | M | sonnet | D01, D02, D03 | 2 | **OWNER** (release PC) |
| D05 | Download page: publisher, what you will see, channels | S | sonnet | D04 | 2 | — |
| D06 | Microsoft Store build (EXE listing) | M | sonnet | D04, QD4 | 2 | — |
| D07 | Store account, listing, and the no-warning proof | M | owner | D06 | 2 | **OWNER** |
| D08 | winget manifest script | S | sonnet | D04, QD5 | 2 | **OWNER** (the pull request) |
| D09 | Design: Store MSIX package | M | opus/fable | QD4 | 3 | — |
| D10 | Docs sync for signing and channels | S | haiku | D04, D07 | 2 | — |

##### D01 — Signature audit of every shipped PE file

- **Goal.** Know, for every `.exe`, `.dll` and `.node` file in a build, whether it is signed and
  by whom. A release must not ship an unsigned file of ours by accident.
- **Files.** New `scripts/signature-audit.mjs`, new `scripts/test/signature-audit.test.mjs`. A
  call in `scripts/build-windows.ps1` after the build.
- **What to build.** `auditFolder(dir)` walks a folder (the unpacked app, the portable folder)
  and returns `{ path, kind: "ours" | "vendor", hasSignature }` per PE file. `hasSignature` is
  read from the PE header (data directory 4, the certificate table, is not empty), so it runs on
  any OS. "ours" = the app exe and the NSIS uninstaller; "vendor" = `node/`, `uv/` and anything
  else, from a short list in the script. On Windows the script also runs
  `Get-AuthenticodeSignature` and adds `status` and `signer`. Output: a Markdown table. Exit
  code 1 when a signed build has an unsigned "ours" file; a note (not an error) for an unsigned
  vendor file; `--strict` makes an unsigned vendor file an error too. An unsigned build only
  prints the table.
- **Checks.** `node --test scripts/test/signature-audit.test.mjs` passes with two tiny PE
  fixtures made in the test (one with an empty certificate table, one with a filled one) and a
  `.cmd` file that is ignored. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** —
- **Files shared with.** `scripts/build-windows.ps1`: D02, D06. DOCS.

##### D02 — General `signCommand` signing mode

- **Goal.** Sign with any tool a certificate authority gives us (cloud signing, a token tool),
  without new code for each vendor.
- **Files.** `scripts/signing-lib.mjs`, `scripts/signing.mjs`, `scripts/test/signing.test.mjs`,
  `scripts/build-windows.ps1`.
- **What to build.** A third mode `command` next to `pfx` and `trusted-signing`: the environment
  variable `T3LAB_SIGN_COMMAND` (a command line with `%1` for the file) becomes Tauri's
  `bundle.windows.signCommand` in object form, and `signFilesCommand` uses it for extra files.
  `build-windows.ps1` gets `-SignCommand "<command with %1>"`; it may not be combined with
  `-CertificateThumbprint`. The signature check after the build accepts any valid signer and
  prints the subject (there is no thumbprint to compare). Never print or store a secret; the
  tool reads its own credentials from its own environment variables.
- **Checks.** `node --test scripts/test/signing.test.mjs` passes with new tests: `command` mode
  is chosen when only `T3LAB_SIGN_COMMAND` is set; two modes at once is a problem; a command
  without `%1` is a problem; the Tauri overlay has `cmd` and `args` with `%1` kept. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** —
- **Files shared with.** `scripts/build-windows.ps1`: D01, D06. DOCS.

##### D03 — Choose the publisher and buy the OV certificate (OWNER)

- **Goal.** One code-signing identity for all releases, for years.
- **Files.** None in the repository. The certificate and its PIN or password never go into the
  repository.
- **What to build.** The owner: (1) answers QD1–QD3; (2) asks two CAs or resellers for a quote
  and asks three questions: do you validate a Vietnamese company (or individual), is the key on
  a token or in your cloud, what is the yearly price; (3) passes the identity check (business
  registration, a phone call or video, a domain email); (4) installs the token driver or the
  cloud signing tool on the release PC; (5) writes the certificate **subject** exactly as issued
  into the pull request of D04. Keep the same legal name at every renewal.
- **Checks.** On the release PC, `signtool sign` (or the CA's tool) signs a test exe, and
  `Get-AuthenticodeSignature` says `Valid` with the right subject and a time stamp.
- **Size / tier.** S / owner. **Depends on.** QD1, QD2, QD3.
- **Files shared with.** —

##### D04 — First signed release, tested end to end (OWNER, release PC)

- **Goal.** A release where every file of ours is signed and time-stamped, and the proof that
  install, update and the portable zip still work.
- **Files.** `scripts/release-local.ps1` (pass the signing switch through, run the audit of
  D01), `docs/release.md` ("Not done": tick the signed build and the real update).
- **What to build.** Run the release with the bought certificate. The script order must be:
  Authenticode-sign, then make the updater `.sig`, then compute `SHA256SUMS.txt`. Test on a
  **clean Windows 11 PC** with a standard (non-admin) account and write the results in the pull
  request: (a) download in Edge and in Chrome: which message appears; (b) start the installer:
  which SmartScreen text, and that the publisher name is shown; (c) no UAC prompt; (d) update
  from the last unsigned version in the app: no SmartScreen prompt; (e) unzip and start the
  portable zip; (f) with Smart App Control on: the app, `node.exe` and `uv.exe` start;
  (g) no firewall prompt when the Core starts.
- **Checks.** The audit of D01 exits 0. `Get-AuthenticodeSignature` is `Valid` for the
  installer, the app exe, the uninstaller and the MSI. The Tauri `.sig` still verifies (the
  in-app update of test (d) installs). Then STD.
- **Size / tier.** M / sonnet, with the owner at the release PC. **Depends on.** D01, D02, D03.
- **Files shared with.** `scripts/release-local.ps1`: D06. `docs/release.md`: D10. DOCS.

##### D05 — Download page: publisher, what you will see, channels

- **Goal.** A visitor knows who published the file, what Windows may ask, and which way to
  install shows no warning.
- **Files.** `scripts/build-site.mjs`, `scripts/release-manifest.mjs` (new optional fields
  `signed`, `publisher`, `storeUrl`, `wingetId` in `latest.json`), their tests in
  `scripts/test/`.
- **What to build.** When `signed` is true: a line "Published by <publisher>" and a short text:
  Windows may say "unrecognized app" for a new version; check that the publisher is <publisher>.
  When `storeUrl` is set: the first button is "Get it from Microsoft Store". When `wingetId` is
  set: a line with the `winget install` command. Without the fields the page is as today. Keep
  the SHA-256 lines. Text in English and Vietnamese if the page has both today. Follow
  `DESIGN.md`.
- **Checks.** The tests of `build-site` and `release-manifest` pass with new cases: all fields
  set; none set (the page is the same as before); a publisher name with `&` is escaped. Then STD.
- **Size / tier.** S / sonnet. **Depends on.** D04.
- **Files shared with.** `scripts/release-manifest.mjs`: D08. DOCS.

##### D06 — Microsoft Store build (EXE listing)

- **Goal.** An installer that meets the Store's rules for EXE apps (G.3 fact 15): signed by a
  public CA, every PE file inside signed, silent install, no download during setup, a versioned
  HTTPS address that never changes.
- **Files.** New `apps/desktop/src-tauri/tauri.microsoftstore.conf.json`,
  `scripts/build-windows.ps1` (`-Store`), `scripts/release-local.ps1`, a section "Microsoft
  Store" in `docs/release.md`.
- **What to build.** The config overlay sets `bundle.windows.webviewInstallMode` to
  `offlineInstaller` and `bundle.publisher` to the certificate's publisher (it must differ from
  the product name). `-Store` builds this second NSIS installer, named
  `T3Lab-Harness-<version>-store-win-x64.exe`, signs it, and runs a silent install and uninstall
  (`/S`) under a standard account as a smoke test. The in-app updater stays on
  **[ASSUMPTION: allowed for EXE listings; Tauri's Store guide says the installer must "handle
  auto-updates"; confirm in D07]**. The audit of D01 must show **no** unsigned PE file, vendor
  files included; if `uv.exe` is unsigned, say so in the pull request (the owner decides: sign
  it with our certificate, or leave it out of the Store build).
- **Checks.** A test in `scripts/test/` that the overlay is valid JSON with the two keys; the
  silent install smoke test passes on the release PC; D01 exits 0 with `--strict`. Then STD.
- **Size / tier.** M / sonnet. **Depends on.** D04, QD4.
- **Files shared with.** `scripts/build-windows.ps1`: D01, D02. `scripts/release-local.ps1`: D04.
  `docs/release.md`: D10. DOCS.

##### D07 — Store account, listing, and the no-warning proof (OWNER)

- **Goal.** T3Lab Harness can be installed from the Microsoft Store, and we know for sure that
  this way shows no warning.
- **Files.** `docs/release.md` ("Microsoft Store": the steps per release). No code.
- **What to build.** The owner: (1) opens a developer account at
  `storedeveloper.microsoft.com` (free; a company account if T3Lab publishes for business);
  (2) reserves the name, chooses "EXE or MSI app", gives the versioned R2 address of the D06
  installer and the silent switch `/S`; (3) fills in the listing (a privacy policy address is
  required), and tells the reviewer in the notes that the app starts a local Node process, a
  loopback server on `127.0.0.1`, and can install add-ins for Revit and AutoCAD on a click;
  (4) after approval, installs from the Store on a clean PC with a standard account.
- **Checks.** On the clean PC: no browser warning, no SmartScreen prompt, no UAC prompt; the app
  starts and updates. If a warning appears, write which one in the pull request and mark D09 as
  the next step. Add `storeUrl` to the release settings (D05).
- **Size / tier.** M / owner. **Depends on.** D06.
- **Files shared with.** `docs/release.md`: D10.

##### D08 — winget manifest script

- **Goal.** `winget install T3Lab.Harness` installs the per-user NSIS installer without a
  browser.
- **Files.** New `scripts/winget-manifest.mjs`, new `scripts/test/winget-manifest.test.mjs`, a
  section "winget" in `docs/release.md`.
- **What to build.** From a release's `latest.json`, write the three YAML files of a winget
  manifest (version, installer, default locale) into `release-out/<tag>/winget/`:
  `InstallerType: nullsoft`, `Scope: user`, `InstallerUrl` (the versioned R2 address),
  `InstallerSha256`, publisher and package name exactly as in "Add or remove programs". The docs
  section tells the owner how to check it (`winget validate`, the sandbox test script of
  `microsoft/winget-pkgs`) and how to open the pull request there. The script does not open the
  pull request.
- **Checks.** `node --test scripts/test/winget-manifest.test.mjs`: the three files have the
  required keys; the hash is upper-case hex of 64 characters; a beta version is refused. Then STD.
- **Size / tier.** S / sonnet; the pull request to `microsoft/winget-pkgs` is the owner's.
  **Depends on.** D04, QD5.
- **Files shared with.** `scripts/release-manifest.mjs` (read only): D05. `docs/release.md`:
  D10. DOCS.

##### D09 — Design: Store MSIX package

- **Goal.** Decide, on paper, whether a Store MSIX package can work for the Harness. It is the
  only option with no certificate and no warning from day one.
- **Files.** `roadmap/g-deploy.md` (a new section G.8 with the design and its build tasks). No code.
- **What to build.** Answers, each with a Microsoft link and the date read: (1) how to make an
  MSIX from the Tauri output (Tauri has no MSIX target); (2) full-trust process and the Node
  child process; (3) new files under `AppData` go to a private place per package (G.3 fact 17):
  what that does to `%LOCALAPPDATA%\T3Lab\Harness\data`, to the `t3lab` CLI used from other
  programs, and to the add-in install into the Autodesk folders; whether it can be turned off
  and whether the Store accepts that; (4) named pipes to Revit; (5) the in-app updater must be
  off and the Store updates instead: what changes in `updates.rs` and in Settings; (6) Store
  policy 10.2.2 (code that is downloaded and run): MCP servers from the catalogue, `uv`, Python;
  (7) can the Store build and the NSIS build be installed side by side. End with go or no-go
  and the tasks.
- **Checks.** Every claim has a link or the label "not verified". The owner reads G.8 and
  answers go or no-go.
- **Size / tier.** M / opus/fable. **Depends on.** QD4 (better after D07).
- **Files shared with.** DOCS (`roadmap/`).

##### D10 — Docs sync for signing and channels

- **Goal.** The product docs say what is true after D04 and D07.
- **Files.** `docs/release.md` ("Code signing (Authenticode), optional", "Which one to choose",
  "On the user's PC", "Not done"), `docs/architecture.md` 10.3, `docs/it-deployment.md` 6 (the
  publisher name for AppLocker rules), `README.md` ("Download and update"), `CHANGELOG.md`.
- **What to build.** Replace "the owner still has to choose and buy one" with the choice made;
  add the three checks of G.3 in short; say which channels exist (web, Store, winget) and what
  each shows; remove the `[VERIFY]` marks that D04 answered. No new claims: copy from this
  appendix and from the pull requests of D04 and D07.
- **Checks.** `grep -n "VERIFY availability and price" docs/architecture.md` finds nothing;
  links in the changed sections open. Then STD.
- **Size / tier.** S / haiku. **Depends on.** D04, D07.
- **Files shared with.** `docs/release.md`: D04, D06, D07, D08. DOCS.

### G.7 Open questions for the owner

| # | Question | Blocks | Recommended default |
|---|---|---|---|
| QD1 | Who is the publisher shown to users: a company (its legal name in Vietnam) or you as an individual? The name is fixed in the certificate and should not change later | D03 | **[DECISION NEEDED]** The company. A Store "individual" account is only for work that is not business |
| QD2 | Budget per year for signing? | D03 | About $400 a year for one OV certificate; no EV |
| QD3 | Where does the key live: a USB token at the release PC, or the CA's cloud signing? | D03, D04 | Cloud signing if the price is close (nothing to lose or break); else the token |
| QD4 | List the app in the Microsoft Store? | D06, D07, D09 | Yes: an EXE listing first; MSIX only if D09 says go |
| QD5 | May the installer be listed in winget (a public catalogue) while the repository is private? | D08 | Yes, after the first signed release |
| QD6 | Also offer a PowerShell one-line install for the desktop app, as T3 Code does for its CLI? It avoids the browser warning with no certificate, but users must paste a command, and IT teams often forbid that | — | No. winget covers this need |
| QD7 | Is there, or will there be, a legal entity of the group in the US, Canada, the EU, the UK, Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway or Israel? | Option A | No. If yes: use Artifact Signing (about $120 a year) instead of the OV certificate |
| QD8 | If QW2 ends as "open source": apply to SignPath Foundation for free signing? | Option I | No for now: the publisher would be "SignPath Foundation", and it needs automated builds |

**What could not be verified (2026-12-07):** CA prices and whether each CA validates a company
or an individual in Vietnam; whether Vietnam is on the Store's country list; whether a Store EXE
listing really shows no SmartScreen prompt; whether winget downloads carry the Internet mark;
how Chrome decides "not commonly downloaded"; the month in 2024 when EV lost its bonus; whether
`uv.exe` is signed; the price of the bigger Artifact Signing plan and the life of its normal
certificates; how to turn off the `AppData` redirect in an MSIX package. D03, D04, D07 and D09
answer the ones that matter.

### G.8 Design: Microsoft Store MSIX package (D09)

Written 2026-12-07 for D09. Web pages were read on **2026-12-07**; each fact has its link. "Not
verified" and **[ASSUMPTION]** mark what no vendor page confirmed. No code was changed for this.

**Input that changes G.5: decision QX1 (2026-12-07): no code signing and no paid services; every
release is unsigned.** Two consequences for this appendix:

- The **Store EXE listing (D06, D07) is closed to us**: Store policy 10.2.9 says "The binary and
  all of its Portable Executable (PE) files must be digitally signed with a code signing
  certificate that chains up to a certificate issued by a Certificate Authority (CA) that is part
  of the Microsoft Trusted Root Program", and the MSIX requirements page adds "If you are
  submitting an MSI or EXE installer to the Store, the Store does not re-sign those files"
  ([Store Policies 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies),
  dated 2026-09-14;
  [App package requirements for MSIX app](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements),
  updated 2026-08-24).
- So **MSIX is the only Store route, and the only no-warning route left**: "Your MSIX and AppX
  packages don't have to be signed with a certificate rooted in a trusted certificate authority
  when submitting to the Microsoft Store. The Microsoft Store will automatically re-sign your
  MSIX/AppX packages with a Microsoft certificate during the publishing process" (same MSIX
  page), and "Store-distributed apps are signed by a Microsoft certificate and are never subject
  to SmartScreen download warnings" (G.3 fact 1).

#### G.8.1 Store account: free?

**Yes, both account types are free when opened through `storedeveloper.microsoft.com`:** "there
are **no registration fees** for either account type", and that site "is the only supported entry
point for the new flow. Other paths (e.g. direct via Partner Center, Xbox, or Visual Studio) will
show the legacy flow."
([Open a developer account](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account),
dated 2026-10-29.)

- **Individual** account: identity check with a government ID and a selfie. Meant for developers
  whose apps are "**not in relation to their business, trade, or profession**" (same page). T3Lab
  Harness is a work tool, so an individual account fits only if the owner publishes it as a
  personal, non-commercial project **[DECISION NEEDED: QD1]**.
- **Company** account: also free; needs a D-U-N-S number or official business documents, and a
  work e-mail on the company's domain (Gmail is refused). Manual review "2–5 business days".
- An individual account cannot be changed into a company account later (same page). Choose once.
- **Not verified:** whether Vietnam is on the list of countries where an account can be opened
  (the page does not list countries). The ID check will show it.

#### G.8.2 Building the MSIX from the Tauri output

Tauri makes no MSIX ("Currently Tauri only generates EXE and MSI installers",
[Tauri: Microsoft Store](https://v2.tauri.app/distribute/microsoft-store/)). We pack it ourselves
with free Windows SDK tools on the release PC, following
[Generating MSIX package components](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-manual-conversion)
(updated 2026-04-15):

1. `tauri build --no-bundle` with the Store config overlay (G.8.5), so we get `t3lab-harness.exe`
   and the resource folders (`node/`, `core/`, `cli/`, `uv/`, `knowledge-py/`, `ui/`,
   `THIRD_PARTY_NOTICES.txt`) without an installer. The folder layout must equal what the NSIS
   installer puts under `%LOCALAPPDATA%` **[ASSUMPTION: same layout; compare the file lists in
   the spike]**.
2. A script (new `scripts/build-msix.ps1`) copies them into a staging folder, adds the logo PNGs
   (from `apps/desktop/src-tauri/icons`) and writes `AppxManifest.xml` from a template:
   - `Identity Name`, `Publisher` and `PublisherDisplayName` exactly as Partner Center shows under
     "View app identity details" (case-sensitive, per the MSIX requirements page).
   - `Version`: four numbers; "the last (fourth) section … must be left as 0" and "the first
     section … cannot be 0" (same page). Our `0.2.0` is not allowed as it is. Rule proposed:
     **`<major+1>.<minor>.<patch>.0`** for ever (0.2.0 → 1.2.0.0; 1.0.0 → 2.0.0.0), so it only
     grows **[DECISION NEEDED: QD9]**.
   - `TargetDeviceFamily Name="Windows.Desktop"`, MinVersion `10.0.19041.0` (needed for the
     `uap10` attributes below).
   - `<rescap:Capability Name="runFullTrust"/>` and an `Application` with
     `uap10:RuntimeBehavior="packagedClassicApp"` and `uap10:TrustLevel="mediumIL"`: a full-trust
     desktop app, not an AppContainer app.
3. `makepri.exe` (resources.pri for the logos) and `makeappx.exe pack /d <staging> /p
   T3Lab-Harness-<v>-store-x64.msix`. The file stays **unsigned**; the Store signs it.
4. Before uploading: the Windows App Certification Kit (free, in the SDK), and a local install.
   A local test needs no certificate on Windows 11: an unsigned package with the special
   `OID.2.25.…` publisher installs with `Add-AppxPackage -AllowUnsigned`, but "you'll need to run
   PowerShell as administrator" when it contains programs
   ([Create an unsigned MSIX package](https://learn.microsoft.com/en-us/windows/msix/package/unsigned-package)).
   That admin step is for the test PC only; users install from the Store without admin rights.
   Or `Add-AppxPackage -Register AppxManifest.xml` on the staging folder (same "manual" page).
5. Upload the `.msix` (x64) in Partner Center. `runFullTrust` is a restricted capability: the
   submission asks "how your product uses each capability", and testers approve or fail it
   ([App capability declarations](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/app-capability-declarations),
   dated 2026-12-02). Full-trust desktop apps need it by design (same page: "a Medium IL app
   *needs* to declare the **runFullTrust** restricted capability"), so approval is expected
   **[ASSUMPTION]**.

WebView2: an MSIX cannot run the WebView2 installer. The app uses the Evergreen runtime that is
already on the PC **[ASSUMPTION: present on every Windows 11 PC and most Windows 10 PCs; the app
should show a clear message when it is missing]**.

#### G.8.3 What runs inside the package, and `AppData` virtualization

Facts from [How packaged desktop apps run](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes)
(dated 2026-09-30) and [Flexible virtualization](https://learn.microsoft.com/en-us/windows/msix/desktop/flexible-virtualization)
(updated 2026-01-28):

- Packages install per user under `C:\Program Files\WindowsApps\<package>`, which is **read-only**.
- "New files and folders created under" `AppData\Local` and `AppData\Roaming` "are redirected to a
  per-user, per-package private location". Reads look in the private place first, then in the real
  folder; changes to a file that **already exists** in the real folder go to the real file.
  Writes under `HKCU` are also private.
- "Apart from **AppData**, the app can write to any location where the user has write access,
  including other parts of `%userprofile%`" (flexible virtualization page). Those writes are real.
- On uninstall, the private `AppData` copies are deleted.
- Child processes: the Core (`node.exe`), `uv.exe`, Python, MCP servers and the add-in installer
  are started by the Shell or the Core, so they run **inside the package** and see the same
  private view **[ASSUMPTION: the default for a packaged desktop app; the
  `PROC_THREAD_ATTRIBUTE_DESKTOP_APP_POLICY` breakaway flags in
  [UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)
  exist to change it, which suggests it; test in the spike]**.
- **Turning virtualization off** needs `desktop6:FileSystemWriteVirtualization` = `disabled`, or
  (Windows 11) a list of `ExcludedDirectories`, and both need the restricted capability
  `unvirtualizedResources`. Microsoft: "This capability is designed for certain types of desktop
  PC games that are published by Microsoft and our partners … It is not intended to be used for
  other scenarios" (capability declarations page). **So we must not plan on it**: expect the Store
  to refuse it **[ASSUMPTION: no page says how such a request is judged]**.

What that does to each part of the Harness:

| Part | Where it writes today | Inside the MSIX | Fix |
|---|---|---|---|
| Data folder (chats, settings, `mcp.json`, logs, OCR worker, downloaded add-in zips) | `%LOCALAPPDATA%\T3Lab\Harness\data` (`core_process.rs` `data_dir`, Core `config.ts`) | New folder → private. The app works, but nothing outside sees it, and **uninstall deletes all chats and projects without asking** | The Store build uses a data folder **outside `AppData`**: `%USERPROFILE%\T3Lab\Harness\data` (real writes, kept on uninstall). The Core already reads `T3_DATA_DIR`; the Shell's `harness_root` needs the same rule when packaged |
| `core.json` for the `t3lab` CLI | Data folder | Private → a CLI started by the user in their own terminal cannot find the Core. Agents the Harness starts are inside the package and still work | Solved by the data-folder move, **but** the CLI itself lives in read-only `WindowsApps`, and whether outside programs may run files there is **not verified**. v1 of the Store build: CLI only for agents started by the Harness; say so in the docs (`cliAccess` is off by default anyway) |
| Revit add-in install (`install.ps1` from `t3lab_mcp-revit`, run by the Core) | `.addin` files under `%APPDATA%\Autodesk\Revit\Addins\<year>\` and `%APPDATA%\T3LabRevit\` | **New files → private → Revit never sees them. The one-click install breaks.** Updating an installed add-in may partly work (existing files change in place), but new files of a new version still go private | Options, all to test in the spike: (a) the Shell starts the installer **outside the package** with the breakaway flag of `UpdateProcThreadAttribute` (the page says it is "relevant only to win32 applications that have been converted to UWP packages"; whether a child may leave its parent's package this way is **not verified**); (b) the app opens the add-in's install script in a new PowerShell window started through the Windows shell (Explorer), so it runs outside the package **[ASSUMPTION]**; (c) the Store build only links to the add-in release, and the user runs its installer by hand |
| AutoCAD add-in (bundle copied by the Core) | `%APPDATA%\Autodesk\ApplicationPlugins\T3LabCAD.bundle`, `%APPDATA%\T3LabCAD\` | Same as Revit: private, AutoCAD never loads it | Same options |
| Add-in auth token | Written by Revit / AutoCAD (outside the package) into `%APPDATA%\T3LabRevit\auth_token` | Reads fall back to the real file: works | None |
| "Connect my other AI apps" (writes other apps' MCP config files, e.g. Claude Desktop) | Their files under `%APPDATA%` | Works when the file already exists (changed in place); a **new** file goes private and the other app never sees it | Create such files through the same out-of-package path as the add-in installer, or ask the user to start the other app once first |
| WebView2 profile, Tauri app data | `%LOCALAPPDATA%\<identifier>` | Private | None (only the app uses it) |
| IT policy file | Read from `%ProgramData%\T3Lab\policy.json` | Reads of real files work | None |

**Loopback and named pipes.** The add-ins reach the Harness over `127.0.0.1` (ports 48900–48918,
`apps/core/src/hosts/client.ts`), and `docs/architecture.md` names a pipe
`\\.\pipe\t3lab-harness-<user-sid>`. The virtualization pages list only files and the registry,
and loopback isolation is an AppContainer rule while our app is full trust (`mediumIL`)
**[ASSUMPTION: both keep working; test in the spike]**.

#### G.8.4 Code that is downloaded and run (Store policy 10.2.2)

Policy 10.2.2: "Your product must not attempt to fundamentally change or extend its described
functionality or introduce features or functionality that are in violation of Store Policies
through any form of dynamic inclusion of code. Your product should not, for example, download a
remote script and subsequently execute that script in a manner that is not consistent with the
described functionality." 10.2.3: the product "must not offer to install secondary software that
is not developed by you and does not enhance the functionality of your product." 10.2.4: a
dependency on other software is allowed "if you disclose the dependency at the beginning of the
description". ([Store Policies 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies).)

What we download and run: MCP servers from the catalogue (`npx`, `uvx`), the private CPython and
the OCR worker's wheels (through `uv`), the e5 model, and our own Revit and AutoCAD add-ins.

- These are described features that the user starts on a click, not a change of what the app
  does. Say so in the listing and in the certification notes: "installs MCP tool servers chosen
  by the user from a signed catalogue; installs the publisher's own Revit and AutoCAD add-ins;
  needs Revit or AutoCAD for those features" (the 10.2.4 disclosure).
- The add-ins are "developed by you" (our repositories), which 10.2.3 allows. Third-party MCP
  servers are the grey zone **[ASSUMPTION: accepted when disclosed; a reviewer may refuse]**.
- Fallback if refused: a Store build whose MCP catalogue lists only the publisher's own servers.
  Decide only after a refusal.

#### G.8.5 Updater off in the Store build

The Store updates MSIX apps. Our updater runs the NSIS installer, which in a packaged app would
install a **second, unpackaged copy** next to the Store one (it cannot write into the read-only
package). Policy 10.2.5 ("installed and updated only through the Store") is written for games and
Xbox, so it does not bind us, but the result would be broken either way.

- The Shell detects "running from a package" at run time (Win32 `GetCurrentPackageFullName`
  returns `APPMODEL_ERROR_NO_PACKAGE` when unpackaged **[not re-read on 2026-12-07]**) instead of
  a second build flavour of the code. The Store config overlay
  (`tauri.microsoftstore.conf.json`) also leaves `plugins.updater.endpoints` empty, so "no update
  address" is true even before the check.
- `updates.rs`: when packaged, `update_check`, `update_download`, `update_install`,
  `update_set_daily`, `update_set_channel`, `update_offline_inspect` and the offline install
  return a clear error ("This copy is updated by the Microsoft Store") and make no network call.
- Settings → About and updates: shows "Updated by the Microsoft Store" and hides the channel
  switch, "Check for updates", the daily check and "Install from offline pack". No beta channel in
  the Store build.
- The IT policy `updates` field does nothing in the Store build; IT keeps the MSI.

#### G.8.6 Store build and NSIS build side by side

Both can be installed: different install folders, different uninstall entries **[ASSUMPTION;
test in the spike]**. Problems and rules:

- **Shared data folder.** If the Store build used `%LOCALAPPDATA%\T3Lab\Harness\data`, it would
  change old files in the real folder and put new files in its private copy: a split folder that
  corrupts state. With the move of G.8.3 (`%USERPROFILE%\T3Lab\Harness\data`) the two builds
  have separate data. On first start, the Store build offers to **copy** (not move) the NSIS
  build's data folder when it finds one (reading real files works).
- **Both running at once**: two Cores, the same add-in ports and pipe name. The Store build refuses
  to start while the NSIS build runs, and says which one is running.
- The download page (D05) says: install one of the two; to switch, uninstall the other.

#### G.8.7 Recommendation: conditional GO (spike first)

**Go for a spike; no-go for building the full pipeline yet.**

- Why go: under QX1 it is the only way to install the Harness on a fresh Windows PC with no
  SmartScreen or browser warning; it costs nothing (free account, Microsoft signs and hosts); and
  most of the app needs no change (full trust; Node, uv and loopback should work as they are).
- Why not yet: the **add-in install breaks** under `AppData` virtualization (G.8.3); the switch
  that turns virtualization off is meant for Microsoft's game partners; and the workaround
  (starting the installer outside the package) is not documented for our case. If no workaround
  works, the Store build loses one-click add-in install, a core feature of a BIM tool. Second
  risk: policy 10.2.2 and the MCP catalogue (G.8.4). Third: the account type (QD1) and whether
  Vietnam can open an account.
- The spike answers the technical unknowns on one Windows 11 PC with no Store account and no
  certificate (unsigned local install, G.8.2 step 4). The account and the submission come only
  after the spike passes.

**Proposed tasks** (for the lead to add to `roadmap/tasks.md`; ids continue after D10):

| Id | Title | Size | Tier | Depends on | Owner? |
|---|---|---|---|---|---|
| D11 | Spike: MSIX by hand on Windows 11. Pack the Tauri output, install it unsigned, and test (1) the app, Core, uv/Python and one MCP server start; (2) the Revit and AutoCAD add-in install with options (a), (b), (c) of G.8.3; (3) loopback and pipe to a running Revit; (4) side by side with the NSIS build. Write the results here as G.8.8 with go or no-go | M | opus/fable | QD4 | **OWNER** (Windows PC with Revit) |
| D12 | `scripts/build-msix.ps1`, the `AppxManifest.xml` template, `tauri.microsoftstore.conf.json`, the version rule (QD9), and a test for the manifest template | M | sonnet | D11 = go | — |
| D13 | Shell and Core for the packaged build: packaged detection, updater off (G.8.5), data folder outside `AppData` (G.8.3), the copy-from-NSIS offer and the "other build is running" stop (G.8.6), the chosen add-in install path | M | sonnet | D11 = go | — |
| D14 | Store account (free, via `storedeveloper.microsoft.com`), name reservation, listing with the 10.2.4 disclosure, the `runFullTrust` justification, first submission, and the no-warning proof on a clean PC with a standard account | M | owner | D12, D13, QD1 | **OWNER** |

**New question for the owner:**

| # | Question | Blocks | Recommended default |
|---|---|---|---|
| QD9 | Store package version: the Store forbids a first number of 0, and our versions start with 0. Use `<major+1>.<minor>.<patch>.0` for ever? | D12 | Yes |

**Not verified (2026-12-07):** whether children of a packaged app can leave its virtualization,
and whether a script started through Explorer does; whether outside programs can run files inside
`WindowsApps`; whether the Store accepts third-party MCP servers under 10.2.2; whether
`runFullTrust` is approved without questions; whether Vietnam can open a Store account; whether
WebView2 is on every target PC; the exact folder layout of `tauri build --no-bundle`. D11 answers
the technical ones, D14 the Store ones.
