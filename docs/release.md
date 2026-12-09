# Releases and updates

How T3Lab Harness is versioned, built, signed, published as GitHub Releases and updated on
users' PCs. Design background: [architecture.md](architecture.md) 10.1–10.3. User-facing
summary: [Install and update](user/install-and-update.md) and the README "Install" section.

## In short

> **Releases on GitHub (owner decision, 2026-12-09, roadmap/v-install-update.md QV1–QV2).** Pushing a tag
> `vX.Y.Z` (or `vX.Y.Z-beta.N`) runs `.github/workflows/release.yml`: an unsigned Windows build with the
> updater-signed setup exe (`.sig`), the MSI (stable only) and the portable zip, then `latest.json` and
> `SHA256SUMS.txt` (`release-manifest.mjs --github`), published as a GitHub Release. Stable reads
> `https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json`; a beta tag is a
> pre-release and also replaces the `latest.json` of the moving pre-release `channel-beta`, which the beta
> channel reads. Needs the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and the
> variable `TAURI_UPDATER_PUBKEY`; without them the workflow stops before building. This replaces the
> "no release workflows" note in the next block; `release-local.ps1` stays as the fallback.

> **CI is back (owner decision, 2026-12-08).** `.github/workflows/ci.yml` runs the Linux checks (typecheck,
> tests, licences, Python worker, `cargo test`) and an **unsigned** Windows build (`scripts/build-windows.ps1
> -Portable -Msi -NoUpdater`) on pull requests and on main, on GitHub-hosted runners within the free minutes.
> The setup exe, the MSI and the portable zip are attached to the run as the artifact
> `t3lab-harness-windows-unsigned` (kept 14 days) for testing; SmartScreen warns because they are not signed.
>
> **Superseded:** the 2026-12-02 decision "no release workflows" is replaced by the GitHub Releases
> flow below (2026-12-09). `scripts/release-local.ps1` is now only the fallback for a release built on
> your own PC. The sections about the web host, the self-hosted runner and the earlier CI path are kept as
> background.

## GitHub Releases: how a version gets out

The app's updater and the install scripts read the releases of this repository on GitHub. Decisions QV1
and QV2 (roadmap/v-install-update.md). Builds are unsigned for Windows SmartScreen (QX1), but every update
package is signed with the updater key.

```
tag v0.2.1 ──► .github/workflows/release.yml
                 check     tag, version fields, updater key and public key (scripts/release-check.mjs)
                 windows   build with updater signatures: setup exe + .sig, portable zip, MSI (stable only)
                 publish   scripts/release-manifest.mjs --github → latest.json, SHA256SUMS.txt
                           GitHub Release v0.2.1 with those files and install.ps1, install.sh
                           a beta tag (v0.2.1-beta.1) is a pre-release and also refreshes `channel-beta`

user PC   irm …/releases/latest/download/install.ps1 | iex      (see docs/user/install-and-update.md)
app       GET …/releases/latest/download/latest.json → newer? → download and verify in the background
          → "Restart to update" in the left rail and in Settings → About and updates
```

Stable URL: `https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json`.
Beta: the `latest.json` asset of the moving pre-release `channel-beta`.

### Make a release

1. Set the version everywhere: `node scripts/bump-version.mjs 0.2.1`, then commit.
2. In the CHANGELOG, rename `## [Unreleased]` to `## [0.2.1]` (with the date). The release notes are taken
   only from the section of the version. If there is none, the workflow uses the tag message, or "See
   CHANGELOG.md.".
3. Push the commit to `main`, then push the tag:

   ```bash
   git tag v0.2.1
   git push origin v0.2.1
   ```

   For a beta, use a suffix: `v0.2.1-beta.1`.
4. Open the Actions tab and follow the **Release** run. Its summary links the release and says which
   `latest.json` it published. The last step reads the published `latest.json` back and fails if the
   version is wrong.
5. To publish a tag again (for example after a failed run), start **Release → Run workflow** and enter the
   existing tag. The workflow replaces that release's files.

A stable release is marked **Latest**. A beta is a pre-release and does not replace the stable
`latest.json`. A beta release that is newer than the one on `channel-beta` replaces it.

