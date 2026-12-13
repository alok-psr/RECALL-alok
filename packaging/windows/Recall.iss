#ifndef Version
  #define Version "1.0.0"
#endif

[Setup]
AppId=RecallDesktop
AppName=Recall
AppVersion={#Version}
DefaultDirName={localappdata}\Programs\Recall
DefaultGroupName=Recall
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\Recall.exe
OutputDir=..\..\.release\installers
OutputBaseFilename=Recall-Setup-x64
Compression=lzma2
SolidCompression=yes

[Files]
Source: "..\..\.release\frozen\Recall\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "MicrosoftEdgeWebView2Setup.exe"
Source: "..\..\.release\frozen\Recall\_internal\tools\MicrosoftEdgeWebView2Setup.exe"; Flags: dontcopy

[Icons]
Name: "{autoprograms}\Recall"; Filename: "{app}\Recall.exe"

[Run]
Filename: "{app}\Recall.exe"; Description: "Launch Recall"; Flags: nowait postinstall skipifsilent

[Code]
const
  WebViewKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasWebView2(): Boolean;
var
  V: String;
begin
  Result := (RegQueryStringValue(HKLM32, WebViewKey, 'pv', V) and (V <> '') and (V <> '0.0.0.0'));
  if not Result then
    Result := (RegQueryStringValue(HKCU, WebViewKey, 'pv', V) and (V <> '') and (V <> '0.0.0.0'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if HasWebView2() then Exit;
  ExtractTemporaryFile('MicrosoftEdgeWebView2Setup.exe');
  if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebView2Setup.exe'), '/silent /install', '',
    SW_HIDE, ewWaitUntilTerminated, Code) then
  begin
    Result := 'Recall needs Microsoft WebView2. Setup could not start its installer.';
    Exit;
  end;
  if not HasWebView2() then
    Result := 'Recall needs Microsoft WebView2. Connect to the internet and retry setup.';
end;
