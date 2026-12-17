!macro RequireAppClosed ALLOW_GRACEFUL_SHUTDOWN
  !define AppCheckId ${__LINE__}
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $R1 0
    StrCpy $R2 20
    check_running_${AppCheckId}:
    !insertmacro RestartManager_StartSession $R0
    ${If} $R0 == ""
      Abort "$(taengInstallFailed)"
    ${EndIf}
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(i R0, *i 0, *i 0, p 0, *i 0) i.r0'
    ${EndIf}
    !if "${ALLOW_GRACEFUL_SHUTDOWN}" == "yes"
      ${If} $0 = 234 ; ERROR_MORE_DATA: at least one process is using the executable.
      ${AndIf} $R1 = 0
      ${AndIf} $RegisteredDirectory == $INSTDIR
      ${AndIf} $CooperativeUpdate != 1
      ${AndIfNot} ${Silent}
        StrCpy $R1 1
        MessageBox MB_OKCANCEL|MB_ICONQUESTION "$(taengCloseAppAndContinue)" /SD IDCANCEL IDOK close_running_${AppCheckId}
        !insertmacro RestartManager_EndSession $R0
        SetErrorLevel 1
        Abort
        close_running_${AppCheckId}:
        ; RM_PROCESS_INFO contains no pointers and is 668 bytes for the Windows SDK ABI.
        ; Automate closure only when the only listed owner is the installed app.
        System::Alloc 668
        Pop $3
        ${If} $3 <> 0
          System::Call 'RSTRTMGR::RmGetList(i R0, *i .r7, *i 1 .r2, p r3, *i 0) i.r4'
          ${If} $4 = 0
          ${AndIf} $2 = 1
            System::Call '*$3(i .r4)'
            System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i r4) p.r8'
            ${If} $8 P<> 0
              System::Call 'kernel32::QueryFullProcessImageNameW(p r8, i 0, w .r5, *i ${NSIS_MAX_STRLEN}) i.r6'
              System::Call 'kernel32::GetCurrentProcessId() i.r7'
              System::Call 'kernel32::ProcessIdToSessionId(i r7, *i.r7) i.r9'
              ${If} $6 != 0
              ${AndIf} $9 != 0
              ${AndIf} $5 == "$INSTDIR\${MAINBINARYNAME}.exe"
                System::Call 'kernel32::ProcessIdToSessionId(i r4, *i.r5) i.r6'
                ${If} $6 != 0
                ${AndIf} $5 = $7
                  !insertmacro RestartManager_EndSession $R0
                  ; Use the app's normal exit path even for a hidden tray window.
                  System::Call 'kernel32::OpenEventW(i 2, i 0, w "Local\TaenggeuPet.Quit.$4") p.r5'
                  ${If} $5 P<> 0
                    System::Call 'kernel32::SetEvent(p r5)'
                    System::Call 'kernel32::CloseHandle(p r5)'
                  ${Else}
                    ; Legacy apps: register only the verified RM_UNIQUE_PROCESS
                    ; (PID + creation time), never all owners of a file.
                    !insertmacro RestartManager_StartSession $R0
                    ${If} $R0 != ""
                      System::Call 'RSTRTMGR::RmRegisterResources(i R0, i 0, p 0, i 1, p r3, i 0, p 0) i.r0'
                      ${If} $0 = 0
                        System::Call 'RSTRTMGR::RmShutdown(i R0, i 0, p 0)'
                      ${EndIf}
                      !insertmacro RestartManager_EndSession $R0
                    ${EndIf}
                  ${EndIf}
                  System::Free $3
                  System::Call 'kernel32::WaitForSingleObject(p r8, i 10000)'
                  System::Call 'kernel32::CloseHandle(p r8)'
                  Goto check_running_${AppCheckId}
                ${EndIf}
              ${EndIf}
              System::Call 'kernel32::CloseHandle(p r8)'
            ${EndIf}
          ${EndIf}
          System::Free $3
        ${EndIf}
      ${EndIf}
    !endif
    !insertmacro RestartManager_EndSession $R0
    ${If} $0 = 234
      ${If} $CooperativeUpdate = 1
        ${If} $R2 > 0
          IntOp $R2 $R2 - 1
          Sleep 250
          Goto check_running_${AppCheckId}
        ${EndIf}
        SetErrorLevel 4
        Abort "$(taengCloseApp)"
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(taengCloseApp)" /SD IDCANCEL IDRETRY check_running_${AppCheckId}
      SetErrorLevel 1
      Abort
    ${ElseIf} $0 != 0
      Abort "$(taengInstallFailed)"
    ${EndIf}
  ${EndIf}
  !undef AppCheckId
!macroend

Var InstallScope
Var FailureStage
Var FailureCode
Var FailureHint
Var FailureDetail

; Never include a directory, registry value, SID, PID or command line.
Function ReportFailure
  StrCpy $FailureDetail "TGP/$InstallScope/$FailureStage/$FailureCode"
  DetailPrint "$FailureDetail"
  System::Call 'kernel32::OutputDebugStringW(w "$FailureDetail")'
  MessageBox MB_OK|MB_ICONSTOP "$FailureHint$\r$\n$FailureDetail" /SD IDOK
FunctionEnd

; Restart Manager can miss non-process locks. Probe delete sharing without
; truncating anything. Test the uninstaller before requesting app shutdown.
!macro RequireReplaceable NAME STAGE
  !define ProbeId ${__LINE__}
  StrCpy $R2 20
  probe_${ProbeId}:
  ${If} ${FileExists} "$INSTDIR\${NAME}"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${NAME}", i 0x10000, i 7, p 0, i 3, i 0x200000, p 0) p.r0 ?e'
    Pop $1
    ${If} $0 P= -1
      ; A scanner or a pending delete can briefly deny DELETE as well.
      ${If} $1 = 5
      ${OrIf} $1 = 32
      ${OrIf} $1 = 33
        ${If} $R2 > 0
          IntOp $R2 $R2 - 1
          Sleep 250
          Goto probe_${ProbeId}
        ${EndIf}
      ${EndIf}
      StrCpy $FailureStage "delete-${STAGE}"
      StrCpy $FailureCode $1
      ${If} $1 != 32
      ${AndIf} $1 != 33
        StrCpy $FailureHint "$(taengReplace)"
        Call ReportFailure
        SetErrorLevel 2
        Abort
      ${EndIf}
      StrCpy $R2 20
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(taengCloseApp) [TGP/$InstallScope/$FailureStage/$1]" /SD IDCANCEL IDRETRY probe_${ProbeId}
      SetErrorLevel 1
      ${If} $CooperativeUpdate = 1
        SetErrorLevel 4
      ${EndIf}
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
  !undef ProbeId