Files on a stable release: the setup exe (`T3Lab-Harness-<version>-setup-win-x64.exe`) with its `.sig`, the
MSI (`T3Lab-Harness-<version>-win-x64.msi`, stable only), the portable zip
(`T3Lab-Harness-<version>-portable-win-x64.zip`), `latest.json`, `SHA256SUMS.txt`, `install.ps1` and
`install.sh`. A beta has no MSI.

**Not yet:** `release.yml` builds Windows only. The macOS (.dmg, .app.tar.gz) and Linux (AppImage, .deb)
files are listed by `release-manifest.mjs` when they are in the build output, but no job makes them yet.
Until one does, `install.sh` stops on macOS and Linux with "release vX has no …".

### Owner setup, once

1. Make the updater key on your own PC (not in CI):

   ```bash
   pnpm --filter @t3lab/desktop tauri signer generate -w ~/.tauri/t3lab-harness.key
   ```

   It asks for a password. Keep the private key and the password in the company password manager. If the
   key is lost, installed apps cannot update, and every user must install the next version by hand.
2. In GitHub → the repo → Settings → Secrets and variables → Actions, add:
   - secret `TAURI_SIGNING_PRIVATE_KEY`: the whole content of the private key file;
   - secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password;
   - variable `TAURI_UPDATER_PUBKEY`: the whole content of the `.pub` file.

   The workflow writes the public key into each build. Committing it in `tauri.conf.json` is not needed for
   a release. Without the two secrets and the variable, the **check** job stops with an error that names
   what is missing.
3. Bump the version (`node scripts/bump-version.mjs 0.2.1`), rename the CHANGELOG section, and push the tag
   `v0.2.1`. The first tag is the first GitHub Release.

## Release from this PC (fallback)

Use this only when GitHub Actions cannot build the release. The workflow above is the normal way.

Needs, once: the build prerequisites ("Build without GitHub Actions" below), the code-signing
certificate in `Cert:\CurrentUser\My` (`scripts/new-signing-certificate.ps1`, "Free signing" below, or a
bought one), and the GitHub CLI signed in: `gh auth login --hostname github.com --git-protocol https --web`.

