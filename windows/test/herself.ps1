# Nobody clicks her: a photo no bigger than one in a web shop comes up in a window, and she has to go and get the ring in it.
# It moves the mouse and shows windows: made for a test machine, not for a PC in use.
param([string]$App = "$PSScriptRoot\..\..\dist\windows\Magpie\Magpie.exe", [string]$Pictures = "$PSScriptRoot\..\..\dist\windows\pictures", [int]$Seconds = 25)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This moves the mouse and shows windows. Set CI=1 if you mean it.' }
$null = New-Item -ItemType Directory -Force $Pictures
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace T -Name M -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
'@
$null = [T.M]::SetProcessDPIAware()
$log = "$env:LOCALAPPDATA\Magpie\log.txt"
if (Test-Path $log) { Remove-Item $log }
function Get-Picture($name) {
  $b = New-Object Drawing.Bitmap ([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width), ([Windows.Forms.Screen]::PrimaryScreen.Bounds.Height)
  $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0, 0, 0, 0, $b.Size); $g.Dispose()
  $b.Save("$Pictures\herself-$name.png"); $b.Dispose()
}
# She only looks round while somebody is using the PC
function Wait-Log($what, $seconds) {
  for ($i = 0; $i -lt $seconds * 4; $i++) {
    [T.M]::mouse_event(1, $(if ($i % 2) { 3 } else { -3 }), 0, 0, [UIntPtr]::Zero)
    if ((Test-Path $log) -and (Select-String -Path $log -Pattern $what)) { return $true }
    Start-Sleep -Milliseconds 250
  }
  $false
}
$flag = Join-Path ([IO.Path]::GetTempPath()) "magpie-photo-$PID"
$photo = Start-Process powershell "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\photo.ps1`" -Small -When `"$flag`"" -PassThru
try {
  $null = [T.M]::SetCursorPos(300, 900)
  $magpie = Start-Process $App '--out' -PassThru
  if (-not (Wait-Log ' Awake$' 60)) { Get-Picture 'asleep'; throw 'She did not wake up' }
  $null = [T.M]::SetCursorPos(300, 900)
  $early = Wait-Log 'took something' 6
  Get-Picture 'before'
  if ($early) { throw 'She took something before the photo was there' }
  $null = New-Item $flag
  $took = Wait-Log 'took something' $Seconds
  Get-Picture 'after'
  if (-not $took) { throw "The photo was there for $Seconds s and she did not want the ring" }
  if (-not (Wait-Log 'In the nest' 20)) { throw 'She did not bring it home' }
  if (Select-String -Path $log -Pattern 'Clicked') { throw 'Somebody clicked her' }
  'She saw the ring, took it and brought it home by herself.'
} finally {
  if (Test-Path $log) { Get-Content $log }
  & $App --quit | Out-Null
  Stop-Process $photo.Id -Force -ErrorAction SilentlyContinue
  if (Test-Path $flag) { Remove-Item $flag }
}
