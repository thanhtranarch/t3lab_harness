`reg query` output in reg.exe's format (CRLF, key lines starting with `HKEY_`, value lines
`    name    REG_TYPE    data`, the "End of search" line of `/s`), for `apps/core/test/registry.test.ts`.

They were written by hand from the documented key layout (docs/release.md, "Registry"), not
captured on a PC with Revit or AutoCAD: no Windows machine with them was available. The GUIDs of
the uninstall entries are made up. Replace them with real captures when one is at hand
(`reg query HKLM\SOFTWARE\Autodesk\Revit\2026 /reg:64 > revit-2026.txt`).
