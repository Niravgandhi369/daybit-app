Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
projectDir = FSO.GetParentFolderName(WScript.ScriptFullName)
psScript = FSO.BuildPath(projectDir, "scripts\launch-dev-preview.ps1")

If Not FSO.FileExists(psScript) Then
    MsgBox "Daybit launcher script not found at: " & vbCrLf & psScript, vbCritical, "Daybit DEV PREVIEW"
    WScript.Quit 1
End If

exitCode = WshShell.Run("powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & psScript & """", 1, True)

If exitCode <> 0 Then
    MsgBox "Daybit DEV PREVIEW startup encountered an error (Code " & exitCode & ")." & vbCrLf & _
           "Please check the diagnostic log at: " & vbCrLf & _
           FSO.BuildPath(projectDir, "scripts\dev-preview-launcher.log"), vbExclamation, "Daybit DEV PREVIEW"
    WScript.Quit exitCode
End If

Set WshShell = Nothing
Set FSO = Nothing
