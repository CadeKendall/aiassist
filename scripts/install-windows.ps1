# Adds AI Assist to the Start Menu and starts it with Windows, so it never needs a terminal.
# Build first with: npm run build:overlay
# Usage: scripts\install-windows.ps1 [-NoStartWithWindows]
#        scripts\install-windows.ps1 -Remove     takes both away again
param([switch] $NoStartWithWindows, [switch] $Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$app = Join-Path $root 'dist-electron\overlay-main.cjs'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI Assist.lnk'
if (-not (Test-Path $electron) -or -not (Test-Path $app)) { throw 'Not built yet. Run npm install, then npm run build:overlay.' }

function Set-StartWithWindows([bool] $on) {
  # The app records this itself, so its tray checkbox always agrees with what happened here.
  $env:OVERLAY_START_WITH_WINDOWS = if ($on) { '1' } else { '0' }
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $process = Start-Process -FilePath $electron -ArgumentList "`"$app`"" -PassThru -WindowStyle Hidden
  if (-not $process.WaitForExit(30000)) { Stop-Process -Id $process.Id -Force; throw 'Setting the startup option timed out.' }
  Remove-Item Env:OVERLAY_START_WITH_WINDOWS
}

if ($Remove) {
  Remove-Item $shortcut -ErrorAction SilentlyContinue
  Set-StartWithWindows $false
  'Removed the Start Menu entry and the startup entry.'
  return
}

$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$link.TargetPath = $electron
$link.Arguments = "`"$app`""
$link.WorkingDirectory = $root
$link.Description = 'AI Assist: explains things on your screen'
$link.Save()
"Start Menu entry: $shortcut"
Set-StartWithWindows (-not $NoStartWithWindows)
if ($NoStartWithWindows) { 'It will not start with Windows.' } else { 'It will start with Windows. Untick it in the tray menu to stop that.' }
