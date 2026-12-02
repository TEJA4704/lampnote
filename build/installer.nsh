; Lampnote offers itself under "Open with" for PDFs, books and comics, and never makes itself
; their default program. It adds its name to each type's OpenWithProgids list (which Windows
; shows under "Open with") and leaves the type's own default untouched: the PDF reader a person
; already has stays their PDF reader. (Markdown is different: Lampnote is an editor for it, and
; electron-builder registers .md and .markdown from "fileAssociations" in package.json.)
;
; Included by electron-builder (package.json: build.nsis.include). SHCTX is the current user or
; the whole computer, whichever the person chose when installing.

!macro lampnoteReaderTypes _MACRO
  !insertmacro ${_MACRO} "pdf"
  !insertmacro ${_MACRO} "epub"
  !insertmacro ${_MACRO} "fb2"
  !insertmacro ${_MACRO} "fbz"
  !insertmacro ${_MACRO} "mobi"
  !insertmacro ${_MACRO} "azw"
  !insertmacro ${_MACRO} "azw3"
  !insertmacro ${_MACRO} "kf8"
  !insertmacro ${_MACRO} "prc"
  !insertmacro ${_MACRO} "cbz"
  !insertmacro ${_MACRO} "cbt"
  !insertmacro ${_MACRO} "cb7"
!macroend

!macro lampnoteAddOpenWith EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Lampnote.Reader" ""
!macroend

!macro lampnoteRemoveOpenWith EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Lampnote.Reader"
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\Lampnote.Reader" "" "Document to read in Lampnote"
  WriteRegStr SHCTX "Software\Classes\Lampnote.Reader" "FriendlyTypeName" "Document to read in Lampnote"
  WriteRegStr SHCTX "Software\Classes\Lampnote.Reader\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\Lampnote.Reader\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro lampnoteReaderTypes lampnoteAddOpenWith
  ; Tell Explorer the list of programs for these types changed.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  !insertmacro lampnoteReaderTypes lampnoteRemoveOpenWith
  DeleteRegKey SHCTX "Software\Classes\Lampnote.Reader"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
