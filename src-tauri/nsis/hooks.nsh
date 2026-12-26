; ==============================================================================
; Daybit Phase 6 — Task 6.3: NSIS Installer Lifecycle & Browser Registration
; Governing Standards: NIRAV-LEGAL-001 v2.0 | NUPSF v0.1
; Remediation: Findings F-01 through F-05 Fully Resolved
; ==============================================================================

!ifndef DAYBIT_HOOKS_INCLUDED
!define DAYBIT_HOOKS_INCLUDED

!include LogicLib.nsh
!include FileFunc.nsh

; ------------------------------------------------------------------------------
; 1. Parameterized Registry Roots (Tier 2 Isolation via REG_PREFIX_*)
; ------------------------------------------------------------------------------
!ifndef REG_PREFIX_CHROME
  !define REG_PATH_CHROME  "Software\Google\Chrome\NativeMessagingHosts"
  !define REG_PATH_EDGE    "Software\Microsoft\Edge\NativeMessagingHosts"
  !define REG_PATH_BRAVE   "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts"
  !define REG_PATH_FIREFOX "Software\Mozilla\NativeMessagingHosts"
!else
  !define REG_PATH_CHROME  "${REG_PREFIX_CHROME}"
  !define REG_PATH_EDGE    "${REG_PREFIX_EDGE}"
  !define REG_PATH_BRAVE   "${REG_PREFIX_BRAVE}"
  !define REG_PATH_FIREFOX "${REG_PREFIX_FIREFOX}"
!endif

; ------------------------------------------------------------------------------
; 2. Constants & Win32 Definitions
; ------------------------------------------------------------------------------
!define DAYBIT_HOST_NAME    "app.daybit.desktop"
!define DAYBIT_CHROME_JSON  "daybit-host-chrome.json"
!define DAYBIT_FIREFOX_JSON "daybit-host-firefox.json"
!define DAYBIT_CHROME_ID    "mkiklibmjakkbpdlalfdabocieimhjcj"
!define DAYBIT_FIREFOX_ID   "daybit-tracker@daybit.app"

!define HKEY_CURRENT_USER   0x80000001
!define RRF_RT_ANY          0x1000FFFF ; RRF_RT_ANY | RRF_NOEXPAND
!define KEY_READ            0x20019

!define GENERIC_WRITE       0x40000000
!define FILE_SHARE_READ     1
!define OPEN_EXISTING       3
!define FILE_ATTRIBUTE_NORM 0x80
!define INVALID_HANDLE_VAL  -1

; ------------------------------------------------------------------------------
; 3. Global Variables: Pre-Install Evidence & 6-Dimension Rollback Journal
; ------------------------------------------------------------------------------
Var DaybitPrevManuDir
Var DaybitPrevUninstDir
Var DaybitVerifiedPrevDir
Var DaybitCase1Eligible
Var DaybitRollbackFailed

; Journal Step 1: Chrome
Var DaybitJ1_KeyExisted
Var DaybitJ1_ValExisted
Var DaybitJ1_ValType
Var DaybitJ1_ValData
Var DaybitJ1_KeyCreated
Var DaybitJ1_ValChanged
Var DaybitJ1_Foreign

; Journal Step 2: Edge
Var DaybitJ2_KeyExisted
Var DaybitJ2_ValExisted
Var DaybitJ2_ValType
Var DaybitJ2_ValData
Var DaybitJ2_KeyCreated
Var DaybitJ2_ValChanged
Var DaybitJ2_Foreign

; Journal Step 3: Brave
Var DaybitJ3_KeyExisted
Var DaybitJ3_ValExisted
Var DaybitJ3_ValType
Var DaybitJ3_ValData
Var DaybitJ3_KeyCreated
Var DaybitJ3_ValChanged
Var DaybitJ3_Foreign

; Journal Step 4: Firefox
Var DaybitJ4_KeyExisted
Var DaybitJ4_ValExisted
Var DaybitJ4_ValType
Var DaybitJ4_ValData
Var DaybitJ4_KeyCreated
Var DaybitJ4_ValChanged
Var DaybitJ4_Foreign

; Dedicated Variables for Pure-Native Canonicalization, Manifest Verification & Process Check
Var DaybitCanonIn
Var DaybitCanonOut
Var DaybitCanonValid
Var DaybitCanonLen
Var DaybitCanonIdx
Var DaybitCanonChar
Var DaybitCanonAcc
Var DaybitCanonColonFound
Var DaybitCanonComp

Var DaybitCmpA
Var DaybitCmpB
Var DaybitCmpValA
Var DaybitCmpValB

Var DaybitSubStrHLen
Var DaybitSubStrNLen
Var DaybitSubStrIdx
Var DaybitSubStrMax
Var DaybitSubStrChunk
Var DaybitSubStrFound

Var DaybitMvFileHandle
Var DaybitMvLineBuf
Var DaybitMvSearchOffset
Var DaybitMvNameFound
Var DaybitMvPathFound
Var DaybitMvTypeFound
Var DaybitMvExpectedFound
Var DaybitMvForbiddenFound

Var DaybitKeyEmptySubKey
Var DaybitKeyEmptyVal
Var DaybitRegGetRet
Var DaybitRegGetType
Var DaybitBaselineKeyExists
Var DaybitBaselineValRet
Var DaybitBaselineValType
Var DaybitProcRunningResult

