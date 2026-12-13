' Runs start.cmd with no console window (for autostart). Logs go to logs\<name>.log.
' Usage: wscript start-hidden.vbs [config file]      Stop it with stop.cmd [config file].
Dim fso, dir, cfg
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cfg = ""
If WScript.Arguments.Count > 0 Then cfg = " " & WScript.Arguments(0)
CreateObject("WScript.Shell").Run "cmd /c """"" & dir & "\start.cmd""" & cfg & """", 0, False
