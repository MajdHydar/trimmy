# Downloads the pinned LGPL FFmpeg build (the "shared" variant: small ffmpeg.exe and ffprobe.exe
# plus the FFmpeg DLLs they load), verifies it, and lays it out for tests and bundling:
#   .ffmpeg/bin/ffmpeg.exe, ffprobe.exe, *.dll                (plain names, used by tests)
#   src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe     (Tauri sidecars)
#   src-tauri/ffmpeg-dlls/*.dll                              (bundled beside trimmy.exe and the sidecars)
#   src-tauri/LICENSES/FFMPEG-LICENSE.txt, -BUILDCONF.txt, -SOURCE.txt
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
$pin = Get-Content -Raw (Join-Path $PSScriptRoot 'ffmpeg-pin.json') | ConvertFrom-Json
if ($pin.asset -like '*-latest-*') { throw "ffmpeg-pin.json must not pin a -latest- asset: $($pin.asset)" }

$cache = Join-Path $root '.ffmpeg'
$zip = Join-Path $cache $pin.asset
$url = "https://github.com/$($pin.repo)/releases/download/$($pin.tag)/$($pin.asset)"
New-Item -ItemType Directory -Force $cache | Out-Null

function Get-Sha256([string]$path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant() }

if (-not (Test-Path -LiteralPath $zip) -or (Get-Sha256 $zip) -ne $pin.sha256.ToLowerInvariant()) {
  Write-Host "Downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $zip
}
$hash = Get-Sha256 $zip
if ($hash -ne $pin.sha256.ToLowerInvariant()) {
  Remove-Item -LiteralPath $zip -Force
  throw "sha256 mismatch for $($pin.asset): expected $($pin.sha256), got $hash"
}

$extract = Join-Path $cache 'extract'
if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $extract
$exe = Get-ChildItem -LiteralPath $extract -Recurse -Filter 'ffmpeg.exe' |
  Where-Object { $_.Directory.Name -eq 'bin' } | Select-Object -First 1
if (-not $exe) { throw "bin/ffmpeg.exe not found in $($pin.asset)" }
$srcBin = $exe.Directory.FullName
$license = Join-Path $exe.Directory.Parent.FullName 'LICENSE.txt'
if (-not (Test-Path -LiteralPath $license)) { throw "LICENSE.txt not found in $($pin.asset)" }
$ffmpeg = Join-Path $srcBin 'ffmpeg.exe'

function Invoke-Ffmpeg([string[]]$arguments) {
  $out = & $ffmpeg @arguments
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg $($arguments -join ' ') exited $LASTEXITCODE" }
  return ($out -join "`n")
}

$encoders = Invoke-Ffmpeg @('-hide_banner', '-encoders')
$missing = @('h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf', 'libvpx-vp9', 'libopus') |
  Where-Object { $encoders -notmatch "\s$([regex]::Escape($_))\s" }
if ($missing) { throw "FFmpeg build lacks encoders: $($missing -join ', ')" }
$filters = Invoke-Ffmpeg @('-hide_banner', '-filters')
$missing = @('zscale', 'tonemap') | Where-Object { $filters -notmatch "\s$([regex]::Escape($_))\s" }
if ($missing) { throw "FFmpeg build lacks filters: $($missing -join ', ')" }

$bin = Join-Path $cache 'bin'
if (Test-Path -LiteralPath $bin) { Remove-Item -LiteralPath $bin -Recurse -Force }
New-Item -ItemType Directory -Force $bin | Out-Null
Copy-Item -Path (Join-Path $srcBin '*') -Destination $bin

$sidecars = Join-Path $root 'src-tauri\binaries'
New-Item -ItemType Directory -Force $sidecars | Out-Null
foreach ($name in 'ffmpeg', 'ffprobe') {
  Copy-Item -LiteralPath (Join-Path $srcBin "$name.exe") -Destination (Join-Path $sidecars "$name-x86_64-pc-windows-msvc.exe") -Force
}

# The shared build's ffmpeg.exe and ffprobe.exe load these DLLs from their own folder.
# tauri.conf.json bundles them into the app folder, beside trimmy.exe and the sidecars.
# Only the DLLs: ffplay.exe is never shipped.
$dlls = @(Get-ChildItem -LiteralPath $srcBin -Filter '*.dll' -File)
foreach ($lib in 'avcodec', 'avdevice', 'avfilter', 'avformat', 'avutil', 'swresample', 'swscale') {
  if (-not ($dlls | Where-Object { $_.Name -like "$lib-*.dll" })) { throw "$lib-*.dll not found in $($pin.asset)" }
}
$dllDir = Join-Path $root 'src-tauri\ffmpeg-dlls'
if (Test-Path -LiteralPath $dllDir) { Remove-Item -LiteralPath $dllDir -Recurse -Force }
New-Item -ItemType Directory -Force $dllDir | Out-Null
$dlls | Copy-Item -Destination $dllDir

$licenses = Join-Path $root 'src-tauri\LICENSES'
New-Item -ItemType Directory -Force $licenses | Out-Null
Copy-Item -LiteralPath $license -Destination (Join-Path $licenses 'FFMPEG-LICENSE.txt') -Force
Invoke-Ffmpeg @('-hide_banner', '-buildconf') | Set-Content -Encoding utf8 -LiteralPath (Join-Path $licenses 'FFMPEG-BUILDCONF.txt')
@(
  'The bundled ffmpeg.exe, ffprobe.exe and FFmpeg DLLs (avcodec, avformat, avutil and the others'
  'beside them) are LGPL FFmpeg, licensed under the LGPL-3.0 (see FFMPEG-LICENSE.txt).'
  ''
  "FFmpeg commit:      $($pin.commit)"
  "FFmpeg source:      https://github.com/FFmpeg/FFmpeg/tree/$($pin.commit)"
  'FFmpeg repository:  https://github.com/FFmpeg/FFmpeg'
  ''
  "Build:              $($pin.asset)"
  "FFmpeg-Builds tag:  $($pin.tag)"
  "Build scripts:      https://github.com/$($pin.repo)/tree/$($pin.tag)"
  "Build repository:   https://github.com/$($pin.repo)"
) | Set-Content -Encoding utf8 -LiteralPath (Join-Path $licenses 'FFMPEG-SOURCE.txt')

Remove-Item -LiteralPath $extract -Recurse -Force
Write-Host "FFmpeg $($pin.tag) ready in $bin ($($dlls.Count) DLLs copied to $dllDir)"
