[CmdletBinding()]
param(
  [string]$Target = 'x86_64-pc-windows-msvc',
  [switch]$PackageOnly
)

$ErrorActionPreference = 'Stop'
# Validate all version declarations before spending time on a native build.
$version = & (Join-Path $PSScriptRoot '.github/scripts/version-artifacts.ps1') -ValidateOnly
if (-not $PackageOnly) {
  & (Join-Path $PSScriptRoot 'scripts/build-windows.ps1') -Target $Target
  if ($LASTEXITCODE -ne 0) { throw "Windows build failed with exit code $LASTEXITCODE" }
}
switch ($Target) {
  { $_ -in @('amd64', 'x86_64', 'x86_64-pc-windows-msvc') } { $arch = 'amd64' }
  default { throw "Unsupported Windows target architecture: $Target" }
}
& (Join-Path $PSScriptRoot '.github/scripts/version-artifacts.ps1') -Platform Windows -Arch $arch
