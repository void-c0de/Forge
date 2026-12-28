; Welle 74: Ergaenzung zum NSIS-Installer von electron-builder (electron-builder.yml, nsis.include).

; Forge kann schon unter einem anderen Schluessel in der Registry eingetragen sein - ohne Hilfe stuende es nach dem Update ein
; zweites Mal unter "Installierte Apps". Erkannt wird es nur am Inhalt: gleicher Name, gleicher Ordner, gleiche
; Entfernen-Datei. Schleife ueber HKCU\...\Uninstall; ${CODE} laeuft fuer jeden Treffer ($R2 = alter Schluessel, $R3 = sein UninstallString).
!define FORGE_UNINSTALL_WURZEL "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!macro forgeAlteInstallation CODE
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R1 0
  ${do}
    EnumRegKey $R2 HKCU "${FORGE_UNINSTALL_WURZEL}" $R1
    ${if} $R2 == ""
      ${break}
    ${endIf}
    IntOp $R1 $R1 + 1
    ${if} $R2 != "${UNINSTALL_APP_KEY}"
      ReadRegStr $R0 HKCU "${FORGE_UNINSTALL_WURZEL}\$R2" DisplayName
      ReadRegStr $R3 HKCU "${FORGE_UNINSTALL_WURZEL}\$R2" UninstallString
      ReadRegStr $R4 HKCU "Software\$R2" InstallLocation
      ${if} $R0 == "${UNINSTALL_DISPLAY_NAME}"
      ${andIf} $R4 == "$INSTDIR"
        StrLen $R4 '"$INSTDIR\${UNINSTALL_FILENAME}"'
        StrCpy $R0 $R3 $R4
        ${if} $R0 == '"$INSTDIR\${UNINSTALL_FILENAME}"'
          !insertmacro ${CODE}
        ${endIf}
      ${endIf}
    ${endIf}
  ${loop}
  ClearErrors
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

; Vor dem Installieren: die Angaben der alten Installation unter den neuen Schluessel legen. Damit laeuft ein gewoehnliches Update - die alte
; Fassung raeumt sich selbst weg (samt ihrem Schluessel), Startmenue, Desktop-Symbol und Taskleiste bleiben, wie sie sind. Bricht die
; Installation vorher ab, ist die alte unveraendert da.
!macro forgeUebernehmen
  WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" UninstallString $R3
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"
  ReadRegStr $R0 HKCU "Software\$R2" KeepShortcuts
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" KeepShortcuts $R0
  ReadRegStr $R0 HKCU "Software\$R2" ShortcutName
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" ShortcutName $R0
!macroend
!macro customInit
  !insertmacro forgeAlteInstallation forgeUebernehmen
!macroend

; Nach dem Installieren: was dann noch von ihr eingetragen ist (ihre Entfernen-Datei fehlte), zeigt auf nichts mehr.
!macro forgeAustragen
  DeleteRegKey HKCU "${FORGE_UNINSTALL_WURZEL}\$R2"
  DeleteRegKey HKCU "Software\$R2"
  IntOp $R1 $R1 - 1
!macroend

!macro customInstall
  !insertmacro forgeAlteInstallation forgeAustragen
  ; electron-builder legt eine Kopie des Installers (rund 100 MB) fuer Teil-Downloads ab - Forge laedt immer die ganze Datei
  !ifdef APP_INSTALLER_STORE_FILE
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    RMDir "$LOCALAPPDATA\forge-updater"
  !endif
!macroend

; "Mit Forge öffnen" unter einem anderen Schluessel: erkannt an Forges Beschriftung und an Forges Startangabe im Befehl.
!macro forgeAltesMenueWeg WURZEL
  StrCpy $R1 0
  ${do}
    EnumRegKey $R2 HKCU "${WURZEL}" $R1
    ${if} $R2 == ""
      ${break}
    ${endIf}
    IntOp $R1 $R1 + 1
    ReadRegStr $R0 HKCU "${WURZEL}\$R2" ""
    StrCpy $R4 $R0 10
    ${if} $R4 == "Mit Forge "
      ReadRegStr $R0 HKCU "${WURZEL}\$R2\command" ""
      ; steht --forge-open-folder im Befehl? (Zeichen fuer Zeichen - der Entferner hat keine Suchfunktion)
      StrCpy $R3 0
      ${do}
        StrCpy $R4 $R0 19 $R3
        ${if} $R4 == ""
          ${break}
        ${endIf}
        ${if} $R4 == "--forge-open-folder"
          DeleteRegKey HKCU "${WURZEL}\$R2"
          IntOp $R1 $R1 - 1
          ${break}
        ${endIf}
        IntOp $R3 $R3 + 1
      ${loop}
    ${endIf}
  ${loop}
  ClearErrors
!macroend

; Entfernen (nicht beim Update): nur, was Forge selbst in die Registry des Benutzers eingetragen hat - "Mit Forge öffnen" im Explorer
; (src/main/open-with.ts) und die Grafikwahl fuer diese exe (src/main/gpu-win.ts). Chats, Einstellungen und Wissen bleiben liegen.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\Directory\shell\app.forge.desktop"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\app.forge.desktop"
    !insertmacro forgeAltesMenueWeg "Software\Classes\Directory\shell"
    !insertmacro forgeAltesMenueWeg "Software\Classes\Directory\Background\shell"
    DeleteRegValue HKCU "Software\Microsoft\DirectX\UserGpuPreferences" "$INSTDIR\Forge.exe"
  ${endIf}
!macroend
