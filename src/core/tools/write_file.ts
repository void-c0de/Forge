import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ToolDefinition } from '../types'
import { orte, resolveForWrite, toRel } from './paths'
import { hashText, splitLines } from './hash'
import { dekodiere, kodiere, KEIN_TEXT, UTF8, type Kodierung } from './datei-text'
import { zerlegeZeilen } from '../zeilenenden'

export const writeFileTool: ToolDefinition = {
  name: 'write_file',
  kind: 'write',
  description: 'Schreibt eine Datei komplett (UTF-8), legt Ordner an. Fuer kleine Aenderungen edit_file verwenden.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'relativ zum Projekt' },
      content: { type: 'string', description: 'ganzer Inhalt' }
    },
    required: ['path', 'content']
  },
  async run(args, ctx) {
    const abs = resolveForWrite(orte(ctx), String(args.path ?? ''))
    let content = String(args.content ?? '')
    const rel = toRel(orte(ctx), abs)
    // Welle 86: Eine vorhandene Datei behaelt ihre Kodierung (BOM, UTF-16, Windows-1252) und - ist sie durchgehend CRLF - ihre
    // Zeilenenden. Ist sie kein verlustfrei lesbarer Text, wird sie nicht still ueberschrieben. Neue Dateien: UTF-8 wie bisher.
    let kodierung: Kodierung = UTF8
    let crlf = '' // Tatsache fuers Modell, wenn Forge die Zeilenenden der Datei beibehalten hat (ganz hinten)
    const alt = await readFile(abs).catch(() => null)
    if (alt?.length) {
      const d = dekodiere(alt)
      if (!d) return { ok: false, output: `Nicht geschrieben: ${rel}. ${KEIN_TEXT}` }
      kodierung = d.kodierung
      const eols = zerlegeZeilen(d.text).eols.filter(Boolean)
      if (eols.length && eols.every((e) => e === '\r\n') && !content.includes('\r') && content.includes('\n')) {
        content = content.replace(/\n/g, '\r\n')
        crlf = ' – Zeilenenden CRLF wie bisher in der Datei.'
      }
    }
    const bytes = kodiere(content, kodierung)
    if (typeof bytes === 'string') return { ok: false, output: `Nicht geschrieben: ${rel}. ${bytes}` }
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, bytes)
    if (alt) ctx.zahlen?.neuGeschrieben(bytes.length) // Welle 88: nur die Zahl - vorhandene Datei ganz neu geschrieben
    // Der geschriebene Inhalt ist dem Modell bekannt: edit_file ohne erneutes read_file erlauben.
    ctx.readCache?.set(abs, hashText(content))
    return { ok: true, output: `geschrieben: ${rel} (${splitLines(content).length} Zeilen)${crlf}` }
  }
}