!macroend

!macro CheckInstallFile NAME
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${NAME}") i.r4 ?e'
  Pop $FailureCode
  ${If} $4 != -1
    StrCpy $FailureCode 0
    IntOp $5 $4 & 0x410
    ${If} $5 != 0
    ${OrIf} $RegisteredDirectory == ""
      Goto directory_invalid
    ${EndIf}
    IntOp $5 $4 & 1 ; FILE_ATTRIBUTE_READONLY
    ${If} $5 != 0
      StrCpy $FailureHint "$(taengReplace)"
      StrCpy $FailureStage "readonly-${NAME}"
      Goto directory_invalid
    ${EndIf}
  ${ElseIf} $FailureCode != 2
  ${AndIf} $FailureCode != 3
    Goto directory_invalid
  ${EndIf}
!macroend
Var MachineDirectory
Var RegisteredDirectory
Var LocationValid
Var ScopeAllUsers
Var ElevatedStage
Var CooperativeUpdate
Var UpdatePid
Var UpdateNonce
Var AppProcess
Var AppImage
Var Parameters
Var ElevationFile
Var ElevationArguments
Var ElevationStatus

; NSIS emits a 32-bit installer stub for an x64 app. SHELLEXECUTEINFOW is
; 60 bytes in that stub. NOCLOSEPROCESS lets the caller observe the real result.
!macro TaengElevation PREFIX
Function ${PREFIX}ElevateAndWait
  System::Call '*( &w${NSIS_MAX_STRLEN} "$ElevationFile") p.r1'
  System::Call '*( &w${NSIS_MAX_STRLEN} "$ElevationArguments") p.r2'
  System::Call '*( &w6 "runas") p.r3'
  System::Call '*(i 60, i 0x440, p $HWNDPARENT, p r3, p r1, p r2, p 0, i 1, p 0, p 0, p 0, p 0, i 0, p 0, p 0) p.r4'
  System::Call 'shell32::ShellExecuteExW(p r4) i.r5 ?e'
  Pop $6
  StrCpy $ElevationStatus 2
  ${If} $5 != 0
    System::Call '*$4(i, i, p, p, p, p, p, i, p, p, p, p, i, p, p.r7)'
    ${If} $7 P<> 0
      System::Call 'kernel32::WaitForSingleObject(p r7, i -1) i.r5'
      ${If} $5 = 0
        System::Call 'kernel32::GetExitCodeProcess(p r7, *i.r6) i.r5'
        ${If} $5 != 0
          StrCpy $ElevationStatus $6
        ${EndIf}
      ${EndIf}
      System::Call 'kernel32::CloseHandle(p r7)'
    ${EndIf}
  ${ElseIf} $6 = 1223 ; ERROR_CANCELLED (UAC declined)
    StrCpy $ElevationStatus 1
  ${EndIf}
  System::Free $1
  System::Free $2
  System::Free $3
  System::Free $4
FunctionEnd
!macroend
!insertmacro TaengElevation ""
!insertmacro TaengElevation "un."

!macro NormalizeDirectory VALUE
  StrCpy $3 ${VALUE} 1
  StrCpy $4 ${VALUE} 1 -1
  ${If} $3 == '"'
  ${AndIf} $4 == '"'
    StrCpy ${VALUE} ${VALUE} -1 1
  ${EndIf}
  StrCpy $3 ${VALUE} 1 -1
  ${If} $3 == "\"
    StrCpy ${VALUE} ${VALUE} -1
  ${EndIf}
!macroend

; Match the location and uninstall command. Interactive setup can repair a
; partially removed installation. Cooperative updates require both files.
; Tauri v0.1.0 wrote these values without a scope marker.
Function ReadRegisteredDirectory
  StrCpy $RegisteredDirectory ""
  ReadRegStr $0 SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $1 SHCTX "${UNINSTKEY}" "InstallLocation"
  ReadRegStr $2 SHCTX "${UNINSTKEY}" "UninstallString"
  ; A publisher preference alone survives uninstall. An uninstall record,
  ; however, must never silently fall through to a parallel fresh install.
  ReadRegStr $3 SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${If} $1 == ""
  ${AndIf} $2 == ""
  ${AndIf} $3 == ""
    Return
  ${EndIf}
  ${If} $InstallScope == AllUsers
    ReadRegStr $3 SHCTX "${UNINSTKEY}" "AllUsers"
    ${If} $3 != "1"
      Goto registration_invalid
    ${EndIf}
  ${EndIf}
  ; Strip only paired quotes and one trailing separator. Never expand
  ; variables, resolve aliases or parse arguments from UninstallString.
  !insertmacro NormalizeDirectory $0
  !insertmacro NormalizeDirectory $1
  ${If} $0 == ""
    StrCpy $0 $1
  ${EndIf}
  ${If} $2 == "$0\uninstall.exe"
    StrCpy $2 '"$2"'
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} $1 == $0
  ${AndIf} $2 == '"$0\uninstall.exe"'
    ; The filtered token may not be able to enumerate the machine path.
    ; Re-read HKLM and require real files in the elevated child.
    ${If} $InstallScope == AllUsers
    ${AndIf} $ElevatedStage != 1
      StrCpy $RegisteredDirectory $0
      Return
    ${EndIf}
    ${If} ${FileExists} "$0\uninstall.exe"
      ${If} $CooperativeUpdate != 1
      ${OrIf} ${FileExists} "$0\${MAINBINARYNAME}.exe"
        StrCpy $RegisteredDirectory $0
        Return
      ${EndIf}
    ${ElseIf} $CooperativeUpdate != 1
    ${AndIf} ${FileExists} "$0\${MAINBINARYNAME}.exe"
      StrCpy $RegisteredDirectory $0
      Return
    ${EndIf}
  ${EndIf}
  registration_invalid:
    StrCpy $FailureStage registration
    StrCpy $FailureCode 0
    StrCpy $FailureHint "$(taengRegistration)"
    Call ReportFailure
    Abort
