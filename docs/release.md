# Releases and updates

How T3Lab Harness is versioned, built, signed, published on T3Lab's own web host and updated on
users' PCs. Design background: [architecture.md](architecture.md) 10.1–10.3. User-facing
summary: README "Download and update".

## In short

- One version for the whole app: `node scripts/bump-version.mjs 0.2.0` writes it everywhere.
- A tag `v0.2.0` runs `.github/workflows/release.yml`. It builds the Revit add-in and the AutoCAD
  plug-in for 2024–2027, then the per-user installer (with both inside), the portable zip, the
  add-in zips and the offline pack,
  signs the updater package (and, when the secrets are set, Authenticode-signs the exe, installer
  and add-in DLLs), writes `latest.json` and a download page, and uploads everything to an
  S3-compatible bucket: Cloudflare R2 by default.
- The installer installs the Revit add-in for the current user for every Revit year it finds
  (see "Revit add-in" below), and the AutoCAD plug-in for every AutoCAD year it finds.
- **Channels:** a tag with a pre-release suffix (`v0.2.0-beta.1`) publishes to the **beta**
  channel only (`<base>/beta/latest.json` and `<base>/beta/index.html`); a plain tag publishes to
  **stable** (`<base>/latest.json`). Never both; a pre-release cannot be forced onto stable.
- The app checks `latest.json` only when the user presses **Check for updates** in Settings →
  About and updates, or once a day if the user turned on **Check once a day** (off by default).
  Installing always needs a click. The portable build shows a download link instead.
- The repo is private, so updates are **not** served from GitHub Releases. Any static HTTPS host
  works; nothing in the code names a host.
- Without GitHub's hosted runners: `scripts/build-windows.ps1` builds an unsigned installer on your
  own PC ("Build without GitHub Actions"), or the workflows run on a self-hosted runner when the
  `WINDOWS_RUNNER` variable is set ("Self-hosted runner").

## Files on the web host

```
<base>/latest.json                    stable: changes in place (no-cache)
<base>/index.html                     stable download page: installer, portable zip, add-ins, offline pack, SHA-256
<base>/beta/latest.json               beta channel (tags with a suffix, v0.3.0-beta.1)
<base>/beta/index.html                beta download page
<base>/<version>/T3Lab-Harness-<version>-setup-win-x64.exe
<base>/<version>/T3Lab-Harness-<version>-portable-win-x64.zip
<base>/<version>/T3Lab-Revit-Addin-<version>-Revit<year>.zip   (2024–2027, for a manual install only)
<base>/<version>/T3Lab-AutoCAD-Plugin-<version>.zip             (the ApplicationPlugins bundle, manual install only)
<base>/<version>/T3Lab-Harness-<version>-offline-win-x64.zip    (offline pack, see below)
<base>/<version>/SHA256SUMS.txt
<base>/<version>/latest.json          copy, used for a rollback
```

`<base>` is `T3LAB_UPLOAD_PUBLIC_BASE_URL`, for example `https://downloads.t3lab.example/harness`.
The versioned files never change after upload (cache them forever).

`latest.json` is the static format of `tauri-plugin-updater`, plus fields the UI reads:

```json
{
  "version": "0.2.0",
  "notes": "…the CHANGELOG.md section of 0.2.0…",
  "pub_date": "2026-12-01T10:00:00Z",
  "platforms": { "windows-x86_64": { "signature": "<content of the .sig file>", "url": "<base>/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe" } },
  "page": "<base>/index.html",
  "installer": { "url": "…", "sha256": "…" },
  "portable": { "url": "…", "sha256": "…" },
  "addins": [{ "revit": "2025", "url": "…", "sha256": "…" }]
}
```

A beta `latest.json` also has `"channel": "beta"`, and its `page` is `<base>/beta/index.html`.
When present, `autocad` and `offline` give the URL and SHA-256 of the AutoCAD zip and the offline pack.

Written by `scripts/release-manifest.mjs` (tests: `scripts/test/release.test.mjs`, `scripts/test/channels.test.mjs`).

## One-time setup

### 1. The updater signing key (Ed25519, minisign format)

The updater installs a package only if its signature matches the public key built into the app.
The private key must never be in the repo.

On your own PC (not in CI), from the repo:

```bash
cd apps/desktop
pnpm tauri signer generate -w ~/.tauri/t3lab-harness.key
```

It asks for a password (use one), then writes `~/.tauri/t3lab-harness.key` (private) and
`~/.tauri/t3lab-harness.key.pub` (public).

1. Put the **whole content** of `t3lab-harness.key.pub` into
   `apps/desktop/src-tauri/tauri.conf.json` → `plugins.updater.pubkey`, replacing the text that
   starts with `REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY`. Commit it. Until then
   `scripts/release-check.mjs` stops every release build with a clear error, and builds show
   "Updates are off" in Settings.
2. In GitHub → the repo → Settings → Secrets and variables → Actions → **Secrets**, add:
   - `TAURI_SIGNING_PRIVATE_KEY`: the whole content of `t3lab-harness.key`;
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password.
3. Keep a backup of the private key and its password in the company password manager. **If the
   key is lost, installed apps can no longer update**: every user has to download and install the
   next version by hand once, from a build with the new public key.

The app has `requireSignedVersion` on: the signature also covers the version number, so a
tampered `latest.json` cannot offer an old, validly signed build as a new one.

### 2. The web host: Cloudflare R2 (default)

The publish job uploads with the AWS CLI to any S3-compatible service; nothing in the code names a
host. Cloudflare R2 is the documented default. Set the values below in GitHub → the repo →
Settings → Secrets and variables → Actions. Each upload name is read from **Variables** first,
then from **Secrets**, so either place works; keys belong in Secrets.