; ------------------------------------------------------------------------------
; 4. Helper Macros: Pure-Native String, Substring & Canonicalization
; ------------------------------------------------------------------------------

; Strip outer matching quotes: "path" -> path
!macro DaybitStripQuotes InputVar OutputVar
  StrCpy $DaybitCanonChar "${InputVar}"
  StrCpy $DaybitCanonAcc $DaybitCanonChar 1
  ${If} $DaybitCanonAcc == '"'
    StrCpy $DaybitCanonAcc $DaybitCanonChar "" -1
    ${If} $DaybitCanonAcc == '"'
      StrCpy $DaybitCanonChar $DaybitCanonChar -1 1
    ${EndIf}
  ${EndIf}
  StrCpy "${OutputVar}" $DaybitCanonChar
!macroend

; Pure-native Substring search using dedicated variables (zero stack clobber)
; OutFound: 1 if Needle is found in Haystack, 0 otherwise
!macro DaybitFindSubstring Haystack Needle OutFound
  StrCpy $DaybitSubStrFound 0
  StrLen $DaybitSubStrHLen "${Haystack}"
  StrLen $DaybitSubStrNLen "${Needle}"

  ${If} $DaybitSubStrNLen > 0
  ${AndIf} $DaybitSubStrHLen >= $DaybitSubStrNLen
    IntOp $DaybitSubStrMax $DaybitSubStrHLen - $DaybitSubStrNLen
    StrCpy $DaybitSubStrIdx 0
    ${While} $DaybitSubStrIdx <= $DaybitSubStrMax
      StrCpy $DaybitSubStrChunk "${Haystack}" $DaybitSubStrNLen $DaybitSubStrIdx
      ${If} $DaybitSubStrChunk == "${Needle}"
        StrCpy $DaybitSubStrFound 1
        ${Break}
      ${EndIf}
      IntOp $DaybitSubStrIdx $DaybitSubStrIdx + 1
    ${EndWhile}
  ${EndIf}
  StrCpy "${OutFound}" $DaybitSubStrFound
!macroend

; Check if a path component is a reserved DOS device name
!macro DaybitCheckDosDeviceName Component OutIsDevice
  ${If} "${Component}" == "CON"
  ${OrIf} "${Component}" == "PRN"
  ${OrIf} "${Component}" == "AUX"
  ${OrIf} "${Component}" == "NUL"
  ${OrIf} "${Component}" == "COM1"
  ${OrIf} "${Component}" == "COM2"
  ${OrIf} "${Component}" == "COM3"
  ${OrIf} "${Component}" == "COM4"
  ${OrIf} "${Component}" == "COM5"
  ${OrIf} "${Component}" == "COM6"
  ${OrIf} "${Component}" == "COM7"
  ${OrIf} "${Component}" == "COM8"
  ${OrIf} "${Component}" == "COM9"
  ${OrIf} "${Component}" == "LPT1"
  ${OrIf} "${Component}" == "LPT2"
  ${OrIf} "${Component}" == "LPT3"
  ${OrIf} "${Component}" == "LPT4"
  ${OrIf} "${Component}" == "LPT5"
  ${OrIf} "${Component}" == "LPT6"
  ${OrIf} "${Component}" == "LPT7"
  ${OrIf} "${Component}" == "LPT8"
  ${OrIf} "${Component}" == "LPT9"
    StrCpy "${OutIsDevice}" 1
  ${Else}
    StrCpy "${OutIsDevice}" 0
  ${EndIf}
!macroend

