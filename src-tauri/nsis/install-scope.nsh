!macro RequireAppClosed
  !define AppCheckId ${__LINE__}
  ${If} ${FileExists} "$INSTDIR${MAINBINARYNAME}.exe"
    check_running_${AppCheckId}:
    !insertmacro RestartManager_StartSession $R0
    ${If} $R0 == ""
      Abort "$(taengInstallFailed)"
    ${EndIf}
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR${MAINBINARYNAME}.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(i R0, *i 0, *i 0, p 0, *i 0) i.r0'
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
    ${If} $0 = 234
      ${If} $CooperativeUpdate = 1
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

!macro CheckInstallFile NAME
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${NAME}") i.r4'
  ${If} $4 != -1
    IntOp $5 $4 & 0x410
    ${If} $5 != 0
    ${OrIf} $RegisteredDirectory == ""
      Goto directory_invalid
    ${EndIf}
  ${EndIf}
!macroend
Var InstallScope
Var MachineDirectory
Var RegisteredDirectory
Var LocationValid
Var LocationCheck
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

; Match the location and uninstall command. Interactive setup can repair a
; partially removed installation. Cooperative updates require both files.
; Tauri v0.1.0 wrote these values without a scope marker.
Function ReadRegisteredDirectory
  StrCpy $RegisteredDirectory ""
  ReadRegStr $0 SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $1 SHCTX "${UNINSTKEY}" "InstallLocation"
  ReadRegStr $2 SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} $0 != ""
  ${AndIf} $1 == '$\"$0$\"'
  ${AndIf} $2 == '$\"$0\uninstall.exe$\"'
    ${If} ${FileExists} "$0\uninstall.exe"
      ${If} $CooperativeUpdate != 1
      ${OrIf} ${FileExists} "$0\${MAINBINARYNAME}.exe"
        StrCpy $RegisteredDirectory $0
      ${EndIf}
    ${ElseIf} $CooperativeUpdate != 1
    ${AndIf} ${FileExists} "$0\${MAINBINARYNAME}.exe"
      StrCpy $RegisteredDirectory $0
    ${EndIf}
  ${EndIf}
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
    StrCpy $ElevatedStage 1
    StrCpy $LANGUAGE $0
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

  ; Ignore /D and scope arguments. An elevated child may only use the
  ; machine record and the protected machine destination.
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
  Call ReadRegisteredDirectory
  ${If} $RegisteredDirectory == $MachineDirectory
    ${If} $CooperativeUpdate != 1
    ${OrIf} $AppImage == "$RegisteredDirectory\${MAINBINARYNAME}.exe"
      ${If} $ElevatedStage != 1
        Call ElevateInstaller
      ${EndIf}
      StrCpy $InstallScope AllUsers
      StrCpy $INSTDIR $RegisteredDirectory
      Return
    ${EndIf}
  ${EndIf}

  StrCpy $RegisteredDirectory ""
  ${If} $CooperativeUpdate = 1
    Abort
  ${EndIf}
  ${If} $ElevatedStage = 1
    StrCpy $InstallScope AllUsers
    StrCpy $INSTDIR $MachineDirectory
    Return
  ${EndIf}
  SetShellVarContext current
  ; Preserve v0.1.0's Tauri current-user default.
  StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
FunctionEnd

Function ElevateInstaller
  StrCpy $ElevationFile $EXEPATH
  StrCpy $ElevationArguments "/TAENGELEVATED=$LANGUAGE"
  ${If} $CooperativeUpdate = 1
    StrCpy $ElevationArguments "$ElevationArguments /TAENGUPDATE /TAENGPID=$UpdatePid /TAENGNONCE=$UpdateNonce"
  ${EndIf}
  HideWindow
  Call ElevateAndWait
  ${If} $ElevationStatus = 2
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
  ${OrIf} $InstallScope == "AllUsers"
  ${OrIf} $RegisteredDirectory != ""
    Abort
  ${EndIf}
FunctionEnd

Function ValidateDirectoryPage
  Call ValidateDirectory
  ${If} $LocationValid != 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(taengInvalidLocation)"
    Abort
  ${EndIf}
FunctionEnd

