<#
.SYNOPSIS
  Builds the unsigned per-user NSIS installer of T3Lab Harness on this Windows PC, without GitHub Actions.

.DESCRIPTION
  Runs the same commands as .github/actions/windows-build (the CI build without Authenticode or updater
  signing): pnpm install, pnpm build, package:resources,
  the packaged Core/CLI smoke test, tauri build with tauri.bundle.conf.json, and optionally the portable
  zip and the per-machine MSI. It checks the tools first and prints the paths of the files it made.
  It does not install the app (the CI action installs and uninstalls it; do that by hand if you want).
  The Revit add-in and the AutoCAD plug-in are not built here: they live in their own repositories and
  the app installs the release pinned in packages/protocol/src/addins.lock.json (Connections).
  Docs: docs/release.md "Build without GitHub Actions".

  Works in PowerShell 7 (pwsh) and Windows PowerShell 5.1. Keep this file ASCII only: Windows PowerShell
  5.1 reads a file without a BOM in the system code page (scripts/test/build-windows.test.mjs checks it).

.PARAMETER Portable
  Also make T3Lab-Harness-portable-win-x64.zip (the exe, the resources and portable.flag).

.PARAMETER Msi
  Also build the per-machine MSI for IT (src-tauri/tauri.msi.conf.json). Built last, as in CI.

.PARAMETER CertificateThumbprint
  Authenticode-sign the build with a code-signing certificate already in Cert:\CurrentUser\My (its
  SHA-1 thumbprint): Tauri signs the app exe, the NSIS installer and uninstaller, and the MSI with
  signtool (SHA-256, RFC 3161 time stamp), the same settings as CI's PFX mode. Each signed file is
  then checked with Get-AuthenticodeSignature. scripts/new-signing-certificate.ps1 makes a free
  self-signed certificate for testing and for PCs your company manages (docs/release.md).

.PARAMETER SignCommand
  Authenticode-sign the build with any signing tool your certificate authority gives you (cloud signing,
  a token tool): its command line, with %1 where the file goes. It becomes Tauri's signCommand (through
  scripts/signing.mjs, mode "command"), which signs the same files as -CertificateThumbprint. The tool
  reads its own credentials from its own environment variables; never put a password or key in the
  command. Cannot be combined with -CertificateThumbprint. The check after the build accepts any valid
  signer and prints its subject.

.PARAMETER TimestampUrl
  The RFC 3161 time-stamp server used with -CertificateThumbprint. Default http://timestamp.digicert.com.

.PARAMETER UpdateUrl
  The address of latest.json that the app's updater reads. Default: $env:T3LAB_UPDATE_URL, else the "latest" release
  of this repository's GitHub origin (https://github.com/<owner>/<repo>/releases/latest/download/latest.json).

.PARAMETER NoUpdater
  Do not turn the in-app updater on, even when the local updater key exists.

.NOTES
  In-app updates: when the updater key exists (the Ed25519 key of docs/release.md section 1, by default
  ~/.tauri/t3lab-harness.key with its password in ~/.tauri/t3lab-harness.key.password; $env:T3LAB_UPDATER_KEY
  names another key file), the build turns on updater artifacts and the update address and signs the
  installer (a .sig next to it). The key and its password are only handed to the Tauri signer through its
  environment variables (TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD) for this process; they
  are never printed or copied. The matching public key must be the one in tauri.conf.json. Without the key the
  build is as before and Settings says "Updates are off".

.EXAMPLE
  pwsh -File scripts/build-windows.ps1 -Portable
.EXAMPLE
  pwsh -File scripts/build-windows.ps1 -Msi -CertificateThumbprint 0123456789ABCDEF0123456789ABCDEF01234567
.EXAMPLE
  pwsh -File scripts/build-windows.ps1 -Msi -SignCommand '"C:\Program Files\Vendor\signer.exe" sign --file %1'
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Msi
#>
[CmdletBinding()]
param(
  [switch]$Portable,
  [switch]$Msi,
  [string]$CertificateThumbprint = "",
  [string]$SignCommand = "",
  [string]$TimestampUrl = "http://timestamp.digicert.com",
  [string]$UpdateUrl = $env:T3LAB_UPDATE_URL,
  [switch]$NoUpdater
)

$ErrorActionPreference = "Stop"
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Tauri = Join-Path $Repo "apps\desktop\src-tauri"
$Problems = New-Object System.Collections.Generic.List[string]