; Pure-native Path Canonicalization & Strict Validation (Finding F-02)
; - Strips quotes
; - Normalizes forward slashes to backslashes
; - Rejects directory traversal (..)
; - Rejects NT device namespaces (\\.\) and extended-length prefixes (\\?\)
; - Rejects Alternate Data Streams (colon anywhere beyond index 1)
; - Rejects DOS reserved device names
; - Validates standard DOS absolute (X:\...) or UNC (\\server\share\...)
; - Strips trailing backslash (except drive root)
; OutValid: 1 if safe & absolute, 0 if invalid
; OutCanon: Normalized path string
!macro DaybitCanonicalizePath InPath OutCanon OutValid
  StrCpy $DaybitCanonValid 0
  StrCpy $DaybitCanonOut ""

  ; 1. Strip outer quotes
  !insertmacro DaybitStripQuotes "${InPath}" $DaybitCanonIn

  ; 2. Normalize forward slashes to backslashes via pure loop
  StrCpy $DaybitCanonAcc ""
  StrLen $DaybitCanonLen $DaybitCanonIn
  StrCpy $DaybitCanonIdx 0
  ${While} $DaybitCanonIdx < $DaybitCanonLen
    StrCpy $DaybitCanonChar $DaybitCanonIn 1 $DaybitCanonIdx
    ${If} $DaybitCanonChar == "/"
      StrCpy $DaybitCanonAcc "$DaybitCanonAcc\"
    ${Else}
      StrCpy $DaybitCanonAcc "$DaybitCanonAcc$DaybitCanonChar"
    ${EndIf}
    IntOp $DaybitCanonIdx $DaybitCanonIdx + 1
  ${EndWhile}
  StrCpy $DaybitCanonIn $DaybitCanonAcc

  ; 3. Check non-empty
  ${If} $DaybitCanonIn != ""
    ; 4. Check for traversal
    !insertmacro DaybitFindSubstring "$DaybitCanonIn" ".." $DaybitCanonChar
    ${If} $DaybitCanonChar == 0
      ; 5. Reject NT device namespaces or extended prefix
      StrCpy $DaybitCanonChar $DaybitCanonIn 4
      ${If} $DaybitCanonChar != "\\.\"
      ${AndIf} $DaybitCanonChar != "\\?\"
        ; 6. Reject alternate data streams (colon anywhere beyond index 1)
        StrLen $DaybitCanonLen $DaybitCanonIn
        StrCpy $DaybitCanonIdx 2
        StrCpy $DaybitCanonColonFound 0
        ${While} $DaybitCanonIdx < $DaybitCanonLen
          StrCpy $DaybitCanonChar $DaybitCanonIn 1 $DaybitCanonIdx
          ${If} $DaybitCanonChar == ":"
            StrCpy $DaybitCanonColonFound 1
            ${Break}
          ${EndIf}
          IntOp $DaybitCanonIdx $DaybitCanonIdx + 1
        ${EndWhile}

        ${If} $DaybitCanonColonFound == 0
          ; 7. Verify standard DOS absolute or UNC format
          StrCpy $DaybitCanonChar $DaybitCanonIn 1 1 ; colon at pos 1
          StrCpy $DaybitCanonAcc  $DaybitCanonIn 1 2 ; backslash at pos 2
          ${If} $DaybitCanonChar == ":"
          ${AndIf} $DaybitCanonAcc == "\"
            ; Valid DOS format (X:\...)
            StrCpy $DaybitCanonValid 1
          ${Else}
            ; Check UNC (starts with \\)
            StrCpy $DaybitCanonChar $DaybitCanonIn 2
            ${If} $DaybitCanonChar == "\\"
              StrCpy $DaybitCanonValid 1
            ${EndIf}
          ${EndIf}

          ; 8. Validate component device names
          ${If} $DaybitCanonValid == 1
            StrCpy $DaybitCanonComp ""
            StrCpy $DaybitCanonIdx 0
            ${While} $DaybitCanonIdx < $DaybitCanonLen
              StrCpy $DaybitCanonChar $DaybitCanonIn 1 $DaybitCanonIdx
              ${If} $DaybitCanonChar == "\"
                !insertmacro DaybitCheckDosDeviceName "$DaybitCanonComp" $DaybitCanonColonFound
                ${If} $DaybitCanonColonFound == 1
                  StrCpy $DaybitCanonValid 0
                  ${Break}
                ${EndIf}
                StrCpy $DaybitCanonComp ""
              ${Else}
                StrCpy $DaybitCanonComp "$DaybitCanonComp$DaybitCanonChar"
              ${EndIf}
              IntOp $DaybitCanonIdx $DaybitCanonIdx + 1
            ${EndWhile}
            ${If} $DaybitCanonValid == 1
            ${AndIf} $DaybitCanonComp != ""
              !insertmacro DaybitCheckDosDeviceName "$DaybitCanonComp" $DaybitCanonColonFound
              ${If} $DaybitCanonColonFound == 1
                StrCpy $DaybitCanonValid 0
              ${EndIf}
            ${EndIf}
          ${EndIf}

          ; 9. Strip trailing backslash if not root
          ${If} $DaybitCanonValid == 1
            ${If} $DaybitCanonLen > 3
              StrCpy $DaybitCanonChar $DaybitCanonIn 1 -1
              ${If} $DaybitCanonChar == "\"
                StrCpy $DaybitCanonIn $DaybitCanonIn -1
              ${EndIf}
            ${EndIf}
            StrCpy $DaybitCanonOut "$DaybitCanonIn"
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  StrCpy "${OutCanon}" $DaybitCanonOut
  StrCpy "${OutValid}" $DaybitCanonValid
!macroend

; Pure-native Case-Insensitive Path Comparison
!macro DaybitComparePaths PathA PathB OutMatches
  StrCpy "${OutMatches}" 0
  !insertmacro DaybitCanonicalizePath "${PathA}" $DaybitCmpA $DaybitCmpValA
  !insertmacro DaybitCanonicalizePath "${PathB}" $DaybitCmpB $DaybitCmpValB

  ${If} $DaybitCmpValA == 1
  ${AndIf} $DaybitCmpValB == 1
  ${AndIf} $DaybitCmpA == $DaybitCmpB
    StrCpy "${OutMatches}" 1
  ${EndIf}
!macroend

