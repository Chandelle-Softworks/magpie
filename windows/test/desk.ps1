# Uses the built app as a person would, with a real mouse on a real desktop, and keeps pictures of it.
# It takes over the screen for about a minute and a half: made for GitHub's machines, not for a PC in use.
param([string]$App = "$PSScriptRoot\..\..\dist\windows\Magpie\Magpie.exe", [string]$Pictures = "$PSScriptRoot\..\..\dist\windows\pictures")
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This moves the mouse and shows windows. Set CI=1 if you mean it.' }
$null = New-Item -ItemType Directory -Force $Pictures
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace T -Name U -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
'@
$null = [T.U]::SetProcessDPIAware()
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { "Resolution stays: $_" }
Start-Sleep 2
# There is no child here to dive at, so in this copy of the app the second time you ask she is told that she saw one, where the ring is
$copy = "$PSScriptRoot\..\..\dist\windows\Tried"
Copy-Item (Split-Path $App) $copy -Recurse
$App = "$copy\Magpie.exe"
Add-Content "$copy\bridge.js" @'

if (location.pathname.endsWith('/perch.html')) addEventListener('load', () => {
  const look = MagpiePerch.look;
  let asks = 0;
  MagpiePerch.look = async (asked, mine, at) => asked && !at && ++asks === 2 ? MagpiePerchAndroid.saw(JSON.stringify({ dive: [{ x: 0.283, y: 0.31 }, { x: 0.4, y: 0.35 }], fury: 0.3 }), mine) : look(asked, mine, at);
});
'@
$log = "$env:LOCALAPPDATA\Magpie\log.txt"
$script:n = 0
function Get-Picture($name) {
  $s = [Windows.Forms.SystemInformation]::VirtualScreen
  $b = New-Object Drawing.Bitmap $s.Width, $s.Height
  $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0, 0, 0, 0, $b.Size); $g.Dispose()
  $b.Save(('{0}\{1:00}-{2}.png' -f $Pictures, $script:n++, $name)); $b.Dispose()
}
function Send-Click($x, $y, [switch]$Right) {
  $null = [T.U]::SetCursorPos([int]$x, [int]$y); Start-Sleep -Milliseconds 120
  $down, $up = if ($Right) { 8, 16 } else { 2, 4 }
  [T.U]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 70; [T.U]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
}
function Wait-Log($what, $seconds = 30, $times = 1) {
  for ($i = 0; $i -lt $seconds * 5; $i++) {
    if ((Test-Path $log) -and @(Select-String -Path $log -Pattern $what).Count -ge $times) { return }
    Start-Sleep -Milliseconds 200
  }
  Get-Picture 'stuck'
  throw "Waited $seconds s for: $what"
}

$photo = Start-Process powershell "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\photo.ps1`"" -PassThru
Start-Sleep 4
try {
  $magpie = Start-Process $App -PassThru
  Start-Sleep 14
  Get-Picture 'nest'
  $screen = [Windows.Forms.Screen]::PrimaryScreen
  $room = $screen.WorkingArea
  # "Send her out", at the bottom right of the nest
  Send-Click ($room.Right - 16 - 70) ($room.Bottom - 16 - 96 - 28)
  Wait-Log ' Out$'
  1..4 | ForEach-Object { Get-Picture 'coming'; Start-Sleep -Milliseconds 300 }
  Wait-Log ' Awake$' 60
  Start-Sleep 1
  Get-Picture 'perched'
  $herX = $room.Right - 56; $herY = $screen.Bounds.Height * 0.3 + 4

  Send-Click $herX $herY
  Start-Sleep -Milliseconds 1200
  Get-Picture 'asked'
  Send-Click 540 420          # the middle of the ring
  Wait-Log 'took something' 60
  1..14 | ForEach-Object { Get-Picture 'taking'; Start-Sleep -Milliseconds 120 }
  Send-Click $herX $herY
  Start-Sleep 3
  Get-Picture 'choices'
  Wait-Log 'In the nest' 30
  Start-Sleep 6
  Get-Picture 'back'

  Send-Click $herX $herY
  Start-Sleep -Milliseconds 1500
  Send-Click $herX $herY     # her own pick
  Wait-Log 'diving at a child' 20
  $landed = @(Select-String -Path $log -Pattern 'Back on her branch').Count
  1..12 | ForEach-Object { Get-Picture 'diving'; Start-Sleep -Milliseconds 120 }
  Wait-Log 'Back on her branch' 20 ($landed + 1)
  Get-Picture 'after the dive'

  Send-Click $herX $herY -Right
  Start-Sleep 1
  Get-Picture 'menu'
  Send-Click 30 ($room.Bottom - 60)
  Start-Process $App         # a second one only opens the nest of the first
  Start-Sleep 6
  Get-Picture 'nest with ring'

  & $App --quit | Out-Null
  if (-not $magpie.WaitForExit(12000)) { throw 'It did not quit' }
  $bad = Select-String -Path $log -Pattern 'Exception|failed|did not come back|stopped answering|muddled'
  if ($bad) { $bad.Line; throw 'Something went wrong on the way' }
  'She went out, took the ring, brought it home, and quit.'
} finally {
  Get-Content $log
  Stop-Process $photo.Id -Force -ErrorAction SilentlyContinue
}
