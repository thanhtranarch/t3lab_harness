<#
T3Lab Harness installer for Windows (PowerShell 5.1 and 7+).

  irm https://harness.t3lab.space/install.ps1 | iex

Piped through iex it cannot take parameters, so set environment variables first:
  $env:T3LAB_VERSION = '0.2.1'     a specific version (default: newest stable, else newest beta)
  $env:T3LAB_PORTABLE = '1'        unzip the portable build instead of running the installer
  $env:T3LAB_DIR = 'D:\T3Lab'      portable target folder (default: %LOCALAPPDATA%\T3Lab\Harness-portable)
  $env:T3LAB_NO_START = '1'        do not start the app at the end
Run as a file you can use -Version 0.2.1, -Portable, -InstallDir <folder>, -NoStart.
No admin rights are needed. The download is checked against the release's SHA256SUMS.txt.
#>

# No param() block on purpose: a param block with attributes does not survive "| iex".
# Arguments given to a file arrive in $args and are read by hand below.

function Install-T3LabHarness {
  param([string]$Version, [bool]$Portable, [string]$InstallDir, [bool]$NoStart)

  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  # The site's release list (not GitHub's API, which limits anonymous calls per network). The two
  # variables are for testing.
  $indexUrl = if ($env:T3LAB_RELEASE_URL) { $env:T3LAB_RELEASE_URL } else { 'https://harness.t3lab.space/release.json' }
  $dlBase = if ($env:T3LAB_DOWNLOAD_BASE) { $env:T3LAB_DOWNLOAD_BASE } else { 'https://github.com/thanhtranarch/t3lab_harness/releases/download' }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('t3lab-install-' + [Guid]::NewGuid().ToString('N'))

  try {
    if (-not $Version -and $env:T3LAB_VERSION) { $Version = $env:T3LAB_VERSION }
    if (-not $Portable -and $env:T3LAB_PORTABLE -and $env:T3LAB_PORTABLE -notin @('0', 'false')) { $Portable = $true }
    if (-not $InstallDir -and $env:T3LAB_DIR) { $InstallDir = $env:T3LAB_DIR }
    if (-not $NoStart -and $env:T3LAB_NO_START -and $env:T3LAB_NO_START -notin @('0', 'false')) { $NoStart = $true }
    if ($Version) { $Version = $Version.TrimStart('v') }
    if ($Version -and $Version -notmatch '^[0-9A-Za-z.+-]+$') { throw "Bad version: $Version" }

    if ($Portable) { $suffix = 'portable-win-x64.zip' } else { $suffix = 'setup-win-x64.exe' }
    $ver = $Version
    if (-not $ver) {
      Write-Host '==> Looking up the release'
      try { $index = Invoke-RestMethod -Uri $indexUrl -Headers @{ 'User-Agent' = 'T3Lab-install' } -UseBasicParsing }
      catch { throw "Could not reach $indexUrl. Check your network and try again. $($_.Exception.Message)" }
      # The newest stable release; while there is none with this file, the newest beta.
      foreach ($r in @($index.stable, $index.beta)) {
        if ($r -and @($r.files | Where-Object { $_.name -eq "T3Lab-Harness-$($r.version)-$suffix" }).Count -gt 0) { $ver = [string]$r.version; break }
      }
      if (-not $ver) { throw "No release has a *-$suffix file yet." }
      if ($ver -notmatch '^[0-9A-Za-z.+-]+$') { throw "Bad version in the release list: $ver" }
    }
    Write-Host "==> Version $ver"

    if ($Portable) { $assetName = "T3Lab-Harness-$ver-portable-win-x64.zip" } else { $assetName = "T3Lab-Harness-$ver-setup-win-x64.exe" }

    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    $file = Join-Path $tmp $assetName
    $sumsFile = Join-Path $tmp 'SHA256SUMS.txt'
    Write-Host "==> Downloading $assetName"
    # SHA256SUMS.txt first: without it nothing else is fetched.
    foreach ($get in @(@('SHA256SUMS.txt', $sumsFile), @($assetName, $file))) {
      $url = "$dlBase/v$ver/$($get[0])"
      try { Invoke-WebRequest -Uri $url -OutFile $get[1] -Headers @{ 'User-Agent' = 'T3Lab-install' } -UseBasicParsing }
      catch {
        $code = 0
        if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
        if ($code -ne 404) { throw "Could not reach $url. Check your network and try again. $($_.Exception.Message)" }
        if ($get[0] -eq 'SHA256SUMS.txt') { throw "There is no release v$ver with a SHA256SUMS.txt; refusing to run an unchecked file." }
        throw "Release v$ver has no $assetName."
      }
    }
    $sumsText = [IO.File]::ReadAllText($sumsFile)

    Write-Host '==> Checking SHA-256'
    $want = $null
    foreach ($line in ($sumsText -split "`r?`n")) {
      if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $assetName) { $want = $Matches[1].ToLower(); break }
    }
    if (-not $want) { throw "SHA256SUMS.txt has no line for $assetName." }
    $got = (Get-FileHash -Algorithm SHA256 -Path $file).Hash.ToLower()
    if ($got -ne $want) { throw "SHA-256 mismatch for $assetName (expected $want, got $got). Nothing was installed." }

    Write-Host '    Note: this build is not signed with a publisher certificate yet, so Windows SmartScreen may say "Windows protected your PC". The SHA-256 above matches the release. If SmartScreen appears, choose More info, then Run anyway.'

    $exe = $null
    if ($Portable) {
      if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'T3Lab\Harness-portable' }
      Write-Host "==> Unzipping to $InstallDir (a data folder already there is kept)"
      New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
      $x = Join-Path $tmp 'x'
      Expand-Archive -Path $file -DestinationPath $x -Force
      $dirs = @(Get-ChildItem -Path $x -Directory)
      $files = @(Get-ChildItem -Path $x -File)
      if ($dirs.Count -eq 1 -and $files.Count -eq 0) { $src = $dirs[0].FullName } else { $src = $x }
      Copy-Item -Path (Join-Path $src '*') -Destination $InstallDir -Recurse -Force
      $found = @(Get-ChildItem -Path $InstallDir -Filter '*.exe' -File | Where-Object { $_.Name -notmatch 'unins|uninstall' })
      if ($found.Count -gt 0) { $exe = $found[0].FullName }
      Write-Host "==> Installed (portable) in $InstallDir"
    } else {
      Write-Host '==> Running the installer for this user (silent, no admin rights)'
      $p = Start-Process -FilePath $file -ArgumentList '/S' -Wait -PassThru
      if ($p.ExitCode -ne 0) { throw "The installer exited with code $($p.ExitCode)." }
      $cands = @(
        (Join-Path $env:LOCALAPPDATA 'T3Lab Harness\t3lab-harness.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\T3Lab Harness\t3lab-harness.exe')
      )
      foreach ($c in $cands) { if (Test-Path $c) { $exe = $c; break } }
      Write-Host '==> Installed. Find "T3Lab Harness" in the Start menu.'
    }

    if (-not $NoStart) {
      if ($exe) { Write-Host '==> Starting T3Lab Harness'; Start-Process -FilePath $exe }
      else { Write-Host '    Could not find the app to start; open it from the Start menu.' }
    }
    Write-Host '==> Done'
    return $true
  }
  catch {
    [Console]::Error.WriteLine("error: $($_.Exception.Message)")
    return $false
  }
  finally {
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
  }
}

$t3Version = $null; $t3Portable = $false; $t3Dir = $null; $t3NoStart = $false
for ($i = 0; $i -lt $args.Count; $i++) {
  switch -Regex ([string]$args[$i]) {
    '^-Version$' { $i++; $t3Version = [string]$args[$i] }
    '^-InstallDir$' { $i++; $t3Dir = [string]$args[$i] }
    '^-Portable$' { $t3Portable = $true }
    '^-NoStart$' { $t3NoStart = $true }
    default { throw "Unknown argument: $($args[$i])" }
  }
}

$t3Ok = Install-T3LabHarness -Version $t3Version -Portable $t3Portable -InstallDir $t3Dir -NoStart $t3NoStart
if (-not $t3Ok) {
  # Under iex, exit would close the user's shell: throw there, exit when run as a file.
  if ($MyInvocation.MyCommand.Path) { exit 1 } else { throw 'T3Lab Harness install failed.' }
}