function Write-Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "  ok    $Text" -ForegroundColor Green }
function Write-Bad([string]$Text) { Write-Host "  FAIL  $Text" -ForegroundColor Red; $script:Problems.Add($Text) }
function Write-Note([string]$Text) { Write-Host "  note  $Text" -ForegroundColor Yellow }

# Runs a native command; stops with a clear message when it fails. Native stderr is not an error here
# (Windows PowerShell 5.1 would otherwise turn it into one under ErrorActionPreference Stop).
function Invoke-Native([string]$What, [scriptblock]$Command) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $global:LASTEXITCODE = 0
  try { & $Command; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $saved }
  if ($code -ne 0) { throw "$What failed (exit code $code). See the output above." }
}

# The first line a tool prints for --version, or $null when the tool is missing or fails.
function Get-ToolOutput([string]$Exe, [string[]]$Arguments) {
  if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $null }
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { $text = & $Exe @Arguments 2>$null; if ($LASTEXITCODE -ne 0) { return $null } } catch { return $null } finally { $ErrorActionPreference = $saved }
  return (@($text) -join "`n").Trim()
}

function Get-Version([string]$Text) {
  $m = [regex]::Match([string]$Text, "(\d+)\.(\d+)\.(\d+)")
  if (-not $m.Success) { return $null }
  return [version]("{0}.{1}.{2}" -f $m.Groups[1].Value, $m.Groups[2].Value, $m.Groups[3].Value)
}

if ($env:OS -ne "Windows_NT") { throw "This script builds the Windows installer and runs on Windows only." }
Set-Location $Repo

# ---------------------------------------------------------------------------------------------------
Write-Step "Checking the tools"

$nodeText = Get-ToolOutput "node" @("--version")
$nodeVersion = Get-Version $nodeText
if (-not $nodeVersion) { Write-Bad "Node.js was not found. Install Node.js 22.13 or later (LTS) from nodejs.org, then open a new terminal." }
elseif ($nodeVersion -lt [version]"22.13.0") { Write-Bad "Node.js $nodeText is too old: 22.13 or later is needed (package.json engines)." }
else { Write-Ok "Node.js $nodeText" }

$pnpmWanted = "10"
$pm = [regex]::Match((Get-Content (Join-Path $Repo "package.json") -Raw), '"packageManager"\s*:\s*"pnpm@([^"]+)"')
if ($pm.Success) { $pnpmWanted = $pm.Groups[1].Value }
$pnpmText = Get-ToolOutput "pnpm" @("--version")
$pnpmVersion = Get-Version $pnpmText
if (-not $pnpmVersion) { Write-Bad "pnpm was not found. Run 'corepack enable' (comes with Node.js) or 'npm install -g pnpm@$pnpmWanted', then open a new terminal." }
elseif ($pnpmVersion.Major -ne 10) { Write-Bad "pnpm $pnpmText found, pnpm 10 is needed (package.json packageManager: pnpm@$pnpmWanted). Run 'corepack enable' or 'npm install -g pnpm@$pnpmWanted'." }
else { Write-Ok "pnpm $pnpmText" }

$cargoText = Get-ToolOutput "cargo" @("--version")
$rustcInfo = Get-ToolOutput "rustc" @("-vV")
if (-not $cargoText -or -not $rustcInfo) { Write-Bad "Rust (cargo and rustc) was not found. Install it with rustup from rustup.rs (choose the MSVC toolchain), then open a new terminal." }
else {
  $hostLine = ($rustcInfo -split "`n" | Where-Object { $_ -like "host:*" } | Select-Object -First 1)
  $rustHost = if ($hostLine) { $hostLine.Substring(5).Trim() } else { "" }
  if ($rustHost -ne "x86_64-pc-windows-msvc") {
    $installed = Get-ToolOutput "rustup" @("target", "list", "--installed")
    if ($installed -and ($installed -split "`n" | ForEach-Object { $_.Trim() }) -contains "x86_64-pc-windows-msvc") {
      Write-Bad "Rust's default toolchain is $rustHost; the build uses the default host. Run 'rustup default stable-x86_64-pc-windows-msvc'."
    } else {
      Write-Bad "Rust's host is '$rustHost', not x86_64-pc-windows-msvc. Run 'rustup default stable-x86_64-pc-windows-msvc'."
    }
  } else { Write-Ok "$cargoText, host $rustHost" }
}

