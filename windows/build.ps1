# Builds the Windows app into dist\windows\Magpie, and its installer beside it.
# Needs nothing but Windows: the C# compiler is the one in the .NET Framework, which knows C# 5.
param([string]$Out = "$PSScriptRoot\..\dist\windows", [string]$Version)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
if (-not $Version) { $Version = [regex]::Match((Get-Content "$repo\web\index.html" -Raw), 'v(\d+\.\d+\.\d+)').Groups[1].Value }
$webview = '1.0.4402.50'
$webviewHash = 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'

$null = New-Item -ItemType Directory -Force $Out
$Out = (Resolve-Path $Out).Path
$app = "$Out\Magpie"
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
$null = New-Item -ItemType Directory $app

$kit = "$Out\webview2-$webview"
if (-not (Test-Path $kit)) {
  $zip = "$Out\webview2.zip"
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webview/microsoft.web.webview2.$webview.nupkg" -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip).Hash -ne $webviewHash) { throw 'The WebView2 package is not the one expected' }
  Expand-Archive $zip $kit
}
$libraries = 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll' | ForEach-Object { "$kit\lib\net462\$_" }
Copy-Item ($libraries + "$kit\runtimes\win-x64\native\WebView2Loader.dll") $app

# An .ico is a list of pictures, and may hold them as PNG
Add-Type -AssemblyName System.Drawing
$source = [Drawing.Image]::FromFile("$repo\web\icons\icon-512.png")
$images = foreach ($side in 16, 20, 24, 32, 40, 48, 64, 128, 256) {
  $small = New-Object Drawing.Bitmap $side, $side
  $g = [Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
  $g.DrawImage($source, 0, 0, $side, $side); $g.Dispose()
  $bytes = New-Object IO.MemoryStream
  $small.Save($bytes, [Drawing.Imaging.ImageFormat]::Png)
  , @($side, $bytes.ToArray())
}
$ico = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$images.Count)
$at = 6 + 16 * $images.Count
foreach ($i in $images) {
  $side = [byte]($i[0] % 256)
  $w.Write($side); $w.Write($side); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$i[1].Length); $w.Write([uint32]$at)
  $at += $i[1].Length
}
foreach ($i in $images) { $w.Write([byte[]]$i[1]) }
[IO.File]::WriteAllBytes("$Out\magpie.ico", $ico.ToArray())

Set-Content "$Out\Version.cs" "[assembly: System.Reflection.AssemblyVersion(`"$version.0`")]`n[assembly: System.Reflection.AssemblyFileVersion(`"$version`")]`n[assembly: System.Reflection.AssemblyInformationalVersion(`"$version`")]"
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc -nologo -target:winexe -platform:x64 -optimize+ -warnaserror+ -codepage:65001 "-out:$app\Magpie.exe" "-win32icon:$Out\magpie.ico" "-win32manifest:$PSScriptRoot\app.manifest" `
  "-resource:$Out\magpie.ico,magpie.ico" -r:System.Web.Extensions.dll ($libraries | ForEach-Object { "-r:$_" }) "$PSScriptRoot\src\*.cs" "$Out\Version.cs"
if ($LASTEXITCODE) { throw 'It did not compile' }
Copy-Item "$PSScriptRoot\Magpie.exe.config", "$PSScriptRoot\bridge.js" $app

# The web app, with her eyes as in the phone app, and without the offline helper of the website
Copy-Item "$repo\web" "$app\web" -Recurse
Copy-Item "$repo\android\brain" "$app\web\brain" -Recurse
Remove-Item "$app\web\sw.js"

# Inno Setup straight from its package, so every machine makes the installer with the same one and nothing gets installed
$inno = '6.7.3'
$iscc = "$Out\inno-$inno\tools\ISCC.exe"
if (-not (Test-Path $iscc)) {
  $zip = "$Out\inno.zip"
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/tools.innosetup/$inno/tools.innosetup.$inno.nupkg" -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip).Hash -ne 'F780898E402FF80612CC8D9FCB8C6E02932BD1CB4C900FFDAA31F9341CFB49F4') { throw 'The Inno Setup package is not the one expected' }
  Expand-Archive $zip "$Out\inno-$inno"
}
& $iscc /Qp "/DVersion=$version" "/DBuilt=$app" "$PSScriptRoot\magpie.iss"
if ($LASTEXITCODE) { throw 'No installer' }
Get-ChildItem $Out -File | Select-Object Name, Length
