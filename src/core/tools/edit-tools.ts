// Welle 33: Tools, die eine Datei ueber ihr path-Argument aendern (Sicherung, Vorschau/Bloecke, Syntaxpruefung, Lese-Buch ...).
export const FILE_EDIT_TOOLS: ReadonlySet<string> = new Set(['write_file', 'edit_file', 'multi_edit'])

export function isFileEditTool(name: string | undefined): boolean {
  return !!name && FILE_EDIT_TOOLS.has(name)
}
