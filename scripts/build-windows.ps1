[CmdletBinding()]
param(
  [string]$Target = 'x86_64-pc-windows-msvc',
  [switch]$PackageOnly
)

$ErrorActionPreference = 'Stop'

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
  if ($PackageOnly) {
    & $versionScript -Platform Windows -Arch $goArch
    return
  }
  $tauriRoot = Join-Path $projectRoot 'src-tauri'
  $windowsConfig = Get-Content -LiteralPath (Join-Path $tauriRoot 'tauri.windows.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $nsis = $windowsConfig.bundle.windows.nsis
  foreach ($asset in @($nsis.template, $nsis.installerIcon, $nsis.uninstallerIcon)) {
    if (-not $asset -or -not (Test-Path -LiteralPath (Join-Path $tauriRoot $asset) -PathType Leaf)) {
      throw "Missing Windows installer resource: $asset"
    }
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

    # 4. Build Tauri Windows binary and NSIS installer
    & npm --prefix (Join-Path $projectRoot 'frontend') exec -- tauri build --target $rustTarget --config src-tauri/tauri.windows.conf.json
    if ($LASTEXITCODE -ne 0) {
      throw 'Tauri Windows build failed.'
    }

    $targetReleaseDir = Join-Path $projectRoot "src-tauri\target\$rustTarget\release"
    $appExe = Join-Path $targetReleaseDir 'session-atlas.exe'
    if (-not (Test-Path $appExe)) {
      throw "Missing built desktop executable: $appExe"
    }

    $nsisDir = Join-Path $targetReleaseDir 'bundle\nsis'
    # Pick the newest NSIS artifact; stale bundles from earlier versions may remain.
    $nsisExe = Get-ChildItem -Path $nsisDir -Filter '*.exe' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $nsisExe) {
      throw "Missing NSIS installer under $nsisDir"
    }

    # 5. Assemble clean portable package (never including local config or archive data)
    $releaseDir = Join-Path $projectRoot 'release'
    New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null

    $portableStageRoot = Join-Path $scratchDir 'portable'
    $portableAppDir = Join-Path $portableStageRoot "SessionAtlas-v${appVersion}-Windows-$goArch"
    $licenseStageDir = Join-Path $portableAppDir 'licenses\syncthing'
    New-Item -ItemType Directory -Force -Path $licenseStageDir | Out-Null

    Copy-Item -Path $appExe -Destination (Join-Path $portableAppDir 'session-atlas.exe') -Force
    Copy-Item -Path $backendDest -Destination (Join-Path $portableAppDir 'session-atlas-backend.exe') -Force
    Copy-Item -Path $syncthingDest -Destination (Join-Path $portableAppDir 'syncthing.exe') -Force
    Copy-Item -Path (Join-Path $projectRoot 'README.md') -Destination (Join-Path $portableAppDir 'README.md') -Force
    Copy-Item -Path (Join-Path $projectRoot 'third-party\syncthing\*') -Destination $licenseStageDir -Force
    Copy-Item -LiteralPath (Join-Path $projectRoot 'third-party\icons') -Destination (Join-Path $portableAppDir 'licenses') -Recurse -Force

    foreach ($forbidden in @('config.json', '.sync', 'latest', 'recovered')) {
      if (Test-Path (Join-Path $portableAppDir $forbidden)) {
        throw "Portable package must not contain runtime file/directory: $forbidden"
      }
    }

    $portableZipName = "SessionAtlas-v${appVersion}-Windows-$goArch-portable.zip"
    $portableZipPath = Join-Path $releaseDir $portableZipName
    if (Test-Path $portableZipPath) {
      Remove-Item -Path $portableZipPath -Force
    }
    Compress-Archive -Path $portableAppDir -DestinationPath $portableZipPath -CompressionLevel Optimal -Force

    $setupExeName = "SessionAtlas-v${appVersion}-Windows-$goArch-setup.exe"
    $setupExePath = Join-Path $releaseDir $setupExeName
    Copy-Item -Path $nsisExe.FullName -Destination $setupExePath -Force

    & $versionScript -Platform Windows -Arch $goArch

    Write-Host "Built portable zip : release\$portableZipName"
    Write-Host "Built NSIS setup   : release\$setupExeName"
  } finally {
    if (Test-Path $scratchDir) {
      Remove-Item -Path $scratchDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
} finally {
  Pop-Location
}
