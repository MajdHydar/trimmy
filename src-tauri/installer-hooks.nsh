; Adds Trimmy to Explorer's "Open with" list for .mp4, .mkv and .mov.
; It never writes the (default) value of those extensions, so Trimmy never
; becomes the default player.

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