Function ValidateDirectory
  StrCpy $LocationValid 0
  StrCpy $LocationCheck 10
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
  StrCpy $LocationCheck 11
  System::Call 'kernel32::GetDriveTypeW(w r0) i.r3'
  ${If} $3 != 3 ; DRIVE_FIXED
  ${AndIf} $3 != 2 ; DRIVE_REMOVABLE
    Return
  ${EndIf}
  StrCpy $3 3
  StrCpy $LocationCheck 12
  validate_characters:
    StrCpy $4 $INSTDIR 1 $3
    ${If} $4 != ""
      ${StrLoc} $5 ':*?<>|/$\"' $4 ">"
      ${If} $5 != ""
        Return
      ${EndIf}
      IntOp $3 $3 + 1
      Goto validate_characters
    ${EndIf}
  ; NSIS GetFullPathName also looks up the final path component on disk.
  StrCpy $LocationCheck 13
  ; Validate the canonical spelling even when the destination is new.
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r4'
  ${If} $4 = 0
  ${OrIf} $4 >= ${NSIS_MAX_STRLEN}
    Return
  ${EndIf}
  ${If} $0 != $INSTDIR
    Return
  ${EndIf}
  ${If} $InstallScope == "AllUsers"
  ${AndIf} $INSTDIR != $MachineDirectory
    Return
  ${EndIf}
  StrCpy $1 "$INSTDIR"
  StrCpy $2 ""
  directory_ancestor:
    StrCpy $LocationCheck 14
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
    StrCpy $LocationCheck 15
    System::Call 'kernel32::GetFileAttributesW(w r1) i.r4 ?e'
    Pop $6
    ${If} $4 != -1
      IntOp $5 $4 & 0x410
      ${If} $5 != 0x10 ; Directory and no reparse point
        IntOp $LocationCheck 2000 + $5
        Return
      ${EndIf}
      ${If} $2 == ""
        StrCpy $2 $1
      ${EndIf}
    ${ElseIf} $6 != 2
    ${AndIf} $6 != 3
      IntOp $LocationCheck 1000 + $6
      Return
    ${EndIf}
    ${If} $3 > 3
      StrCpy $LocationCheck 16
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
  StrCpy $LocationCheck 17
  ; GetTempFileName creates an exclusive zero-byte probe in the nearest
  ; existing parent. Do not create the installation directory during preflight.
  System::Call 'kernel32::GetTempFileNameW(w r2, w "tgp", i 0, w .r0) i.r4'
  ${If} $4 = 0
    Return
  ${EndIf}
  ClearErrors
  Delete "$0"
  IfErrors directory_invalid
  StrCpy $LocationCheck 18
  !insertmacro CheckInstallFile "${MAINBINARYNAME}.exe"
  !insertmacro CheckInstallFile "uninstall.exe"
  StrCpy $LocationValid 1
  directory_invalid:
FunctionEnd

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
    Abort
  ${EndIf}
FunctionEnd

Function un.InitScope
  !insertmacro SetContext
  SetErrorLevel 2
  StrCpy $InstallScope CurrentUser
  ReadRegStr $0 HKLM "${MANUPRODUCTKEY}" ""
  ReadRegStr $1 HKLM "${UNINSTKEY}" "AllUsers"
  ${If} $0 == $INSTDIR
  ${AndIf} $0 == "$PROGRAMFILES64\${PRODUCTNAME}"
  ${AndIf} $1 == "1"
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
  LangString taengScope ${LANG_ENGLISH} "Installation scope"
  LangString taengScopeDescription ${LANG_ENGLISH} "Choose who can use TaenggeuPet."
  LangString taengCurrentUser ${LANG_ENGLISH} "Only me"
  LangString taengAllUsers ${LANG_ENGLISH} "All users (administrator approval required)"
  LangString taengInvalidLocation ${LANG_ENGLISH} "Choose a writable folder reserved for TaenggeuPet."
  LangString taengCloseApp ${LANG_ENGLISH} "Close TaenggeuPet, then select Retry."
  LangString taengInstallFailed ${LANG_ENGLISH} "TaenggeuPet setup could not finish."
  LangString taengScope ${LANG_SIMPCHINESE} "安装范围"
  LangString taengScopeDescription ${LANG_SIMPCHINESE} "请选择哪些用户可以使用泰蛋。"
  LangString taengCurrentUser ${LANG_SIMPCHINESE} "仅当前用户"
  LangString taengAllUsers ${LANG_SIMPCHINESE} "所有用户（需要管理员授权）"
  LangString taengInvalidLocation ${LANG_SIMPCHINESE} "请选择泰蛋专用的可写文件夹。"
  LangString taengCloseApp ${LANG_SIMPCHINESE} "请退出泰蛋，然后选择重试。"
  LangString taengInstallFailed ${LANG_SIMPCHINESE} "泰蛋安装未能完成。"
  LangString taengScope ${LANG_KOREAN} "설치 범위"
  LangString taengScopeDescription ${LANG_KOREAN} "태앵그를 사용할 사용자를 선택하세요."
  LangString taengCurrentUser ${LANG_KOREAN} "현재 사용자만"
  LangString taengAllUsers ${LANG_KOREAN} "모든 사용자 (관리자 승인 필요)"
  LangString taengInvalidLocation ${LANG_KOREAN} "태앵그 전용으로 사용할 수 있는 쓰기 가능한 폴더를 선택하세요."
  LangString taengCloseApp ${LANG_KOREAN} "태앵그를 종료한 다음 다시 시도하세요."
  LangString taengInstallFailed ${LANG_KOREAN} "태앵그 설치를 완료하지 못했습니다."
  LangString taengScope ${LANG_JAPANESE} "インストール範囲"
  LangString taengScopeDescription ${LANG_JAPANESE} "TaenggeuPet を使用するユーザーを選択してください。"
  LangString taengCurrentUser ${LANG_JAPANESE} "現在のユーザーのみ"
  LangString taengAllUsers ${LANG_JAPANESE} "すべてのユーザー（管理者の承認が必要）"
  LangString taengInvalidLocation ${LANG_JAPANESE} "TaenggeuPet 専用の書き込み可能なフォルダーを選択してください。"
  LangString taengCloseApp ${LANG_JAPANESE} "TaenggeuPet を終了してから、再試行してください。"
  LangString taengInstallFailed ${LANG_JAPANESE} "TaenggeuPet のセットアップを完了できませんでした。"
!macroend
