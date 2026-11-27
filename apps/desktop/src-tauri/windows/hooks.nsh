; NSIS hooks of the per-user installer (Tauri 2: bundle.windows.nsis.installerHooks).
; The T3Lab Revit add-in is installed for the current Windows user into
; %APPDATA%\Autodesk\Revit\Addins\<year>\ for every Revit year found (docs/release.md "Revit add-in").
; The work is done by resources\revit-addin\install.mjs with the bundled Node: the same code as
; Settings -> Connections -> "Install / repair add-in" (apps/core/src/addin/install.ts, tested there).
; Uninstall asks first whether to remove the add-ins too (silent /S and passive /P: removed; an update: kept).
; Revit is never closed: when it has the old DLL open the new one goes side by side and the
; log says to restart Revit. A failure here never fails the installer.

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "T3Lab Revit add-in: installing for this Windows user"
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\revit-addin\install.mjs" install'
  Pop $0
  StrCmp $0 "0" +2 0
    DetailPrint "T3Lab Revit add-in: not installed for every Revit year (exit code $0). Use Settings -> Connections -> Install / repair add-in."
  ; The AutoCAD plug-in: a bundle in %APPDATA%\Autodesk\ApplicationPlugins for the AutoCAD years found (autocadInstall.ts).
  DetailPrint "T3Lab AutoCAD plug-in: installing for this Windows user"
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\autocad-addin\install.mjs" install'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; An update (/UPDATE) keeps the add-ins: the new version's installer replaces them right after.
  ; Interactive uninstall: ask first (Yes is the default). Tauri's hooks cannot add a page to the
  ; uninstaller, so this is a message box. Silent (/S) and passive (/P) uninstalls remove them
  ; without asking (/SD IDYES is the answer when silent).
  ${If} $UpdateMode <> 1
    StrCpy $1 "remove"
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "Also remove the T3Lab add-ins for Revit and AutoCAD?$\r$\n$\r$\nOnly the files T3Lab installed for this Windows user are removed. Choose No to keep them (they stay in Revit and AutoCAD until you remove them by hand)." /SD IDYES IDYES +2
        StrCpy $1 "keep"
    ${EndIf}
    ${If} $1 == "remove"
      DetailPrint "T3Lab Revit add-in: removing our files for this Windows user"
      nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\revit-addin\install.mjs" uninstall'
      Pop $0
      DetailPrint "T3Lab AutoCAD plug-in: removing our bundle for this Windows user"
      nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\autocad-addin\install.mjs" uninstall'
      Pop $0
    ${Else}
      DetailPrint "T3Lab add-ins for Revit and AutoCAD: kept, as you chose"
    ${EndIf}
  ${EndIf}
!macroend