**Step by step (R2):**

1. **Bucket.** Cloudflare dashboard → R2 Object Storage → **Create bucket**, for example
   `t3lab-downloads`. Location: automatic. (A bucket in a jurisdiction, EU or FedRAMP, has its own
   S3 endpoint; use the default jurisdiction unless you need one.)
2. **Public URL.** Bucket → **Settings**:
   - **Custom Domains → Add** (recommended): a domain that is a zone in the same Cloudflare
     account, for example `downloads.t3lab.example`. Status goes from Initializing to Active
     within minutes. Caching, WAF and access rules only work on a custom domain.
   - or **Public Development URL → Enable** (type `allow`): `https://pub-<hash>.r2.dev`. Cloudflare
     rate-limits it and says it is for development only; fine for a first test.
3. **API token.** R2 Object Storage overview → **Manage API tokens** (Account Details) → **Create
   Account API token** → permission **Object Read & Write** → **Specify bucket(s)**: only
   `t3lab-downloads` → Create. Copy the **Access Key ID** and **Secret Access Key** now: the secret
   is shown once. Note your **account ID** (dashboard, R2 overview or the URL).
4. **GitHub settings:**

| Name | Where | R2 value | What |
|---|---|---|---|
| `T3LAB_UPLOAD_ENDPOINT` | Variable | `https://<account_id>.r2.cloudflarestorage.com` | S3 API endpoint |
| `T3LAB_UPLOAD_REGION` | Variable, optional | `auto` (the default) | R2 needs a region in the request but ignores it |
| `T3LAB_UPLOAD_BUCKET` | Variable | `t3lab-downloads` | Bucket name |
| `T3LAB_UPLOAD_PREFIX` | Variable, optional | `harness` | Folder inside the bucket; must match the public URL |
| `T3LAB_UPLOAD_PUBLIC_BASE_URL` | Variable | `https://downloads.t3lab.example/harness` (or `https://pub-<hash>.r2.dev/harness`) | Public HTTPS URL of the folder that holds `latest.json` |
| `T3LAB_UPLOAD_ACCESS_KEY_ID` | **Secret** | the token's Access Key ID | |
| `T3LAB_UPLOAD_SECRET_ACCESS_KEY` | **Secret** | the token's Secret Access Key | |
| `T3LAB_UPDATE_URL` | Variable, optional | `https://downloads.t3lab.example/harness/latest.json` | The address built into the app. Default: `<T3LAB_UPLOAD_PUBLIC_BASE_URL>/latest.json` |

5. **Check by hand** (optional, from your PC with the AWS CLI and the token):
   `aws s3 ls s3://t3lab-downloads --endpoint-url https://<account_id>.r2.cloudflarestorage.com --region auto`.

**CORS: not needed.** The app's updater downloads `latest.json` and the installer from the Rust side
(`tauri-plugin-updater`, an HTTP client in the Shell), not with `fetch` from the web page, and the
download page uses plain links. Browsers only apply CORS to scripts reading another origin. Add a
CORS rule only if you later read `latest.json` from JavaScript on another site.

**Cache headers** (set by the upload step, stored with each object and sent by R2 and Cloudflare's
cache): versioned files under `<version>/` get `Cache-Control: public, max-age=31536000, immutable`
(they never change); `latest.json` and `index.html` get `no-cache, max-age=0`, so every check sees
a new release at once. Cloudflare's cache does not cache `.json` or `.html` by default anyway.

**Checked against Cloudflare's docs (2026-11-27):** the S3 endpoint format
`https://<ACCOUNT_ID>.r2.cloudflarestorage.com` and region `auto`, used with `--endpoint-url` on
each AWS CLI command (developers.cloudflare.com/r2/examples/aws/aws-cli/); token permissions
"Object Read & Write" with optional bucket scoping and the secret shown once
(developers.cloudflare.com/r2/api/tokens/); the r2.dev rate limit and custom domains in the same
account (developers.cloudflare.com/r2/buckets/public-buckets/). The upload sets
`AWS_REQUEST_CHECKSUM_CALCULATION=when_required` and `AWS_RESPONSE_CHECKSUM_VALIDATION=when_required`
for S3-compatible services that do not take the newer default checksums of AWS CLI 2.23+; R2's AWS
CLI page does not mention them, so this was not verified against R2 and is harmless if unneeded.

Without the upload settings the release still builds and signs everything, attaches the whole
site folder as the workflow artifact `t3lab-harness-<version>-site`, and the job says which
settings are missing. You can then upload that folder by hand, keeping its layout.

Without `T3LAB_UPDATE_URL` and `T3LAB_UPLOAD_PUBLIC_BASE_URL` the build has no update address:
Settings says "Updates are off" and the app never calls out.

#### Other hosts: Supabase Storage, S3, B2, MinIO

1. Supabase project → Storage → **New bucket**, for example `downloads`, and make it **Public**.
2. Check the upload size limit (Storage → Settings): the installer is about 100 MB. On the Free
   plan the limit is 50 MB per file, which is too small; a paid plan lets you raise it.
3. Project Settings → Storage → **S3 Connection**: turn it on, note the endpoint
   `https://<project-ref>.supabase.co/storage/v1/s3` and the region, and create an **S3 access
   key** (Access key ID and Secret access key).
