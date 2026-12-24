# Installs a Magpie that thinks it is ancient, presses its update button, and waits for the published one to take over.
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This installs Magpie. Set CI=1 if you mean it.' }
$old = "$PSScriptRoot\..\..\dist\old"
& "$PSScriptRoot\..\build.ps1" -Out $old -Version 0.0.1 | Out-Null
$app = "$env:LOCALAPPDATA\Programs\Magpie\Magpie.exe"
$p = Start-Process "$old\Magpie-Setup-v0.0.1.exe" '/SILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
if (-not $p.WaitForExit(60000) -or $p.ExitCode) { throw 'Setup failed' }
if ((Get-Item $app).VersionInfo.FileVersion -ne '0.0.1') { throw 'Not the old one' }
# Somebody has to click the button once it is there
& $app --quit | Out-Null
Start-Sleep 1
Add-Content "$env:LOCALAPPDATA\Programs\Magpie\bridge.js" @'

if (location.pathname.endsWith('/index.html')) setInterval(() => {
  const button = document.getElementById('btn-update');
  if (/^Update to/.test(button?.textContent) && !button.classList.contains('hidden')) button.click();
}, 1000);
'@
Start-Process $app
for ($i = 0; $i -lt 300; $i++) {
  $v = try { (Get-Item $app).VersionInfo.FileVersion } catch { '' }
  if ($v -and $v -ne '0.0.1' -and (Get-Process Magpie -ErrorAction SilentlyContinue)) { "Updated itself from 0.0.1 to $v, and it is running."; Get-Content "$env:LOCALAPPDATA\Magpie\log.txt" -Tail 6; exit 0 }
  Start-Sleep -Milliseconds 300
}
Get-Content "$env:LOCALAPPDATA\Magpie\log.txt" -Tail 40
throw 'The update did not arrive'