1. Commit the change, push the branch (`git push -u origin <branch>`) and open its pull request.
2. Run, from the repo folder:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-local.ps1 -CertificateThumbprint <thumbprint>
   ```

   It checks gh, a clean tree and that the commit is on GitHub, builds the signed NSIS installer and MSI
   (`build-windows.ps1 -Msi`), copies them as `T3Lab-Harness-<version>-setup-win-x64.exe` and
   `T3Lab-Harness-<version>-win-x64.msi` with `SHA256SUMS.txt` into `release-out\<tag>`, and creates the
   GitHub Release `<tag>` on that commit, as a **pre-release** unless `-Stable`. The default tag is
   `v<version>-local.<yyyyMMdd.HHmm>`; `-Tag` sets another, `-Replace` uploads over an existing release,
   `-SkipBuild` reuses the last build. The notes are the CHANGELOG section of the version, else `[Unreleased]`.
3. Link the release in the pull request.
4. Install the build on Windows, open Settings → About → Diagnostics → **Artifact sandbox check**, press
   Run check and wait for "All … checks passed" (WebView2 proof of the artifact sandbox, roadmap/e-artifacts.md
   E.5.9). Paste "Copy results" or a screenshot into the pull request. Any failed row blocks the release.

The repo is public, so release files download without a sign-in. A local release is not the update
path: the app reads `latest.json` from the GitHub Release made by `release.yml` (see "GitHub Releases"
above). Check `latest.json` of a local release before you rely on it for updates.

## Background: the earlier web-host release path

The GitHub Releases flow above replaces this path for the app's update address (decision QV1,
2026-12-09). The text below describes the older design, which used a static web host. It is kept for
the case where a host is wanted again. The code names no host: the update address is set at build time.

- One version for the whole app: `node scripts/bump-version.mjs 0.2.0` writes it everywhere.
- The older design uploaded the same files to an S3-compatible bucket (Cloudflare R2 by default) and
  wrote a download page next to `latest.json`. Set up with the R2 steps in "One-time setup" below.
- The Revit and AutoCAD add-ins are **not** part of a release: they live in
  thanhtranarch/t3lab_mcp-revit and thanhtranarch/t3lab_mcp-cad and publish their own releases.
  Install takes each repository's newest release; `addins.lock.json` holds a known release of each as
  the offline fallback ("Add-in releases" below).
- Linux and macOS builds: see "Linux and macOS" below. They are not in `release.yml` yet.
- **Channels:** a tag with a pre-release suffix (`v0.2.0-beta.1`) is the beta channel; a plain tag is
  stable. Never both; a pre-release cannot be forced onto stable.
- The app checks for updates at start and once a day, with "Update automatically" on (the default).
  Installing always needs a click. The portable build shows a download link instead. See
  "On the user's PC".

## Files on the web host

```
<base>/latest.json                    stable: changes in place (no-cache)
<base>/index.html                     stable download page: installer, portable zip, offline pack, SHA-256
<base>/beta/latest.json               beta channel (tags with a suffix, v0.3.0-beta.1)
<base>/beta/index.html                beta download page
<base>/<version>/T3Lab-Harness-<version>-setup-win-x64.exe
<base>/<version>/T3Lab-Harness-<version>-portable-win-x64.zip
<base>/<version>/T3Lab-Harness-<version>-offline-win-x64.zip    (offline pack, see below)
<base>/<version>/T3Lab-Harness-<version>-linux-x86_64.AppImage (+ .sig)   Linux, updates itself
<base>/<version>/T3Lab-Harness-<version>-linux-amd64.deb (+ .sig)         Debian / Ubuntu
<base>/<version>/T3Lab-Harness-<version>-macos-arm64.dmg                  macOS, first install
<base>/<version>/T3Lab-Harness-<version>-macos-arm64.app.tar.gz (+ .sig)  macOS updater package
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
  "portable": { "url": "…", "sha256": "…" }
}
```

A beta `latest.json` also has `"channel": "beta"`, and its `page` is `<base>/beta/index.html`.
When present, `offline` gives the URL and SHA-256 of the offline pack.
With the Linux and macOS files, `platforms` also has `linux-x86_64` and `linux-x86_64-appimage` (the
AppImage), `linux-x86_64-deb` (the .deb), `darwin-aarch64` and `darwin-aarch64-app` (the
`.app.tar.gz`), each with its own `.sig`, and `downloads` lists every Linux and macOS file with its
URL and SHA-256 (the app shows the one of its own file). The Windows fields do not change.

Written by `scripts/release-manifest.mjs` (tests: `scripts/test/release.test.mjs`, `scripts/test/channels.test.mjs`).

## One-time setup

For GitHub Releases the owner needs only the key and the three GitHub settings in "Owner setup, once"
above. Step 1 here is the same key; its public key can go in the variable `TAURI_UPDATER_PUBKEY`
instead of `tauri.conf.json`. Step 2 (R2) is only for the older web-host path.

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
exe, the uninstaller and the installer. (The add-in DLLs are signed, or not, by their own repositories.)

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
     way mode (b) does.
3. EV gives no SmartScreen advantage since 2024 (see below); pick OV unless a customer asks for EV.

Both modes stay in the code; nothing changes until the secrets are set.

#### Free signing: a self-signed certificate (company PCs only)

No certificate that SmartScreen trusts is free for a private repository (the free programmes,
such as SignPath Foundation, are for open-source projects). What is free and still useful:

- **The updater key** (section 1) costs nothing and is what protects in-app updates.
- **A self-signed code-signing certificate** for PCs your company manages.
  `scripts/new-signing-certificate.ps1` makes one (RSA 3072, SHA-256, 3 years, "CN=T3Lab") in
  `Cert:\CurrentUser\My`, exports the public `.cer` to `%USERPROFILE%\T3Lab-signing`, and prints
  the thumbprint. `-Trust` trusts it on this PC (Trusted Root and Trusted Publishers of the current
  user; Windows asks to confirm the root). `-ExportPfx` writes a password-protected `.pfx` for a
  backup or for CI (`WINDOWS_CERTIFICATE`, mode (a)); never commit it.
  Then `scripts/build-windows.ps1 -Msi -CertificateThumbprint <thumbprint>` signs the app exe, the
  NSIS installer and uninstaller and the MSI, time-stamped, and checks each signature.

  On a PC that has the `.cer` in **Trusted Root Certification Authorities** and **Trusted
  Publishers** (Group Policy: Computer Configuration → Policies → Windows Settings → Security
  Settings → Public Key Policies; or Intune), the files show "T3Lab" as a verified publisher and an
  MSI deployment trusts them. **Everywhere else a self-signed signature counts as unknown**:
  SmartScreen warns as for an unsigned file. For public downloads, use one of the two set-ups above.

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
   (`apps/core/src/app.ts`). The add-ins keep their own versions (installs take their newest release; `addins.lock.json` is the fallback).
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
2. **windows** — the same build as CI (`.github/actions/windows-build`):
   selects the signing mode from the secrets (fails fast when half set), `package-resources.mjs`,
   then `tauri build` with `bundle.createUpdaterArtifacts`, the update address
   (`tauri.release.conf.json`, written by `release-check.mjs --write-config`) and the signing
   config: installer and its `.sig`, portable zip, signature check, silent per-user install, smoke
   test of the installed Core, uninstall; then the per-machine MSI and the offline pack.
3. **unix** (in parallel with the Windows job) — `release-unix.yml`: the Linux AppImage and .deb
   and the macOS .dmg and updater package, smoke-tested (see "Linux and macOS").
4. **publish** (after windows and unix) — `latest.json`, `index.html` (signed or unsigned note), `SHA256SUMS.txt`;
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
- Internet: `pnpm install`, the pinned Node and uv that `package:resources` downloads (checked
  against their SHA-256), Rust crates, and the NSIS / WiX tools that Tauri downloads on first use.

**Run it** from the repo folder:

```powershell
pwsh -File scripts/build-windows.ps1                       # the installer
pwsh -File scripts/build-windows.ps1 -Portable             # and the portable zip
# Windows PowerShell 5.1 (no pwsh): allow the script for this one run
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Msi
```

| Option | What it adds |
|---|---|
| `-Portable` | `T3Lab-Harness-portable-win-x64.zip` in the repo folder (exe, resources, `portable.flag`) |
| `-Msi` | the per-machine MSI with `src-tauri/tauri.msi.conf.json`, built last as in CI |

The Revit and AutoCAD add-ins are not built: the app installs their newest releases, or the fallback in
`addins.lock.json` ("Add-in releases" below).

Steps, in the action's order: `pnpm install --frozen-lockfile`, `pnpm build`,
`pnpm package:resources --target win-x64`, the smoke test of the packaged Core and CLI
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
  and checks the uninstaller; the script stops after the build. Run the setup yourself to try it.
  No offline pack is made.
- Not run on Windows yet: the script was written against the action and checked only by
  `scripts/test/build-windows.test.mjs` (the same commands as the action, ASCII only),
  not executed in PowerShell. [VERIFY on Windows, in pwsh 7 and Windows PowerShell 5.1]

## Self-hosted runner

The workflows can run their jobs on your own PC instead of GitHub's machines, without editing
YAML. Every job reads its runner from a repository variable:

- Windows jobs (installer): `runs-on: ${{ vars.WINDOWS_RUNNER || 'windows-latest' }}`
- Linux jobs (TypeScript, knowledge worker, Rust tests, release check and publish):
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
Tools with "Desktop development with C++". Node, pnpm and Rust are installed by the
setup actions. For signed builds: signtool (Windows SDK), and for Azure Trusted Signing also .NET
and the Azure CLI. The actions in the workflows run on Node.js 24 (checkout v5, setup-node v6,
pnpm/action-setup v6, upload-artifact v7, download-artifact v7, setup-uv v7): the runner must be
version 2.327.1 or later. Runners update themselves unless that was turned off.

**The PC is not a fresh machine.** The Windows build installs the app silently for the runner's
user, smoke-tests it and uninstalls it; `release.yml` also installs the MSI for all users and writes
a test policy to `%ProgramData%\T3Lab`. On a self-hosted runner (`RUNNER_ENVIRONMENT` is
`self-hosted`) the action therefore:

- stops if T3Lab Harness is already installed for the runner's user, or for all users in Program
  Files, instead of replacing and then removing it;
- stops if `%ProgramData%\T3Lab` already exists, instead of overwriting and deleting a real policy.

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
- The add-ins are not in the pack (older packs had an `addins/` folder). For offline PCs, copy the
  fallback release zips (`addins.lock.json`) into each user's `data/hosts/downloads/<tag>/` (docs/it-deployment.md 4).

## winget

`winget install T3Lab.Harness` installs the per-user NSIS installer without a browser download
(roadmap D08). Releases are **unsigned** (no code signing and no paid services); the winget pages
of Microsoft do not ask for a signature.

**Make the manifest** (any OS) from the release's `latest.json`, or from the three values by hand:

```
node scripts/winget-manifest.mjs --latest release-out/v0.2.0/latest.json
node scripts/winget-manifest.mjs --version 0.2.0 \
  --url https://dl.example.com/harness/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe --sha256 <hex>