# The MSVC linker comes with Visual Studio or its Build Tools ("Desktop development with C++").
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswhere) {
  $vc = Get-ToolOutput $vswhere @("-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "displayName")
  if ($vc) { Write-Ok "MSVC build tools: $vc" }
  else { Write-Bad "No Visual Studio with the C++ build tools. Install 'Build Tools for Visual Studio' with 'Desktop development with C++' (Tauri prerequisites)." }
} else {
  Write-Note "vswhere.exe not found, so the MSVC build tools could not be checked. Rust needs 'Desktop development with C++' from the Visual Studio Build Tools."
}

if (Test-Path (Join-Path $Tauri "tauri.signing.conf.json")) {
  Write-Note "apps/desktop/src-tauri/tauri.signing.conf.json exists (written by CI's signing step). This local build does not use it."
}

# Optional Authenticode signing with a certificate in the user's store (no .pfx file, no password here).
$SignConfig = $null
$SignMode = $null
if ($CertificateThumbprint -and $SignCommand) {
  Write-Bad "-SignCommand and -CertificateThumbprint cannot be used together. Pass one of them."
}
elseif ($SignCommand) {
  # scripts/signing.mjs splits the command and writes Tauri's signCommand overlay (tested in
  # scripts/test/signing.test.mjs). The command is not printed: only the tool reads its credentials.
  if ($SignCommand -notmatch "%1") { Write-Bad "-SignCommand has no %1 (where the file goes), for example: -SignCommand 'mytool sign --file %1'." }
  elseif ($nodeVersion) {
    $SignConfig = Join-Path ([System.IO.Path]::GetTempPath()) "t3lab-signing-$PID.conf.json"
    $env:T3LAB_SIGN_COMMAND = $SignCommand
    $saved = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { $signOut = & node (Join-Path $Repo "scripts\signing.mjs") config --out $SignConfig 2>&1; $signCode = $LASTEXITCODE }
    finally { $ErrorActionPreference = $saved; Remove-Item Env:\T3LAB_SIGN_COMMAND -ErrorAction SilentlyContinue }
    if ($signCode -ne 0) { Write-Bad "-SignCommand: $((@($signOut) -join ' ').Trim())"; $SignConfig = $null }
    else { $SignMode = "command"; Write-Ok "Signing with -SignCommand (Tauri signCommand); the check after the build prints the signer" }
  }
}
elseif ($CertificateThumbprint) {
  $thumb = ($CertificateThumbprint -replace "\s", "").ToUpperInvariant()
  if ($thumb -notmatch "^[0-9A-F]{40}$") { Write-Bad "-CertificateThumbprint must be the 40 hex characters of the certificate's SHA-1 thumbprint." }
  else {
    $cert = Get-ChildItem "Cert:\CurrentUser\My\$thumb" -ErrorAction SilentlyContinue
    if (-not $cert) { Write-Bad "No certificate $thumb in Cert:\CurrentUser\My. Run scripts/new-signing-certificate.ps1 or import your .pfx first." }
    elseif (-not $cert.HasPrivateKey) { Write-Bad "Certificate $thumb has no private key on this PC, so it cannot sign." }
    elseif (-not ($cert.EnhancedKeyUsageList | Where-Object { $_.ObjectId -eq "1.3.6.1.5.5.7.3.3" })) { Write-Bad "Certificate $thumb is not a code-signing certificate (no Code Signing key usage)." }
    elseif ($cert.NotAfter -lt (Get-Date)) { Write-Bad "Certificate $thumb expired on $($cert.NotAfter)." }
    else {
      $SignConfig = Join-Path ([System.IO.Path]::GetTempPath()) "t3lab-signing-$PID.conf.json"
      $overlay = @{ bundle = @{ windows = @{ certificateThumbprint = $thumb; digestAlgorithm = "sha256"; timestampUrl = $TimestampUrl; tsp = $true } } }
      [System.IO.File]::WriteAllText($SignConfig, ($overlay | ConvertTo-Json -Depth 5))
      $SignMode = "thumbprint"
      Write-Ok "Signing with $($cert.Subject) ($thumb), valid until $($cert.NotAfter.ToString('yyyy-MM-dd')), time stamp $TimestampUrl"
    }
  }
}

# Optional in-app updater: the local Ed25519 key signs the installer (see .NOTES).
$UpdaterConfig = $null
$UpdaterKey = if ($env:T3LAB_UPDATER_KEY) { $env:T3LAB_UPDATER_KEY } else { Join-Path $HOME ".tauri\t3lab-harness.key" }
if ($NoUpdater) { Write-Note "-NoUpdater: updates are off in this build." }
elseif (-not (Test-Path $UpdaterKey)) { Write-Note "No updater key at $UpdaterKey. Updates are off in this build (Settings says so)." }
else {
  $pubFile = "$UpdaterKey.pub"
  $conf = Get-Content (Join-Path $Tauri "tauri.conf.json") -Raw | ConvertFrom-Json
  $builtIn = [string]$conf.plugins.updater.pubkey
  if (-not (Test-Path $pubFile)) { Write-Bad "The updater key has no public key file ($pubFile), so it cannot be checked against tauri.conf.json. Restore it or pass -NoUpdater." }
  elseif ((Get-Content $pubFile -Raw).Trim() -ne $builtIn.Trim()) { Write-Bad "The updater key at $UpdaterKey does not match plugins.updater.pubkey in tauri.conf.json: installed apps would reject its updates. Use the right key or pass -NoUpdater." }
  else {
    if (-not $UpdateUrl) {
      $origin = Get-ToolOutput "git" @("remote", "get-url", "origin")
      $om = [regex]::Match([string]$origin, "github\.com[:/]([^/\s]+)/([^/\s]+?)(\.git)?\s*$")
      if ($om.Success) { $UpdateUrl = "https://github.com/$($om.Groups[1].Value)/$($om.Groups[2].Value)/releases/latest/download/latest.json" }
    }
    if (-not $UpdateUrl -or $UpdateUrl -notmatch "^https://.+\.json$") { Write-Bad "No update address: pass -UpdateUrl (an https URL to latest.json) or set T3LAB_UPDATE_URL, or pass -NoUpdater." }
    else {
      $UpdaterConfig = Join-Path ([System.IO.Path]::GetTempPath()) "t3lab-updater-$PID.conf.json"
      $overlay = @{ bundle = @{ createUpdaterArtifacts = $true }; plugins = @{ updater = @{ endpoints = @($UpdateUrl) } } }
      [System.IO.File]::WriteAllText($UpdaterConfig, ($overlay | ConvertTo-Json -Depth 5))
      # The Tauri signer reads these two variables; nothing here prints or copies the key or the password.
      $env:TAURI_SIGNING_PRIVATE_KEY = $UpdaterKey
      $pwFile = "$UpdaterKey.password"
      if (Test-Path $pwFile) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content $pwFile -Raw).Trim() }
      Write-Ok "Updater on: signing with the key at $UpdaterKey, address $UpdateUrl"
    }
  }
}