4. GitHub settings: `T3LAB_UPLOAD_ENDPOINT` = that endpoint, `T3LAB_UPLOAD_BUCKET` = `downloads`,
   `T3LAB_UPLOAD_REGION` = the project region (for example `ap-southeast-1`),
   `T3LAB_UPLOAD_PREFIX` = `harness`, `T3LAB_UPLOAD_PUBLIC_BASE_URL` =
   `https://<project-ref>.supabase.co/storage/v1/object/public/downloads/harness`, and the two
   keys as secrets.

AWS S3, Backblaze B2, MinIO and others work the same way: endpoint, bucket, region, keys and the
public URL of the folder.

### 3. Code signing (Authenticode), optional

Without signing secrets the build works and is **unsigned**: the workflow summary says
"unsigned: SmartScreen will warn", the download page tells users how to get past the warning, and
nothing else changes. With one of the two set-ups below, CI signs, before anything is packaged:

- the Revit add-in DLLs (`T3Lab.Revit.dll` for each year, before they go into the installer and the zips);
- the app exe, the NSIS uninstaller and the NSIS installer (by Tauri, from the config that
  `scripts/signing.mjs config` writes);

and then checks with `Get-AuthenticodeSignature` that each one is `Valid`, or fails. The bundled
Node and uv keep their own vendor signatures. Set **one** of the two; both, or half of one, fails the
build at the start (`scripts/signing.mjs mode`, tests in `scripts/test/signing.test.mjs`).
**Never commit a certificate** (`*.pfx` and `*.p12` are in `.gitignore`).

**(a) A PFX certificate** (an OV certificate you can export as a .pfx; most CAs now issue OV and
EV keys on hardware tokens or cloud HSMs only, so check that yours can be exported):

| Name | Where | Value |
|---|---|---|
| `WINDOWS_CERTIFICATE` | **Secret** | base64 of the .pfx: `certutil -encode cert.pfx cert.txt` (on Windows), then the content of `cert.txt`; or `base64 -w0 cert.pfx` |
| `WINDOWS_CERTIFICATE_PASSWORD` | **Secret** | the .pfx password |
| `WINDOWS_TIMESTAMP_URL` | Variable, optional | your CA's RFC 3161 time-stamp server; default `http://timestamp.digicert.com` |

