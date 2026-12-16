[CmdletBinding()]
param(
  [string]$Target = 'x86_64-pc-windows-msvc',
  [switch]$PackageOnly
)

$ErrorActionPreference = 'Stop'

function Test-WindowsPackage([string]$Folder, [string]$Stem, [string[]]$Allowed) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zipPath = Join-Path $Folder "$Stem-portable.zip"
  $setupPath = Join-Path $Folder "$Stem-setup.exe"
  $packages = Get-ChildItem -LiteralPath $Folder -File
  $setup = $packages | Where-Object Name -CEQ "$Stem-setup.exe"
  $zip = $packages | Where-Object Name -CEQ "$Stem-portable.zip"
  if (-not $setup -or -not $zip -or
      $setup.Length -le ($zip.Length + 48) -or $setup.Length -gt 256MB -or
      $setup.VersionInfo.ProductVersion -cne $appVersion) {
    throw 'Unexpected installer name, version or size.'
  }
  $bytes = [IO.File]::ReadAllBytes($setup.FullName)
  $footer = $bytes.Length - 48
  $length = [BitConverter]::ToUInt64($bytes, $footer + 8)
  if ([Text.Encoding]::ASCII.GetString($bytes, $footer, 8) -cne 'SATLAS01' -or
      $length -ne $zip.Length -or $bytes[0] -ne 77 -or $bytes[1] -ne 90) {
    throw 'Invalid setup signature or payload length.'
  }
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = [BitConverter]::ToString($sha.ComputeHash($bytes, ($footer - [int]$length), [int]$length)).Replace('-', '')
    $stored = [BitConverter]::ToString($bytes, $footer + 16, 32).Replace('-', '')
    if ($hash -ne $stored -or $hash -ne (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash) {
      throw 'Payload checksum mismatch or portable ZIP differs from setup.'
    }
  } finally { $sha.Dispose() }
  $archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    if ($archive.Entries.Count -ne $Allowed.Count) { throw 'Unexpected package file count.' }
    $total = 0L
    for ($index = 0; $index -lt $Allowed.Count; $index++) {
      $entry = $archive.Entries[$index]
      $total += $entry.Length
      if ($entry.FullName -cne "$Stem/$($Allowed[$index])" -or $entry.Length -le 0 -or $total -gt 256MB -or
          (($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000) {
        throw "Unexpected or unsafe archive entry: $($entry.FullName)"
      }
      $stream = $entry.Open()
      try {
        if ($entry.Name.EndsWith('.exe') -and ($stream.ReadByte() -ne 77 -or $stream.ReadByte() -ne 90)) {
          throw "Not a Windows program: $($entry.FullName)"
        }
        $stream.CopyTo([IO.Stream]::Null)
      } finally { $stream.Dispose() }
    }
  } finally { $archive.Dispose() }
}

