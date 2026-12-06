; Inno Setup 6 installer for the Kuzgun local Kokoro TTS server (000078, 000082).
;
; Thin per-user installer (~5 MB, no admin/UAC required):
;   - Installs bundled scripts\install.ps1 into %LOCALAPPDATA%\Kuzgun Local Server
;   - Runs it during setup to install uv (if missing), kuzgun-server, and the
;     HKCU\...\Run login service (hidden pythonw.exe; enabled by default, opt-outable)
;   - Registers in Windows Installed Apps / Add or Remove Programs so
;     uninstalling stops the background server and removes kuzgun-server cleanly
;
; Build on Windows with Inno Setup 6:
;   iscc /DAppVersion=0.1.0 installers\windows\kuzgun-server.iss

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif

[Setup]
AppId={{8F2A91B4-4E53-4A6A-9E71-3F9A1D7B2C08}
AppName=Kuzgun Local Server
AppVersion={#AppVersion}
AppPublisher=Kuzgun
AppPublisherURL=https://github.com/umutakin-dev/kuzgun
AppSupportURL=https://github.com/umutakin-dev/kuzgun/issues
DefaultDirName={autopf}\Kuzgun Local Server
DefaultGroupName=Kuzgun Local Server
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
; Inno Setup 6.7+ enables Windows RedirectionGuard by default and child
; processes spawned from [Run] inherit it. That blocks non-admin symlinks such
; as Hugging Face Hub's cached model snapshots (OSError Errno 22) in the
; background server started at the end of setup (000080). This installer is
; per-user (PrivilegesRequired=lowest), so junction privilege escalation does
; not apply.
RedirectionGuard=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
OutputDir=..\..\dist\installers
OutputBaseFilename=KuzgunServer-Setup-{#AppVersion}
UninstallDisplayName=Kuzgun Local Server

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
FinishedLabel=Setup has finished installing [name].%n%nThe local Kokoro TTS server is running in the background and will start automatically whenever you sign in — no need to open anything. Click Finish to exit Setup.

[Tasks]
Name: "autostart"; Description: "Start the local TTS server automatically when I sign in"
Name: "alllanguages"; Description: "Include Japanese and Mandarin Chinese voices (extra download)"; Flags: unchecked
Name: "cpuonly"; Description: "Use smaller CPU-only PyTorch (~200 MB instead of ~2.6 GB CUDA)"; Flags: unchecked

[Files]
Source: "..\..\scripts\install.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "status.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Check Kuzgun Server Status"; Filename: "{app}\status.cmd"
Name: "{group}\Uninstall Kuzgun Local Server"; Filename: "{uninstallexe}"

[Code]
function InstallScriptArgs(Param: string): string;
var
  Args: string;
begin
  Args := '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\install.ps1') + '"'
        + ' -LogFile "' + ExpandConstant('{localappdata}\kuzgun-server\installer.log') + '"';
  if not WizardIsTaskSelected('autostart') then
    Args := Args + ' -NoService';
  if WizardIsTaskSelected('alllanguages') then
    Args := Args + ' -AllLanguages';
  if WizardIsTaskSelected('cpuonly') then
    Args := Args + ' -Cpu';
  Result := Args;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and (not WizardIsTaskSelected('autostart')) then
  begin
    WizardForm.FinishedLabel.Caption :=
      'Setup has finished installing Kuzgun Local Server.' + #13#10 + #13#10 +
      'Start at sign-in was not enabled. Run "kuzgun-server" whenever you want to start the server manually, ' +
      'or run "kuzgun-server install-service" later to enable start at sign-in.' + #13#10 + #13#10 +
      'Click Finish to exit Setup.';
  end;
end;

[Run]
Filename: "powershell.exe"; Parameters: "{code:InstallScriptArgs}"; StatusMsg: "Installing uv, Kokoro TTS server, and login service (this may take a few minutes)..."; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install.ps1"" -Uninstall"; RunOnceId: "UninstallKuzgunServer"; Flags: runhidden waituntilterminated
