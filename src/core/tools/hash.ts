import { createHash } from 'node:crypto'

// Hash ueber Zeilen (SPEC 3.3): sha256 der mit \n verbundenen Zeilen ohne CR, erste 8 Hex-Zeichen.
export function hashLines(lines: string[]): string {
  return createHash('sha256')
    .update(lines.map((l) => l.replace(/\r$/, '')).join('\n'))
    .digest('hex')
    .slice(0, 8)
}

// Zeilen einer Datei; ein abschliessender Zeilenumbruch erzeugt keine leere Extra-Zeile.
export function splitLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

// Hash ueber den ganzen Dateiinhalt (ohne CR), fuer den Lesespeicher von read_file/edit_file.
export function hashText(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16)
}
