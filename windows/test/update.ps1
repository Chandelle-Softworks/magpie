# Installs a Magpie that thinks it is ancient, presses its update button, and waits for the published one to take over.
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This installs Magpie. Set CI=1 if you mean it.' }
$old = "$PSScriptRoot\..\..\dist\old"
& "$PSScriptRoot\..\build.ps1" -Out $old -Version 0.0.1 | Out-Null
$app = "$env:LOCALAPPDATA\Programs\Magpie\Magpie.exe"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --remote-debugging-port=9333'
$p = Start-Process "$old\Magpie-Setup-v0.0.1.exe" '/SILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
if (-not $p.WaitForExit(60000) -or $p.ExitCode) { throw 'Setup failed' }
if ((Get-Item $app).VersionInfo.FileVersion -ne '0.0.1') { throw 'Not the old one' }
$press = @'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
for (let i = 0; !page && i < 60; i++, await sleep(500)) page = (await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page' && t.url.includes('magpie.example'));
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { socket.onopen = r; });
const ask = (expression) => new Promise((r) => { socket.onmessage = (m) => r(JSON.parse(m.data).result.result.value); socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } })); });
for (let i = 0; i < 60; i++, await sleep(500)) {
  const said = await ask("(() => { const b = document.getElementById('btn-update'); return b.classList.contains('hidden') || b.hidden ? '' : b.textContent.trim(); })()");
  if (/^Update to/.test(said)) { console.log(said); await ask("document.getElementById('btn-update').click()"); process.exit(0); }
}
console.error('No update button'); process.exit(1);
'@
Set-Content "$old\press.mjs" $press
node "$old\press.mjs"
if ($LASTEXITCODE) { Get-Content "$env:LOCALAPPDATA\Magpie\log.txt" -Tail 10; throw 'No update offered' }
for ($i = 0; $i -lt 300; $i++) {
  $v = try { (Get-Item $app).VersionInfo.FileVersion } catch { '' }
  if ($v -and $v -ne '0.0.1' -and (Get-Process Magpie -ErrorAction SilentlyContinue)) { "Updated itself from 0.0.1 to $v, and it is running."; exit 0 }
  Start-Sleep -Milliseconds 300
}
Get-Content "$env:LOCALAPPDATA\Magpie\log.txt" -Tail 10
throw 'The update did not arrive'
