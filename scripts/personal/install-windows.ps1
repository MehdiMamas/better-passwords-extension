# Installs or updates the personal build (the fork's newest personal-v* release) for Chromium
# browsers on this PC, into one fixed folder that "Load unpacked" points at. The first time, it also
# runs setup-windows.ps1, which lets that build reach the iCloud for Windows helper.
# Usage: powershell -ExecutionPolicy Bypass -File install-windows.ps1 [-NoSetup]
param([switch]$NoSetup)
$ErrorActionPreference = 'Stop'
$Repo = 'MehdiMamas/better-passwords-extension'
$Dir = Join-Path $env:LOCALAPPDATA 'Better Passwords Personal'

# parentheses: Windows PowerShell 5.1 otherwise sends the whole JSON array down the pipe as one item
$tag = ((Invoke-RestMethod "https://api.github.com/repos/$Repo/releases?per_page=30") |
  Where-Object { $_.tag_name -match '^personal-v\d+(\.\d+){3}$' } |
  Sort-Object { [version]($_.tag_name -replace '^personal-v', '') } -Descending | Select-Object -First 1).tag_name
# sorted by version: GitHub lists 2.10.3.9 before 2.10.3.10
if (-not $tag) { throw "No personal release found on $Repo." }

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  # each download must match the SHA-256 GitHub lists for that asset
  $assets = (Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/tags/$tag").assets
  function Assert-Digest($name, $file) {
    $want = ($assets | Where-Object { $_.name -eq $name } | Select-Object -First 1).digest
    $got = 'sha256:' + (Get-FileHash -Algorithm SHA256 $file).Hash.ToLower()
    if (-not $want -or $want -ne $got) { throw "$name does not match its checksum; nothing was installed." }
  }
  $zip = Join-Path $tmp 'chrome.zip'
  Invoke-WebRequest -UseBasicParsing -OutFile $zip "https://github.com/$Repo/releases/download/$tag/better-passwords-personal-chrome.zip"
  Assert-Digest 'better-passwords-personal-chrome.zip' $zip
  $new = Join-Path $tmp 'chrome'
  Expand-Archive -Path $zip -DestinationPath $new
  if (-not (Test-Path (Join-Path $new 'manifest.json'))) { throw "The release's ZIP has no manifest.json." }
  # swap the folder in place: Chrome keeps the same "Load unpacked" path across updates
  $current = Join-Path $Dir 'chrome'
  if (Test-Path $current) { Remove-Item -Recurse -Force $current }
  Move-Item $new $current
  Set-Content -Path (Join-Path $Dir 'installed-tag') -Value $tag

  # bp-agent: agent sign-in's relay and the updater (it swaps new releases into the folder above)
  $agent = Join-Path $tmp 'bp-agent.exe'
  Invoke-WebRequest -UseBasicParsing -OutFile $agent "https://github.com/$Repo/releases/download/$tag/bp-agent-windows-x64.exe"
  Assert-Digest 'bp-agent-windows-x64.exe' $agent
  & $agent install
  if ($LASTEXITCODE -ne 0) { throw 'bp-agent install failed.' }
  $data = Join-Path $env:APPDATA 'Better Passwords'
  New-Item -ItemType Directory -Force -Path $data | Out-Null
  [IO.File]::WriteAllText((Join-Path $data 'extension-dir'), $current)
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

if (-not $NoSetup) {
  $setup = Join-Path $Dir 'setup-windows.ps1'
  Invoke-WebRequest -UseBasicParsing -OutFile $setup "https://raw.githubusercontent.com/$Repo/$tag/scripts/setup-windows.ps1"
  & powershell -ExecutionPolicy Bypass -File $setup
}

Write-Host "Installed $tag in: $Dir\chrome"
Write-Host 'First time only: open chrome://extensions, turn on Developer mode, choose Load unpacked and pick that folder.'
Write-Host 'After an update: click the reload arrow on Better Passwords in chrome://extensions.'
