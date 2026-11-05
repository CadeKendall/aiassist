# Launches the built overlay on the real desktop and checks how Windows sees it.
# Usage: scripts\check-overlay.ps1 -OutDir <folder> [-ShowInCapture] [-Sound] [-RunSeconds 45] [-ShotAtSeconds 15]
param(
  [Parameter(Mandatory)] [string] $OutDir,
  [switch] $ShowInCapture,
  [switch] $Sound,
  [int] $RunSeconds = 45,
  [int] $ShotAtSeconds = 15
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OverlayCheck {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
'@

# Without this, screenshots are cropped on a scaled display.
[void][OverlayCheck]::SetProcessDPIAware()

function Save-Screen([string] $path) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
Add-Type -AssemblyName System.Windows.Forms

$env:OVERLAY_LOG = '1'
$env:OVERLAY_DEMO = '1'
$env:OVERLAY_EXIT_AFTER_MS = "$($RunSeconds * 1000)"
$env:OVERLAY_SHOW_IN_CAPTURE = if ($ShowInCapture) { '1' } else { '0' }
$env:OVERLAY_MUTED = if ($Sound) { '0' } else { '1' }

$tag = if ($ShowInCapture) { 'visible' } else { 'protected' }
$stdout = Join-Path $OutDir "overlay-$tag.log"
$stderr = Join-Path $OutDir "overlay-$tag.err.log"

$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$app = Join-Path $root 'dist-electron\overlay-main.cjs'
$process = Start-Process -FilePath $electron -ArgumentList "`"$app`"" -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr

$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 40 -and $hwnd -eq [IntPtr]::Zero; $i++) {
  Start-Sleep -Milliseconds 250
  $match = Select-String -Path $stdout -Pattern 'hwnd (\d+)' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($match) { $hwnd = [IntPtr][long]$match.Matches[0].Groups[1].Value }
}
if ($hwnd -eq [IntPtr]::Zero) { throw 'The overlay did not report a window handle.' }

Start-Sleep -Seconds $ShotAtSeconds

$exStyle = [OverlayCheck]::GetLong($hwnd, -20).ToInt64()
[uint32]$affinity = 0; [void][OverlayCheck]::GetWindowDisplayAffinity($hwnd, [ref]$affinity)
$rect = New-Object OverlayCheck+RECT; [void][OverlayCheck]::GetWindowRect($hwnd, [ref]$rect)
# Sample across the model and the caption, where pixels are definitely drawn.
$width = $rect.R - $rect.L; $height = $rect.B - $rect.T
$points = @(
  @{ X = $rect.L + [int]($width * 0.74); Y = $rect.T + [int]($height * 0.46) },
  @{ X = $rect.L + [int]($width * 0.5); Y = $rect.B - 50 }
)
$hits = foreach ($p in $points) {
  $pt = New-Object OverlayCheck+POINT; $pt.X = $p.X; $pt.Y = $p.Y
  [OverlayCheck]::WindowFromPoint($pt)
}
$foregroundAfter = [OverlayCheck]::GetForegroundWindow()
$shot = Join-Path $OutDir "shot-$tag.png"
Save-Screen $shot

$flag = { param($bit) [bool]($exStyle -band $bit) }
[pscustomobject]@{
  ExStyle            = '0x{0:X8}' -f $exStyle
  TOPMOST            = & $flag 0x8
  TRANSPARENT        = & $flag 0x20
  TOOLWINDOW         = & $flag 0x80
  LAYERED            = & $flag 0x80000
  NOREDIRECTION      = & $flag 0x200000
  NOACTIVATE         = & $flag 0x8000000
  Affinity           = '0x{0:X}' -f $affinity
  Bounds             = "$($rect.L),$($rect.T) ${width}x$height"
  ClicksPassThrough  = -not ($hits -contains $hwnd)
  OverlayTookFocus   = $foregroundAfter -eq $hwnd
  Shot               = $shot
} | Format-List

if (-not $process.WaitForExit(($RunSeconds + 10) * 1000)) { Stop-Process -Id $process.Id -Force; throw 'The overlay did not exit by itself.' }
"--- renderer log"; Get-Content $stdout
"--- errors"; Get-Content $stderr -ErrorAction SilentlyContinue