; Pure-native Manifest Identity Verification on Disk (Finding F-02)
!macro DaybitVerifyManifestIdentity ManifestPath ExpectedToken ForbiddenToken OutIsValid
  StrCpy "${OutIsValid}" 0
  StrCpy $DaybitMvNameFound 0
  StrCpy $DaybitMvPathFound 0
  StrCpy $DaybitMvTypeFound 0
  StrCpy $DaybitMvExpectedFound 0
  StrCpy $DaybitMvForbiddenFound 0

  ${If} ${FileExists} "${ManifestPath}"
    ClearErrors
    FileOpen $DaybitMvFileHandle "${ManifestPath}" r
    ${IfNot} ${Errors}
      ${Do}
        ClearErrors
        FileRead $DaybitMvFileHandle $DaybitMvLineBuf
        ${If} ${Errors}
          ${ExitDo}
        ${EndIf}

        ; Check name app.daybit.desktop
        !insertmacro DaybitFindSubstring "$DaybitMvLineBuf" "app.daybit.desktop" $DaybitMvSearchOffset
        ${If} $DaybitMvSearchOffset == 1
          StrCpy $DaybitMvNameFound 1
        ${EndIf}

        ; Check path daybit-host.exe
        !insertmacro DaybitFindSubstring "$DaybitMvLineBuf" "daybit-host.exe" $DaybitMvSearchOffset
        ${If} $DaybitMvSearchOffset == 1
          StrCpy $DaybitMvPathFound 1
        ${EndIf}

        ; Check type stdio
        !insertmacro DaybitFindSubstring "$DaybitMvLineBuf" "stdio" $DaybitMvSearchOffset
        ${If} $DaybitMvSearchOffset == 1
          StrCpy $DaybitMvTypeFound 1
        ${EndIf}

        ; Check ExpectedToken
        !insertmacro DaybitFindSubstring "$DaybitMvLineBuf" "${ExpectedToken}" $DaybitMvSearchOffset
        ${If} $DaybitMvSearchOffset == 1
          StrCpy $DaybitMvExpectedFound 1
        ${EndIf}

        ; Check ForbiddenToken
        ${If} "${ForbiddenToken}" != ""
          !insertmacro DaybitFindSubstring "$DaybitMvLineBuf" "${ForbiddenToken}" $DaybitMvSearchOffset
          ${If} $DaybitMvSearchOffset == 1
            StrCpy $DaybitMvForbiddenFound 1
          ${EndIf}
        ${EndIf}
      ${Loop}
      FileClose $DaybitMvFileHandle

      ${If} $DaybitMvNameFound == 1
      ${AndIf} $DaybitMvPathFound == 1
      ${AndIf} $DaybitMvTypeFound == 1
      ${AndIf} $DaybitMvExpectedFound == 1
      ${AndIf} $DaybitMvForbiddenFound == 0
        StrCpy "${OutIsValid}" 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; ------------------------------------------------------------------------------
; 5. Registry Subtree & Value Inspection Macros (Finding F-01)
; ------------------------------------------------------------------------------

; Check if a registry key exists in HKCU via advapi32::RegOpenKeyExW (KEY_READ)
!macro DaybitCheckKeyExists SubKey OutExists
  System::Call 'advapi32::RegOpenKeyExW(p ${HKEY_CURRENT_USER}, w "${SubKey}", i 0, i ${KEY_READ}, *p .r1) i .r0'
  ${If} $0 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    StrCpy "${OutExists}" 1
  ${Else}
    StrCpy "${OutExists}" 0
  ${EndIf}
!macroend

; Check if a registry key is completely empty: exists, 0 subkeys AND 0 values
!macro DaybitCheckKeyEmpty SubKey OutIsEmpty
  StrCpy "${OutIsEmpty}" 0
  !insertmacro DaybitCheckKeyExists "${SubKey}" $DaybitBaselineKeyExists
  ${If} $DaybitBaselineKeyExists == 1
    ClearErrors
    EnumRegKey $DaybitKeyEmptySubKey HKCU "${SubKey}" 0
    ${If} $DaybitKeyEmptySubKey == ""
      ClearErrors
      EnumRegValue $DaybitKeyEmptyVal HKCU "${SubKey}" 0
      ${If} ${Errors}
        ; Confirmed: 0 subkeys AND 0 values
        StrCpy "${OutIsEmpty}" 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Query Win32 registry value type and presence via advapi32::RegGetValueW
!macro DaybitQueryRegType SubKey ValName OutRet OutType
  System::Call 'advapi32::RegGetValueW(p ${HKEY_CURRENT_USER}, w "${SubKey}", w "${ValName}", i ${RRF_RT_ANY}, *i .r1, p 0, p 0) i .r0'
  StrCpy $DaybitRegGetRet $0
  StrCpy $DaybitRegGetType $1
  StrCpy "${OutRet}" $DaybitRegGetRet
  StrCpy "${OutType}" $DaybitRegGetType
!macroend

; ------------------------------------------------------------------------------
; 6. Process Detection & Modal Retry/Cancel Handler (Finding F-05)
; ------------------------------------------------------------------------------

