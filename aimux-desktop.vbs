' aimux standalone desktop launcher (zero-compile, no console window).
' Double-click to open the management console in a dedicated app window
' (no address bar / tabs). Closing that window stops the local server.
Option Explicit

Dim shell, fso, root, nodeDir, nodeExe, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)

nodeExe = "node.exe"
On Error Resume Next
nodeDir = shell.RegRead("HKLM\SOFTWARE\Node.js\InstallPath")
If Err.Number = 0 And nodeDir <> "" Then
  If fso.FileExists(fso.BuildPath(nodeDir, "node.exe")) Then
    nodeExe = fso.BuildPath(nodeDir, "node.exe")
  End If
End If
On Error GoTo 0

shell.CurrentDirectory = root
cmd = """" & nodeExe & """ """ & root & "\bin\aimux.js"" desktop --port 4783"
' Wait without showing a console window: when the app window closes normally
' node exits 0 and this script ends silently; on startup failure surface why.
exitCode = shell.Run(cmd, 0, True)
If exitCode <> 0 Then
  aimuxHome = shell.ExpandEnvironmentStrings("%AIMUX_HOME%")
  If aimuxHome = "%AIMUX_HOME%" Or aimuxHome = "" Then
    aimuxHome = shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\.aimux"
  End If
  MsgBox "aimux 桌面窗口启动失败（退出码 " & exitCode & "）。" & vbCrLf & vbCrLf & _
    "请确认已安装 Node.js 18+，且 4783 端口未被其他程序占用。" & vbCrLf & _
    "详细日志：" & aimuxHome & "\logs", vbExclamation, "aimux"
End If