$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot
try {
  switch ($Target) {
    { $_ -in @('amd64', 'x86_64', 'x86_64-pc-windows-msvc') } {
      $rustTarget = 'x86_64-pc-windows-msvc'
      $goArch = 'amd64'
      $syncthingArch = 'amd64'
      $syncthingChecksum = '3ce7da770f546a8d02b65b2e7ee31f2a3b8b7c3f990ede045590cca4172ecfe1'
    }
    default {
      throw "Unsupported Windows target architecture: $Target"
    }
  }

  $versionScript = Join-Path $projectRoot '.github/scripts/version-artifacts.ps1'
  $appVersion = & $versionScript -ValidateOnly
  $stem = "SessionAtlas-v$appVersion-windows-$goArch"
  $releaseDir = Join-Path $projectRoot 'release'
  $installer = Join-Path $projectRoot 'src-tauri\installer'
  $allowed = Get-Content -LiteralPath (Join-Path $installer 'files.txt') -Encoding UTF8
  if ($PackageOnly) {
    Test-WindowsPackage $releaseDir $stem $allowed
    & $versionScript -Platform windows -Arch $goArch
    return
  }
  $syncthingVersion = 'v2.1.7'
  $requiredGoMin = [version]'1.26.0'

  $goCmd = Get-Command go -ErrorAction SilentlyContinue
  if (-not $goCmd) {
    throw 'Go 1.26+ is required on PATH.'
  }
  $goVersionText = (& $goCmd.Source version)
  if ($goVersionText -match 'go(\d+\.\d+(?:\.\d+)?)') {
    $detectedGo = [version]$Matches[1]
    if ($detectedGo -lt $requiredGoMin) {
      throw "Go $requiredGoMin+ is required, found $detectedGo."
    }
  }
  foreach ($tool in @('cargo', 'npm')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
      throw "Required tool '$tool' was not found on PATH."
    }
  }

  $binariesDir = Join-Path $projectRoot 'src-tauri\binaries'
  New-Item -ItemType Directory -Force -Path $binariesDir | Out-Null

  $scratchDir = Join-Path ([System.IO.Path]::GetTempPath()) ("session-atlas-build-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $scratchDir | Out-Null
  try {
    # 1. Download and SHA-256 verify Syncthing binary into src-tauri/binaries/
    $assetName = "syncthing-windows-$syncthingArch-$syncthingVersion.zip"
    $assetUrl = "https://github.com/syncthing/syncthing/releases/download/$syncthingVersion/$assetName"
    $zipPath = Join-Path $scratchDir 'engine.zip'
    Write-Host "Downloading $assetName ..."
    Invoke-WebRequest -Uri $assetUrl -OutFile $zipPath -UseBasicParsing
    $actualHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $syncthingChecksum) {
      throw "Syncthing SHA-256 mismatch: expected $syncthingChecksum, got $actualHash"
    }

    $extractDir = Join-Path $scratchDir 'engine'
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $syncthingSource = Join-Path $extractDir "syncthing-windows-$syncthingArch-$syncthingVersion\syncthing.exe"
    if (-not (Test-Path $syncthingSource)) {
      throw "Missing syncthing.exe in archive: $syncthingSource"
    }
    $syncthingDest = Join-Path $binariesDir "syncthing-$rustTarget.exe"
    Copy-Item -Path $syncthingSource -Destination $syncthingDest -Force

    # 2. Build Go backend using standard system toolchain & environment
    $backendDest = Join-Path $binariesDir "session-atlas-backend-$rustTarget.exe"
    $prevCgo = $env:CGO_ENABLED
    $prevGoos = $env:GOOS
    $prevGoarch = $env:GOARCH
    Push-Location (Join-Path $projectRoot 'backend')
    try {
      $env:CGO_ENABLED = '0'
      $env:GOOS = 'windows'
      $env:GOARCH = $goArch
      & $goCmd.Source build -trimpath '-ldflags=-s -w' -o $backendDest .
      if ($LASTEXITCODE -ne 0) {
        throw 'Go backend build failed.'
      }
    } finally {
      Pop-Location
      $env:CGO_ENABLED = $prevCgo
      $env:GOOS = $prevGoos
      $env:GOARCH = $prevGoarch
    }

    # 3. Install frontend dependencies and build web assets
    Push-Location (Join-Path $projectRoot 'frontend')
    try {
      & npm ci
      if ($LASTEXITCODE -ne 0) {
        throw 'npm ci failed.'
      }
      & npm run build
      if ($LASTEXITCODE -ne 0) {
        throw 'Frontend build failed.'
      }
    } finally {
      Pop-Location
    }

    & npm --prefix (Join-Path $projectRoot 'frontend') exec -- tauri build --no-bundle --target $rustTarget --config src-tauri/tauri.windows.conf.json
    if ($LASTEXITCODE -ne 0) {
      throw 'Tauri Windows build failed.'
    }

    $targetReleaseDir = Join-Path $projectRoot "src-tauri\target\$rustTarget\release"
    $appExe = Join-Path $targetReleaseDir 'session-atlas.exe'
    if (-not (Test-Path $appExe)) {
      throw "Missing built desktop executable: $appExe"
    }

    & cargo build --manifest-path (Join-Path $installer 'Cargo.toml') --locked --release --bins --target $rustTarget
    if ($LASTEXITCODE -ne 0) { throw 'Installer build failed.' }
    $tools = Join-Path $installer "target\$rustTarget\release"
    $stage = Join-Path $scratchDir 'app'
    $sources = @{
      'SessionAtlas.exe' = $appExe
      'session-atlas-backend.exe' = $backendDest
      'syncthing.exe' = $syncthingDest
      'README.md' = Join-Path $projectRoot 'README.md'
    }
    foreach ($name in $allowed) {
      $source = $sources[$name]
      if ($name -cmatch '^licenses/(icons|syncthing)/[A-Za-z]+\.txt$') {
        $source = Join-Path $projectRoot ($name -replace '^licenses/', 'third-party/')
      }
      if (-not $source -or (Get-Item -LiteralPath $source).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw "Unsafe or unexpected package input: $name"
      }
      $dest = Join-Path $stage $name
      New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
      Copy-Item -LiteralPath $source -Destination $dest
    }
    & (Join-Path $tools 'atlas-pack.exe') $stage (Join-Path $tools 'atlas-setup.exe') $scratchDir
    if ($LASTEXITCODE -ne 0) { throw 'Payload assembly failed.' }
    Test-WindowsPackage $scratchDir $stem $allowed
    $smoke = Start-Process -FilePath (Join-Path $scratchDir "$stem-setup.exe") -ArgumentList '--verify' -WindowStyle Hidden -PassThru -Wait
    if ($smoke.ExitCode -ne 0) { throw 'Setup executable self-check failed.' }
    & $versionScript -Platform windows -Arch $goArch -ReleaseDirectory $scratchDir
    New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
    foreach ($suffix in @('-portable.zip','-setup.exe','.sha256')) {
      $name = "$stem$suffix"
      $dest = Join-Path $releaseDir $name
      $old = Get-ChildItem -LiteralPath $releaseDir -File | Where-Object { $_.Name -eq $name -and $_.Name -cne $name }
      if ($old) {
        $intermediate = [Guid]::NewGuid().ToString('N') + '.tmp'
        Rename-Item -LiteralPath $old.FullName -NewName $intermediate
        Rename-Item -LiteralPath (Join-Path $releaseDir $intermediate) -NewName $name
      }
      Copy-Item -LiteralPath (Join-Path $scratchDir $name) -Destination $dest -Force
      Write-Host "Built release\$name"
    }
  } finally {
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $resolved = (Resolve-Path -LiteralPath $scratchDir).Path
    if ((Split-Path -Parent $resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -match '^session-atlas-build-[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
} finally {
  Pop-Location
}
