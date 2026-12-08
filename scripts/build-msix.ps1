<#
.SYNOPSIS
  Packs T3Lab Harness into an unsigned MSIX for the Microsoft Store (roadmap D12, roadmap/g-deploy.md G.8).

.DESCRIPTION
  Builds the app without an installer (tauri build --no-bundle with tauri.bundle.conf.json and
  tauri.microsoftstore.conf.json: updater off), copies t3lab-harness.exe and the Core resources into a staging
  folder, writes AppxManifest.xml from scripts/msix/AppxManifest.xml.template (scripts/msix-manifest.mjs),
  makes the logo PNGs from src-tauri/icons, and runs MakeAppx.exe (Windows SDK) to make the .msix.
  The package is NOT signed: the Microsoft Store signs it (QX1: no paid signing). To try it on this PC:
  Add-AppxPackage -AllowUnsigned <file>.msix from an administrator PowerShell (Windows 11), or
  Add-AppxPackage -Register <staging>\AppxManifest.xml. See docs/release.md "Microsoft Store (MSIX)".

  STATUS: written before the Windows spike D11 (QX3) and never run. Items marked [ASSUMPTION] are what D11
  must confirm. Keep this file ASCII only (scripts/test/msix.test.mjs checks it).

.PARAMETER IdentityName
  Identity Name from Partner Center ("View app identity details"). Default $env:T3LAB_MSIX_IDENTITY_NAME,
  else a local test name.

.PARAMETER Publisher
  Identity Publisher (for example CN=...) exactly as Partner Center shows it. Default $env:T3LAB_MSIX_PUBLISHER.

.PARAMETER PublisherDisplayName
  PublisherDisplayName from Partner Center. Default $env:T3LAB_MSIX_PUBLISHER_DISPLAY_NAME.

.PARAMETER SkipBuild
  Do not run pnpm build, package:resources and tauri build; pack what is already in src-tauri\target\release.

.PARAMETER OutDir
  Where the .msix and the staging folder go. Default release-out\msix (release-out/ is git-ignored).

.EXAMPLE
  pwsh -File scripts/build-msix.ps1
.EXAMPLE
  pwsh -File scripts/build-msix.ps1 -SkipBuild -IdentityName "Publisher.T3LabHarness" -Publisher "CN=00000000-0000-0000-0000-000000000000" -PublisherDisplayName "Publisher"
#>
[CmdletBinding()]
param(
  [string]$IdentityName = $env:T3LAB_MSIX_IDENTITY_NAME,
  [string]$Publisher = $env:T3LAB_MSIX_PUBLISHER,
  [string]$PublisherDisplayName = $env:T3LAB_MSIX_PUBLISHER_DISPLAY_NAME,
  [switch]$SkipBuild,
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Tauri = Join-Path $Repo "apps\desktop\src-tauri"
if (-not $OutDir) { $OutDir = Join-Path $Repo "release-out\msix" }

function Write-Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "  ok    $Text" -ForegroundColor Green }

# Runs a native command; stops with a clear message when it fails (same helper as build-windows.ps1).
function Invoke-Native([string]$What, [scriptblock]$Command) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $global:LASTEXITCODE = 0
  try { & $Command; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $saved }
  if ($code -ne 0) { throw "$What failed (exit code $code). See the output above." }
}

# The newest x64 copy of a Windows SDK tool, or $null. [ASSUMPTION] default SDK install folder.
function Find-SdkTool([string]$Name) {
  $onPath = Get-Command $Name -ErrorAction SilentlyContinue
  if ($onPath) { return $onPath.Source }
  $bin = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin"
  if (-not (Test-Path $bin)) { return $null }
  $hit = Get-ChildItem $bin -Directory | Where-Object { $_.Name -match "^10\." } | Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName "x64\$Name" } | Where-Object { Test-Path $_ } | Select-Object -First 1
  return $hit
}

if ($env:OS -ne "Windows_NT") { throw "This script packs the Windows app and runs on Windows only." }
Set-Location $Repo

