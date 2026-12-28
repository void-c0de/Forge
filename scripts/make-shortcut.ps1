# Legt die Desktop-Verknuepfung Forge.lnk an (zeigt auf dist\win-unpacked\Forge.exe).
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "dist\win-unpacked\Forge.exe"
if (-not (Test-Path $exe)) { Write-Error "Forge.exe fehlt: $exe  (zuerst: npm run dist)"; exit 1 }
$ws = New-Object -ComObject WScript.Shell
$lnkPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "Forge.lnk"
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = Split-Path -Parent $exe
$lnk.IconLocation = "$exe,0"
$lnk.Description = "Forge - lokaler Coding-Agent"
$lnk.Save()
Write-Output "Verknuepfung angelegt: $lnkPath -> $exe"