FunctionEnd

Function InitInstall
  SetErrorLevel 2
  !insertmacro SetContext
  StrCpy $InstallScope CurrentUser
  StrCpy $MachineDirectory "$PROGRAMFILES64\${PRODUCTNAME}"
  ${GetParameters} $Parameters
  ${GetOptions} $Parameters "/TAENGELEVATED=" $0
  ${IfNot} ${Errors}
    System::Call 'shell32::IsUserAnAdmin() i.r1'
    ${If} $1 = 0
      Abort
    ${EndIf}
    StrCpy $LANGUAGE $0
    Call SetMachineTokenOwner
    StrCpy $ElevatedStage 1
  ${EndIf}

  ${GetOptions} $Parameters "/TAENGUPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $CooperativeUpdate 1
    StrCpy $UpdateMode 1
    StrCpy $PassiveMode 1
    ; Keep UAC visible, while the actual installation runs unattended.
    SetSilent silent
    Call ReadUpdateIdentity
  ${ElseIf} $ElevatedStage != 1
    Call ChooseInstallerLanguage
  ${EndIf}

  ; Current-user setup ignores /D. Machine setup can honor it only after
  ; the administrator check, and never passes it to the runas child.
  ${If} $ElevatedStage != 1
    SetShellVarContext current
    Call ReadRegisteredDirectory
    ${If} $RegisteredDirectory != ""
      ${If} $CooperativeUpdate != 1
      ${OrIf} $AppImage == "$RegisteredDirectory\${MAINBINARYNAME}.exe"
        StrCpy $INSTDIR $RegisteredDirectory
        Return
      ${EndIf}
    ${EndIf}
  ${EndIf}

  SetShellVarContext all
  StrCpy $InstallScope AllUsers
  Call ReadRegisteredDirectory
  ${If} $RegisteredDirectory != ""
    ${If} $CooperativeUpdate != 1
    ${OrIf} $AppImage == "$RegisteredDirectory\${MAINBINARYNAME}.exe"
      ${If} $ElevatedStage != 1
        Call ElevateInstaller
      ${EndIf}
      StrCpy $INSTDIR $RegisteredDirectory
      Return
    ${EndIf}
  ${EndIf}

  StrCpy $RegisteredDirectory ""
  ${If} $CooperativeUpdate = 1
    Abort
  ${EndIf}
  ${If} $ElevatedStage = 1
    ${GetOptions} $Parameters "/TAENGREQUIREEXISTING" $0
    ${IfNot} ${Errors}
      StrCpy $FailureStage registration-changed
      StrCpy $FailureCode 0
      StrCpy $FailureHint "$(taengRegistration)"
      Call ReportFailure
      Abort
    ${EndIf}
    ${If} $INSTDIR == ""
    ${OrIf} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"
      StrCpy $INSTDIR $MachineDirectory
    ${EndIf}
    Return
  ${EndIf}
  SetShellVarContext current
  StrCpy $InstallScope CurrentUser
  ; Preserve v0.1.0's Tauri current-user default.
  StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
FunctionEnd

Function SetMachineTokenOwner
  ; An elevated administrator may share their account SID with a filtered
  ; token. Give new machine files the Administrators group as their owner.
  System::Call 'advapi32::ConvertStringSidToSidW(w "S-1-5-32-544", *p.r0) i.r1'
  ${If} $1 = 0
    Abort
  ${EndIf}
  StrCpy $1 0
  System::Call 'kernel32::GetCurrentProcess() p.r2'
  System::Call 'advapi32::OpenProcessToken(p r2, i 0x80, *p.r3) i.r2'
  ${If} $2 != 0
    System::Call '*(p r0) p.r2'
    System::Call 'advapi32::SetTokenInformation(p r3, i 4, p r2, i 4) i.r1'
    System::Free $2
    System::Call 'kernel32::CloseHandle(p r3)'
  ${EndIf}
  System::Call 'kernel32::LocalFree(p r0)'
  ${If} $1 = 0
    Abort
  ${EndIf}
FunctionEnd

Function ElevateInstaller
  StrCpy $ElevationFile $EXEPATH
  StrCpy $ElevationArguments "/TAENGELEVATED=$LANGUAGE"
  ${If} $RegisteredDirectory != ""
    StrCpy $ElevationArguments "$ElevationArguments /TAENGREQUIREEXISTING"
  ${EndIf}
  ${If} ${Silent}
    StrCpy $ElevationArguments "$ElevationArguments /S"
  ${EndIf}
  ${If} $CooperativeUpdate = 1
    StrCpy $ElevationArguments "$ElevationArguments /TAENGUPDATE /TAENGPID=$UpdatePid /TAENGNONCE=$UpdateNonce"
  ${EndIf}
  HideWindow
  Call ElevateAndWait
  ${If} $ElevationStatus = 1
    MessageBox MB_OK|MB_ICONINFORMATION "$(taengCancelled)" /SD IDOK
  ${ElseIf} $ElevationStatus = 2
    MessageBox MB_OK|MB_ICONSTOP "$(taengInstallFailed)" /SD IDOK
  ${EndIf}
  SetErrorLevel $ElevationStatus
  Quit
FunctionEnd

