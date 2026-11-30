<#
.SYNOPSIS
  Builds the unsigned per-user NSIS installer of T3Lab Harness on this Windows PC, without GitHub Actions.

.DESCRIPTION
  Runs the same commands as .github/actions/windows-build (the CI build without Authenticode or updater
  signing): pnpm install, pnpm build, optional Revit add-in and AutoCAD plug-in builds, package:resources,
  the packaged Core/CLI smoke test, tauri build with tauri.bundle.conf.json, and optionally the portable
  zip and the per-machine MSI. It checks the tools first and prints the paths of the files it made.
  It does not install the app (the CI action installs and uninstalls it; do that by hand if you want).
  Docs: docs/release.md "Build without GitHub Actions".

  Works in PowerShell 7 (pwsh) and Windows PowerShell 5.1. Keep this file ASCII only: Windows PowerShell
  5.1 reads a file without a BOM in the system code page (scripts/test/build-windows.test.mjs checks it).

.PARAMETER Revit
  Revit years to build the add-in for and ship in the installer, for example -Revit 2024,2025 (needs the .NET SDK).

.PARAMETER AutoCAD
  AutoCAD years to build the plug-in for, for example -AutoCAD 2026 (needs the .NET SDK).

.PARAMETER Portable
  Also make T3Lab-Harness-portable-win-x64.zip (the exe, the resources and portable.flag).

.PARAMETER Msi
  Also build the per-machine MSI for IT (src-tauri/tauri.msi.conf.json). Built last, as in CI.

.EXAMPLE
  pwsh -File scripts/build-windows.ps1 -Revit 2025,2026 -Portable
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Msi
#>
[CmdletBinding()]
param(
  [string[]]$Revit = @(),
  [string[]]$AutoCAD = @(),
  [switch]$Portable,
  [switch]$Msi
)

$ErrorActionPreference = "Stop"
$Years = @("2024", "2025", "2026", "2027")
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Tauri = Join-Path $Repo "apps\desktop\src-tauri"
$Problems = New-Object System.Collections.Generic.List[string]

function Write-Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "  ok    $Text" -ForegroundColor Green }
function Write-Bad([string]$Text) { Write-Host "  FAIL  $Text" -ForegroundColor Red; $script:Problems.Add($Text) }
function Write-Note([string]$Text) { Write-Host "  note  $Text" -ForegroundColor Yellow }

# "-Revit 2024,2025" arrives as one string "2024,2025" through "pwsh -File"; split it either way.
function Get-Years([string[]]$Given, [string]$Name) {
  $out = @()
  foreach ($g in $Given) { foreach ($y in ($g -split "[,\s]+")) { if ($y) { $out += $y.Trim() } } }
  foreach ($y in $out) {
    if ($Years -notcontains $y) { throw "-$Name ${y}: not a supported year. Use one or more of $($Years -join ', ')." }
  }
  return ,@($out | Select-Object -Unique)
}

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
$RevitYears = Get-Years $Revit "Revit"
$AutocadYears = Get-Years $AutoCAD "AutoCAD"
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

if ($RevitYears.Count -or $AutocadYears.Count) {
  $sdks = Get-ToolOutput "dotnet" @("--list-sdks")
  $sdkMajors = @()
  if ($sdks) { $sdkMajors = @($sdks -split "`n" | ForEach-Object { $v = Get-Version $_; if ($v) { $v.Major } }) }
  $needed = 8
  if (($RevitYears + $AutocadYears) -contains "2027") { $needed = 10 }
  $best = ($sdkMajors | Measure-Object -Maximum).Maximum
  if (-not $sdks) { Write-Bad "The .NET SDK was not found (needed for -Revit / -AutoCAD). Install the .NET $needed SDK or later from dot.net." }
  elseif ($best -lt $needed) { Write-Bad ".NET SDK $best found; the add-in builds for $((($RevitYears + $AutocadYears) | Select-Object -Unique) -join ', ') need the .NET $needed SDK or later (2027 targets .NET 10)." }
  else { Write-Ok ".NET SDK $best (for the add-in builds)" }
} else {
  Write-Note "No -Revit / -AutoCAD years: the installer ships without the add-ins, unless earlier builds are in apps/revit-addin/bin/Release/<year> or apps/autocad-addin/src/T3Lab.AutoCAD/bin/Release/<year> (package:resources picks those up)."
}

if (Test-Path (Join-Path $Tauri "tauri.signing.conf.json")) {
  Write-Note "apps/desktop/src-tauri/tauri.signing.conf.json exists (written by CI's signing step). This local build is unsigned and does not use it."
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

foreach ($y in $RevitYears) {
  Write-Step "Revit add-in for Revit $y"
  Invoke-Native "The Revit $y add-in build" { dotnet build apps/revit-addin/T3Lab.Revit.csproj -c Release -p:RevitVersion=$y }
}
foreach ($y in $AutocadYears) {
  Write-Step "AutoCAD plug-in for AutoCAD $y"
  Invoke-Native "The AutoCAD $y plug-in build" { dotnet build apps/autocad-addin/src/T3Lab.AutoCAD/T3Lab.AutoCAD.csproj -c Release -p:AutocadVersion=$y }
}

# package-resources.mjs takes the local builds from bin/Release/<year> (no --addin-dir needed).
Write-Step "Package resources (bundled Core and CLI, pinned Node and uv, add-ins)"
Invoke-Native "pnpm package:resources" { pnpm package:resources --target win-x64 }

Write-Step "Smoke-test the packaged Core and CLI with the bundled Node"
Invoke-Native "The Core smoke test" { node scripts/smoke-core.mjs apps/desktop/src-tauri/resources/node/node.exe apps/desktop/src-tauri/resources/core/main.mjs apps/desktop/src-tauri/resources/cli/t3lab.mjs }

Write-Step "Build the per-user NSIS installer (tauri build)"
$configs = @("--config", "src-tauri/tauri.bundle.conf.json")
Invoke-Native "tauri build" { pnpm --filter @t3lab/desktop tauri build @configs }
$setup = Get-ChildItem (Join-Path $Tauri "target\release\bundle\nsis") -Filter "*-setup.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { throw "tauri build finished but no *-setup.exe is in apps/desktop/src-tauri/target/release/bundle/nsis." }
$made = @($setup.FullName)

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

# Last, as in CI: the MSI build rebuilds target/release/t3lab-harness.exe with the MSI overlay.
if ($Msi) {
  Write-Step "Build the per-machine MSI (WiX)"
  $configs = @("--config", "src-tauri/tauri.bundle.conf.json")
  $configs += @("--config", "src-tauri/tauri.msi.conf.json")
  Invoke-Native "The MSI build" { pnpm --filter @t3lab/desktop tauri build @configs }
  $msiFile = Get-ChildItem (Join-Path $Tauri "target\release\bundle\msi") -Filter "*.msi" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $msiFile) { throw "No .msi under apps/desktop/src-tauri/target/release/bundle/msi." }
  $made += $msiFile.FullName
}

Write-Host ""
Write-Host "Done. Unsigned local build (SmartScreen will warn; no update address, so Settings says 'Updates are off'):" -ForegroundColor Green
foreach ($f in $made) { Write-Host "  $f" }
