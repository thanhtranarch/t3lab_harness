# Releases and updates

How T3Lab Harness is versioned, built, signed, published on T3Lab's own web host and updated on
users' PCs. Design background: [architecture.md](architecture.md) 10.1–10.3. User-facing
summary: README "Download and update".

## In short

- One version for the whole app: `node scripts/bump-version.mjs 0.2.0` writes it everywhere.
- A tag `v0.2.0` runs `.github/workflows/release.yml`. It builds the per-user installer, the
  portable zip and the Revit add-in for 2024–2027, signs the updater package, writes
  `latest.json` and a download page, and uploads everything to an S3-compatible bucket.
- The app checks `latest.json` only when the user presses **Check for updates** in Settings →
  About and updates, or once a day if the user turned on **Check once a day** (off by default).
  Installing always needs a click. The portable build shows a download link instead.
- The repo is private, so updates are **not** served from GitHub Releases. Any static HTTPS host
  works; nothing in the code names a host.

## Files on the web host

```
<base>/latest.json                    the only file that changes in place (no-cache)
<base>/index.html                     download page: installer, portable zip, add-ins, SHA-256
<base>/<version>/T3Lab-Harness-<version>-setup-win-x64.exe
<base>/<version>/T3Lab-Harness-<version>-portable-win-x64.zip
<base>/<version>/T3Lab-Revit-Addin-<version>-Revit<year>.zip   (2024, 2025, 2026, 2027)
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

Written by `scripts/release-manifest.mjs` (tests: `scripts/test/release.test.mjs`).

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

### 2. The web host (S3-compatible bucket)

The publish job uploads with the AWS CLI to any S3-compatible service. Set these in GitHub →
Settings → Secrets and variables → Actions. Each name is read from **Variables** first, then from
**Secrets**, so either place works; keys belong in Secrets.

| Name | Where | Example | What |
|---|---|---|---|
| `T3LAB_UPLOAD_ENDPOINT` | Variable | `https://<account-id>.r2.cloudflarestorage.com` | S3 API endpoint |
| `T3LAB_UPLOAD_BUCKET` | Variable | `t3lab-downloads` | Bucket name |
| `T3LAB_UPLOAD_ACCESS_KEY_ID` | **Secret** | | S3 access key id with write access to the bucket |
| `T3LAB_UPLOAD_SECRET_ACCESS_KEY` | **Secret** | | Its secret |
| `T3LAB_UPLOAD_PUBLIC_BASE_URL` | Variable | `https://downloads.t3lab.example/harness` | Public HTTPS URL of the folder that holds `latest.json` |
| `T3LAB_UPLOAD_PREFIX` | Variable, optional | `harness` | Folder inside the bucket; must match the public URL |
| `T3LAB_UPLOAD_REGION` | Variable, optional | `auto` (default), `ap-southeast-1` | Region the service expects |
| `T3LAB_UPDATE_URL` | Variable, optional | `https://downloads.t3lab.example/harness/latest.json` | The address built into the app. Default: `<T3LAB_UPLOAD_PUBLIC_BASE_URL>/latest.json` |

Without the upload settings the release still builds and signs everything, attaches the whole
site folder as the workflow artifact `t3lab-harness-<version>-site`, and the job says which
settings are missing. You can then upload that folder by hand, keeping its layout.

Without `T3LAB_UPDATE_URL` and `T3LAB_UPLOAD_PUBLIC_BASE_URL` the build has no update address:
Settings says "Updates are off" and the app never calls out.

#### Cloudflare R2

1. Cloudflare dashboard → R2 → **Create bucket**, for example `t3lab-downloads`.
2. Bucket → Settings → **Public access**: connect a custom domain (for example
   `downloads.t3lab.example`) or allow the `r2.dev` subdomain (fine for tests; Cloudflare rate
   limits it).
3. R2 → **Manage R2 API tokens** → Create API token with **Object Read & Write** on that bucket.
   It shows an Access Key ID, a Secret Access Key and the S3 endpoint
   `https://<account-id>.r2.cloudflarestorage.com`.
4. GitHub settings: `T3LAB_UPLOAD_ENDPOINT` = that endpoint, `T3LAB_UPLOAD_BUCKET` =
   `t3lab-downloads`, `T3LAB_UPLOAD_PREFIX` = `harness`, `T3LAB_UPLOAD_PUBLIC_BASE_URL` =
   `https://downloads.t3lab.example/harness`, region stays `auto`, and the two keys as secrets.

#### Supabase Storage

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
2. **revit-addin** — builds the add-in for Revit 2024, 2025, 2026 and 2027 and zips each one so
   it unzips straight into `%APPDATA%\Autodesk\Revit\Addins\<year>\`.
3. **windows** — the same build as CI (`.github/actions/windows-build`) with
   `bundle.createUpdaterArtifacts` and the update address merged in
   (`tauri.release.conf.json`, written by `release-check.mjs --write-config`): installer and its
   `.sig`, portable zip, silent per-user install and a smoke test of the installed Core.
4. **publish** — `latest.json`, `index.html`, `SHA256SUMS.txt`; attaches them as an artifact;
   uploads the versioned files first, then `index.html` and `latest.json` (so `latest.json` never
   points to a missing file); reads the public `latest.json` back.

Pre-release versions (`0.3.0-beta.1`) build the same way; there is no separate beta channel yet,
so a published pre-release reaches everyone who checks.

## Roll back

`latest.json` is the only pointer. To stop offering a bad version, copy the previous version's
copy over it:

```bash
aws s3 cp s3://<bucket>/<prefix>/0.1.0/latest.json s3://<bucket>/<prefix>/latest.json \
  --endpoint-url "$T3LAB_UPLOAD_ENDPOINT" --content-type application/json --cache-control no-cache
```

and restore `index.html` from the matching workflow artifact (`t3lab-harness-0.1.0-site`).
Users who have not updated yet then stay on 0.1.0. The updater never installs an older version,
so users who already installed the bad one need a **fixed, higher** version (for example 0.2.1
built from the good commit), or they reinstall 0.1.0 by hand from the download page (their data
folder is kept).

## On the user's PC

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
- **Revit add-in**: the installer does not contain it yet. It is a separate zip per Revit year
  next to the installer. Close Revit, unzip it into `%APPDATA%\Autodesk\Revit\Addins\<year>\`
  over the old files, start Revit again (Revit keeps a loaded add-in locked until it closes).
  When a connected add-in reports an older version than the app, Settings says "Revit add-in is
  older than the app, restart Revit after updating".

## Not done

- **Authenticode code signing.** The installer and the exe are not signed with a Windows
  code-signing certificate (that needs a paid OV/EV certificate or a signing service, see
  architecture 10.3). **Windows SmartScreen will warn on the first install** ("Windows protected
  your PC": More info → Run anyway) and some antivirus tools may distrust the files. The
  download page says so and lists SHA-256 sums. The updater's Ed25519 signature is separate and
  is checked on every update.
- The add-in is not inside the installer (no NSIS hook copies it to the Revit add-ins folder).
- No beta channel, no delta updates, no download in the background.
- The Windows build, signing, upload and a real update from one version to the next have not been
  run end to end yet; the first tagged release is that test.
