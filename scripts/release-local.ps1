<#
.SYNOPSIS
  Builds the signed installers of T3Lab Harness on this PC and publishes them as a GitHub Release.

.DESCRIPTION
  The release path since 2026-12-02: no GitHub Actions. This script
    1. checks gh (signed in), git (clean tree, the commit is on GitHub) and the signing certificate;
    2. runs scripts/preflight.mjs (git state, typecheck, every test suite, cargo test, release-check) and stops
       when anything is red; -SkipChecks skips it and says so in BUILD-INFO.txt;
    3. runs scripts/build-windows.ps1 -Msi -CertificateThumbprint ... (signed NSIS installer and MSI; with the
       local updater key also the installer's .sig for in-app updates);
    4. copies them under release names into release-out\<tag>\ with SHA256SUMS.txt, BUILD-INFO.txt (commit,
       version, time, checks) and, when the installer has a .sig, latest.json for the updater;
    5. creates the GitHub Release <tag> on that commit (pre-release unless -Stable) and uploads the files,
       or replaces them when the release already exists (-Replace).
  The notes are the CHANGELOG.md section of the version, else "[Unreleased]", else a short default.
  Docs: docs/release.md "Release from this PC".

  Keep this file ASCII only: Windows PowerShell 5.1 reads a file without a BOM in the system code page.

.PARAMETER CertificateThumbprint
  SHA-1 thumbprint of the code-signing certificate in Cert:\CurrentUser\My (scripts/new-signing-certificate.ps1).
  Default: $env:T3LAB_SIGN_THUMBPRINT.

.PARAMETER Tag
  Release tag. Default v<version>-local.<yyyyMMdd.HHmm>, the version from apps/desktop/src-tauri/tauri.conf.json.

.PARAMETER Stable
  Publish as a normal release instead of a pre-release.

.PARAMETER SkipBuild
  Use the installers of the last build in the cargo target folder instead of building again. Accepted only when
  release-out\last-build.json says that build was made from the commit that is checked out now (same sha, same version).

.PARAMETER SkipChecks
  Do not run scripts/preflight.mjs. Prints a warning and writes "Checks: SKIPPED" into BUILD-INFO.txt.

.PARAMETER SkipRust
  Run preflight without cargo test.

.PARAMETER Replace
  Upload over the files of an existing release with the same tag.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-local.ps1 -CertificateThumbprint 2F5E...CC85
#>
[CmdletBinding()]
param(
  [string]$CertificateThumbprint = $env:T3LAB_SIGN_THUMBPRINT,
  [string]$Tag = "",
  [switch]$Stable,
  [switch]$SkipBuild,
  [switch]$SkipChecks,
  [switch]$SkipRust,
  [switch]$Replace
)

$ErrorActionPreference = "Stop"
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Tauri = Join-Path $Repo "apps\desktop\src-tauri"
Set-Location $Repo

function Write-Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Stop-With([string]$Text) { Write-Host "  FAIL  $Text" -ForegroundColor Red; exit 1 }

# Runs a native command and returns its output; stops with a message when it fails.
function Invoke-Tool([string]$What, [string]$Exe, [string[]]$Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { $out = & $Exe @Arguments 2>&1; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $saved }
  if ($code -ne 0) { Stop-With "$What failed (exit code $code): $(@($out) -join ' ')" }
  return (@($out) -join "`n").Trim()
}

# ---------------------------------------------------------------------------------------------------
Write-Step "Checking gh, git and the certificate"

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Stop-With "GitHub CLI (gh) was not found. Install it (winget install GitHub.cli), then open a new terminal." }
$saved = $ErrorActionPreference; $ErrorActionPreference = "Continue"
& gh auth status *> $null; $authCode = $LASTEXITCODE
$ErrorActionPreference = $saved
if ($authCode -ne 0) { Stop-With "gh is not signed in. Run: gh auth login --hostname github.com --git-protocol https --web" }

$dirty = Invoke-Tool "git status" "git" @("status", "--porcelain", "--untracked-files=no")
if ($dirty) { Stop-With "The working tree has uncommitted changes. Commit them first, so the release matches a commit." }
$sha = Invoke-Tool "git rev-parse" "git" @("rev-parse", "HEAD")
$branch = Invoke-Tool "git branch" "git" @("rev-parse", "--abbrev-ref", "HEAD")
$null = Invoke-Tool "git fetch" "git" @("fetch", "--quiet", "origin")
$saved = $ErrorActionPreference; $ErrorActionPreference = "Continue"
$onRemote = & git branch -r --contains $sha 2>$null
$ErrorActionPreference = $saved
if (-not $onRemote) { Stop-With "Commit $($sha.Substring(0,7)) ($branch) is not on GitHub yet. Push it first: git push -u origin $branch" }