if ($Problems.Count) {
  Write-Host ""
  Write-Host "Fix these first, then run the script again:" -ForegroundColor Red
  foreach ($p in $Problems) { Write-Host "  - $p" -ForegroundColor Red }
  exit 1
}

# ---------------------------------------------------------------------------------------------------
# The same commands as .github/actions/windows-build, in the same order.
Write-Step "pnpm install --frozen-lockfile"
Invoke-Native "pnpm install" { pnpm install --frozen-lockfile }

Write-Step "pnpm build"
Invoke-Native "pnpm build" { pnpm build }

Write-Step "Package resources (bundled Core and CLI, pinned Node and uv)"
Invoke-Native "pnpm package:resources" { pnpm package:resources --target win-x64 }

Write-Step "Smoke-test the packaged Core and CLI with the bundled Node"
Invoke-Native "The Core smoke test" { node scripts/smoke-core.mjs apps/desktop/src-tauri/resources/node/node.exe apps/desktop/src-tauri/resources/core/main.mjs apps/desktop/src-tauri/resources/cli/t3lab.mjs }

Write-Step "Build the per-user NSIS installer (tauri build)"
$configs = @("--config", "src-tauri/tauri.bundle.conf.json")
if ($SignConfig) { $configs += @("--config", $SignConfig) }
if ($UpdaterConfig) { $configs += @("--config", $UpdaterConfig) }
Invoke-Native "tauri build" { pnpm --filter @t3lab/desktop tauri build @configs }
$setup = Get-ChildItem (Join-Path $Tauri "target\release\bundle\nsis") -Filter "*-setup.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { throw "tauri build finished but no *-setup.exe is in apps/desktop/src-tauri/target/release/bundle/nsis." }
$made = @($setup.FullName)
if ($UpdaterConfig) {
  if (-not (Test-Path "$($setup.FullName).sig")) { throw "The updater is on but $($setup.Name).sig was not made. Check the key and its password." }
  $made += "$($setup.FullName).sig"
}

