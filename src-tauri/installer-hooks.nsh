; Adds Trimmy to Explorer's "Open with" list for .mp4, .mkv and .mov.
; It never writes the (default) value of those extensions, so Trimmy never
; becomes the default player.

; Runs at the top of the installer's Install section, before any file is copied.
; Deletes the FFmpeg DLLs an earlier version installed, so an upgrade to an
; FFmpeg build whose DLLs have other names (avcodec-62.dll -> avcodec-63.dll)
; leaves no stale ones beside ffmpeg.exe. The new DLLs are copied right after.
; The hook runs before Tauri's "Trimmy is running" check, so while trimmy.exe
; is running (it cannot be opened for writing then) nothing is deleted: if the
; user cancels at that prompt, the installed Trimmy still works.
!macro NSIS_HOOK_PREINSTALL
  Push $0
  ClearErrors
  IfFileExists "$INSTDIR\trimmy.exe" 0 trimmy_dlls_unlocked
    FileOpen $0 "$INSTDIR\trimmy.exe" a
    IfErrors trimmy_dlls_done
    FileClose $0
  trimmy_dlls_unlocked:
  Delete "$INSTDIR\av*.dll"
  Delete "$INSTDIR\sw*.dll"
  Delete "$INSTDIR\postproc*.dll"
  trimmy_dlls_done:
  ClearErrors
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\Trimmy.Video" "" "Video"
  WriteRegStr HKCU "Software\Classes\Trimmy.Video\shell\open\command" "" '"$INSTDIR\trimmy.exe" "%1"'
  WriteRegNone HKCU "Software\Classes\.mp4\OpenWithProgids" "Trimmy.Video"
  WriteRegNone HKCU "Software\Classes\.mkv\OpenWithProgids" "Trimmy.Video"
  WriteRegNone HKCU "Software\Classes\.mov\OpenWithProgids" "Trimmy.Video"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Trimmy.Video"
  DeleteRegValue HKCU "Software\Classes\.mp4\OpenWithProgids" "Trimmy.Video"
  DeleteRegValue HKCU "Software\Classes\.mkv\OpenWithProgids" "Trimmy.Video"
  DeleteRegValue HKCU "Software\Classes\.mov\OpenWithProgids" "Trimmy.Video"
!macroend