if (-not $CertificateThumbprint) { Stop-With "No certificate: pass -CertificateThumbprint or set T3LAB_SIGN_THUMBPRINT (scripts/new-signing-certificate.ps1 prints it)." }

$version = (Get-Content (Join-Path $Tauri "tauri.conf.json") -Raw | ConvertFrom-Json).version
if (-not $Tag) { $Tag = "v$version-local.$((Get-Date).ToString('yyyyMMdd.HHmm'))" }
if ($Tag -notmatch "^v\d+\.\d+\.\d+") { Stop-With "The tag must start with v<major>.<minor>.<patch>, not '$Tag'." }

$saved = $ErrorActionPreference; $ErrorActionPreference = "Continue"
& gh release view $Tag *> $null; $exists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $saved
if ($exists -and -not $Replace) { Stop-With "Release $Tag already exists. Pass -Replace to upload over its files, or choose another -Tag." }
Write-Host "  ok    $branch @ $($sha.Substring(0,7)), version $version, tag $Tag$(if ($Stable) { '' } else { ' (pre-release)' })" -ForegroundColor Green

# ---------------------------------------------------------------------------------------------------
$checks = "passed (scripts/preflight.mjs$(if ($SkipRust) { ', without cargo test' }))"
if ($SkipChecks) {
  $checks = "SKIPPED (-SkipChecks): typecheck, tests and release-check were not run for this build"
  Write-Host ""
  Write-Host "  WARNING  -SkipChecks: the tests were not run. This is recorded in BUILD-INFO.txt." -ForegroundColor Yellow
} else {
  Write-Step "Preflight (git state, typecheck, tests, cargo test, release-check)"
  $pf = @((Join-Path $PSScriptRoot "preflight.mjs"))
  if ($SkipRust) { $pf += "--skip-rust" }
  & node @pf
  if ($LASTEXITCODE -ne 0) { Stop-With "Preflight failed; nothing was built or published. Fix the red step above, or use -SkipChecks if you really mean to build anyway." }
}

$releaseOut = Join-Path $Repo "release-out"
$buildRecord = Join-Path $releaseOut "last-build.json"
if (-not $SkipBuild) {
  Write-Step "Build the signed installers (scripts/build-windows.ps1 -Msi)"
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build-windows.ps1") -Msi -CertificateThumbprint $CertificateThumbprint
  if ($LASTEXITCODE -ne 0) { Stop-With "The build failed; nothing was published." }
  New-Item -ItemType Directory -Force $releaseOut | Out-Null
  [System.IO.File]::WriteAllText($buildRecord, (@{ sha = $sha; version = $version; builtAt = (Get-Date).ToString("o") } | ConvertTo-Json))
} else {
  # The installers on disk must come from this commit, or the release would not match what it says it is.
  if (-not (Test-Path $buildRecord)) { Stop-With "-SkipBuild: there is no record of a build ($buildRecord). Build first (without -SkipBuild)." }
  $rec = Get-Content $buildRecord -Raw | ConvertFrom-Json
  if ($rec.sha -ne $sha -or $rec.version -ne $version) { Stop-With "-SkipBuild: the installers were built from $($rec.sha) (version $($rec.version)), but HEAD is $sha (version $version). Build again without -SkipBuild." }
  Write-Host "  ok    the installers on disk were built from this commit ($($sha.Substring(0,7)))" -ForegroundColor Green
}

Write-Step "Collect the files"
$bundle = Join-Path $Tauri "target\release\bundle"
# Only the files of this version: the bundle folders keep the installers of older builds.
$setup = Get-ChildItem (Join-Path $bundle "nsis") -Filter "*_${version}_*-setup.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$msi = Get-ChildItem (Join-Path $bundle "msi") -Filter "*_${version}_*.msi" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
# A beta (0.2.1-beta.1) has no MSI: WiX takes only a numeric pre-release (build-windows.ps1 skips it).
$msiNeeded = $version -notmatch "-" -or $version -match "^\d+\.\d+\.\d+-\d{1,5}$"
if (-not $setup -or ($msiNeeded -and -not $msi)) { Stop-With "No installer of version $version under $bundle. Build first (without -SkipBuild)." }
if (-not $msiNeeded) { $msi = $null }
foreach ($f in @($setup, $msi | Where-Object { $_ })) {
  $sig = Get-AuthenticodeSignature $f.FullName
  if ($sig.Status -eq "NotSigned" -or -not $sig.SignerCertificate) { Stop-With "$($f.Name) is not signed; nothing was published." }
}