Function ScopePage
  ${If} $PassiveMode = 1
  ${OrIf} $ElevatedStage = 1
  ${OrIf} $RegisteredDirectory != ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(taengScope)" "$(taengScopeDescription)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateRadioButton} 12u 18u -12u 12u "$(taengCurrentUser)"
  Pop $1
  ${NSD_Check} $1
  ${NSD_CreateRadioButton} 12u 42u -12u 12u "$(taengAllUsers)"
  Pop $ScopeAllUsers
  nsDialogs::Show
FunctionEnd

Function ScopePageLeave
  ${NSD_GetState} $ScopeAllUsers $0
  ${If} $0 = ${BST_CHECKED}
    Call ElevateInstaller
  ${EndIf}
FunctionEnd

Function DirectoryPagePre
  ${If} $PassiveMode = 1
  ${OrIf} $RegisteredDirectory != ""
    Abort
  ${EndIf}
FunctionEnd

Function ValidateDirectoryPage
  ; Only the known machine default may switch scope directly. Never pass
  ; an arbitrary user-selected path through an elevated command line.
  ${If} $InstallScope == CurrentUser
  ${AndIf} $RegisteredDirectory == ""
  ${AndIf} $INSTDIR == $MachineDirectory
    MessageBox MB_OKCANCEL|MB_ICONQUESTION "$(taengAllUsers)" /SD IDCANCEL IDOK machine_default
    Abort
    machine_default:
    Call ElevateInstaller
  ${EndIf}
  Call ValidateDirectory
  ${If} $LocationValid != 1
    Call ReportFailure
    Abort
  ${EndIf}
FunctionEnd

!macro ValidateLocalPath PREFIX STRPREFIX
Function ${PREFIX}ValidateLocalPath
  StrCpy $LocationValid 0
  ; Only absolute, canonical local-drive paths. Reject volume roots,
  ; device paths, directory junctions and symlinked installer files.
  StrCpy $0 $INSTDIR 2 1
  ${If} $0 != ":\"
    Return
  ${EndIf}
  StrLen $0 $INSTDIR
  ${If} $0 < 4
  ${OrIf} $0 > 230
    Return
  ${EndIf}
  StrCpy $0 $INSTDIR 3
  System::Call 'kernel32::GetDriveTypeW(w r0) i.r3'
  ${If} $3 != 3 ; DRIVE_FIXED
  ${AndIf} $3 != 2 ; DRIVE_REMOVABLE
    Return
  ${EndIf}
  StrCpy $3 3
  validate_characters:
    StrCpy $4 $INSTDIR 1 $3
    ${If} $4 != ""
      ${${STRPREFIX}StrLoc} $5 ':*?<>|/$\"' $4 ">"
      ${If} $5 != ""
        Return
      ${EndIf}
      IntOp $3 $3 + 1
      Goto validate_characters
    ${EndIf}
  ; NSIS GetFullPathName also looks up the final path component on disk.
  ; Validate the canonical spelling even when the destination is new.
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r4'
  ${If} $4 = 0
  ${OrIf} $4 >= ${NSIS_MAX_STRLEN}
    Return
  ${EndIf}
  ${If} $0 != $INSTDIR
    Return
  ${EndIf}
  StrCpy $LocationValid 1
FunctionEnd
!macroend
!insertmacro ValidateLocalPath "" ""
!insertmacro ValidateLocalPath "un." "Un"

Function ValidateDirectory
  StrCpy $FailureStage path
  StrCpy $FailureCode 0
  StrCpy $FailureHint "$(taengInvalidLocation)"
  ${If} $RegisteredDirectory != ""
    StrCpy $FailureHint "$(taengRegisteredPath)"
    ${If} $INSTDIR != $RegisteredDirectory
      StrCpy $LocationValid 0
      Return
    ${EndIf}
  ${EndIf}
  Call ValidateLocalPath
  ${If} $LocationValid != 1
    Return
  ${EndIf}
  StrCpy $LocationValid 0
  ${If} $InstallScope == "AllUsers"
    StrCpy $FailureStage machine-path
    StrCpy $FailureHint "$(taengTrust)"
    Call ValidateMachineDirectory
    ${If} $LocationValid != 1
      Return
    ${EndIf}
    StrCpy $LocationValid 0
  ${EndIf}
  StrCpy $1 "$INSTDIR"
  StrCpy $2 ""
  directory_ancestor:
    StrCpy $FailureStage ancestor
    StrLen $3 $1
    ${If} $3 > 3
      StrCpy $4 $1 1 -1
      ${If} $4 == "."
      ${OrIf} $4 == " "
        Return
      ${EndIf}
      System::Call 'ntdll::RtlIsDosDeviceName_U(w r1) i.r4'
      ${If} $4 != 0
        Return
      ${EndIf}
    ${EndIf}
    ${If} $InstallScope == "CurrentUser"
      ${If} $1 == "$WINDIR"
      ${OrIf} $1 == "$PROGRAMFILES64"
      ${OrIf} $1 == "$PROGRAMFILES32"
        Return
      ${EndIf}
    ${EndIf}
    System::Call 'kernel32::GetFileAttributesW(w r1) i.r4 ?e'
    Pop $6
    ${If} $4 != -1
      IntOp $5 $4 & 0x410
      ${If} $5 <> 0x10 ; Directory and no reparse point
        Return
      ${EndIf}
      ${If} $2 == ""
        StrCpy $2 $1
      ${EndIf}
    ${ElseIf} $6 != 2
    ${AndIf} $6 != 3
      StrCpy $FailureCode $6
      Return
    ${EndIf}
    ${If} $3 > 3
      ${GetParent} "$1" $1
      ${If} $1 == ""
        Return
      ${EndIf}
      StrLen $4 $1
      ${If} $4 = 2
        StrCpy $1 "$1\"
      ${EndIf}
      Goto directory_ancestor
    ${EndIf}
  ${If} $2 == ""
    Return
  ${EndIf}
  StrCpy $FailureStage target-app
  !insertmacro CheckInstallFile "${MAINBINARYNAME}.exe"
  StrCpy $FailureStage target-uninstaller
  !insertmacro CheckInstallFile "uninstall.exe"

  ; CREATE_NEW + DELETE_ON_CLOSE tests both rights on one handle. No
  ; close/reopen race with scanners, no deletion of a substituted name.
  StrCpy $FailureStage probe
  StrCpy $FailureHint "$(taengWrite)"
  System::Call 'kernel32::GetCurrentProcessId() i.r3'
  StrCpy $5 10
  probe_create:
    System::Call 'kernel32::GetTickCount() i.r4'
    IntFmt $4 "%08X" $4
    StrCpy $0 "$2\tgp-$3-$4.tmp"
    System::Call 'kernel32::CreateFileW(w r0, i 0x40010000, i 0, p 0, i 1, i 0x04000000, p 0) p.r1 ?e'
    Pop $FailureCode
    ${If} $1 P= -1
      ${If} $FailureCode = 80
      ${OrIf} $FailureCode = 32
      ${OrIf} $FailureCode = 33
      ${OrIf} $FailureCode = 5
        IntOp $5 $5 - 1
        ${If} $5 > 0
          Sleep 100
          Goto probe_create
        ${EndIf}
      ${EndIf}
      Return
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1) i.r4 ?e'
    Pop $FailureCode
    ${If} $4 = 0
      Return
    ${EndIf}
  StrCpy $LocationValid 1
  directory_invalid:
FunctionEnd

!macro MachinePathValidation PREFIX
Function ${PREFIX}ValidateMachineDirectory
  Call ${PREFIX}ValidateLocalPath
  ${If} $LocationValid != 1
    Return
  ${EndIf}
  StrCpy $LocationValid 0
  StrCpy $0 $INSTDIR 1 -1
  ${If} $0 == "\"
    Return
  ${EndIf}
  StrCpy $R1 $INSTDIR 3
  System::Call 'kernel32::GetDriveTypeW(w R1) i.r0'
  ${If} $0 != 3
    Return
  ${EndIf}
  System::Call 'kernel32::GetVolumeInformationW(w R1, p 0, i 0, p 0, p 0, *i.r1, p 0, i 0) i.r0'
  IntOp $1 $1 & 8 ; FILE_PERSISTENT_ACLS
  ${If} $0 = 0
  ${OrIf} $1 = 0
    Return
  ${EndIf}
  StrCpy $R2 3
  StrCpy $R3 0 ; No protected directory below the volume root yet.
  machine_component:
    StrCpy $FailureStage machine-component
    StrCpy $0 $INSTDIR 1 $R2
    ${If} $0 == "\"
    ${OrIf} $0 == ""
      StrCpy $R1 $INSTDIR $R2
      StrCpy $1 $R1 1 -1
      ${If} $1 == "."
      ${OrIf} $1 == " "
        Return
      ${EndIf}
      System::Call 'ntdll::RtlIsDosDeviceName_U(w R1) i.r1'
      ${If} $1 != 0
        Return
      ${EndIf}
    ${ElseIf} $R2 != 3
      Goto machine_next_component
    ${EndIf}

    ; Check the root before resolving any descendants. Every later
    ; component is checked before Windows can traverse through it.
    System::Call 'kernel32::GetFileAttributesW(w R1) i.r1 ?e'
    Pop $2
    ${If} $1 = -1
      ${If} $R3 != 1
        Return
      ${EndIf}
      ${If} $2 != 2
      ${AndIf} $2 != 3
        StrCpy $FailureCode $2
        Return
      ${EndIf}
    ${Else}
      IntOp $1 $1 & 0x410
      ${If} $1 <> 0x10
        Return
      ${EndIf}
      Call ${PREFIX}CheckMachineAcl
      ${If} $R4 != 1
        Return
      ${EndIf}
      ${If} $R2 > 3
        StrCpy $R3 1
      ${EndIf}
    ${EndIf}
    machine_next_component:
    StrCpy $0 $INSTDIR 1 $R2
    ${If} $0 != ""
      IntOp $R2 $R2 + 1
      Goto machine_component
    ${EndIf}

  StrCpy $FailureStage inheritance
  ${If} $R5 != 1
    Return
  ${EndIf}
  StrCpy $R1 "$INSTDIR\${MAINBINARYNAME}.exe"
  Call ${PREFIX}CheckMachineFile
  ${If} $R4 != 1
    Return
  ${EndIf}
  StrCpy $R1 "$INSTDIR\uninstall.exe"
  Call ${PREFIX}CheckMachineFile
  StrCpy $LocationValid $R4
FunctionEnd

Function ${PREFIX}CheckMachineFile
  StrCpy $FailureStage machine-file
  StrCpy $R4 0
  System::Call 'kernel32::GetFileAttributesW(w R1) i.r0 ?e'
  Pop $1
  ${If} $0 = -1
    ${If} $1 = 2
    ${OrIf} $1 = 3
      StrCpy $R4 1
    ${Else}
      StrCpy $FailureCode $1
    ${EndIf}
    Return
  ${EndIf}
  IntOp $0 $0 & 0x410
  ${If} $0 = 0
    Call ${PREFIX}CheckMachineAcl
    ${If} $R4 = 1
      StrCpy $FailureStage links
      ; In-place file writes must not affect another hard link.
      StrCpy $R4 0
      System::Call 'kernel32::CreateFileW(w R1, i 0x80, i 7, p 0, i 3, i 0x200000, p 0) p.r0'
      ${If} $0 P<> -1
        System::Alloc 52
        Pop $1
        System::Call 'kernel32::GetFileInformationByHandle(p r0, p r1) i.r2'
        ${If} $2 != 0
          IntOp $3 $1 + 40 ; BY_HANDLE_FILE_INFORMATION.nNumberOfLinks
          System::Call '*$3(i.r2)'
          ${If} $2 = 1
            StrCpy $R4 1
          ${EndIf}
        ${EndIf}
        System::Free $1
        System::Call 'kernel32::CloseHandle(p r0)'
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

