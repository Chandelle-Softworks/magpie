# Installs the built installer, installs it again over a running Magpie as an update does, and takes it off again.
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This installs and removes Magpie. Set CI=1 if you mean it.' }
$setup = (Get-Item "$PSScriptRoot\..\..\dist\windows\Magpie-Setup-*.exe").FullName
$app = "$env:LOCALAPPDATA\Programs\Magpie"
$data = "$env:LOCALAPPDATA\Magpie"
$link = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Magpie.lnk"
function Wait-Until($what, [scriptblock]$true_, $seconds = 20) {
  for ($i = 0; $i -lt $seconds * 5; $i++) { if (& $true_) { return }; Start-Sleep -Milliseconds 200 }
  throw "Waited $seconds s for: $what"
}
function Get-Magpie { Get-Process Magpie -ErrorAction SilentlyContinue }
function Install { $p = Start-Process $setup '/SILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru; if (-not $p.WaitForExit(60000) -or $p.ExitCode) { throw "Setup: $($p.ExitCode)" } }

Install
Wait-Until 'Magpie to open' { Get-Magpie }
if (-not (Test-Path $link)) { throw 'Not in the Start menu' }
$old = (Get-Magpie).Id
Wait-Until 'the nest to open' { (Get-Item "$data\log.txt").Length -and (Get-Content "$data\log.txt" -Tail 1) -match 'The nest is open' }
$opened = @(Select-String -Path "$data\log.txt" -Pattern 'The nest is open').Count
Install
Wait-Until 'the new one to open in place of the old one' { (Get-Magpie) -and (Get-Magpie).Id -ne $old }
Wait-Until 'the nest to open in the new one' { @(Select-String -Path "$data\log.txt" -Pattern 'The nest is open').Count -ge $opened + 1 }
Start-Sleep 2
Get-Content "$data\log.txt" -Tail 8
if (Select-String -Path "$data\log.txt" -Pattern 'Exception|failed') { throw 'Something went wrong on the way' }
$p = Start-Process "$app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
Wait-Until 'Magpie to be gone' { -not (Get-Magpie) -and -not (Test-Path "$app\Magpie.exe") } 40
if (Test-Path $link) { throw 'Still in the Start menu' }
if (-not (Test-Path "$data\log.txt")) { throw 'The nest went with it' }
'Installed, updated while running, removed; the nest is still there.'