Write-Step "Checking the tools"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js was not found (needed to write the manifest). Install Node.js 22.13 or later." }
$MakeAppx = Find-SdkTool "makeappx.exe"
if (-not $MakeAppx) { throw "makeappx.exe was not found. Install the Windows SDK (free; the 'Windows SDK Signing Tools for Desktop Apps' and 'MSIX Packaging Tools' parts) or add its x64 bin folder to PATH." }
Write-Ok "MakeAppx: $MakeAppx"

$StoreVersion = (& node scripts/msix-manifest.mjs --print-version).Trim()
if ($LASTEXITCODE -ne 0 -or $StoreVersion -notmatch "^\d+\.\d+\.\d+\.0$") { throw "Could not work out the Store version (rule QD9: major+1.minor.patch.0)." }
Write-Ok "Package version $StoreVersion"

if (-not $SkipBuild) {
  Write-Step "pnpm install, build, package resources"
  Invoke-Native "pnpm install" { pnpm install --frozen-lockfile }
  Invoke-Native "pnpm build" { pnpm build }
  Invoke-Native "pnpm package:resources" { pnpm package:resources --target win-x64 }
  Write-Step "tauri build --no-bundle (Store overlay: updater off)"
  $configs = @("--config", "src-tauri/tauri.bundle.conf.json", "--config", "src-tauri/tauri.microsoftstore.conf.json")
  Invoke-Native "tauri build" { pnpm --filter @t3lab/desktop tauri build --no-bundle @configs }
}

$Exe = Join-Path $Tauri "target\release\t3lab-harness.exe"
$Resources = Join-Path $Tauri "resources"
if (-not (Test-Path $Exe)) { throw "$Exe is missing. Run without -SkipBuild." }
foreach ($d in @("node", "core", "cli", "uv", "knowledge-py", "ui")) {
  if (-not (Test-Path (Join-Path $Resources $d))) { throw "Resource folder $d is missing in $Resources. Run without -SkipBuild." }
}

Write-Step "Staging the package folder"
$Stage = Join-Path $OutDir "staging"
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force (Join-Path $Stage "Assets") | Out-Null
Copy-Item $Exe (Join-Path $Stage "t3lab-harness.exe")
# [ASSUMPTION] the NSIS installer puts the resources next to the exe in the same layout; D11 compares the file lists.
Copy-Item -Recurse -Force (Join-Path $Resources "*") $Stage
Write-Ok "Copied the exe and the resources to $Stage"

Write-Step "Logos from src-tauri\icons"
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Image]::FromFile((Join-Path $Tauri "icons\icon.png"))
try {
  foreach ($logo in @(@("StoreLogo.png", 50), @("Square44x44Logo.png", 44), @("Square150x150Logo.png", 150))) {
    $size = [int]$logo[1]
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($icon, 0, 0, $size, $size)
    $g.Dispose()
    $bmp.Save((Join-Path $Stage ("Assets\" + $logo[0])), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
  }
} finally { $icon.Dispose() }
Write-Ok "Assets\StoreLogo.png, Square44x44Logo.png, Square150x150Logo.png (no resources.pri; [ASSUMPTION] not needed for these plain names, D11)"

Write-Step "Writing AppxManifest.xml"
if (-not $IdentityName) { Write-Host "  note  No -IdentityName: using the local test identity. Copy the real one from Partner Center for a Store upload." -ForegroundColor Yellow }
Invoke-Native "msix-manifest" { node scripts/msix-manifest.mjs --out (Join-Path $Stage "AppxManifest.xml") --identity-name "$IdentityName" --publisher "$Publisher" --publisher-display-name "$PublisherDisplayName" }

Write-Step "MakeAppx pack (unsigned)"
$Msix = Join-Path $OutDir "T3Lab-Harness-$StoreVersion-store-x64.msix"
if (Test-Path $Msix) { Remove-Item -Force $Msix }
Invoke-Native "makeappx pack" { & $MakeAppx pack /d $Stage /p $Msix /o }
if (-not (Test-Path $Msix)) { throw "makeappx finished but $Msix was not made." }

Write-Host ""
Write-Host "Done. Unsigned MSIX (the Microsoft Store signs it; run the Windows App Certification Kit before uploading):" -ForegroundColor Green
Write-Host "  $Msix"
Write-Host "Local test (administrator PowerShell, Windows 11): Add-AppxPackage -AllowUnsigned `"$Msix`""
