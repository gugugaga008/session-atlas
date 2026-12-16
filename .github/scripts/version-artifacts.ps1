[CmdletBinding()]
param(
  [ValidateSet('Windows', 'macOS', 'Linux')][string]$Platform,
  [ValidateSet('amd64', 'arm64')][string]$Arch = 'amd64',
  [switch]$ValidateOnly,
  [string]$ProjectRoot,
  [string]$ReleaseDirectory
)

$ErrorActionPreference = 'Stop'
if (-not $ProjectRoot) { $ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
function Read-ProjectText([string]$RelativePath) {
  [System.IO.File]::ReadAllText((Join-Path $ProjectRoot $RelativePath))
}
function Match-Version([string]$Text, [string]$Pattern, [string]$Name) {
  $match = [regex]::Match($Text, $Pattern)
  if (-not $match.Success) { throw "Cannot resolve application version in $Name" }
  $match.Groups[1].Value
}

$package = (Read-ProjectText 'frontend/package.json') | ConvertFrom-Json
$version = [string]$package.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$') {
  throw "Invalid application version: $version"
}
$lockText = Read-ProjectText 'frontend/package-lock.json'
$tauri = (Read-ProjectText 'src-tauri/tauri.conf.json') | ConvertFrom-Json
$versions = [ordered]@{
  'frontend/src/version.ts' = Match-Version (Read-ProjectText 'frontend/src/version.ts') 'APP_VERSION\s*=\s*["'']([^"'']+)' 'version.ts'
  'frontend/package-lock.json' = Match-Version $lockText '(?s)^\s*\{.*?"version"\s*:\s*"([^"]+)"' 'package-lock.json'
  'frontend/package-lock.json root package' = Match-Version $lockText '(?s)"packages"\s*:\s*\{\s*""\s*:\s*\{.*?"version"\s*:\s*"([^"]+)"' 'package-lock.json root package'
  'src-tauri/Cargo.toml' = Match-Version (Read-ProjectText 'src-tauri/Cargo.toml') '(?ms)^\[package\]\s*(?:(?!^\[).)*?^version\s*=\s*"([^"]+)"' 'Cargo.toml'
  'src-tauri/Cargo.lock' = Match-Version (Read-ProjectText 'src-tauri/Cargo.lock') '(?m)^name = "session-atlas"\r?\nversion = "([^"]+)"' 'Cargo.lock'
  'src-tauri/tauri.conf.json' = [string]$tauri.version
  'backend/internal/protocol/protocol.go' = Match-Version (Read-ProjectText 'backend/internal/protocol/protocol.go') 'AppVersion\s*=\s*"([^"]+)"' 'protocol.go'
}
foreach ($entry in $versions.GetEnumerator()) {
  if ($entry.Value -cne $version) { throw "Version mismatch: $($entry.Key)=$($entry.Value), frontend/package.json=$version" }
}
if ($env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_REF_NAME -cne "v$version") {
  throw "Release tag $env:GITHUB_REF_NAME does not match application version v$version"
}
if ($env:REQUESTED_RELEASE_TAG -and $env:REQUESTED_RELEASE_TAG -cne "v$version") {
  throw "Requested release tag $env:REQUESTED_RELEASE_TAG does not match application version v$version"
}
if ($ValidateOnly) { return $version }
if (-not $Platform) { throw '-Platform is required when packaging artifacts' }
if (-not $ReleaseDirectory) { $ReleaseDirectory = Join-Path $ProjectRoot 'release' }

if ($Platform -eq 'Windows') { $Platform = 'windows' }
$versionedStem = "SessionAtlas-v$version-$Platform-$Arch"
$suffixes = switch ($Platform) {
  'Windows' { '-portable.zip'; '-setup.exe' }
  'macOS' { '.app.zip'; '.dmg' }
  'Linux' { '.deb'; '.AppImage'; '-portable.tar.gz' }
}
$packaged = @()
foreach ($suffix in $suffixes) {
  $newName = "$versionedStem$suffix"
  $newPath = Join-Path $ReleaseDirectory $newName
  if (-not (Test-Path -LiteralPath $newPath -PathType Leaf)) {
    throw "Missing release artifact: $newPath"
  }
  $packaged += $newName
}
$lines = $packaged | ForEach-Object {
  $hash = (Get-FileHash -LiteralPath (Join-Path $ReleaseDirectory $_) -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $_"
}
$manifest = Join-Path $ReleaseDirectory "$versionedStem.sha256"
[System.IO.File]::WriteAllText($manifest, ($lines -join "`n") + "`n", [System.Text.UTF8Encoding]::new($false))
Write-Host "Versioned release artifacts: $versionedStem ($version)"