```

It writes three YAML files (the multi-file format: version, installer, default locale) into
`release-out/v<version>/winget/` (`--out` to change it, `--tag` for another folder name):
`InstallerType: nullsoft`, `Scope: user`, `Architecture: x64`, `UpgradeBehavior: install`, the
installer address and its SHA-256 in upper case. `PackageName` and `Publisher` are what the NSIS
installer writes into "Add or remove programs": `productName`, and `bundle.publisher` or else the
second part of the identifier (`t3lab` today) **[ASSUMPTION: Tauri's default; check the entry on
Windows]**. `License: Proprietary`. Schema version **1.28.0**, the newest in
`microsoft/winget-pkgs/doc/manifest/schema` on 2026-12-07 (`--manifest-version 1.12.0` if the
pipeline refuses it **[ASSUMPTION: 1.28.0 accepted]**). The script refuses a pre-release
(`-beta.1`, `-local.…`), an `http:` address, an address without the version in it, and a hash
that is not 64 hex characters. It warns when the address is on GitHub: while the repository is
private, winget's validation cannot download it, so use the public web host (R2).

**Check and submit (owner, on Windows; the script never opens the pull request):**

1. `winget validate release-out\v0.2.0\winget`
2. In a clone of `microsoft/winget-pkgs`: copy the three files to
   `manifests\t\T3Lab\Harness\0.2.0\` and run `.\Tools\SandboxTest.ps1 manifests\t\T3Lab\Harness\0.2.0`
   (installs in Windows Sandbox; check that the app starts and that no UAC prompt appears).
3. Commit to a branch of your fork and open the pull request against `microsoft/winget-pkgs`.
   One package version per pull request.
4. Watch the labels. Likely problems for us: `Binary-Validation-Error` or
   `Validation-Defender-Error` (an antivirus flags the unsigned file; submit it to Microsoft for
   analysis), `URL-Validation-Error` (a new domain without reputation), `Error-Hash-Mismatch`
   (the file on the host changed after the manifest was made).

Sources (read 2026-12-07): [Create your package manifest](https://learn.microsoft.com/en-us/windows/package-manager/package/manifest),
[Submit your manifest](https://learn.microsoft.com/en-us/windows/package-manager/package/repository),
[schema 1.28.0](https://github.com/microsoft/winget-pkgs/tree/master/doc/manifest/schema/1.28.0).
Tests: `scripts/test/winget-manifest.test.mjs` (fixtures in `scripts/test/fixtures/winget/`).

## On the user's PC

- **Channel:** Settings → Updates → **Stable / Beta**. Switching makes no network call; the next
  check reads that channel's `latest.json`. The updater only offers a version **newer** than the
  installed one (semver; `0.3.0-beta.2 < 0.3.0`), so switching from Beta back to Stable keeps the
  beta until a newer stable version is out, and Settings says so ("waiting for stable").
- **Installed app** (NSIS, per user): Settings → About and updates shows the version, channel,
  update address, last check and its result. **Check for updates** makes one request to
  `latest.json`.
- **Update automatically** (on by default, QV3): the app checks 30 seconds after it starts and then
  once a day. A newer version is downloaded in the background and its signature is checked. When it
  is ready, **Restart to update** appears in the left rail and in Settings → About and updates.
- **Restart to update**: asks the Core for runs in progress. If an agent run is running it asks you
  to wait or to stop it. Then the app stops the Core (agents and MCP servers with it), runs the
  installer per user without questions and starts again on the new version. It never installs
  without that click.
- **Turning it off**: the switch in Settings → About and updates. With it off there are no automatic
  checks or downloads; **Check for updates** still makes one request when you press it. The IT
  policy `updates: "off"` turns off checks, downloads and installs; the switch and the check button
  are then disabled (docs/it-deployment.md).
- **Portable zip**: the app knows it is portable from `portable.flag` next to the exe. It can
  check, but never installs: it shows "Download the portable zip" and the download page. Close the
  app and unzip the new version over the folder (the `data` folder next to the exe is kept).
- **No update address in the build** (local builds, CI builds, the browser build): Settings says
  "Updates are off" and why, and nothing is called.
- **Revit and AutoCAD add-ins**: see "Add-in releases". Connections says "update available" when
  this app pins a newer release than the installed one, and "update the add-in" when a running
  add-in is outside the versions this app supports.

## Linux and macOS

**Status (2026-12-09): not in the workflows yet.** `release.yml` builds Windows only, and
`.github/workflows/release-unix.yml` is not in the repository. The text below is the planned Linux and
macOS build (roadmap v2: "macOS/Linux builds (without Autodesk desktop bridges)"). Once a job makes
those files, `release-manifest.mjs` adds them to `latest.json` and to the release, and `install.sh`
can install them. CI minutes are scarce, so **pull requests never build Linux or macOS** (`ci.yml`
stays Windows only).

| | Linux | macOS |
|---|---|---|
| Runner | `ubuntu-22.04` (glibc 2.35, WebKitGTK 4.1) | `macos-15` (Apple silicon) |
| Files | `…-linux-x86_64.AppImage`, `…-linux-amd64.deb`, each with an updater `.sig` | `…-macos-arm64.dmg`, `…-macos-arm64.app.tar.gz` + `.sig` |
| Resources | `package-resources.mjs --target linux-x64`: pinned Node and uv for linux-x64 (`runtime.json`) | `--target darwin-arm64` |
| Updates | the AppImage replaces itself; the .deb is installed with `pkexec dpkg -i` (password prompt) | the `.app` is replaced from the `.app.tar.gz` |
| Data | `$XDG_DATA_HOME/t3lab-harness` (`~/.local/share`) | `~/Library/Application Support/T3Lab Harness` |
| Keys | Secret Service (GNOME Keyring, KWallet) | Keychain |
| Machine policy | `/etc/t3lab/policy.json` | `/Library/Application Support/T3Lab/policy.json` |

**What each job checks:** the packaged Core and CLI with the bundled Node (`smoke-core.mjs`), then
the built app itself (`scripts/smoke-app.mjs`): it starts the app (Linux: under `xvfb-run`, the
installed .deb and the AppImage; macOS: the .app), waits for "Core listening" in the Shell's
log, asks that Core for `/health`, stops the app and checks that the Core stopped with it. The
AppImage runs with `APPIMAGE_EXTRACT_AND_RUN=1` (runners have no FUSE); its launcher keeps the
stop signal to itself, so the script then stops the launcher's process group.

**Not in these builds:** the Revit and AutoCAD add-ins (no build ships them; they run with Revit and
AutoCAD on Windows, so off Windows `hostAddins.status` answers `windowsOnly` and Connections → Revit
and AutoCAD add-ins shows "Windows only"), the offline pack and the MSI. **No Intel Mac build:**
`onnxruntime` and `sentencepiece` in `apps/knowledge-py/uv.lock` have no macOS x86_64 wheel, so the
knowledge worker could not install there.

**macOS signing and notarization, optional.** Without secrets the job builds an unsigned app,
says so with a notice, and the download page tells users to open it with right-click → Open.
With them, the job imports the certificate into a temporary keychain, signs the bundled `node`
(hardened runtime, `src-tauri/macos/node.entitlements`: JIT, unsigned executable memory, no
library validation) and `uv`, then Tauri signs and notarizes the app; the job checks it with
`codesign --verify`, `spctl --assess` and `stapler validate`.

| Name | Where | Value |
|---|---|---|
| `APPLE_CERTIFICATE` | **Secret** | base64 of the exported "Developer ID Application" .p12 (`base64 -i cert.p12`) |
| `APPLE_CERTIFICATE_PASSWORD` | **Secret** | the .p12 password |
| `APPLE_SIGNING_IDENTITY` | Secret, optional | e.g. `Developer ID Application: T3Lab (TEAMID)`; default: the first such identity in the certificate |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | **Secrets** | notarization with an Apple ID and an app-specific password |
| or `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8` | **Secrets** | notarization with an App Store Connect API key (key id, issuer id, content of the .p8) |

Certificate without notarization secrets: signed, not notarized (Gatekeeper still warns). The
publish job passes the mode to the download page (`--mac-signing`). The variable names are the ones
Tauri's macOS signing guide uses (v2.tauri.app/distribute/sign/macos); not run yet.

## Per-machine MSI (IT)

`release.yml` passes `msi: "true"` to the Windows action: after every NSIS step it builds a
per-machine MSI with `src-tauri/tauri.msi.conf.json` (WiX, fixed upgrade code, no updater artifacts,
no update address), installs it with `msiexec /qn`, smoke-tests the Core and the machine policy
(`scripts/smoke-policy.mjs`) and uninstalls it. The MSI is the `release-msi` workflow artifact; it
is not uploaded to the web host or listed in `latest.json`. Signed like the installer when signing
is set up. CI (`ci.yml`) does not build it. IT guide: [it-deployment.md](it-deployment.md).

### Microsoft Store (MSIX)

**Untested: written before the Windows spike D11 (decision QX3) and never run.** `scripts/build-msix.ps1`
(Windows, Windows SDK for `makeappx.exe`) runs `tauri build --no-bundle` with `tauri.bundle.conf.json`
and `tauri.microsoftstore.conf.json` (updater off: no endpoints, no updater artifacts), copies the exe
and the Core resources to `release-out\msix\staging`, makes the logos from `src-tauri\icons`, writes
`AppxManifest.xml` from `scripts/msix/AppxManifest.xml.template` (`scripts/msix-manifest.mjs`) and packs
`T3Lab-Harness-<version>-store-x64.msix`. The file is **unsigned**: the Store signs it (no paid
signing, QX1). Identity: pass `-IdentityName`, `-Publisher`, `-PublisherDisplayName` (or
`T3LAB_MSIX_IDENTITY_NAME`, `T3LAB_MSIX_PUBLISHER`, `T3LAB_MSIX_PUBLISHER_DISPLAY_NAME`) exactly as
Partner Center shows them; without them a local-test identity is used. Package version rule (QD9):
`<major+1>.<minor>.<patch>.0`, so `0.2.0` becomes `1.2.0.0` (`node scripts/msix-manifest.mjs --print-version`).
Local test on Windows 11: `Add-AppxPackage -AllowUnsigned <file>.msix` in an administrator PowerShell.
The manifest template, version rule and config are covered by `scripts/test/msix.test.mjs`; MakeAppx,
the package layout, the `uap10` attributes and install behaviour are `[ASSUMPTION]`s for D11 to confirm.
The packaged app's own behaviour (updater off at run time, data folder outside `AppData`) is D13.
Design: `roadmap/g-deploy.md` G.8.

## Add-in releases

The Revit and AutoCAD add-ins live in their own repositories and are installed by the app on the
user's click (docs/architecture.md 6.7):

| Host | Repository | Release asset | Installed to |
|---|---|---|---|
| Revit 2022–2027 | thanhtranarch/t3lab_mcp-revit | `T3LabRevitMCP.zip` (its `install.ps1` runs with `-NoClients`) | `%APPDATA%\T3LabRevit`, manifests in `%APPDATA%\Autodesk\Revit\Addins\<year>` |
| AutoCAD / Civil 3D 2022–2027 | thanhtranarch/t3lab_mcp-cad | `T3LabCAD.zip` (no installer: the app copies it) | `%APPDATA%\Autodesk\ApplicationPlugins\T3LabCAD.bundle`, `%APPDATA%\T3LabCAD` |

- **Newest release (2026-12-07, QM1):** on the user's click the app installs each repository's
  newest GitHub release (`releases/latest`, by its exact tag) and checks the zip against the SHA-256
  `digest` GitHub publishes for the asset. A new add-in release reaches users without a Harness
  release. Compatibility is the wire protocol (`minProtocol` … `maxProtocol`), not a version range: a
  release whose `manifest.json` declares a protocol outside it is refused ("update T3Lab Harness").
  **The add-in releases must keep GitHub's asset digest** (GitHub adds it to every uploaded asset);
  without it users get the fallback.
- **The lock (the fallback only):** `packages/protocol/src/addins.lock.json` holds, per host, a
  recent known release: repository, tag, asset, SHA-256 and size, the add-in version, `minVersion`,
  the wire protocols and the copy of that release's `tools_snapshot.json` in
  `apps/core/test/fixtures/addins/` (a contract test of a known release, not what users get). The app
  installs it when GitHub cannot be reached, when IT turns update checks off, when GitHub publishes
  no digest, or when IT put the zip in `data/hosts/downloads/<tag>/`, and refuses a different SHA-256.
  The result and `data/hosts/installs.jsonl` say `newest` or `fallback`, with the tag and SHA-256.
- **Publish only from tags.** The add-in release workflows currently re-publish the zip under the
  existing tag on every merge to main (`gh release upload --clobber`), which changes its SHA-256; a
  fallback re-published that way is refused until the lock is updated. The bump workflow recomputes
  the hash of the fallback's tag on every run and opens a pull request when it changed.
- **Moving the fallback to a newer release:** `.github/workflows/addins-bump.yml` (Ubuntu) runs on a
  `repository_dispatch` of type `addin-released` (payload `{repo, tag}`), weekly and by hand. It runs
  `scripts/addins-bump.mjs`, which downloads the newer asset, computes its SHA-256, reads the version
  from its `manifest.json`, copies its `tools_snapshot.json` and rewrites the lock, then opens a draft
  pull request with `GITHUB_TOKEN` (CI starts on that pull request once someone pushes to it or
  closes and reopens it: GitHub does not start workflows for events made with `GITHUB_TOKEN`).
  Review the contract test (`apps/core/test/hostContract.test.ts`): it fails when a tool the app uses
  disappeared or a tool changed its read / write class.
- **Sending the dispatch from the add-in repositories:** each needs a secret with a fine-grained
  personal access token (or a GitHub App installation token) that has **Contents: read and write** on
  `thanhtranarch/t3lab_harness`, and a step after its release, for example:
  `gh api repos/thanhtranarch/t3lab_harness/dispatches -f event_type=addin-released -f 'client_payload[repo]=${{ github.repository }}' -f 'client_payload[tag]=v1.2.0'`.
- **By hand:** `node scripts/addins-bump.mjs --repo thanhtranarch/t3lab_mcp-revit --tag v1.2.0`.
- Earlier Harness versions shipped their own add-in (`T3Lab.Revit.addin` with a `T3Lab\<version>`
  folder per Revit year, `T3Lab.AutoCAD.bundle`) and installed it with an NSIS hook. That hook is
  gone, and an update does not remove those files: users delete them by hand.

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

- **The app itself** is GPL-3.0-or-later (`LICENSE` at the repo root; `license` in every
  `package.json`, `Cargo.toml`, `pyproject.toml` and the Tauri bundle). `package-resources.mjs`
  copies it to `LICENSE.txt` next to the app, and **Settings → About → Licences** states the licence,
  that there is no warranty and where the source code is (GPLv3 section 0, "Appropriate Legal Notices").
  Every licence below is compatible with GPLv3; the check still refuses GPL dependencies, so a new one
  is a deliberate choice.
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

- **macOS was not built or run yet**: `release-unix.yml`'s macOS job, the .dmg, signing,
  notarization and the update from one macOS version to the next are untested until the first
  tagged release or a manual run of the workflow. The Linux build was built and started locally
  (Ubuntu 24.04, xvfb); the Linux job itself has not run on GitHub yet, nor a real update of an
  AppImage or a .deb from one version to the next.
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
