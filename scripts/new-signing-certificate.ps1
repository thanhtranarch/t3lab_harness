<#
.SYNOPSIS
  Makes a free, self-signed Authenticode code-signing certificate for T3Lab Harness builds.

.DESCRIPTION
  Creates an RSA 3072 / SHA-256 code-signing certificate in Cert:\CurrentUser\My (the private key
  stays in your Windows user store, not in a file), exports its public part as a .cer, and prints the
  thumbprint to pass to scripts/build-windows.ps1 -CertificateThumbprint.

  What a self-signed certificate does and does not do (docs/release.md "Free signing"):
  - Every signed file says who published it and Windows can tell when a file was changed.
  - It is trusted only on PCs that have the .cer in Trusted Root Certification Authorities and
    Trusted Publishers: this PC with -Trust, or the PCs of your company through Group Policy or Intune.
  - On any other PC it counts as unsigned: SmartScreen still warns. Only a certificate from a public
    CA (OV, EV) or Azure Trusted Signing changes that; none of them is free for a private repository.

  Keep this file ASCII only (Windows PowerShell 5.1 reads a file without a BOM in the system code page).

.PARAMETER Subject
  The publisher name shown by Windows. Default "T3Lab".

.PARAMETER Years
  How long the certificate is valid. Default 3.

.PARAMETER OutDir
  Where the .cer (and the .pfx with -ExportPfx) go. Default %USERPROFILE%\T3Lab-signing, outside the repo.

.PARAMETER ExportPfx
  Also export the certificate with its private key as a password-protected .pfx (asks for the
  password), for a backup or for CI (WINDOWS_CERTIFICATE secret). Never commit it.

.PARAMETER Trust
  Also trust the certificate on this PC, for the current user: adds the .cer to Trusted Root
  Certification Authorities (Windows asks you to confirm) and to Trusted Publishers.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\new-signing-certificate.ps1 -Trust
#>
[CmdletBinding()]
param(
  [string]$Subject = "T3Lab",
  [ValidateRange(1, 10)][int]$Years = 3,
  [string]$OutDir = (Join-Path $env:USERPROFILE "T3Lab-signing"),
  [switch]$ExportPfx,
  [switch]$Trust
)

$ErrorActionPreference = "Stop"
if ($env:OS -ne "Windows_NT") { throw "This script makes a Windows certificate and runs on Windows only." }

$cn = "CN=$Subject"
$existing = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -eq $cn -and $_.NotAfter -gt (Get-Date) -and $_.HasPrivateKey } | Sort-Object NotAfter -Descending | Select-Object -First 1
if ($existing) {
  Write-Host "A valid code-signing certificate for $cn is already in Cert:\CurrentUser\My; using it." -ForegroundColor Yellow
  $cert = $existing
} else {
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $cn -FriendlyName "$Subject code signing (self-signed)" `
    -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 `
    -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears($Years)
  Write-Host "Made $cn in Cert:\CurrentUser\My." -ForegroundColor Green
}

New-Item -ItemType Directory -Force $OutDir | Out-Null
$cer = Join-Path $OutDir "$Subject-codesign.cer"
Export-Certificate -Cert $cert -FilePath $cer -Type CERT | Out-Null
Write-Host "Public certificate: $cer"

if ($ExportPfx) {
  $pfx = Join-Path $OutDir "$Subject-codesign.pfx"
  $pw = Read-Host -AsSecureString "Password for $pfx"
  Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $pw -CryptoAlgorithmOption AES256_SHA256 | Out-Null
  Write-Host "Private key and certificate: $pfx (keep it in the password manager; never commit it)" -ForegroundColor Yellow
}

if ($Trust) {
  # Root first: Windows shows its own security warning for a new root; the user confirms there.
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\CurrentUser\TrustedPublisher | Out-Null
  Write-Host "Trusted on this PC for $env:USERNAME (Trusted Root and Trusted Publishers)." -ForegroundColor Green
}

Write-Host ""
Write-Host "Thumbprint: $($cert.Thumbprint)" -ForegroundColor Cyan
Write-Host "Valid until: $($cert.NotAfter.ToString('yyyy-MM-dd'))"
Write-Host "Build signed: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Msi -CertificateThumbprint $($cert.Thumbprint)"