$out = Join-Path $Repo "release-out\$Tag"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
$names = @{ $setup.FullName = "T3Lab-Harness-$version-setup-win-x64.exe" }
if ($msi) { $names[$msi.FullName] = "T3Lab-Harness-$version-win-x64.msi" }
$files = @()
foreach ($k in $names.Keys) { $dest = Join-Path $out $names[$k]; Copy-Item $k $dest; $files += $dest }
# The in-app updater: the installer's .sig (made when the local updater key exists) and latest.json.
$sigFile = "$($setup.FullName).sig"
$updaterOn = Test-Path $sigFile
if ($updaterOn) {
  $setupName = $names[$setup.FullName]
  $repoSlug = Invoke-Tool "gh repo view" "gh" @("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner")
  $sigCopy = Join-Path $out "$setupName.sig"
  Copy-Item $sigFile $sigCopy
  $files += $sigCopy
  $latest = [ordered]@{
    version  = $version
    notes    = "Local build of T3Lab Harness $version from $($sha.Substring(0,7))."
    pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    platforms = @{ "windows-x86_64" = @{ signature = (Get-Content $sigFile -Raw).Trim(); url = "https://github.com/$repoSlug/releases/download/$Tag/$setupName" } }
    installer = @{ url = "https://github.com/$repoSlug/releases/download/$Tag/$setupName"; sha256 = (Get-FileHash (Join-Path $out $setupName) -Algorithm SHA256).Hash.ToLowerInvariant() }
  }
  $latestFile = Join-Path $out "latest.json"
  [System.IO.File]::WriteAllText($latestFile, (($latest | ConvertTo-Json -Depth 6) + "`n"))
  $files += $latestFile
}
$sums = foreach ($f in $files) { "{0}  {1}" -f (Get-FileHash $f -Algorithm SHA256).Hash.ToLowerInvariant(), (Split-Path $f -Leaf) }
$sumsFile = Join-Path $out "SHA256SUMS.txt"
[System.IO.File]::WriteAllText($sumsFile, (($sums -join "`n") + "`n"))
$files += $sumsFile
$info = @(
  "T3Lab Harness $version ($Tag)",
  "Commit:   $sha ($branch)",
  "Built:    $((Get-Date).ToString('o')) on $env:COMPUTERNAME",
  "Checks:   $checks",
  "Updater:  $(if ($updaterOn) { 'signed with the local updater key, latest.json attached' } else { 'off (no updater key on the build PC)' })",
  "Signing:  Authenticode $CertificateThumbprint"
)
$infoFile = Join-Path $out "BUILD-INFO.txt"
[System.IO.File]::WriteAllText($infoFile, (($info -join "`n") + "`n"))
$files += $infoFile
foreach ($f in $files) { Write-Host "  $(Split-Path $f -Leaf)  $([math]::Round((Get-Item $f).Length / 1MB, 1)) MB" }

# Notes: the version's CHANGELOG section, else [Unreleased], else a default line.
$notes = Join-Path $out "notes.md"
$log = Get-Content (Join-Path $Repo "CHANGELOG.md") -Raw -ErrorAction SilentlyContinue
$section = ""
foreach ($head in @("## [$version]", "## [Unreleased]")) {
  if ($log -and $log.Contains($head)) {
    $start = $log.IndexOf($head) + $head.Length
    $next = $log.IndexOf("`n## [", $start)
    $section = $(if ($next -gt 0) { $log.Substring($start, $next - $start) } else { $log.Substring($start) }).Trim()
    $section = ($section -replace "^[^\r\n]*\r?\n", "").Trim()
    if ($section) { break }
  }
}
if (-not $section) { $section = "Local build of T3Lab Harness $version." }
$header = "Built on the release PC from $branch @ $($sha.Substring(0,7)), signed (Authenticode, SHA-256). Install the MSI (per machine) or the setup.exe (per user); check the files against SHA256SUMS.txt."
[System.IO.File]::WriteAllText($notes, "$header`n`n$section`n")

# ---------------------------------------------------------------------------------------------------
Write-Step "Publish the GitHub Release $Tag"
if ($exists) {
  $null = Invoke-Tool "gh release upload" "gh" (@("release", "upload", $Tag) + $files + @("--clobber"))
} else {
  $ghArgs = @("release", "create", $Tag) + $files + @("--target", $sha, "--title", "T3Lab Harness $version ($Tag)", "--notes-file", $notes)
  if (-not $Stable) { $ghArgs += "--prerelease" }
  $null = Invoke-Tool "gh release create" "gh" $ghArgs
}
$url = Invoke-Tool "gh release view" "gh" @("release", "view", $Tag, "--json", "url", "--jq", ".url")
Write-Host ""
Write-Host "Published: $url" -ForegroundColor Green
Write-Host "Files are also in $out"