; Enforce a fail-closed allowlist for ownership and write-capable ACEs.
; Deny ACEs cannot grant access. CREATOR OWNER is safe only as an
; inheritance placeholder in a directory that already restricts creation.
Function ${PREFIX}CheckMachineAcl
  StrCpy $FailureStage acl-read
  StrCpy $R4 0
  StrCpy $R5 0
  System::Call 'advapi32::GetNamedSecurityInfoW(w R1, i 1, i 5, *p.r0, p 0, *p.r1, p 0, *p.r2) i.r3'
  ${If} $3 != 0
    StrCpy $FailureCode $3
    Return
  ${EndIf}
  StrCpy $FailureStage owner
  ${If} $0 P= 0
  ${OrIf} $1 P= 0
    Goto machine_acl_done
  ${EndIf}
  Call ${PREFIX}IsTrustedMachineSid
  ${If} $4 != 1
    Goto machine_acl_done
  ${EndIf}

  StrCpy $FailureStage acl-write
  ; Delete and ACL/owner changes, generic write/all, and file write rights.
  StrCpy $8 0x500D0156
  ${If} $R2 = 3
    ; A volume root may allow creating siblings of an existing protected
    ; parent. It must still prevent untrusted removal of that parent.
    StrCpy $8 0x500D0150
  ${EndIf}
  System::Call '*$1(&i2, &i2, &i2.r5)'
  StrCpy $6 0
  machine_acl_ace:
    ${If} $6 >= $5
      StrCpy $R4 1
      Goto machine_acl_done
    ${EndIf}
    System::Call 'advapi32::GetAce(p r1, i r6, *p.r7) i.r3'
    ${If} $3 = 0
      Goto machine_acl_done
    ${EndIf}
    System::Call '*$7(&i1.r3, &i1.r9, &i2, i.r4)'
    ${If} $3 = 1 ; ACCESS_DENIED_ACE_TYPE
      Goto machine_acl_next
    ${EndIf}
    StrCpy $R6 $9
    IntOp $9 $9 & 8 ; INHERIT_ONLY_ACE
    ${If} $R2 = 3
    ${AndIf} $9 != 0
      Goto machine_acl_next
    ${EndIf}
    ${If} $3 != 0 ; ACCESS_ALLOWED_ACE_TYPE
      Goto machine_acl_done
    ${EndIf}
    IntOp $4 $4 & $8
    ${If} $4 != 0
      IntOp $0 $7 + 8
      Call ${PREFIX}IsTrustedMachineSid
      ${If} $4 = 1
        ; Track propagating object/container ACEs so Windows never falls
        ; back to the token's default DACL when creating install files.
        IntOp $R6 $R6 & 7
        ${If} $R6 = 3
          StrCpy $R5 1
        ${EndIf}
      ${Else}
        ${If} $4 != 2
        ${OrIf} $9 = 0
          Goto machine_acl_done
        ${EndIf}
      ${EndIf}
    ${EndIf}
    machine_acl_next:
    IntOp $6 $6 + 1
    Goto machine_acl_ace

  machine_acl_done:
  System::Call 'kernel32::LocalFree(p r2)'
FunctionEnd

Function ${PREFIX}IsTrustedMachineSid
  StrCpy $4 0
  System::Call 'advapi32::ConvertSidToStringSidW(p r0, *p.r3) i.r4'
  ${If} $4 = 0
    Return
  ${EndIf}
  System::Call '*$3(&w192.r4)'
  System::Call 'kernel32::LocalFree(p r3)'
  ${If} $4 == "S-1-5-18" ; SYSTEM
  ${OrIf} $4 == "S-1-5-32-544" ; BUILTIN\Administrators
  ${OrIf} $4 == "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464" ; TrustedInstaller
    StrCpy $4 1
  ${ElseIf} $4 == "S-1-3-0" ; CREATOR OWNER
    StrCpy $4 2
  ${Else}
    StrCpy $4 0
  ${EndIf}
FunctionEnd
!macroend
!insertmacro MachinePathValidation ""
!insertmacro MachinePathValidation "un."

Function CheckInstalledVersion
  !if "${ALLOWDOWNGRADES}" == "false"
    ${If} $RegisteredDirectory != ""
      ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
      nsis_tauri_utils::SemverCompare "${VERSION}" $0
      Pop $0
      ${If} $0 = -1
        MessageBox MB_OK|MB_ICONSTOP "$(silentDowngrades)" /SD IDOK
        Abort
      ${EndIf}
    ${EndIf}
  !endif
FunctionEnd

; Verify the PID and nonce before passing either argument to runas. Match
; the process image against a live registry record before opening the event.
Function ReadUpdateIdentity
  ${GetOptions} $Parameters "/TAENGPID=" $UpdatePid
  ${If} ${Errors}
    Abort
  ${EndIf}
  ${GetOptions} $Parameters "/TAENGNONCE=" $UpdateNonce
  ${If} ${Errors}
    Abort
  ${EndIf}
  StrLen $0 $UpdateNonce
  ${If} $0 != 32
    Abort
  ${EndIf}
  StrCpy $1 0
  verify_hex:
    StrCpy $2 $UpdateNonce 1 $1
    ${StrLoc} $3 "0123456789abcdefABCDEF" $2 ">"
    ${If} $3 == ""
      Abort
    ${EndIf}
    IntOp $1 $1 + 1
    IntCmp $1 32 verify_pid verify_hex invalid_identity
  verify_pid:
    StrLen $0 $UpdatePid
    ${If} $0 = 0
    ${OrIf} $0 > 10
      Abort
    ${EndIf}
    StrCpy $1 0
  verify_digit:
    StrCpy $2 $UpdatePid 1 $1
    ${StrLoc} $3 "0123456789" $2 ">"
    ${If} $3 == ""
      Abort
    ${EndIf}
    IntOp $1 $1 + 1
    StrLen $0 $UpdatePid
    IntCmp $1 $0 open_process verify_digit invalid_identity
  open_process:
    StrLen $0 $UpdatePid
    ${If} $0 = 10
      System::Call 'kernel32::CompareStringOrdinal(w "$UpdatePid", i -1, w "4294967295", i -1, i 0) i.r0'
      ${If} $0 = 3
        Abort
      ${EndIf}
    ${EndIf}
    ; QUERY_LIMITED_INFORMATION | SYNCHRONIZE. Keep the handle to prevent
    ; reusing the PID for a different process between preflight and waiting.
    System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i $UpdatePid) p.s'
    Pop $AppProcess
    ${If} $AppProcess P= 0
    ${AndIf} $ElevatedStage = 1
      Call OpenOtherUserProcess
    ${EndIf}
    ${If} $AppProcess P= 0
      Abort
    ${EndIf}
    System::Call 'kernel32::ProcessIdToSessionId(i $UpdatePid, *i.r0) i.r1'
    ${If} $1 = 0
      Abort
    ${EndIf}
    System::Call 'kernel32::GetCurrentProcessId() i.r2'
    System::Call 'kernel32::ProcessIdToSessionId(i r2, *i.r3) i.r1'
    ${If} $1 = 0
    ${OrIf} $3 != $0
      Abort
    ${EndIf}
    System::Call 'kernel32::QueryFullProcessImageNameW(p $AppProcess, i 0, w .r0, *i ${NSIS_MAX_STRLEN}) i.r1'
    ${If} $1 = 0
      Abort
    ${EndIf}
    StrCpy $AppImage $0
    Return
  invalid_identity:
    Abort
