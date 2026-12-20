; Copyright (c) Microsoft Corporation. Licensed under the MIT License.
; Compile with ISCC /DPayload=... /DReleaseVersion=... /O... codenith-user.iss
#ifndef Payload
  #error A verified Windows x64 package directory is required
#endif
#ifndef ReleaseVersion
  #error Supply the release version read from product.json
#endif
[Setup]
AppId={{23C578D7-BF31-53DB-A78A-106650429038}
AppName=Codenith
AppVersion={#ReleaseVersion}
AppPublisher=Codenith
AppPublisherURL=https://github.com/0xaditya-sys/pascal.codes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Codenith
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\Codenith.exe
OutputBaseFilename=Codenith-{#ReleaseVersion}-user-setup-x64
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=no
CloseApplications=yes
RestartApplications=no
SetupLogging=yes
DisableDirPage=auto
ChangesAssociations=no

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "\data\*"

[Icons]
Name: "{userprograms}\Codenith"; Filename: "{app}\Codenith.exe"; WorkingDir: "{app}"; AppUserModelID: "Codenith.Desktop"
Name: "{userdesktop}\Codenith"; Filename: "{app}\Codenith.exe"; WorkingDir: "{app}"; AppUserModelID: "Codenith.Desktop"; Tasks: desktopicon

[Run]
Filename: "{app}\Codenith.exe"; Description: "Launch Codenith"; Flags: postinstall nowait skipifsilent

[Code]
function HasFiles(const Directory: String): Boolean;
var
  Entry: TFindRec;
begin
  Result := False;
  if FindFirst(AddBackslash(Directory) + '*', Entry) then
  try
    repeat
      if (Entry.Name <> '.') and (Entry.Name <> '..') then
      begin
        Result := True;
        Break;
      end;
    until not FindNext(Entry);
  finally
    FindClose(Entry);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Destination: String;
  Existing: String;
begin
  Result := '';
  Destination := RemoveBackslashUnlessRoot(ExpandConstant('{app}'));
  if DirExists(Destination) and HasFiles(Destination) then
  begin
    if (not RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{23C578D7-BF31-53DB-A78A-106650429038}_is1', 'InstallLocation', Existing))
       or (CompareText(RemoveBackslashUnlessRoot(Existing), Destination) <> 0)
       or (not FileExists(Destination + '\Codenith.exe'))
       or DirExists(Destination + '\data') then
      Result := 'Choose an empty folder or your existing Codenith user installation. Portable installations must stay separate.';
  end;
end;
