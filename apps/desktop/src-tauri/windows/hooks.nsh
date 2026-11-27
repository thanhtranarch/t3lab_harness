; NSIS hooks of the per-user installer (Tauri 2: bundle.windows.nsis.installerHooks).
; The T3Lab Revit add-in is installed for the current Windows user into
; %APPDATA%\Autodesk\Revit\Addins\<year>\ for every Revit year found (docs/release.md "Revit add-in").
; The work is done by resources\revit-addin\install.mjs with the bundled Node: the same code as
; Settings -> Connections -> "Install / repair add-in" (apps/core/src/addin/install.ts, tested there).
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
  ; An update (/UPDATE) keeps the add-in: the new version's installer replaces it right after.
  ${If} $UpdateMode <> 1
    DetailPrint "T3Lab Revit add-in: removing our files for this Windows user"
    nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\revit-addin\install.mjs" uninstall'
    Pop $0
    DetailPrint "T3Lab AutoCAD plug-in: removing our bundle for this Windows user"
    nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\autocad-addin\install.mjs" uninstall'
    Pop $0
  ${EndIf}
!macroend
