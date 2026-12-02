# Create desktop + Start Menu shortcuts for the Fanqie Novel app.
# ASCII only: PowerShell 5.1 may read BOM-less files as ANSI.
#
# Name and icon are NOT hardcoded here. They come from .cache/identity.json,
# which the app writes when the user renames it or picks a custom icon.
# That is the whole point: the user changes the name in the app, this script
# reproduces it. Editing the .lnk properties by hand would be overwritten on
# the next run, which is exactly what used to happen.
$ErrorActionPreference = 'Stop'

# Self-tests set this. Creating or removing desktop shortcuts is a user-visible
# side effect; a test run must never do it, even indirectly.
if ($env:FANQIE_NO_SHORTCUT -eq '1') {
  Write-Output 'skipped (FANQIE_NO_SHORTCUT=1)'
  exit 0
}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$server = Join-Path $here 'server.mjs'
if (-not (Test-Path $server)) { throw "server.mjs not found in $here" }

# Pick a node.exe that belongs to the USER, not to the WorkBuddy runtime.
# Order matters: user-managed installs first, bundled copy last.
$candidates = @(
  (Join-Path $env:LOCALAPPDATA 'Author Software\nvm\.nodejs\node.exe'),   # nvm-windows symlink
  (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
  (Join-Path $here 'node.exe')                                           # bundled fallback
)
$node = $null
foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $node = $c; break } }
if (-not $node) {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { $node = $cmd.Source }
}
if (-not $node) { throw 'node.exe not found. Install Node.js 18+ first.' }

# ---- identity: name + icon from .cache/identity.json ----
$defaultName = "$([char]0x756A)$([char]0x8304)$([char]0x5C0F)$([char]0x8BF4)"   # Fanqie Novel
$name = $defaultName
$icon = Join-Path $here 'icon.ico'

$idFile = Join-Path $here '.cache\identity.json'
# Allow tests to point at an isolated file. Without this, running the UI test
# rewrites the user's real desktop shortcut - a side effect nobody asked for.
if ($env:FANQIE_IDENTITY) {
  $raw = $env:FANQIE_IDENTITY
  if ([System.IO.Path]::IsPathRooted($raw)) { $idFile = $raw }
  else { $idFile = Join-Path $here $raw }
}
if (Test-Path $idFile) {
  try {
    # -Encoding UTF8 matters: the default in PS 5.1 is ANSI and would mangle Chinese names.
    $id = Get-Content -Raw -Encoding UTF8 $idFile | ConvertFrom-Json
    if ($id.name -and $id.name.Trim().Length -gt 0) { $name = $id.name.Trim() }
    if ($id.icon -and $id.icon.Trim().Length -gt 0) {
      $p = $id.icon.Trim()
      if (-not [System.IO.Path]::IsPathRooted($p)) { $p = Join-Path $here $p }
      if (Test-Path $p) { $icon = $p }
    }
  } catch {
    Write-Output ('WARN identity.json unreadable: ' + $_.Exception.Message)
  }
}

$shell = New-Object -ComObject WScript.Shell

function New-AppShortcut([string]$linkPath) {
  $sc = $shell.CreateShortcut($linkPath)
  $sc.TargetPath       = $node
  $sc.Arguments        = '"' + $server + '"'
  $sc.WorkingDirectory = $here
  $sc.Description      = 'Fanqie Novel - local bookshelf reader'
  $sc.WindowStyle      = 7      # minimized: keeps the console hidden
  if (Test-Path $icon) { $sc.IconLocation = $icon + ',0' }
  $sc.Save()
  return $linkPath
}

# Older versions used a fixed name. After a rename the old .lnk lingers,
# so the user sees two icons and thinks the rename failed. Clean up any
# shortcut in the same folder that points at our server.mjs but has a
# different filename.
function Remove-StaleShortcuts([string]$folder, [string]$keepName) {
  if (-not (Test-Path $folder)) { return @() }
  $removed = @()
  Get-ChildItem $folder -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.Name -eq $keepName) { return }
    try {
      $t = $shell.CreateShortcut($_.FullName)
      if ($t.Arguments -and $t.Arguments.Contains($server)) {
        Remove-Item $_.FullName -Force
        $removed += $_.FullName
      }
    } catch {}
  }
  return $removed
}

$targets = @()
$stale = @()
$desktop = [Environment]::GetFolderPath('Desktop')
if ($desktop -and (Test-Path $desktop)) {
  $stale += Remove-StaleShortcuts $desktop ($name + '.lnk')
  $targets += New-AppShortcut (Join-Path $desktop ($name + '.lnk'))
}
$startMenu = [Environment]::GetFolderPath('Programs')
if ($startMenu -and (Test-Path $startMenu)) {
  $stale += Remove-StaleShortcuts $startMenu ($name + '.lnk')
  $targets += New-AppShortcut (Join-Path $startMenu ($name + '.lnk'))
}

$out = @()
$out += 'NODE ' + $node
$out += 'NAME ' + $name
$out += 'ICON ' + $icon
foreach ($t in $targets) { $out += 'OK   ' + $t }
foreach ($s in $stale)   { $out += 'DROP ' + $s }

# Force Explorer to re-read icons. Windows caches icons by path; rewriting a .lnk
# with the same name can still show the old bitmap (or the generic fallback).
# Broadcasting SHCNE_ASSOCCHANGED is the lightest way to drop that cache without
# killing explorer.
try {
  if (-not ('Win32.ShellNotify' -as [type])) {
    Add-Type -Namespace Win32 -Name ShellNotify -MemberDefinition @"
[DllImport("shell32.dll", CharSet = CharSet.Auto)]
public static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);
"@ -ErrorAction Stop
  }
  [Win32.ShellNotify]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
  $out += 'REFRESH ok'
} catch {
  # A failed refresh does not affect whether the shortcut itself is correct.
  $out += 'REFRESH warn ' + $_.Exception.Message
}

$out | Out-File -FilePath (Join-Path $here 'shortcut-result.txt') -Encoding UTF8
Write-Output 'done'