FunctionEnd

; With over-the-shoulder UAC, the app may run under a different user's
; process DACL. Enable the elevated token's debug privilege only while
; opening the query/synchronize handle, then immediately restore it.
Function OpenOtherUserProcess
  System::Call 'kernel32::GetCurrentProcess() p.r0'
  System::Call 'advapi32::OpenProcessToken(p r0, i 0x28, *p.r1) i.r2'
  ${If} $2 = 0
    Return
  ${EndIf}
  System::Alloc 16
  Pop $3
  System::Alloc 16
  Pop $4
  IntOp $5 $3 + 4
  System::Call 'advapi32::LookupPrivilegeValueW(p 0, w "SeDebugPrivilege", p r5) i.r2'
  ${If} $2 != 0
    System::Call '*$3(i 1)'
    IntOp $5 $3 + 12
    System::Call '*$5(i 2)'
    System::Call 'advapi32::AdjustTokenPrivileges(p r1, i 0, p r3, i 16, p r4, *i.r5) i.r2 ?e'
    Pop $5
    ${If} $2 != 0
    ${AndIf} $5 = 0
      System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i $UpdatePid) p.s'
      Pop $AppProcess
      System::Call 'advapi32::AdjustTokenPrivileges(p r1, i 0, p r4, i 0, p 0, p 0) i.r2'
      ${If} $2 = 0
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  System::Free $3
  System::Free $4
  System::Call 'kernel32::CloseHandle(p r1)'
FunctionEnd

Function NotifyAndWait
  System::Call 'kernel32::OpenEventW(i 2, i 0, w "Local\TaenggeuPet.UpdateReady.$UpdateNonce") p.r0'
  ${If} $0 P= 0
    Abort
  ${EndIf}
  System::Call 'kernel32::SetEvent(p r0) i.r1'
  System::Call 'kernel32::CloseHandle(p r0)'
  ${If} $1 = 0
    Abort
  ${EndIf}
  System::Call 'kernel32::WaitForSingleObject(p $AppProcess, i 30000) i.r0'
  System::Call 'kernel32::CloseHandle(p $AppProcess)'
  ${If} $0 != 0
    SetErrorLevel 4
    Abort
  ${EndIf}
FunctionEnd

Function un.InitScope
  !insertmacro SetContext
  SetErrorLevel 2
  StrCpy $InstallScope CurrentUser
  ReadRegStr $0 HKLM "${MANUPRODUCTKEY}" ""
  ReadRegStr $1 HKLM "${UNINSTKEY}" "AllUsers"
  ReadRegStr $2 HKLM "${UNINSTKEY}" "InstallLocation"
  ReadRegStr $3 HKLM "${UNINSTKEY}" "UninstallString"
  ${If} $0 == $INSTDIR
  ${AndIf} $1 == "1"
  ${AndIf} $2 == '$\"$INSTDIR$\"'
  ${AndIf} $3 == '$\"$INSTDIR\uninstall.exe$\"'
    Call un.ValidateMachineDirectory
    ${If} $LocationValid != 1
      Abort
    ${EndIf}
    System::Call 'shell32::IsUserAnAdmin() i.r0'
    ${If} $0 = 0
      StrCpy $ElevationFile "$INSTDIR\uninstall.exe"
      StrCpy $ElevationArguments ""
      ${If} ${Silent}
        StrCpy $ElevationArguments "/S"
      ${EndIf}
      Call un.ElevateAndWait
      SetErrorLevel $ElevationStatus
      Quit
    ${EndIf}
    SetShellVarContext all
    StrCpy $InstallScope AllUsers
  ${EndIf}
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "Installer Language"
  ${If} $0 != ""
    StrCpy $LANGUAGE $0
  ${EndIf}
  SetErrorLevel 0
FunctionEnd

Function un.InstallCancelled
  SetErrorLevel 1