CI decodes it into the runner's temp folder, imports it into `Cert:\CurrentUser\My`
(`Import-PfxCertificate`, as in Tauri's Windows signing guide), deletes the file, and passes the
thumbprint to Tauri as `bundle.windows.certificateThumbprint` with `digestAlgorithm: sha256`,
`timestampUrl` and `tsp: true` (RFC 3161). The DLLs are signed with the Windows SDK's `signtool sign
/sha1 <thumbprint> /fd sha256 /tr <url> /td sha256`.

**(b) Azure Trusted Signing** (Microsoft's signing service, now called Azure Artifact Signing):
create a Trusted Signing account and a certificate profile in Azure (identity validation for your
organisation), an App Registration with a client secret, and give it the "Trusted Signing
Certificate Profile Signer" role on the account. Then:

| Name | Where | Value |
|---|---|---|
| `AZURE_CLIENT_ID` | **Secret** | the App Registration's client ID |
| `AZURE_CLIENT_SECRET` | **Secret** | its client secret |
| `AZURE_TENANT_ID` | **Secret** | your directory (tenant) ID |
| `T3LAB_ARTIFACT_SIGNING_ENDPOINT` | Variable | the account's endpoint, for example `https://wus2.codesigning.azure.net` |
| `T3LAB_ARTIFACT_SIGNING_ACCOUNT` | Variable | the account name |
| `T3LAB_ARTIFACT_SIGNING_PROFILE` | Variable | the certificate profile name |

CI installs `artifact-signing-cli` 0.12.0 (`cargo install --version 0.12.0 --locked`; crates.io,
MIT, published 2026-10-18) and Tauri runs it through `bundle.windows.signCommand` in object
notation: `artifact-signing-cli -e <endpoint> -a <account> -c <profile> -d "T3Lab Harness" %1`.
The tool needs .NET, the Azure CLI and signtool, which the `windows-latest` runner has.

**Checked against Tauri's guide (v2.tauri.app/distribute/sign/windows, 2026-11-27):** the keys
`certificateThumbprint`, `digestAlgorithm`, `timestampUrl`; the PFX import into
`Cert:\CurrentUser\My` with `certutil -decode` and `Import-PfxCertificate`; `signCommand` with `%1`
for the file, and its Azure example with `artifact-signing-cli -e -a -c -d` and the three `AZURE_*`
variables (the guide used to name the tool `trusted-signing-cli`; it is the same project, renamed).
From the Tauri CLI 2.12 config schema: `tsp` and the object form `{ "cmd", "args" }` of
`signCommand`. The guide does not say which files Tauri signs; the Tauri bundler signs the main
exe, the uninstaller and the installer, which is why the add-in DLLs are signed by our own step.

**SmartScreen and reputation (brief):** SmartScreen decides per file and publisher from reputation.
Since 2024 an EV certificate no longer gets instant reputation; EV, OV and Trusted Signing are all
treated the same way and a new certificate or a new file may still show a warning until enough
users have run it. Signing still matters: the publisher name is shown instead of "Unknown
publisher", reputation builds up per publisher instead of starting from zero with every release,
and antivirus tools trust signed files more. Trusted Signing is only open to organisations (and
individual developers) in some countries (see the next section). Prices are not given here: they
were not verified.

#### Which one to choose

1. **Azure Trusted Signing (Artifact Signing), if your organisation is eligible.** No certificate
   file or token to keep, the key stays in Microsoft's HSM, certificates renew themselves, and CI
   signs with three secrets (mode (b)). Eligibility, from Microsoft's quickstart
   (learn.microsoft.com/azure/artifact-signing/quickstart, "Prerequisites", page updated
   2026-11-20, read 2026-11-27): *"Public Trust certificates are available to organizations in the
   United States, Canada, the European Union, the United Kingdom, Australia, New Zealand, Japan,
   South Korea, Singapore, Switzerland, Norway, and Israel. Individual developers must be located in
   the United States or Canada."* It also needs a paid Azure subscription and an identity
   validation of the organisation (1 to 30 business days). **Vietnam is not on the list, so a
   company registered in Vietnam cannot use it today.** A legal entity of the group in one of those
   countries can.
2. **Otherwise an OV code-signing certificate from a public CA**, either
   - as a **PFX** you can export (mode (a)); few CAs still issue exportable keys, so ask before you
     buy; or
   - with the key in the **CA's cloud HSM** (or your own cloud HSM / key vault) and used through
     signtool with the vendor's signing tool or KSP. This repo does not have a ready-made mode for a
     specific vendor: add its tool to the Windows job and point Tauri's `signCommand` at it the same
     way mode (b) does, then sign the add-in DLLs with the same command.
3. EV gives no SmartScreen advantage since 2024 (see below); pick OV unless a customer asks for EV.

Both modes stay in the code; nothing changes until the secrets are set.

#### Pull requests stay unsigned

CI on pull requests and pushes (`.github/workflows/ci.yml`, job "Windows installer and portable
zip") builds the installer **without** any signing: it calls `.github/actions/windows-build`
without signing inputs, and GitHub does not pass repository secrets to workflows run from forks.
Only `release.yml` (a tag or a manual run) reads the signing secrets. A PR build therefore shows
"Unknown publisher" and SmartScreen warns; that is expected. Do not add signing to `ci.yml`: a
pull request could otherwise run code with the signing identity.

The updater's Ed25519 signature (`TAURI_SIGNING_PRIVATE_KEY`, section 1) is separate and always
used; it is what the app checks before it installs an update.

## How to release

1. `node scripts/bump-version.mjs 0.2.0` — writes the version into `tauri.conf.json`,
   `Cargo.toml` and `Cargo.lock`, the `package.json` files, the Core `VERSION`
   (`apps/core/src/app.ts`) and the Revit add-in (`T3Lab.Revit.csproj`, `AddinVersion` in
   `App.cs`; the add-in sends it to the app when it connects).
2. Add a `## [0.2.0] - <date>` section to `CHANGELOG.md`. It becomes the release notes in the app
   and on the download page. Without it, the tag message is used.
3. Run the checks (`pnpm --filter @t3lab/protocol build && pnpm typecheck && pnpm test`), commit,
   and merge to `main`.
4. Tag and push: `git tag -a v0.2.0 -m "T3Lab Harness 0.2.0" && git push origin v0.2.0`.
   Or run the **Release** workflow by hand (Actions → Release → Run workflow) with `0.2.0`.

What the workflow does:

1. **check** — the tag matches every version field, the public key is not the placeholder, the
   update address is HTTPS, `TAURI_SIGNING_PRIVATE_KEY` is set; collects the release notes.
   Fails in seconds with a message that says what to fix.
2. **revit-addin** — builds the add-in for Revit 2024, 2025, 2026 and 2027 (artifacts
   `release-addin-build-<year>`).
3. **windows** (after revit-addin) — the same build as CI (`.github/actions/windows-build`):
   selects the signing mode from the secrets (fails fast when half set), Authenticode-signs the
   add-in DLLs, `package-resources.mjs --addin-dir … --require-addin` puts them with
   `install.mjs` into `resources/revit-addin/`, then `tauri build` with
   `bundle.createUpdaterArtifacts`, the update address (`tauri.release.conf.json`, written by
   `release-check.mjs --write-config`) and the signing config: installer and its `.sig`, portable
   zip, one add-in zip per year (`install.mjs layout`), signature check, silent per-user install,
   smoke test of the installed Core, check that the hook installed the add-in into a stand-in
   Revit 2026 folder and that the uninstaller removed only our files.
4. **publish** — `latest.json`, `index.html` (signed or unsigned note), `SHA256SUMS.txt`;
   attaches them as an artifact; uploads the versioned files first, then `index.html` and
   `latest.json` (so `latest.json` never points to a missing file) with the cache headers above;
   reads the public `latest.json` back. The workflow summary says signed or "unsigned:
   SmartScreen will warn".

Pre-release versions (`0.3.0-beta.1`) build the same way; there is no separate beta channel yet,
so a published pre-release reaches everyone who checks.

## Build without GitHub Actions

When hosted runners are not available (for example a billing problem on the account),
`scripts/build-windows.ps1` builds the installer on your own Windows PC with the same commands as
`.github/actions/windows-build`, without signing.

**Prerequisites** (the script checks each one first and says what to install):

- Windows 10 or 11, x64.
- Node.js 22.13 or later and pnpm 10 (`corepack enable`, or `npm install -g pnpm@10.28.0`).
- Rust from [rustup.rs](https://rustup.rs) with the MSVC toolchain (`x86_64-pc-windows-msvc`), and
  the Visual Studio Build Tools with "Desktop development with C++" (the
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)). WebView2 is part of Windows 10/11.
- Only for `-Revit` / `-AutoCAD`: the .NET SDK 8 or later (10 or later for the 2027 builds).
- Internet: `pnpm install`, the pinned Node and uv that `package:resources` downloads (checked
  against their SHA-256), Rust crates, and the NSIS / WiX tools that Tauri downloads on first use.

**Run it** from the repo folder:

```powershell
pwsh -File scripts/build-windows.ps1                       # installer only, no add-ins
pwsh -File scripts/build-windows.ps1 -Revit 2025,2026 -AutoCAD 2026 -Portable
# Windows PowerShell 5.1 (no pwsh): allow the script for this one run
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Msi
```

| Option | What it adds |
|---|---|
| `-Revit 2024,2025` | `dotnet build apps/revit-addin/T3Lab.Revit.csproj -c Release -p:RevitVersion=<year>` for each year, before packaging; the installer then installs the add-in per user |
| `-AutoCAD 2026` | `dotnet build apps/autocad-addin/src/T3Lab.AutoCAD/T3Lab.AutoCAD.csproj -c Release -p:AutocadVersion=<year>` |
| `-Portable` | `T3Lab-Harness-portable-win-x64.zip` in the repo folder (exe, resources, `portable.flag`) |
| `-Msi` | the per-machine MSI with `src-tauri/tauri.msi.conf.json`, built last as in CI |

Steps, in the action's order: `pnpm install --frozen-lockfile`, `pnpm build`, the add-in builds,
`pnpm package:resources --target win-x64` (it takes the add-ins from `bin/Release/<year>`, so an
older local build of another year is shipped too), the smoke test of the packaged Core and CLI
(`scripts/smoke-core.mjs` with the bundled Node), then `pnpm --filter @t3lab/desktop tauri build
--config src-tauri/tauri.bundle.conf.json`. At the end it prints the paths of the files it made:

- installer: `apps\desktop\src-tauri\target\release\bundle\nsis\T3Lab Harness_<version>_x64-setup.exe`
  (the exact name comes from Tauri; the script prints it);
- with `-Portable`: `T3Lab-Harness-portable-win-x64.zip` in the repo folder;
- with `-Msi`: `apps\desktop\src-tauri\target\release\bundle\msi\*.msi`.

What differs from a CI or release build:

- **Unsigned.** No Authenticode: Windows shows "Unknown publisher" and SmartScreen warns ("More
  info" → "Run anyway"). Fine for testing and for your own office; for wider distribution use the
  signed release build.
- **No updates.** No update address and no updater signature are built in, so Settings says
  "Updates are off" and the app never checks. Install the next local build over it by hand (data
  is kept).
- **Not installed and tested.** CI also installs the setup silently, smoke-tests the installed Core
  and checks the add-in hook and the uninstaller; the script stops after the build. Run the setup
  yourself to try it. No add-in zips and no offline pack are made.
- Not run on Windows yet: the script was written against the action and checked only by
  `scripts/test/build-windows.test.mjs` (the same commands as the action and `ci.yml`, ASCII only),
  not executed in PowerShell. [VERIFY on Windows, in pwsh 7 and Windows PowerShell 5.1]

## Self-hosted runner

The workflows can run their jobs on your own PC instead of GitHub's machines, without editing
YAML. Every job reads its runner from a repository variable:

- Windows jobs (Revit add-in, installer): `runs-on: ${{ vars.WINDOWS_RUNNER || 'windows-latest' }}`
- Linux jobs (TypeScript, knowledge worker, Rust tests, AutoCAD plug-in, release check and publish):
  `runs-on: ${{ vars.LINUX_RUNNER || 'ubuntu-latest' }}`

GitHub's context table allows `vars` in `jobs.<job_id>.runs-on` (docs.github.com, "Contexts
reference", context availability, read 2026-11-30). Unset variables mean GitHub-hosted runners, as
before.

**Register the runner** (on the PC that will build):

1. GitHub → the repo → **Settings → Actions → Runners → New self-hosted runner**, choose Windows
   x64, and run the commands shown there in PowerShell (download, `config.cmd --url … --token …`).
2. When `config.cmd` asks for labels, add one of your own, for example `t3lab-windows`. Every
   runner also gets `self-hosted`, `Windows` and `X64`.
3. Run it as a service when asked, under a **separate local Windows user** made for the runner
   (not your own account, see below), or start `run.cmd` by hand when you want to build.
4. GitHub → **Settings → Secrets and variables → Actions → Variables → New repository variable**:
   `WINDOWS_RUNNER` = `t3lab-windows` (one label). Remove the variable to go back to
   GitHub-hosted runners.
5. `LINUX_RUNNER` only if you also have a Linux runner (for example Ubuntu, or Ubuntu in WSL 2
   [VERIFY]): the Linux jobs use `sudo apt-get`, so they need Debian/Ubuntu with sudo without a
   password. Do not point `LINUX_RUNNER` at the Windows runner. Without it the Linux jobs still
   wait for GitHub-hosted runners.

**What the PC needs** (hosted runners have it; a self-hosted one does not by default): PowerShell 7
(`pwsh`, the action's steps use it), Git for Windows with its `bash` on `PATH`
(`dtolnay/rust-toolchain` runs bash steps and installs rustup if missing), the Visual Studio Build
Tools with "Desktop development with C++". Node, pnpm, the .NET SDKs and Rust are installed by the
setup actions. For signed builds: signtool (Windows SDK), and for Azure Trusted Signing also .NET
and the Azure CLI.

**The PC is not a fresh machine.** The Windows build installs the app silently for the runner's
user, smoke-tests it and uninstalls it; `release.yml` also installs the MSI for all users and writes
a test policy to `%ProgramData%\T3Lab`. On a self-hosted runner (`RUNNER_ENVIRONMENT` is
`self-hosted`) the action therefore:

- stops if T3Lab Harness is already installed for the runner's user, or for all users in Program
  Files, instead of replacing and then removing it;
- stops if `%ProgramData%\T3Lab` already exists, instead of overwriting and deleting a real policy;
- removes the stand-in `Other.addin` it created, and does not fail when the hook installs the add-in
  for a Revit year that is really installed on the PC (it does install it for the runner's user and
  removes it again on uninstall).

So: use a separate Windows user for the runner, and do not run `release.yml` on a PC that has the
T3Lab MSI or a machine policy. The MSI steps need that user to be an administrator
(`msiexec /qn` per machine); `ci.yml` does not build the MSI.

**Security.** A self-hosted runner runs whatever the workflow says with that user's rights on your
PC. Use it only with this **private** repo and pull requests from people you trust; never with a
public repo or forks (GitHub's own advice). Repository secrets (signing keys) are readable by jobs on
it, so keep the PC and the runner user locked down.

**Billing.** GitHub lists self-hosted runners as free usage. Whether jobs on a self-hosted runner
still start while the account has a billing lock is not stated in GitHub's billing docs [VERIFY];
if they do not, use `scripts/build-windows.ps1` above.

## Roll back

`latest.json` is the only pointer. To stop offering a bad version, copy the previous version's
copy over it:

```bash
aws s3 cp s3://<bucket>/<prefix>/0.1.0/latest.json s3://<bucket>/<prefix>/latest.json \
  --endpoint-url "$T3LAB_UPLOAD_ENDPOINT" --region auto --content-type application/json --cache-control "no-cache, max-age=0"
```

and restore `index.html` from the matching workflow artifact (`t3lab-harness-0.1.0-site`).
Users who have not updated yet then stay on 0.1.0. The updater never installs an older version,
so users who already installed the bad one need a **fixed, higher** version (for example 0.2.1
built from the good commit), or they reinstall 0.1.0 by hand from the download page (their data
folder is kept).

## Offline pack

For an office without internet. `T3Lab-Harness-<version>-offline-win-x64.zip` holds one folder:

```
offline.json            format t3lab-offline-pack, version, channel, created, the installer's path
README.txt
SHA256SUMS.txt          every file of the pack (offline.json and README.txt included) with its SHA-256
SHA256SUMS.txt.sig      updater (minisign) signature of SHA256SUMS.txt, made in CI with the same key
installer/T3Lab-Harness-<version>-setup-win-x64.exe (+ .sig, its own updater signature with the version)
addins/T3Lab-Revit-Addin-<version>-Revit<year>.zip, addins/T3Lab-AutoCAD-Plugin-<version>.zip
knowledge/uv-cache/     uv's cache after `uv sync --frozen --no-dev` of apps/knowledge-py: every wheel
                        of uv.lock (uv checks each against the hash in uv.lock) and the build backend
knowledge/python/       the private CPython uv installs (python-build-standalone, PSF licence)
knowledge/models/multilingual-e5-small/<revision>/   the built-in embedding model (MIT licence,
                        checked 2026-11-27 on the Hugging Face API; files checked against the
                        SHA-256 pinned in apps/core/src/knowledge/localEmbed.ts)
```

- **Built** in the release workflow's Windows job: `scripts/offline-knowledge.mjs` (the bundled
  uv, the network) fills `knowledge/`, `scripts/offline-pack.mjs` lays out the folder and
  `SHA256SUMS.txt`, `tauri signer sign` signs `SHA256SUMS.txt` with `TAURI_SIGNING_PRIVATE_KEY`,
  and the folder is zipped. Tests: `scripts/test/channels.test.mjs` (layout, every hash).
- **Installed** from Settings → Updates → **Install from offline pack** (a folder or the .zip;
  `update_offline_inspect` / `update_offline_install` in `src-tauri/src/offline.rs`, tested with a
  pack signed by a test key in `src-tauri/testdata/`). Before anything runs, the Shell checks:
  `SHA256SUMS.txt.sig` against the app's updater public key; every listed file against its hash,
  and that no unlisted file is in the pack; the installer's own signature and that it was signed
  for the pack's version; that the version is newer than the app (**never a downgrade**). Then it
  copies `knowledge/` to `<data>/offline/knowledge/` and, when newer, stops the Core and runs the
  installer per user (`/P /UPDATE /R`), like an online update. The Core then installs the OCR
  worker with `UV_OFFLINE=1` on that cache and Python, and copies the model files instead of
  downloading them (each checked against its pinned SHA-256).
- A new PC without the app runs `installer/…setup-win-x64.exe` from the pack directly.

## On the user's PC

- **Channel:** Settings → Updates → **Stable / Beta**. Switching makes no network call; the next
  check reads that channel's `latest.json`. The updater only offers a version **newer** than the
  installed one (semver; `0.3.0-beta.2 < 0.3.0`), so switching from Beta back to Stable keeps the
  beta until a newer stable version is out, and Settings says so ("waiting for stable").
- **Installed app** (NSIS, per user): Settings → About and updates shows the version, channel,
  update address, last check and its result. **Check for updates** makes one request to
  `latest.json`. When a version is available it shows the notes and **Download and install**.
  Before installing, the app asks the Core for runs in progress; if an agent run is running it
  asks you to wait or to stop it. Then it downloads the installer, checks the signature, stops the
  Core (agents and MCP servers with it), runs the installer per user without questions and starts
  again.
- **Check once a day**: off by default. Turning it on is your consent for that one request, once
  a day (also right after start-up when a day has passed). Settings → Network calls lists it.
  It never installs by itself.
- **Portable zip**: the app knows it is portable from `portable.flag` next to the exe. It can
  check, but never installs: it shows "Download the portable zip" and the download page. Close the
  app and unzip the new version over the folder (the `data` folder next to the exe is kept).
- **No update address in the build** (local builds, CI builds, the browser build): Settings says
  "Updates are off" and why, and nothing is called.
- **Revit add-in**: see the next section. When a connected add-in reports an older version
  than the app, Settings says "Revit add-in is older than the app, restart Revit after updating".

## Per-machine MSI (IT)

`release.yml` passes `msi: "true"` to the Windows action: after every NSIS step it builds a
per-machine MSI with `src-tauri/tauri.msi.conf.json` (WiX, fixed upgrade code, no updater artifacts,
no update address), installs it with `msiexec /qn`, smoke-tests the Core and the machine policy
(`scripts/smoke-policy.mjs`) and uninstalls it. The MSI is the `release-msi` workflow artifact; it
is not uploaded to the web host or listed in `latest.json`. Signed like the installer when signing
is set up. CI (`ci.yml`) does not build it. IT guide: [it-deployment.md](it-deployment.md).

## Revit add-in

The installer ships the add-in for Revit 2024–2027 in `revit-addin\` (one folder of DLLs per year,
`addin.json`, and `install.mjs`) and installs it **per user, without admin**:

- **Where:** `%APPDATA%\Autodesk\Revit\Addins\<year>\T3Lab.Revit.addin` (our manifest) and
  `…\<year>\T3Lab\<version>\` (the DLLs, plus `.t3lab-files`, the list of files we wrote).
- **Which years:** every year for which one of these exists: the per-user add-ins folder
  `%APPDATA%\Autodesk\Revit\Addins\<year>`, Revit's per-user settings folder
  `%APPDATA%\Autodesk\Revit\Autodesk Revit <year>`, the all-users add-ins folder
  `%ProgramData%\Autodesk\Revit\Addins\<year>` (made by Revit's installer), or
  `%ProgramFiles%\Autodesk\Revit <year>\Revit.exe`, or, when none of these exists, the registry
  ("Registry" below).
- **When:** the NSIS hook (`apps/desktop/src-tauri/windows/hooks.nsh`, `NSIS_HOOK_POSTINSTALL`)
  runs `node.exe revit-addin\install.mjs install` after every install and update.
  `NSIS_HOOK_PREUNINSTALL` runs `… uninstall` (Revit and AutoCAD), except on the uninstall step of
  an update (`/UPDATE`). **An interactive uninstall asks first:** "Also remove the T3Lab add-ins for
  Revit and AutoCAD?", Yes by default; No keeps them (remove them later in Connections, or by hand).
  A silent (`/S`) or passive (`/P`) uninstall removes them without asking. It is a message box
  because Tauri's hooks cannot add an uninstaller page. A failure is printed in the installer log
  and never fails the install.
- **In the app:** Connections → Revit add-in shows each year and **Install / repair add-in** /
  **Remove add-in** (Core RPCs `revitAddin.status`, `.install`, `.uninstall`: UI token only, never
  the CLI token or a paired device). This is the way for the portable build.
- **Revit open:** Revit locks a loaded DLL. A new version goes into its own folder anyway; when the
  folder of the same version holds a different, locked DLL (a repair), the files go to
  `T3Lab\<version>-2\` and the manifest points there. Revit loads the new add-in at its next
  start; the app and the installer say "restart Revit" and **never close Revit**. Old folders are
  removed when they are no longer locked (on the next install, repair or uninstall).
- **Stable id:** the manifest's `AddInId` (`82944e0d-0891-4db9-a2af-4f061cb0744d`) never changes,
  so Revit keeps the user's "Always load" choice. Tests check it against
  `apps/revit-addin/T3Lab.Revit.addin`.
- **Uninstall** deletes our manifest (only if it has our `AddInId`) and the files listed in
  `.t3lab-files`; other add-ins, unknown files and the year folders stay.
- Code: `apps/core/src/addin/install.ts` (tests: `apps/core/test/addin.test.ts`, with temp folders
  and a simulated locked DLL). Local builds: `dotnet build … -p:RevitVersion=<year>` before
  `pnpm package:resources`, which picks up `apps/revit-addin/bin/Release/<year>`.

## Registry (Revit and AutoCAD years)

Read-only, Windows only, after the folder checks: `apps/core/src/addin/registry.ts` runs `reg.exe
query … /reg:64` (spawned without a shell; no other reg verb is ever used, and nothing is
written), at most once a minute, for both `HKLM\SOFTWARE` and `HKCU\SOFTWARE`:

| What | Counts as installed | Source checked |
|---|---|---|
| `Autodesk\Revit\<year>` and its subkeys | a `REVIT-…` product key under the year (for example `REVIT-05:0409`) | Autodesk Community (an Autodesk moderator asking to open `HKEY_LOCAL_MACHINE\SOFTWARE\Autodesk\Revit\2024\REVIT-05`) and IMAGINiT's "Revit install states Revit is already installed", which lists `HKLM\SOFTWARE\Autodesk\Revit\2024` as a key left behind; so the year key alone is **not** counted |
| `Autodesk\AutoCAD\R<release>\ACAD-xxxx:yyy` | R24.3 = 2024, R25.0 = 2025, R25.1 = 2026, R26.0 = 2027; in HKCU also a `CurVer` value `ACAD-…` | Autodesk's ObjectARX Developer's Guide ("AutoCAD, the Windows System Registry, and ObjectARX Applications": release key, product key `ACAD-5101:409` with `Location`, HKCU `CurVer`); the release numbers match the AutoCAD.NET package versions the plug-in builds against and CAD Forum's product table |
| `Microsoft\Windows\CurrentVersion\Uninstall\*` `DisplayName` | "Autodesk Revit 2026" / "Revit 2026", "AutoCAD 2024 - English", "Autodesk Civil 3D 2025" (not LT, Viewer, content libraries, interoperability) | Windows' uninstall key layout is documented by Microsoft; the exact Autodesk display names are **not verified** on a real PC |

The parser is pure and tested on Linux (`apps/core/test/registry.test.ts`) with reg.exe-shaped
output in `apps/core/test/fixtures/reg/`; those fixtures were written by hand from the layouts
above, not captured on a PC with Revit or AutoCAD. Connections shows where a year was found
(for example `registry HKLM\SOFTWARE\Autodesk\Revit\2026`).

## AutoCAD plug-in

- **Build:** `dotnet build apps/autocad-addin/src/T3Lab.AutoCAD/T3Lab.AutoCAD.csproj -c Release
  -p:AutocadVersion=<2024|2025|2026|2027>` against Autodesk's reference packages `AutoCAD.NET`
  24.3.0 / 25.0.1 / 25.1.0 / 26.0.0 on nuget.org (owner Autodesk, Inc.; licence: the ObjectARX
  licence, which allows copies used to develop AutoCAD-based applications, not AutoCAD LT). They
  are referenced with `ExcludeAssets="runtime"`: nothing from them is copied or committed. CI and
  the release build it on Linux; the bridge logic tests run with `dotnet run --project
  apps/autocad-addin/tests/T3Lab.AutoCAD.Core.Tests`.
- **Installed** per user, without admin, by the NSIS hook (`autocad-addin\install.mjs install`)
  and by Connections → Autodesk → AutoCAD plug-in (`autocadAddin.*`, UI token only):
  `%APPDATA%\Autodesk\ApplicationPlugins\T3Lab.AutoCAD.bundle\PackageContents.xml` and
  `Contents\<version>\<year>\T3Lab.AutoCAD.dll`, for the AutoCAD years found
  (`%APPDATA%\Autodesk\AutoCAD <year>`, `C3D <year>`, `acad.exe` under Program Files, or the
  registry, see "Registry"). Side by
  side (`<version>-2`) when AutoCAD has the old DLL open; AutoCAD is never closed. Uninstall removes
  only our bundle. Code: `apps/core/src/addin/autocadInstall.ts` (tests: `apps/core/test/autocad.test.ts`).

## Catalogue signing (MCP catalogue files)

- `node scripts/catalog-sign.mjs keygen` prints a new Ed25519 key pair. Put the public key (base64)
  in `CATALOG_PUBLIC_KEYS` in `apps/core/src/tools/catalogSign.ts`; keep the private key (PEM) in a
  password manager or a CI secret, never in the repo. Until then the list is empty and only the
  built-in catalogue (and office keys in `<data>/catalog-keys.json`) are used.
- `node scripts/catalog-sign.mjs sign <catalog.json> <private-key.pem>` writes `<catalog.json>.sig`
  (detached, base64, over the exact bytes). Put both files in `<data>/catalogs/` (or ship them).
- New package entries: `node scripts/catalog-lock.mjs uvx|npx <package> <version> --before <date>`
  prints the `runtime` with its lock; check the licence and age (two weeks) by hand first.

## Licences

- `node scripts/third-party.mjs check` (CI, before the tests) fails when a production package has no
  licence entry or no licence text, has a GPL or AGPL licence, or has an LGPL licence in a shipped
  part; LGPL is allowed only for a downloaded part that runs as a separate process (ifcopenshell in
  the knowledge worker). It also fails when a package of `apps/knowledge-py/uv.lock` (outside the
  dev group) has no entry in `scripts/third-party/downloaded.json`: add one when the lock changes.
- **Shipped** (in the installer): the production dependency trees of `apps/core`, `apps/cli` and
  `apps/desktop` with each package's LICENSE/NOTICE files (packages without a file get the text from
  `downloaded.json` → `npmTexts`), Node.js, uv and the Noto Sans report fonts (OFL 1.1).
- **Downloaded on your click** (not in the installer): the knowledge worker's wheels from PyPI, its
  private CPython, the e5 model (MIT), the MCP catalogue packages, and the APS Viewer (Autodesk's
  terms; loaded from Autodesk's CDN, not redistributed).
- `package-resources.mjs` writes both into `THIRD_PARTY_NOTICES.txt` next to the app; the UI build
  writes the same list as `third-party-licenses.json` next to `index.html`, shown in **Settings →
  About → Licences** (searchable, full texts; nothing is fetched from elsewhere).
- Tests: `scripts/test/third-party.test.mjs`.

## Not done

- No delta updates, no download in the background.
- The offline pack has not been run end to end on a Windows PC without internet; the knowledge
  files rely on uv accepting a copied cache with `UV_OFFLINE=1` [VERIFY on Windows].
- Not yet run on Windows end to end: the signed build (either mode), the NSIS hook in a real
  installer with Revit installed and running, the side-by-side update while Revit has the add-in
  loaded, and a real update from one version to the next. CI runs the hook and the uninstaller on
  a runner without Revit (a stand-in year folder); the first tagged release is the full test.
- Not yet tried on Windows: the uninstall question (clicking Yes and No in a real uninstaller; CI's
  silent uninstall covers only the "remove" path), and registry detection against real Revit and
  AutoCAD installs (the fixtures are hand-written; the Autodesk display names are not verified).