; Dual-detection: Win32 CreateFileW write-lock probe + tasklist process check
!macro DaybitCheckHostProcess ExePath OutIsRunning
  StrCpy $DaybitProcRunningResult 0

  ; 1. Primary check: Win32 CreateFileW exclusive write probe
  ${If} ${FileExists} "${ExePath}"
    System::Call 'kernel32::CreateFileW(w "${ExePath}", i ${GENERIC_WRITE}, i ${FILE_SHARE_READ}, p 0, i ${OPEN_EXISTING}, i ${FILE_ATTRIBUTE_NORM}, p 0) p .r0 ?e'
    Pop $DaybitRegGetRet ; GetLastError from CreateFileW
    ${If} $0 == ${INVALID_HANDLE_VAL}
      ${If} $DaybitRegGetRet == 32
        ; ERROR_SHARING_VIOLATION (32): File is actively locked by a running process!
        StrCpy $DaybitProcRunningResult 1
      ${EndIf}
    ${Else}
      ; File successfully opened for exclusive write -> not locked by a running process
      System::Call 'kernel32::CloseHandle(p r0)'
    ${EndIf}
  ${EndIf}

  ; 2. Secondary check: Process list enumeration via tasklist
  ${If} $DaybitProcRunningResult == 0
    nsExec::ExecToStack 'tasklist /NH /FI "IMAGENAME eq daybit-host.exe"'
    Pop $DaybitRegGetRet  ; exit code
    Pop $DaybitCanonAcc   ; output string
    ${If} $DaybitRegGetRet == 0
      !insertmacro DaybitFindSubstring "$DaybitCanonAcc" "daybit-host.exe" $DaybitRegGetType
      ${If} $DaybitRegGetType == 1
        StrCpy $DaybitProcRunningResult 1
      ${EndIf}
    ${EndIf}
  ${EndIf}

  StrCpy "${OutIsRunning}" $DaybitProcRunningResult
!macroend

; Prompt user to close browsers if host process is active (Zero Force-Kill Mandate)
!macro DaybitEnforceHostClosed TargetDir PreviousDir ContextLabel
  retry_proc_check_${ContextLabel}:
    StrCpy $DaybitProcRunningResult 0
    !insertmacro DaybitCheckHostProcess "${TargetDir}\daybit-host.exe" $DaybitBaselineValRet
    ${If} $DaybitBaselineValRet == 1
      StrCpy $DaybitProcRunningResult 1
    ${EndIf}
    ${If} "${PreviousDir}" != ""
      !insertmacro DaybitCheckHostProcess "${PreviousDir}\daybit-host.exe" $DaybitBaselineValRet
      ${If} $DaybitBaselineValRet == 1
        StrCpy $DaybitProcRunningResult 1
      ${EndIf}
    ${EndIf}

    ${If} $DaybitProcRunningResult == 1
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION \
        "Daybit Native Messaging Host is currently in use by an active web browser.$\n$\nPlease close your web browsers (Google Chrome, Microsoft Edge, Brave, Mozilla Firefox) and click Retry." \
        IDRETRY retry_proc_check_${ContextLabel} \
        IDCANCEL cancel_proc_${ContextLabel}
      cancel_proc_${ContextLabel}:
        Abort
    ${EndIf}
!macroend

; ------------------------------------------------------------------------------
; 7. Baseline Journal Recording Macro for a Browser Leaf Key (Finding F-01)
; ------------------------------------------------------------------------------
!macro DaybitRecordBaseline RegRoot StepNum KeyExistedVar ValExistedVar ValTypeVar ValDataVar ForeignVar
  StrCpy ${KeyExistedVar} 0
  StrCpy ${ValExistedVar} 0
  StrCpy ${ValTypeVar} 0
  StrCpy ${ValDataVar} ""
  StrCpy ${ForeignVar} 0

  ; 1. Accurately test key existence via advapi32::RegOpenKeyExW
  !insertmacro DaybitCheckKeyExists "${RegRoot}\${DAYBIT_HOST_NAME}" $DaybitBaselineKeyExists
  StrCpy ${KeyExistedVar} $DaybitBaselineKeyExists

  ${If} $DaybitBaselineKeyExists == 1
    ; Key exists: Query default value type and presence via advapi32::RegGetValueW
    !insertmacro DaybitQueryRegType "${RegRoot}\${DAYBIT_HOST_NAME}" "" $DaybitBaselineValRet $DaybitBaselineValType
    ${If} $DaybitBaselineValRet == 0
      ; Default value exists
      StrCpy ${ValExistedVar} 1
      StrCpy ${ValTypeVar} $DaybitBaselineValType
      ${If} $DaybitBaselineValType == 1
        ; REG_SZ confirmed
        ReadRegStr ${ValDataVar} HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" ""
      ${Else}
        ; Non-REG_SZ (REG_DWORD, REG_MULTI_SZ, etc.) -> Branch 4 Foreign/Ambiguous
        StrCpy ${ForeignVar} 1
      ${EndIf}
    ${ElseIf} $DaybitBaselineValRet == 2
      ; Default value missing (ERROR_FILE_NOT_FOUND) -> Key exists, value missing
      StrCpy ${ValExistedVar} 0
    ${Else}
      ; Access denied (5) or other error -> fail safe closed, classify Foreign
      StrCpy ${ForeignVar} 1
    ${EndIf}
  ${Else}
    ; Key is completely absent
    StrCpy ${ValExistedVar} 0
  ${EndIf}
!macroend

