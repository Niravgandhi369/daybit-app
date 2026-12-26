' Daybit DEV PREVIEW - VBScript Adapter
' Delegates to the robust PowerShell launcher with full error and output preservation.

Option Explicit

Dim WshShell, FSO, scriptDir, projectDir, psScript, exitCode

Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")

scriptDir = FSO.GetParentFolderName(WScript.ScriptFullName)
projectDir = FSO.GetParentFolderName(scriptDir)

If FSO.FileExists(FSO.BuildPath(scriptDir, "package.json")) Then
    projectDir = scriptDir
End If

psScript = FSO.BuildPath(scriptDir, "launch-dev-preview.ps1")

If Not FSO.FileExists(psScript) Then
    MsgBox "Daybit launcher script not found at: " & vbCrLf & psScript, vbCritical, "Daybit DEV PREVIEW"
    WScript.Quit 1
End If

' Run PowerShell launcher visibly so any startup output or error remains clear to the user
exitCode = WshShell.Run("powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & psScript & """", 1, True)

If exitCode <> 0 Then
    MsgBox "Daybit DEV PREVIEW startup encountered an error (Code " & exitCode & ")." & vbCrLf & _
           "Please check the diagnostic log at: " & vbCrLf & _
           FSO.BuildPath(scriptDir, "dev-preview-launcher.log"), vbExclamation, "Daybit DEV PREVIEW"
    WScript.Quit exitCode
End If

Set WshShell = Nothing
Set FSO = Nothing