FunctionEnd
!macro TaengLanguages
  LangString taengCancelled ${LANG_ENGLISH} "Setup cancelled. Reopen setup to retry."
  LangString taengScope ${LANG_ENGLISH} "Installation scope"
  LangString taengScopeDescription ${LANG_ENGLISH} "Choose who can use TaenggeuPet."
  LangString taengCurrentUser ${LANG_ENGLISH} "Only me"
  LangString taengAllUsers ${LANG_ENGLISH} "All users (administrator approval required)"
  LangString taengRegistration ${LANG_ENGLISH} "Installation records disagree or files are missing. Ask support to verify the original installation before retrying."
  LangString taengRegisteredPath ${LANG_ENGLISH} "Check the original drive and folder. Avoid links and protected user destinations."
  LangString taengTrust ${LANG_ENGLISH} "Ask an administrator to verify the machine folder owner, permissions and links. Do not grant broad access."
  LangString taengWrite ${LANG_ENGLISH} "Check free space and permission to create and delete files in the installation folder."
  LangString taengReplace ${LANG_ENGLISH} "Close the app and check read-only attributes and replacement permissions before retrying."
  LangString taengInvalidLocation ${LANG_ENGLISH} "Choose a writable folder reserved for TaenggeuPet."
  LangString taengCloseAppAndContinue ${LANG_ENGLISH} "Close TaenggeuPet and continue the update?"
  LangString taengCloseApp ${LANG_ENGLISH} "Close TaenggeuPet, then select Retry."
  LangString taengInstallFailed ${LANG_ENGLISH} "TaenggeuPet setup could not finish."
  LangString taengCancelled ${LANG_SIMPCHINESE} "已取消安装。如需重试，请重新打开安装程序。"
  LangString taengScope ${LANG_SIMPCHINESE} "安装范围"
  LangString taengScopeDescription ${LANG_SIMPCHINESE} "请选择哪些用户可以使用泰蛋。"
  LangString taengCurrentUser ${LANG_SIMPCHINESE} "仅当前用户"
  LangString taengAllUsers ${LANG_SIMPCHINESE} "所有用户（需要管理员授权）"
  LangString taengRegistration ${LANG_SIMPCHINESE} "安装记录不一致或文件缺失。请联系支持人员核实原安装，暂勿另装。"
  LangString taengRegisteredPath ${LANG_SIMPCHINESE} "请检查原磁盘和目录是否可用，避免链接或受保护的个人安装路径。"
  LangString taengTrust ${LANG_SIMPCHINESE} "请管理员核实全机目录和文件的所有者、权限及链接。请勿开放写入权限。"
  LangString taengWrite ${LANG_SIMPCHINESE} "请检查磁盘空间及安装目录的文件创建和删除权限。"
  LangString taengReplace ${LANG_SIMPCHINESE} "请退出泰蛋，检查文件只读属性和替换权限后重试。"
  LangString taengInvalidLocation ${LANG_SIMPCHINESE} "请选择泰蛋专用的可写文件夹。"
  LangString taengCloseAppAndContinue ${LANG_SIMPCHINESE} "尝试关闭正在运行的泰蛋并继续更新？"
  LangString taengCloseApp ${LANG_SIMPCHINESE} "请退出泰蛋，然后选择重试。"
  LangString taengInstallFailed ${LANG_SIMPCHINESE} "泰蛋安装未能完成。"
  LangString taengCancelled ${LANG_KOREAN} "설치가 취소되었습니다. 다시 시도하려면 설치 프로그램을 다시 여세요."
  LangString taengScope ${LANG_KOREAN} "설치 범위"
  LangString taengScopeDescription ${LANG_KOREAN} "태앵그를 사용할 사용자를 선택하세요."
  LangString taengCurrentUser ${LANG_KOREAN} "현재 사용자만"
  LangString taengAllUsers ${LANG_KOREAN} "모든 사용자 (관리자 승인 필요)"
  LangString taengRegistration ${LANG_KOREAN} "설치 기록이나 파일을 확인하려면 지원팀에 문의하세요."
  LangString taengRegisteredPath ${LANG_KOREAN} "기존 드라이브와 경로를 확인하세요. 링크와 보호된 경로는 피하세요."
  LangString taengTrust ${LANG_KOREAN} "관리자에게 폴더 소유자, 권한 및 링크 확인을 요청하세요."
  LangString taengWrite ${LANG_KOREAN} "디스크 공간과 파일 생성 및 삭제 권한을 확인하세요."
  LangString taengReplace ${LANG_KOREAN} "앱을 닫고 읽기 전용 속성과 교체 권한을 확인한 후 다시 시도하세요."
  LangString taengInvalidLocation ${LANG_KOREAN} "태앵그 전용으로 사용할 수 있는 쓰기 가능한 폴더를 선택하세요."
  LangString taengCloseAppAndContinue ${LANG_KOREAN} "실행 중인 태앵그를 종료하고 업데이트를 계속할까요?"
  LangString taengCloseApp ${LANG_KOREAN} "태앵그를 종료한 다음 다시 시도하세요."
  LangString taengInstallFailed ${LANG_KOREAN} "태앵그 설치를 완료하지 못했습니다."
  LangString taengCancelled ${LANG_JAPANESE} "キャンセルしました。再試行するにはセットアップを開き直してください。"
  LangString taengScope ${LANG_JAPANESE} "インストール範囲"
  LangString taengScopeDescription ${LANG_JAPANESE} "TaenggeuPet を使用するユーザーを選択してください。"
  LangString taengCurrentUser ${LANG_JAPANESE} "現在のユーザーのみ"
  LangString taengAllUsers ${LANG_JAPANESE} "すべてのユーザー（管理者の承認が必要）"
  LangString taengRegistration ${LANG_JAPANESE} "インストール記録やファイルをサポートに確認してください。"
  LangString taengRegisteredPath ${LANG_JAPANESE} "元のドライブとフォルダーを確認し、リンクや保護されたパスを避けてください。"
  LangString taengTrust ${LANG_JAPANESE} "管理者に所有者、アクセス権、リンクの確認を依頼してください。"
  LangString taengWrite ${LANG_JAPANESE} "空き容量とファイルの作成・削除権限を確認してください。"
  LangString taengReplace ${LANG_JAPANESE} "アプリを終了し、読み取り専用属性と置換権限を確認して再試行してください。"
  LangString taengInvalidLocation ${LANG_JAPANESE} "TaenggeuPet 専用の書き込み可能なフォルダーを選択してください。"
  LangString taengCloseAppAndContinue ${LANG_JAPANESE} "実行中の TaenggeuPet を終了して、更新を続けますか？"
  LangString taengCloseApp ${LANG_JAPANESE} "TaenggeuPet を終了してから、再試行してください。"
  LangString taengInstallFailed ${LANG_JAPANESE} "TaenggeuPet のセットアップを完了できませんでした。"
!macroend