; ------------------------------------------------------------------------------
; 8. Five-Branch Registration Evaluation Macro (Findings F-01 & F-02)
; ------------------------------------------------------------------------------
!macro DaybitRegisterBrowser RegRoot ManifestFileName ExpectedToken ForbiddenToken StepNum KeyExistedVar ValExistedVar ValTypeVar ValDataVar KeyCreatedVar ValChangedVar ForeignVar
  StrCpy ${KeyCreatedVar} 0
  StrCpy ${ValChangedVar} 0

  ; Branch 4 Check: Foreign, Ambiguous or Non-REG_SZ
  ${If} ${ForeignVar} == 1
    DetailPrint "Preserving foreign or unsupported registration at ${RegRoot}\${DAYBIT_HOST_NAME}"

  ; Branch 1 Check: Absent Key
  ${ElseIf} ${KeyExistedVar} == 0
    DetailPrint "Registering Daybit host at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 1: Absent)"
    ClearErrors
    WriteRegStr HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" "" "$INSTDIR\${ManifestFileName}"
    ${If} ${Errors}
      StrCpy $DaybitRollbackFailed 1
    ${Else}
      StrCpy ${KeyCreatedVar} 1
    ${EndIf}

  ; Branch 2 & 3 Evaluation (Key and default REG_SZ value exist)
  ${ElseIf} ${ValExistedVar} == 1
  ${AndIf} ${ValTypeVar} == 1
    ; Branch 2 Check: Verified Current Registration
    !insertmacro DaybitComparePaths "${ValDataVar}" "$INSTDIR\${ManifestFileName}" $DaybitBaselineValRet
    ${If} $DaybitBaselineValRet == 1
      DetailPrint "Daybit host already correctly registered at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 2: Current)"

    ; Branch 3 Check: Verified Previous Registration (Safe Migration, F-02)
    ${ElseIf} $DaybitCase1Eligible == 1
      ; Corroborating Checks:
      ; 1) Canonical path comparison against $DaybitVerifiedPrevDir\${ManifestFileName}
      !insertmacro DaybitComparePaths "${ValDataVar}" "$DaybitVerifiedPrevDir\${ManifestFileName}" $DaybitBaselineValRet
      ${If} $DaybitBaselineValRet == 1
      ${AndIf} ${FileExists} "$DaybitVerifiedPrevDir\daybit-host.exe"
      ${AndIf} ${FileExists} "$DaybitVerifiedPrevDir\${ManifestFileName}"
        ; 2) Physical manifest inspection for name, path, type, and ExpectedToken
        !insertmacro DaybitVerifyManifestIdentity "$DaybitVerifiedPrevDir\${ManifestFileName}" "${ExpectedToken}" "${ForbiddenToken}" $DaybitBaselineValType
        ${If} $DaybitBaselineValType == 1
          DetailPrint "Migrating previous Daybit registration at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 3: Previous)"
          ClearErrors
          WriteRegStr HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" "" "$INSTDIR\${ManifestFileName}"
          ${If} ${Errors}
            StrCpy $DaybitRollbackFailed 1
          ${Else}
            StrCpy ${ValChangedVar} 1
          ${EndIf}
        ${Else}
          DetailPrint "Preserving uncorroborated existing registration at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 4: Identity Mismatch)"
        ${EndIf}
      ${Else}
        DetailPrint "Preserving uncorroborated existing registration at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 4: Missing Sibling)"
      ${EndIf}
    ${Else}
      DetailPrint "Preserving uncorroborated existing registration at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 4: Ambiguous)"
    ${EndIf}

  ; Default Fallback: Branch 4 (Preserve)
  ${Else}
    DetailPrint "Preserving uncorroborated existing registration at ${RegRoot}\${DAYBIT_HOST_NAME} (Branch 4: Ambiguous)"
  ${EndIf}
!macroend

; ------------------------------------------------------------------------------
; 9. Safe Reverse Transactional Rollback Implementation (Finding F-01)
; ------------------------------------------------------------------------------
!macro DaybitRollbackStep RegRoot KeyCreatedVar ValChangedVar ValExistedVar ValTypeVar ValDataVar
  ${If} ${KeyCreatedVar} == 1
    ; Delete the default value created during this session
    DeleteRegValue HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" ""
    ; Check if key is now completely empty (no foreign subkeys and no foreign values)
    !insertmacro DaybitCheckKeyEmpty "${RegRoot}\${DAYBIT_HOST_NAME}" $DaybitBaselineKeyExists
    ${If} $DaybitBaselineKeyExists == 1
      DeleteRegKey /ifempty HKCU "${RegRoot}\${DAYBIT_HOST_NAME}"
    ${EndIf}
  ${ElseIf} ${ValChangedVar} == 1
    ; Value was changed -> restore exact original
    ${If} ${ValExistedVar} == 1
    ${AndIf} ${ValTypeVar} == 1
      WriteRegStr HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" "" "${ValDataVar}"
    ${Else}
      DeleteRegValue HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" ""
    ${EndIf}
  ${EndIf}
!macroend

!macro DaybitExecuteRollback
  DetailPrint "Registration failure encountered. Executing reverse transactional rollback..."
  ; Reverse order: Step 4 (Firefox) -> Step 3 (Brave) -> Step 2 (Edge) -> Step 1 (Chrome)
  !insertmacro DaybitRollbackStep "${REG_PATH_FIREFOX}" $DaybitJ4_KeyCreated $DaybitJ4_ValChanged $DaybitJ4_ValExisted $DaybitJ4_ValType $DaybitJ4_ValData
  !insertmacro DaybitRollbackStep "${REG_PATH_BRAVE}"   $DaybitJ3_KeyCreated $DaybitJ3_ValChanged $DaybitJ3_ValExisted $DaybitJ3_ValType $DaybitJ3_ValData
  !insertmacro DaybitRollbackStep "${REG_PATH_EDGE}"    $DaybitJ2_KeyCreated $DaybitJ2_ValChanged $DaybitJ2_ValExisted $DaybitJ2_ValType $DaybitJ2_ValData
  !insertmacro DaybitRollbackStep "${REG_PATH_CHROME}"  $DaybitJ1_KeyCreated $DaybitJ1_ValChanged $DaybitJ1_ValExisted $DaybitJ1_ValType $DaybitJ1_ValData
  DetailPrint "Reverse transactional rollback completed."
  Abort "Daybit browser registration failed. All changes have been cleanly rolled back."
