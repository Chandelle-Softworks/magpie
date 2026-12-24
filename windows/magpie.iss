; The installer. build.ps1 calls it with /DVersion and /DBuilt.
[Setup]
AppId={{7C1B6E0B-5B0C-4B8E-9C1D-3C5E6F0A4D21}
AppName=Magpie
AppVersion={#Version}
AppPublisher=Chandelle Softworks
DefaultDirName={localappdata}\Programs\Magpie
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#Built}\..
OutputBaseFilename=Magpie-Setup-v{#Version}
SetupIconFile={#Built}\..\magpie.ico
UninstallDisplayIcon={app}\Magpie.exe
VersionInfoVersion={#Version}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[InstallDelete]
Type: filesandordirs; Name: "{app}\web"

[Files]
Source: "{#Built}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Magpie"; Filename: "{app}\Magpie.exe"

[Run]
Filename: "{app}\Magpie.exe"; Description: "Open Magpie"; Flags: nowait postinstall

; The nest itself, in %LOCALAPPDATA%\Magpie, is left alone.
[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/IM Magpie.exe"; Flags: runhidden; RunOnceId: "Close"

[Code]
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'Magpie');
end;

{ Asks a running Magpie to quit, so that what she carries still gets home, and only then insists }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code: Integer;
begin
  if FileExists(ExpandConstant('{app}\Magpie.exe')) then
    Exec(ExpandConstant('{app}\Magpie.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;
