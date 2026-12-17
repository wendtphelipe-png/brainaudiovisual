' Liga o Estudio de dublagem v2 sem abrir janela preta, pelo guardiao.js, que
' religa o estudio sozinho se ele cair ou travar.
' Se o guardiao ja estiver ligado, nao faz nada (ele percebe e sai).
' O registro do servidor fica em estudio\dados\servidor.log; o do guardiao em estudio\guardiao.log.
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
raiz = fso.GetParentFolderName(pasta)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = raiz
sh.Run "node estudio\guardiao.js", 0, False
