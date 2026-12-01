!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!ifndef BUILD_UNINSTALLER
Var MotionToolsCheckbox
Var MotionToolsSelected
!endif

!macro customPageAfterChangeDir
  Page custom MotionToolsPage MotionToolsLeave

Function MotionToolsPage
  !insertmacro MUI_HEADER_TEXT "Atelier" "Choisissez les outils à installer."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateCheckbox} 0 12u 100% 20u "Installer les outils de l’atelier"
  Pop $MotionToolsCheckbox
  ${NSD_Check} $MotionToolsCheckbox
  ${NSD_CreateLabel} 0 42u 100% 60u "Blender, ComfyUI, Excalidraw, Open Design, détourage, agrandissement, Remotion et HyperFrames.$\r$\nConnexion Internet et plusieurs Go libres nécessaires. Les modèles ComfyUI et les comptes se configurent séparément."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function MotionToolsLeave
  ${NSD_GetState} $MotionToolsCheckbox $MotionToolsSelected
FunctionEnd
!macroend

!macro customInstall
  ${IfNot} ${Silent}
    ${If} $MotionToolsSelected == ${BST_CHECKED}
      DetailPrint "Installation des outils de l’atelier…"
      nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\provision.ps1" -Component all'
      Pop $0
      ${If} $0 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "Motion Studio est installé. Certains outils n’ont pas pu être installés. Ouvrez Atelier dans l’application pour reprendre leur installation."
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