!macroend

; ------------------------------------------------------------------------------
; 10. Safe Uninstaller Deregistration Macro (Finding F-01)
; ------------------------------------------------------------------------------
!macro DaybitUnregisterBrowser RegRoot ManifestFileName
  !insertmacro DaybitQueryRegType "${RegRoot}\${DAYBIT_HOST_NAME}" "" $DaybitBaselineValRet $DaybitBaselineValType
  ${If} $DaybitBaselineValRet == 0
  ${AndIf} $DaybitBaselineValType == 1
    ReadRegStr $DaybitCanonChar HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" ""
    !insertmacro DaybitComparePaths "$DaybitCanonChar" "$INSTDIR\${ManifestFileName}" $DaybitBaselineKeyExists
    ${If} $DaybitBaselineKeyExists == 1
      DetailPrint "Removing Daybit native messaging host registration at ${RegRoot}\${DAYBIT_HOST_NAME}"
      ; 1. Delete ONLY the default value
      DeleteRegValue HKCU "${RegRoot}\${DAYBIT_HOST_NAME}" ""

      ; 2. Check if the leaf key is now completely empty (0 subkeys and 0 values)
      !insertmacro DaybitCheckKeyEmpty "${RegRoot}\${DAYBIT_HOST_NAME}" $DaybitBaselineKeyExists
      ${If} $DaybitBaselineKeyExists == 1
        DetailPrint "Leaf key is completely empty. Deleting key ${RegRoot}\${DAYBIT_HOST_NAME}"
        DeleteRegKey /ifempty HKCU "${RegRoot}\${DAYBIT_HOST_NAME}"
      ${Else}
        DetailPrint "Leaf key contains foreign subkeys or values. Preserving key ${RegRoot}\${DAYBIT_HOST_NAME} intact."
      ${EndIf}
    ${Else}
      DetailPrint "Preserving non-matching registration at ${RegRoot}\${DAYBIT_HOST_NAME}"
    ${EndIf}
  ${EndIf}
!macroend

; ==============================================================================
; 11. Official Tauri NSIS Lifecycle Hook Macro Implementations
; ==============================================================================

; --- Hook 1: NSIS_HOOK_PREINSTALL ---
!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Daybit Lifecycle: Running NSIS_HOOK_PREINSTALL..."

  ; Step 1: Pre-capture prior installation records before Tauri overwrites them
  StrCpy $DaybitPrevManuDir ""
  StrCpy $DaybitPrevUninstDir ""
  StrCpy $DaybitVerifiedPrevDir ""
  StrCpy $DaybitCase1Eligible 0
  StrCpy $DaybitRollbackFailed 0

  ReadRegStr $DaybitPrevManuDir HKCU "Software\daybit\Daybit" ""
  ReadRegStr $DaybitPrevUninstDir HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Daybit" "InstallLocation"
  !insertmacro DaybitStripQuotes "$DaybitPrevUninstDir" $DaybitPrevUninstDir

  ; Step 2: Evaluate Case 1 Previous Installation Evidence
  ${If} $DaybitPrevManuDir != ""
  ${AndIf} $DaybitPrevUninstDir != ""
  ${AndIf} $DaybitPrevManuDir == $DaybitPrevUninstDir
    StrCpy $DaybitCase1Eligible 1
    StrCpy $DaybitVerifiedPrevDir $DaybitPrevManuDir
    DetailPrint "Previous Daybit installation corroborated at $DaybitVerifiedPrevDir (Case 1)"
  ${Else}
    DetailPrint "No corroborated previous Daybit installation record (Cases 2-4)"
  ${EndIf}

  ; Step 3: Populate 6-Dimension Rollback Baseline via advapi32 RegOpenKeyExW + RegGetValueW
  !insertmacro DaybitRecordBaseline "${REG_PATH_CHROME}"  1 $DaybitJ1_KeyExisted $DaybitJ1_ValExisted $DaybitJ1_ValType $DaybitJ1_ValData $DaybitJ1_Foreign
  !insertmacro DaybitRecordBaseline "${REG_PATH_EDGE}"    2 $DaybitJ2_KeyExisted $DaybitJ2_ValExisted $DaybitJ2_ValType $DaybitJ2_ValData $DaybitJ2_Foreign
  !insertmacro DaybitRecordBaseline "${REG_PATH_BRAVE}"   3 $DaybitJ3_KeyExisted $DaybitJ3_ValExisted $DaybitJ3_ValType $DaybitJ3_ValData $DaybitJ3_Foreign
  !insertmacro DaybitRecordBaseline "${REG_PATH_FIREFOX}" 4 $DaybitJ4_KeyExisted $DaybitJ4_ValExisted $DaybitJ4_ValType $DaybitJ4_ValData $DaybitJ4_Foreign

  ; Step 4: Graceful Process Check Across New & Verified Old Locations
  !insertmacro DaybitEnforceHostClosed "$INSTDIR" "$DaybitVerifiedPrevDir" "install"

  DetailPrint "Daybit Lifecycle: NSIS_HOOK_PREINSTALL completed successfully."
