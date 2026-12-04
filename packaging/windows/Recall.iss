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
Source: "..\..\.release\frozen\Recall\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Recall"; Filename: "{app}\Recall.exe"

[Run]
Filename: "{app}\Recall.exe"; Description: "Launch Recall"; Flags: nowait postinstall skipifsilent