if ($Portable) {
  Write-Step "Portable zip (portable.flag keeps data next to the exe)"
  # CI starts from a clean checkout; here an earlier run may have left these behind.
  if (Test-Path "portable") { Remove-Item -Recurse -Force "portable" }
  if (Test-Path "T3Lab-Harness-portable-win-x64.zip") { Remove-Item -Force "T3Lab-Harness-portable-win-x64.zip" }
  $dir = "portable/T3Lab Harness"
  New-Item -ItemType Directory -Force $dir | Out-Null
  Copy-Item "apps/desktop/src-tauri/target/release/t3lab-harness.exe" "$dir/T3Lab Harness.exe"
  Copy-Item -Recurse apps/desktop/src-tauri/resources/* $dir
  New-Item "$dir/portable.flag" -ItemType File | Out-Null
  Compress-Archive -Path $dir -DestinationPath T3Lab-Harness-portable-win-x64.zip
  $made += (Join-Path $Repo "T3Lab-Harness-portable-win-x64.zip")
}

# Before the MSI build, which recompiles target\release\t3lab-harness.exe. Lists every PE file that ships
# with the app and who signed it; a signed build stops when a file of ours is unsigned.
Write-Step "Signature audit of the shipped PE files"
$auditArgs = if ($Portable) { @("portable/T3Lab Harness") } else { @("apps/desktop/src-tauri/target/release/t3lab-harness.exe", "apps/desktop/src-tauri/resources") }
if ($SignConfig) { $auditArgs += "--signed" }
Invoke-Native "The signature audit" { node scripts/signature-audit.mjs @auditArgs }

# Last, as in CI: the MSI build rebuilds target/release/t3lab-harness.exe with the MSI overlay.
if ($Msi) {
  Write-Step "Build the per-machine MSI (WiX)"
  $configs = @("--config", "src-tauri/tauri.bundle.conf.json")
  $configs += @("--config", "src-tauri/tauri.msi.conf.json")
  if ($SignConfig) { $configs += @("--config", $SignConfig) }
  if ($UpdaterConfig) { $configs += @("--config", $UpdaterConfig) }
  Invoke-Native "The MSI build" { pnpm --filter @t3lab/desktop tauri build @configs }
  $msiFile = Get-ChildItem (Join-Path $Tauri "target\release\bundle\msi") -Filter "*.msi" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $msiFile) { throw "No .msi under apps/desktop/src-tauri/target/release/bundle/msi." }
  $made += $msiFile.FullName
}

if ($SignConfig) {
  Remove-Item -Force $SignConfig -ErrorAction SilentlyContinue
  Write-Step "Check the Authenticode signatures"
  # The installers. Tauri signs the app exe it packs into them; the MSI build recompiles
  # target\release\t3lab-harness.exe afterwards, so that copy is not checked here.
  $signed = @($made | Where-Object { $_ -match "\.(exe|msi)$" })
  foreach ($f in $signed) {
    $sig = Get-AuthenticodeSignature -FilePath $f
    if ($sig.Status -eq "NotSigned" -or -not $sig.SignerCertificate) { throw "$f is not signed." }
    $ts = if ($sig.TimeStamperCertificate) { "time-stamped" } else { "NOT time-stamped" }
    $subject = $sig.SignerCertificate.Subject
    if ($SignMode -eq "command") {
      # No thumbprint to compare: any valid signer is accepted, and its subject is printed.
      if ($sig.Status -ne "Valid") { throw "$f is signed by $subject but its signature is $($sig.Status), not Valid." }
      Write-Ok "$(Split-Path $f -Leaf): Valid, $ts, signer $subject"
      continue
    }
    if ($sig.SignerCertificate.Thumbprint -ne $thumb) { throw "$f is signed by $($sig.SignerCertificate.Thumbprint), not $thumb." }
    if ($sig.Status -eq "Valid") { Write-Ok "$(Split-Path $f -Leaf): Valid, $ts" }
    else { Write-Note "$(Split-Path $f -Leaf): signed and $ts, status $($sig.Status) (a self-signed certificate is not trusted until it is in Trusted Root and Trusted Publishers)" }
  }
}

if ($UpdaterConfig) {
  Remove-Item -Force $UpdaterConfig -ErrorAction SilentlyContinue
  Remove-Item Env:\TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:\TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}

Write-Host ""
$kind = if ($SignConfig) { "Signed" } else { "Unsigned" }
$updates = if ($UpdaterConfig) { "in-app updates on, signed with the local updater key" } else { "no updater key, so Settings says 'Updates are off'" }
Write-Host "Done. $kind local build (SmartScreen warns unless the publisher is trusted; $updates):" -ForegroundColor Green
foreach ($f in $made) { Write-Host "  $f" }