!macroend

; --- Hook 2: NSIS_HOOK_POSTINSTALL ---
!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Daybit Lifecycle: Running NSIS_HOOK_POSTINSTALL..."

  ; Step 1: Register Chrome
  !insertmacro DaybitRegisterBrowser "${REG_PATH_CHROME}"  "${DAYBIT_CHROME_JSON}"  "${DAYBIT_CHROME_ID}"  "allowed_extensions" 1 \
    $DaybitJ1_KeyExisted $DaybitJ1_ValExisted $DaybitJ1_ValType $DaybitJ1_ValData $DaybitJ1_KeyCreated $DaybitJ1_ValChanged $DaybitJ1_Foreign
  ${If} $DaybitRollbackFailed == 1
    !insertmacro DaybitExecuteRollback
  ${EndIf}

  ; Step 2: Register Edge
  !insertmacro DaybitRegisterBrowser "${REG_PATH_EDGE}"    "${DAYBIT_CHROME_JSON}"  "${DAYBIT_CHROME_ID}"  "allowed_extensions" 2 \
    $DaybitJ2_KeyExisted $DaybitJ2_ValExisted $DaybitJ2_ValType $DaybitJ2_ValData $DaybitJ2_KeyCreated $DaybitJ2_ValChanged $DaybitJ2_Foreign
  ${If} $DaybitRollbackFailed == 1
    !insertmacro DaybitExecuteRollback
  ${EndIf}

  ; Step 3: Register Brave
  !insertmacro DaybitRegisterBrowser "${REG_PATH_BRAVE}"   "${DAYBIT_CHROME_JSON}"  "${DAYBIT_CHROME_ID}"  "allowed_extensions" 3 \
    $DaybitJ3_KeyExisted $DaybitJ3_ValExisted $DaybitJ3_ValType $DaybitJ3_ValData $DaybitJ3_KeyCreated $DaybitJ3_ValChanged $DaybitJ3_Foreign
  ${If} $DaybitRollbackFailed == 1
    !insertmacro DaybitExecuteRollback
  ${EndIf}

  ; Step 4: Register Firefox
  !insertmacro DaybitRegisterBrowser "${REG_PATH_FIREFOX}" "${DAYBIT_FIREFOX_JSON}" "${DAYBIT_FIREFOX_ID}" "allowed_origins" 4 \
    $DaybitJ4_KeyExisted $DaybitJ4_ValExisted $DaybitJ4_ValType $DaybitJ4_ValData $DaybitJ4_KeyCreated $DaybitJ4_ValChanged $DaybitJ4_Foreign
  ${If} $DaybitRollbackFailed == 1
    !insertmacro DaybitExecuteRollback
  ${EndIf}

  ; Step 5: Upgrade-safe Auto-Start path repair (ONLY if user already opted in)
  ; Never silently enables Auto-Start if missing, and never touches StartupApproved\Run.
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${If} $0 != ""
    StrCpy $1 '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
    ${If} $0 != $1
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" $1
      DetailPrint "Daybit Lifecycle: Repaired existing Auto-Start registration path for upgraded binary."
    ${EndIf}
  ${EndIf}

  DetailPrint "Daybit Lifecycle: NSIS_HOOK_POSTINSTALL completed successfully."
!macroend

; --- Hook 3: NSIS_HOOK_PREUNINSTALL ---
!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Daybit Lifecycle: Running NSIS_HOOK_PREUNINSTALL..."
  ; Check if host process is running before file deletion (zero force-kill)
  !insertmacro DaybitEnforceHostClosed "$INSTDIR" "" "uninstall"
  DetailPrint "Daybit Lifecycle: NSIS_HOOK_PREUNINSTALL completed successfully."
!macroend

; --- Hook 4: NSIS_HOOK_POSTUNINSTALL ---
!macro NSIS_HOOK_POSTUNINSTALL
  DetailPrint "Daybit Lifecycle: Running NSIS_HOOK_POSTUNINSTALL..."

  ; Remove verified Daybit leaf keys only if empty, preserve foreign keys and parent hives
  !insertmacro DaybitUnregisterBrowser "${REG_PATH_CHROME}"  "${DAYBIT_CHROME_JSON}"
  !insertmacro DaybitUnregisterBrowser "${REG_PATH_EDGE}"    "${DAYBIT_CHROME_JSON}"
  !insertmacro DaybitUnregisterBrowser "${REG_PATH_BRAVE}"   "${DAYBIT_CHROME_JSON}"
  !insertmacro DaybitUnregisterBrowser "${REG_PATH_FIREFOX}" "${DAYBIT_FIREFOX_JSON}"

  DetailPrint "Daybit Lifecycle: NSIS_HOOK_POSTUNINSTALL completed successfully."
!macroend

!endif ; DAYBIT_HOOKS_INCLUDED
