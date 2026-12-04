# Downloads the source code of every LGPL and MPL component that ships with Trimmy, for the release:
#   <OutDir>/third-party-lgpl-mpl-sources.tar   one source archive per component, plus the manifest
#   <OutDir>/THIRD-PARTY-SOURCES.txt            the manifest: component, licence, repository, commit, file, SHA-256
#
# The components are listed in scripts/lgpl-sources.json. For each library the repository and commit
# are read from its FFmpeg-Builds build script at the tag in scripts/ffmpeg-pin.json, the same values
# the build fetched, so this script never needs editing when the pin moves. The FFmpeg-Builds tree at
# that tag is included as well: it holds the build scripts and the patches they apply.
#
# Runs in the release workflow (pwsh on windows-latest; needs gh with GH_TOKEN, git and the Windows
# tar.exe). -DryRun resolves every repository and commit through gh api and the hosts' own APIs and
# prints the list, without downloading or writing anything.
[CmdletBinding()]
param(
  [string]$OutDir = 'lgpl-sources',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version 3.0
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$pin = Get-Content -Raw (Join-Path $PSScriptRoot 'ffmpeg-pin.json') | ConvertFrom-Json
$list = Get-Content -Raw (Join-Path $PSScriptRoot 'lgpl-sources.json') | ConvertFrom-Json
$bundle = 'third-party-lgpl-mpl-sources'
$manifestName = 'THIRD-PARTY-SOURCES.txt'
$scriptBase = "https://github.com/$($pin.repo)/blob/$($pin.tag)/scripts.d"

# ---------------------------------------------------------------------------------------------
# Helpers

function Get-Field($object, [string]$name) {
  if ($null -eq $object) { return $null }
  $p = $object.PSObject.Properties[$name]
  if ($p) { return $p.Value }
  return $null
}

function Invoke-Tool([string]$exe, [string[]]$arguments) {
  $out = & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe $($arguments -join ' ') exited $LASTEXITCODE" }
  return @($out)
}

function Test-Tool([string]$exe, [string[]]$arguments) {
  & $exe @arguments | Out-Null
  return ($LASTEXITCODE -eq 0)
}

Add-Type -AssemblyName System.Net.Http
$http = [System.Net.Http.HttpClient]::new()
$http.Timeout = [TimeSpan]::FromMinutes(20)
$http.DefaultRequestHeaders.UserAgent.ParseAdd('trimmy-release-sources/1.0')

# GET a URL with three attempts. Returns the body as text, or saves it to $outFile.
function Invoke-Http([string]$uri, [string]$outFile) {
  for ($attempt = 1; ; $attempt++) {
    try {
      $response = $http.GetAsync($uri, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
      try {
        if (-not $response.IsSuccessStatusCode) { throw "HTTP $([int]$response.StatusCode) for $uri" }
        if (-not $outFile) { return $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() }
        $stream = [IO.File]::Create($outFile)
        try { $response.Content.CopyToAsync($stream).GetAwaiter().GetResult() } finally { $stream.Dispose() }
        return
      } finally { $response.Dispose() }
    } catch {
      if ($attempt -ge 3) { throw }
      Write-Host "Retrying $uri after: $($_.Exception.Message)"
      Start-Sleep -Seconds (5 * $attempt)
    }
  }
}

function Get-Sha256([string]$path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant() }

# "owner/name" for a github.com repository URL, otherwise $null.
function Get-GitHubRepo([string]$url) {
  if ($url -match '^https://github\.com/([^/]+)/([^/]+?)(?:\.git)?/?$') { return "$($Matches[1])/$($Matches[2])" }
  return $null
}

function Get-GitHubFile([string]$repo, [string]$path, [string]$ref) {
  (Invoke-Tool 'gh' @('api', "repos/$repo/contents/$($path)?ref=$ref", '-H', 'Accept: application/vnd.github.raw')) -join "`n"
}

# The full commit hash for a branch, tag or hash in a repository. On GitHub this also proves the commit exists.
function Resolve-Commit([string]$url, [string]$ref) {
  $gh = Get-GitHubRepo $url
  if ($gh) {
    $sha = ((Invoke-Tool 'gh' @('api', "repos/$gh/commits/$ref", '--jq', '.sha')) -join '').Trim()
  } elseif ($ref -match '^[0-9a-f]{40}$') {
    $sha = $ref
  } else {
    $lines = Invoke-Tool 'git' @('ls-remote', $url, "refs/tags/$ref", "refs/tags/$ref^{}", "refs/heads/$ref")
    $hit = @($lines | Where-Object { $_ -match "\srefs/tags/$([regex]::Escape($ref))\^\{\}$" })
    if (-not $hit) { $hit = @($lines) }
    if ($hit.Count -lt 1) { throw "$ref not found in $url" }
    $sha = ($hit[0] -split '\s+')[0]
  }
  if ($sha -notmatch '^[0-9a-f]{40}$') { throw "Could not resolve $ref in $url (got '$sha')" }
  if ($ref -match '^[0-9a-f]{40}$' -and $sha -ne $ref) { throw "$url returned $sha for commit $ref" }
  return $sha
}

# Dry run only: show that a commit on a non-GitHub host exists, without downloading it.
function Test-RemoteCommit([string[]]$urls, [string]$sha) {
  foreach ($url in $urls) {
    if ($url -match '^https://(gitlab\.[^/]+|code\.videolan\.org)/(.+?)(?:\.git)?$') {
      $api = "https://$($Matches[1])/api/v4/projects/$([uri]::EscapeDataString($Matches[2]))/repository/commits/$sha"
      $commit = Invoke-Http $api | ConvertFrom-Json
      if ($commit.id -ne $sha) { throw "$api returned $($commit.id)" }
      return "commit found through the GitLab API ($($commit.created_at))"
    }
    if (Test-Tool 'git' @('ls-remote', '--exit-code', $url, 'HEAD')) {
      return "$url reachable (git ls-remote); the commit is checked when it is fetched"
    }
    Write-Host "  $url is not reachable; trying the next URL"
  }
  throw "None of $($urls -join ', ') is reachable"
}

# Reads SCRIPT_* values and the extra download steps of one FFmpeg-Builds stage script.
function Read-BuildScript([string]$script) {
  $text = Get-GitHubFile $pin.repo "scripts.d/$script" $pin.tag
  $vars = @{}
  foreach ($m in [regex]::Matches($text, '(?m)^(SCRIPT_[A-Z0-9_]+)="([^"]*)"\s*$')) { $vars[$m.Groups[1].Value] = $m.Groups[2].Value }
  $known = @('SCRIPT_REPO', 'SCRIPT_MIRROR', 'SCRIPT_COMMIT', 'SCRIPT_TAGFILTER', 'SCRIPT_BRANCH', 'SCRIPT_REV',
    'SCRIPT_REPO2', 'SCRIPT_MIRROR2', 'SCRIPT_COMMIT2', 'SCRIPT_TAGFILTER2', 'SCRIPT_BRANCH2')
  $unknown = @($vars.Keys | Where-Object { $known -notcontains $_ })
  if ($unknown.Count) { throw "scripts.d/$script sets $($unknown -join ', '), which fetch-lgpl-sources.ps1 does not handle" }
  if (-not $vars['SCRIPT_REPO']) { throw "scripts.d/$script has no SCRIPT_REPO" }
  if (-not $vars['SCRIPT_COMMIT'] -and -not $vars['SCRIPT_REV']) { throw "scripts.d/$script has neither SCRIPT_COMMIT nor SCRIPT_REV" }

  $dl = ''
  $m = [regex]::Match($text, '(?ms)^ffbuild_dockerdl\(\)\s*\{(.*?)^\}')
  if ($m.Success) { $dl = $m.Groups[1].Value }
  if ($dl -match '(?i)\b(curl|wget)\b|(https?|git)://') {
    throw "scripts.d/$script downloads something in ffbuild_dockerdl that fetch-lgpl-sources.ps1 does not handle"
  }
  $steps = @()
  if ($vars['SCRIPT_REPO2']) { $steps += 'second-repo' }
  if ($vars['SCRIPT_REV'] -or $dl -match '\bsvn\b') { $steps += 'svn' }
  if ($dl -match 'git submodule update') { $steps += 'submodules' }
  if ($dl -match 'cargo vendor') { $steps += 'cargo-vendor' }
  foreach ($w in [regex]::Matches($dl, 'meson subprojects download ([A-Za-z0-9_. -]+)')) {
    foreach ($name in ($w.Groups[1].Value.Trim() -split '\s+')) { $steps += "meson-wrap:$name" }
  }
  return [pscustomobject]@{ Vars = $vars; Steps = @($steps | Sort-Object -Unique) }
}

# A meson [wrap-file] as a hashtable. Patch overlays are refused: their files would be missing.
function Read-Wrap([string]$text, [string]$name) {
  $section = ''
  $values = @{}
  foreach ($line in ($text -split "`r?`n")) {
    if ($line -match '^\s*\[([^\]]+)\]\s*$') { $section = $Matches[1]; continue }
    if ($section -eq 'wrap-file' -and $line -match '^\s*([A-Za-z_]+)\s*=\s*(.*?)\s*$') { $values[$Matches[1]] = $Matches[2] }
  }
  foreach ($key in 'directory', 'source_url', 'source_filename', 'source_hash') {
    if (-not $values[$key]) { throw "subprojects/$name.wrap has no $key in a [wrap-file] section" }
  }
  foreach ($key in 'patch_url', 'patch_filename', 'patch_directory', 'diff_files') {
    if ($values[$key]) { throw "subprojects/$name.wrap sets $key, which fetch-lgpl-sources.ps1 does not handle" }
  }
  return $values
}

# Lists every file of an svn tree at a revision through mod_dav_svn's directory pages.
function Get-SvnFiles([string]$base, [string]$rev) {
  $files = [Collections.Generic.List[string]]::new()
  $dirs = [Collections.Generic.Queue[string]]::new()
  $dirs.Enqueue('')
  $count = 0
  while ($dirs.Count) {
    $rel = $dirs.Dequeue()
    $count++
    $html = Invoke-Http ($base + $rel)
    if ($html -notmatch "Revision ${rev}:") { throw "Unexpected svn listing for $base$rel" }
    foreach ($m in [regex]::Matches($html, '<li><a href="([^"]+)">')) {
      $href = $m.Groups[1].Value
      if ($href -eq '../') { continue }
      if ($href.EndsWith('/')) { $dirs.Enqueue($rel + $href) } else { $files.Add($rel + $href) }
    }
  }
  return [pscustomobject]@{ Files = $files; Folders = $count }
}

# ---------------------------------------------------------------------------------------------
# Download steps (not used in a dry run)

# Windows' own tar.exe is bsdtar, which reads @archive arguments (GNU tar, which Git for Windows ships, does not).
$tar = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'System32\tar.exe' } else { 'bsdtar' }
$work = $null
$stage = $null
$partCount = 0

# Checks an archive is not empty and that every entry is inside one top folder that matches $topPattern.
function Test-Archive([string]$path, [string]$topPattern) {
  $file = Get-Item -LiteralPath $path
  if ($file.Length -eq 0) { throw "$($file.Name) is empty" }
  $entries = Invoke-Tool $tar @('-tf', $path)
  if ($entries.Count -lt 2) { throw "$($file.Name) holds only $($entries.Count) entries" }
  $top = ($entries[0] -split '/')[0]
  if ($top -notmatch "^(?:$topPattern)$") { throw "Unexpected top folder in $($file.Name): $top" }
  $outside = @($entries | Where-Object { -not $_.StartsWith("$top/") })
  if ($outside.Count) { throw "$($file.Name) has entries outside ${top}/, for example $($outside[0])" }
  Write-Host ("  {0}: {1:N0} bytes, {2} entries under {3}/" -f $file.Name, $file.Length, $entries.Count, $top)
}

function Save-GitHubArchive([string]$gh, [string]$sha, [string]$file) {
  $path = Join-Path $stage $file
  Invoke-Http "https://github.com/$gh/archive/$sha.tar.gz" $path
  Test-Archive $path "[^/]+-$sha"
}

# Fetches one commit into a new bare repository and writes it, and with -Submodules every submodule
# commit it records (recursively), as tar parts under $prefix. Returns the repository folder.
function Export-GitCommit([string[]]$urls, [string]$sha, [string]$prefix, [switch]$Submodules, $parts) {
  $repoDir = Join-Path $work ('git-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  Invoke-Tool 'git' @('init', '--quiet', '--bare', $repoDir) | Out-Null
  # Git for Windows sets core.autocrlf=true system-wide, and git archive then writes every text file
  # with CRLF endings. Turn that off for this repository so the archive holds the commit's own bytes.
  Invoke-Tool 'git' @('-C', $repoDir, 'config', 'core.autocrlf', 'false') | Out-Null
  Invoke-Tool 'git' @('-C', $repoDir, 'config', 'core.eol', 'lf') | Out-Null
  $from = $null
  foreach ($url in $urls) {
    if (Test-Tool 'git' @('-C', $repoDir, 'fetch', '--quiet', '--depth', '1', $url, $sha)) { $from = $url; break }
    Write-Host "  A shallow fetch of $sha from $url failed; fetching the whole repository"
    if ((Test-Tool 'git' @('-C', $repoDir, 'fetch', '--quiet', $url, '+refs/heads/*:refs/remotes/src/*', '+refs/tags/*:refs/tags/*')) -and
        (Test-Tool 'git' @('-C', $repoDir, 'cat-file', '-e', "$sha^{commit}"))) { $from = $url; break }
  }
  if (-not $from) { throw "Could not fetch commit $sha from $($urls -join ' or ')" }
  if ($parts.Count -eq 0) { $script:fetchedFrom = $from }   # the top-level repository, for the manifest
  $script:partCount++
  $part = Join-Path $work "part-$script:partCount.tar"
  Invoke-Tool 'git' @('-C', $repoDir, 'archive', '--format=tar', "--prefix=$prefix/", '-o', $part, $sha) | Out-Null
  $parts.Add($part)
  if (-not $Submodules) { return $repoDir }

  $links = @(Invoke-Tool 'git' @('-C', $repoDir, 'ls-tree', '-r', '--full-tree', $sha) | Where-Object { $_ -match '^160000 commit ' })
  if (-not $links.Count) { return $repoDir }
  $gitmodules = Join-Path $work "gitmodules-$script:partCount"
  $text = (Invoke-Tool 'git' @('-C', $repoDir, 'show', "${sha}:.gitmodules")) -join "`n"
  [IO.File]::WriteAllText($gitmodules, $text + "`n")
  $config = Invoke-Tool 'git' @('config', '--file', $gitmodules, '--get-regexp', '^submodule\..*\.(path|url)$')
  $paths = @{}
  $subUrls = @{}
  foreach ($line in $config) {
    if ($line -match '^submodule\.(.+)\.(path|url) (.+)$') {
      if ($Matches[2] -eq 'path') { $paths[$Matches[3]] = $Matches[1] } else { $subUrls[$Matches[1]] = $Matches[3] }
    }
  }
  foreach ($link in $links) {
    if ($link -notmatch '^160000 commit ([0-9a-f]{40})\t(.+)$') { throw "Unexpected ls-tree line: $link" }
    $subSha = $Matches[1]
    $subPath = $Matches[2]
    $name = $paths[$subPath]
    if (-not $name -or -not $subUrls[$name]) { throw "No .gitmodules entry for submodule $subPath of $from" }
    $subUrl = $subUrls[$name]
    # A relative URL is relative to the superproject's repository, as git resolves it.
    if ($subUrl -match '^\.\.?/') { $subUrl = ([uri]::new([uri]($from.TrimEnd('/') + '/'), $subUrl)).AbsoluteUri }
    Write-Host "  submodule $subPath at $subSha from $subUrl"
    Export-GitCommit @($subUrl) $subSha "$prefix/$subPath" -Submodules -parts $parts | Out-Null
  }
  return $repoDir
}

function Save-TarGz([string]$path, $parts) {
  $tarArgs = @('-czf', $path) + @($parts | ForEach-Object { "@$_" })
  Invoke-Tool $tar $tarArgs | Out-Null
}

# ---------------------------------------------------------------------------------------------
# Resolve (and unless -DryRun, download) every component

$records = [Collections.Generic.List[object]]::new()
function Add-Record($fields) { $records.Add([pscustomobject]$fields) }

if (-not $DryRun) {
  if (-not $env:SystemRoot -or -not (Test-Path -LiteralPath $tar)) { throw "$tar not found; this script runs on Windows" }
  $work = Join-Path ([IO.Path]::GetTempPath()) ('trimmy-lgpl-sources-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  $stage = Join-Path $work $bundle
  New-Item -ItemType Directory -Force $stage | Out-Null
}

try {
  # The FFmpeg-Builds tree: the build scripts, and the patches they apply (for example to aribb24).
  $buildsSha = Resolve-Commit "https://github.com/$($pin.repo)" $pin.tag
  $file = "FFmpeg-Builds-$($pin.tag).tar.gz"
  Write-Host "FFmpeg-Builds $($pin.tag) at $buildsSha"
  if (-not $DryRun) { Save-GitHubArchive $pin.repo $buildsSha $file }
  Add-Record ([ordered]@{
      Name = "FFmpeg-Builds build scripts and patches (tag $($pin.tag))"; Licence = 'MIT'
      Repo = "https://github.com/$($pin.repo)"; Commit = $buildsSha; File = $file
      From = "https://github.com/$($pin.repo)/archive/$buildsSha.tar.gz"; Check = 'commit found through gh api'
    })

  foreach ($entry in $list.libraries) {
    Write-Host "$($entry.name) (scripts.d/$($entry.script))"
    $build = Read-BuildScript $entry.script
    $vars = $build.Vars
    $declared = @(@(Get-Field $entry 'download') | Sort-Object -Unique)
    if (($build.Steps -join ',') -ne ($declared -join ',')) {
      throw "scripts.d/$($entry.script) downloads [$($build.Steps -join ', ')] but lgpl-sources.json lists [$($declared -join ', ')]"
    }
    $buildUrl = "$scriptBase/$($entry.script)"
    $note = Get-Field $entry 'note'
    $submodules = $declared -contains 'submodules'

    if ($declared -contains 'svn') {
      $root = Get-Field $entry 'svnRoot'
      $repo = $vars['SCRIPT_REPO']
      $rev = $vars['SCRIPT_REV']
      if (-not $root -or -not $repo.StartsWith("$root/")) { throw "SCRIPT_REPO $repo is not under svnRoot $root" }
      if ($rev -notmatch '^\d+$') { throw "SCRIPT_REV '$rev' is not a revision number" }
      $base = "$root/!svn/bc/$rev/$($repo.Substring($root.Length + 1))/"
      $tree = Get-SvnFiles $base $rev
      if ($tree.Files.Count -lt 1) { throw "No files under $base" }
      $top = "$($entry.slug)-r$rev"
      $file = "$top.tar.gz"
      if (-not $DryRun) {
        $dest = Join-Path $work $top
        foreach ($f in $tree.Files) {
          $local = Join-Path $dest ([uri]::UnescapeDataString($f).Replace('/', [IO.Path]::DirectorySeparatorChar))
          New-Item -ItemType Directory -Force (Split-Path -Parent $local) | Out-Null
          Invoke-Http ($base + $f) $local
        }
        Invoke-Tool $tar @('-czf', (Join-Path $stage $file), '-C', $work, $top) | Out-Null
        Test-Archive (Join-Path $stage $file) ([regex]::Escape($top))
      }
      Add-Record ([ordered]@{
          Name = $entry.name; Licence = $entry.licence; Repo = $repo; Commit = "svn revision $rev"; File = $file
          From = $base; Build = $buildUrl
          Note = (@("Exported file by file over HTTP at revision $rev, without expanding svn keywords.", $note) | Where-Object { $_ }) -join ' '
          Check = "$($tree.Files.Count) files in $($tree.Folders) folders at revision $rev"
        })
      continue
    }

    # The primary source, then (second-repo) the second one the build fetches into the same tree.
    $sources = @(@{ Repo = $vars['SCRIPT_REPO']; Mirror = $vars['SCRIPT_MIRROR']; Ref = $vars['SCRIPT_COMMIT'];
        Name = $entry.name; Licence = $entry.licence; Slug = $entry.slug; Note = $note; Extra = (Get-Field $entry 'mirror') })
    if ($declared -contains 'second-repo') {
      $second = Get-Field $entry 'second'
      if (-not $second) { throw "lgpl-sources.json: $($entry.script) needs a 'second' entry" }
      $sources += @{ Repo = $vars['SCRIPT_REPO2']; Mirror = $vars['SCRIPT_MIRROR2']; Ref = $vars['SCRIPT_COMMIT2'];
        Name = $second.name; Licence = $second.licence; Slug = $second.slug; Note = $null; Extra = $null }
    }
    $repoDir = $null
    foreach ($s in $sources) {
      if (-not $s.Ref) { throw "scripts.d/$($entry.script) has no commit for $($s.Repo)" }
      $urls = @(@($s.Repo, $s.Mirror, $s.Extra) | Where-Object { $_ })
      $gh = @($urls | ForEach-Object { Get-GitHubRepo $_ } | Where-Object { $_ }) | Select-Object -First 1
      $useArchive = $gh -and -not ($submodules -and $s.Repo -eq $vars['SCRIPT_REPO'])
      $sha = if ($gh) { Resolve-Commit "https://github.com/$gh" $s.Ref } else { Resolve-Commit $urls[0] $s.Ref }
      $top = "$($s.Slug)-$sha"
      $file = "$top.tar.gz"
      Write-Host "  $($s.Name): $($s.Repo) at $sha"
      if ($useArchive) {
        $from = "https://github.com/$gh/archive/$sha.tar.gz"
        $check = 'commit found through gh api'
        if (-not $DryRun) { Save-GitHubArchive $gh $sha $file }
      } else {
        # GitHub first, then the build's own order (SCRIPT_REPO before SCRIPT_MIRROR).
        $gitUrls = @($urls | Where-Object { Get-GitHubRepo $_ }) + @($urls | Where-Object { -not (Get-GitHubRepo $_) })
        $check = if ($gh) { 'commit found through gh api' } elseif ($DryRun) { Test-RemoteCommit $gitUrls $sha } else { 'fetched by git' }
        $fetchedFrom = $gitUrls[0]
        if (-not $DryRun) {
          $parts = [Collections.Generic.List[string]]::new()
          $repoDir = Export-GitCommit $gitUrls $sha $top -Submodules:$submodules -parts $parts
          Save-TarGz (Join-Path $stage $file) $parts
          Test-Archive (Join-Path $stage $file) ([regex]::Escape($top))
        }
        $from = "git fetch $fetchedFrom $sha" + $(if ($submodules) { ', with its submodules' } else { '' })
      }
      Add-Record ([ordered]@{
          Name = $s.Name; Licence = $s.Licence; Repo = $s.Repo; Commit = $sha; File = $file; From = $from
          Build = $buildUrl; Note = $s.Note; Check = $check
        })

      # meson wraps the build downloads into the primary tree (GLib's proxy-libintl).
      if ($s.Repo -ne $vars['SCRIPT_REPO']) { continue }
      foreach ($step in @($declared | Where-Object { $_ -like 'meson-wrap:*' })) {
        $wrapName = $step.Substring('meson-wrap:'.Length)
        $wrapInfo = Get-Field (Get-Field $entry 'wraps') $wrapName
        if (-not $wrapInfo) { throw "lgpl-sources.json: $($entry.script) needs wraps.$wrapName" }
        $wrapPath = "subprojects/$wrapName.wrap"
        if ($repoDir) { $wrapText = (Invoke-Tool 'git' @('-C', $repoDir, 'show', "${sha}:$wrapPath")) -join "`n" }
        elseif ($gh) { $wrapText = Get-GitHubFile $gh $wrapPath $sha }
        else { throw "Cannot read $wrapPath of $($s.Repo) in a dry run" }
        $wrap = Read-Wrap $wrapText $wrapName
        $wrapFile = $wrap['source_filename']
        if (-not $DryRun) {
          $path = Join-Path $stage $wrapFile
          try { Invoke-Http $wrap['source_url'] $path }
          catch { if (-not $wrap['source_fallback_url']) { throw }; Invoke-Http $wrap['source_fallback_url'] $path }
          $hash = Get-Sha256 $path
          if ($hash -ne $wrap['source_hash'].ToLowerInvariant()) { throw "$wrapFile has SHA-256 $hash, but $wrapPath expects $($wrap['source_hash'])" }
          Test-Archive $path ([regex]::Escape($wrap['directory']))
        }
        Add-Record ([ordered]@{
            Name = $wrapInfo.name; Licence = $wrapInfo.licence; Repo = $wrap['source_url']
            Commit = "$($wrap['directory']), SHA-256 $($wrap['source_hash']) as pinned in $wrapPath of $($s.Slug) $sha"
            File = $wrapFile; From = $wrap['source_url']; Build = $buildUrl
            Note = "The build fetches it with: meson subprojects download $wrapName"
            Check = "$wrapPath pins $($wrap['source_url'])"
          })
      }
    }
  }

  # MPL-2.0 Rust crates, as published on crates.io (the .crate file is a .tar.gz).
  foreach ($crate in $list.crates) {
    $id = "$($crate.name)-$($crate.version)"
    $info = (Invoke-Http "https://crates.io/api/v1/crates/$($crate.name)/$($crate.version)" | ConvertFrom-Json).version
    Start-Sleep -Milliseconds 1100   # crates.io asks for at most one API request per second
    if ($info.num -ne $crate.version) { throw "crates.io has no $id" }
    if ($info.license -ne $crate.licence) { throw "crates.io lists $id as '$($info.license)', lgpl-sources.json as '$($crate.licence)'" }
    $file = "$id.tar.gz"
    $from = "https://static.crates.io/crates/$($crate.name)/$id.crate"
    Write-Host "Crate $id ($($info.license))"
    if (-not $DryRun) {
      $path = Join-Path $stage $file
      Invoke-Http $from $path
      $hash = Get-Sha256 $path
      if ($hash -ne $info.checksum) { throw "$id.crate has SHA-256 $hash, crates.io lists $($info.checksum)" }
      Test-Archive $path ([regex]::Escape($id))
    }
    Add-Record ([ordered]@{
        Name = "Rust crate $($crate.name) $($crate.version), in $(@($crate.usedIn) -join ' and ')"; Licence = $crate.licence
        Repo = "https://crates.io/crates/$($crate.name)/$($crate.version)"; Commit = "version $($crate.version), SHA-256 $($info.checksum)"
        File = $file; From = $from; Check = "crates.io lists $($info.license), checksum $($info.checksum)"
      })
  }

  # ---------------------------------------------------------------------------------------------
  # Manifest

  $release = if ($env:GITHUB_REF_NAME) { "Trimmy $env:GITHUB_REF_NAME" } else { 'Trimmy' }
  $lines = [Collections.Generic.List[string]]::new()
  foreach ($l in @(
      "$($release): source code of the LGPL and MPL components"
      ('=' * 78)
      ''
      "$bundle.tar holds the source code of every"
      'component that ships with Trimmy under the GNU LGPL or the Mozilla Public'
      'License: the libraries built into the FFmpeg DLLs by FFmpeg-Builds tag'
      "$($pin.tag), the Rust crates under the MPL-2.0 in the"
      'FFmpeg DLLs and in trimmy.exe, and the FFmpeg-Builds scripts and patches'
      'that built them. The source of FFmpeg itself is the separate'
      "ffmpeg-source-$($pin.commit).tar.gz."
      ''
      'Each library was fetched at the exact commit its FFmpeg-Builds build script'
      '(Build) names. Repo is where the build fetched it from, From is where this'
      'copy was downloaded. The licence texts and copyright notices are in'
      'THIRD-PARTY-NOTICES.txt.'
    )) { $lines.Add($l) }
  foreach ($r in $records) {
    $lines.Add('')
    $lines.Add('-' * 78)
    $lines.Add($r.Name)
    foreach ($key in 'Licence', 'Repo', 'Commit', 'File', 'SHA-256', 'From', 'Build', 'Note') {
      $value = if ($key -eq 'SHA-256') { if ($DryRun) { $null } else { Get-Sha256 (Join-Path $stage $r.File) } } else { Get-Field $r $key }
      if ($key -eq 'File' -and $DryRun) { $value = "$value (not downloaded: dry run)" }
      if ($value) { $lines.Add(('    {0,-9}{1}' -f "${key}:", $value)) }
    }
    if ($DryRun) { $lines.Add(('    {0,-9}{1}' -f 'Check:', $r.Check)) }
  }
  $text = ($lines -join "`n") + "`n"

  if ($DryRun) {
    Write-Host ''
    Write-Host $text
    Write-Host "Dry run: $($records.Count) components resolved; nothing was downloaded or written."
    return
  }

  [IO.File]::WriteAllText((Join-Path $stage $manifestName), $text, [Text.UTF8Encoding]::new($false))
  $out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
  New-Item -ItemType Directory -Force $out | Out-Null
  $archive = Join-Path $out "$bundle.tar"
  Invoke-Tool $tar @('-cf', $archive, '-C', $work, $bundle) | Out-Null
  Copy-Item -LiteralPath (Join-Path $stage $manifestName) -Destination (Join-Path $out $manifestName) -Force
  $inside = @(Invoke-Tool $tar @('-tf', $archive) | Where-Object { $_ -notmatch '/$' })
  foreach ($name in @($records | ForEach-Object { $_.File }) + $manifestName) {
    if ($inside -notcontains "$bundle/$name") { throw "$bundle/$name is missing from $archive" }
  }
  Write-Host ("{0}: {1:N0} bytes, {2} files" -f $archive, (Get-Item -LiteralPath $archive).Length, $inside.Count)
} finally {
  if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
  $http.Dispose()
}
