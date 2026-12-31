// Welle 87 (Schritt 13): Nach einer abgelehnten Änderung sitzt der nächste Versuch. Der Ausschnitt zeigt die Stelle, die old_text meint
// (Abstimmung aller Zeilen statt „erstes Vorkommen der ersten Zeile“), ein fester Satz sagt, wenn die Änderung schon drin ist, multi_edit
// nennt alle Fehler auf einmal, und ein unbekannter Werkzeugname bekommt die erlaubten Namen. Angenommen wird nichts Neues.
// Ausschließlich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_TOOLS, dispatchTool } from '@core/tools/registry'
import type { ToolContext } from '@core/types'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w87-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })
const ctx = (): ToolContext => ({ cwd, commandTimeoutSec: 15, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, readCache: new Map() }) as ToolContext

/** Erfundene Datei: zehn Funktionen, jede beginnt mit derselben Prüfzeile (häufige erste Zeile). */
const funktion = (i: number): string[] => [`export function rechne${i}(wert: number): number {`, '  if (wert < 0) return 0', `  const faktor = ${i + 2}`, `  const summe = wert * faktor + ${i}`, '  return summe', '}', '']
const DATEI = Array.from({ length: 10 }, (_, i) => funktion(i)).flat()
// die Datei endet mit einem Zeilenumbruch: DATEI.length - 1 Zeilen
const zeileVon = (text: string): number => DATEI.indexOf(text) + 1
/** Nummerierte Zeilen des Ausschnitts in einer Antwort. */
const gezeigt = (out: string): string[] => out.split('\n').filter((l) => /^\d+\|/.test(l))
const anlegen = async (): Promise<void> => { await writeFile(join(cwd, 'rechnen.ts'), DATEI.join('\n'), 'utf8') }

describe('w87 Schritt 13: nach einer Ablehnung sitzt der nächste Versuch', () => {
  // old_text beginnt mit einer Zeile, die es zehnmal gibt, und weicht in einer anderen Zeile vom Stand der Datei ab
  const faelle: [string, string[], string][] = [
    ['Funktion 7, letzte Zeile falsch', ['  if (wert < 0) return 0', '  const faktor = 9', '  const summe = wert * faktor + 7', '  return summe + 1'], '  const faktor = 9'],
    ['Funktion 4, mittlere Zeile falsch', ['  if (wert < 0) return 0', '  const faktor = 6', '  const summe = wert + faktor + 4', '  return summe'], '  const faktor = 6'],
    ['Funktion 9, anders eingerückt und eine Zeile falsch', ['if (wert < 0) return 0', 'const faktor = 11', 'const summe = wert * faktor', 'return summe'], '  const faktor = 11'],
    ['Funktion 2, zwei Zeilen stimmen, eine erfunden', ['  if (wert < 0) return 0', '  const faktor = 4', '  const rest = 1', '  const summe = wert * faktor + 2'], '  const summe = wert * faktor + 2']
  ]
  for (const [name, alt, ziel] of faelle) {
    it(`w87: häufige erste Zeile – ${name}: der Ausschnitt zeigt die gemeinte Stelle, höchstens 12 Zeilen`, async () => {
      await anlegen()
      const r = await dispatchTool('edit_file', { path: 'rechnen.ts', old_text: alt.join('\n'), new_content: '  return 1' }, ctx())
      expect(r.ok).toBe(false)
      expect(r.output).toContain('old_text nicht in der Datei gefunden.')
      const z = gezeigt(r.output)
      expect(z).toContain(`${String(zeileVon(ziel)).padStart(2, '0')}|${ziel}`) // die Zielzeile, nicht das erste Vorkommen in Funktion 0
      expect(z.length).toBeLessThanOrEqual(12)
      expect(z.length).toBeGreaterThan(alt.length) // etwas Umgebung
      expect(await readFile(join(cwd, 'rechnen.ts'), 'utf8')).toBe(DATEI.join('\n')) // nichts geschrieben
    })
  }

  it('w87: schon angewandt (Ersetzung) – fester Satz und die Stelle', async () => {
    await anlegen()
    const r = await dispatchTool('edit_file', { path: 'rechnen.ts', old_text: '  const faktor = 99\n  const summe = wert * faktor + 5', new_content: '  const faktor = 7\n  const summe = wert * faktor + 5' }, ctx())
    expect(r.ok).toBe(false)
    const von = zeileVon('  const faktor = 7')
    expect(r.output).toContain(`new_content steht schon in der Datei (Zeilen ${von}-${von + 1}). Sieh nach, ob die Änderung schon drin ist.`)
    expect(gezeigt(r.output)).toContain(`${von}|  const faktor = 7`)
    expect(gezeigt(r.output).length).toBeLessThanOrEqual(12)
  })

  it('w87: schon angewandt (Einfügung hinter einer vorhandenen Zeile) – fester Satz', async () => {
    const mit = [...DATEI]
    mit.splice(zeileVon('  const faktor = 5'), 0, '  const grenze = 100')
    await writeFile(join(cwd, 'rechnen.ts'), mit.join('\n'), 'utf8')
    const r = await dispatchTool('edit_file', { path: 'rechnen.ts', old_text: '  const faktor = 5\n  const summe = wert * faktor + 3', new_content: '  const faktor = 5\n  const grenze = 100\n  const summe = wert * faktor + 3' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('ob die Änderung schon drin ist')
    expect(gezeigt(r.output).some((l) => l.endsWith('|  const grenze = 100'))).toBe(true)
  })

  it('w87: nicht „schon angewandt“, wenn der alte Text noch da ist oder new_content nur eine Allerweltszeile ist', async () => {
    await anlegen()
    // Löschen einer Zeile mit falschem old_text: new_content steht zwar in der Datei, die zu löschende Zeile aber auch noch
    const a = await dispatchTool('edit_file', { path: 'rechnen.ts', old_text: '  const faktor = 3\n  const summe = wert * faktor + 1\n  return summe * 2', new_content: '  const faktor = 3' }, ctx())
    expect(a.output).not.toContain('schon drin')
    const b = await dispatchTool('edit_file', { path: 'rechnen.ts', old_text: '  gibt es nicht', new_content: '}' }, ctx())
    expect(b.output).not.toContain('schon drin')
  })

  it('w87: multi_edit mit zwei falschen old_text nennt beide Fehler in einer Antwort, mit den gemeinten Stellen', async () => {
    await anlegen()
    const r = await dispatchTool('multi_edit', { path: 'rechnen.ts', edits: [
      { old_text: '  if (wert < 0) return 0\n  const faktor = 3\n  const summe = wert - faktor', new_content: '  return 1' },
      { old_text: '  const faktor = 2', new_content: '  const faktor = 20' },
      { old_text: '  if (wert < 0) return 0\n  const faktor = 10\n  const summe = wert / faktor', new_content: '  return 2' }
    ] }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('nichts geschrieben')
    expect(r.output).toContain('Änderung 1: old_text nicht in der Datei gefunden.')
    expect(r.output).toContain('Änderung 3: old_text nicht in der Datei gefunden.')
    expect(r.output).not.toContain('Änderung 2:')
    const z = gezeigt(r.output)
    expect(z).toContain(`${String(zeileVon('  const faktor = 3')).padStart(2, '0')}|  const faktor = 3`)
    expect(z).toContain(`${zeileVon('  const faktor = 10')}|  const faktor = 10`)
    expect(z.length).toBeLessThanOrEqual(24) // je Fehler höchstens 12
    expect(await readFile(join(cwd, 'rechnen.ts'), 'utf8')).toBe(DATEI.join('\n'))
  })

  it('w87: multi_edit mit falschem old_text UND ungültigem Bereich nennt beides; zwei ungültige Bereiche ebenso', async () => {
    await anlegen()
    const r = await dispatchTool('multi_edit', { path: 'rechnen.ts', edits: [
      { old_text: '  const faktor = 77', new_content: '  const faktor = 78' },
      { start_line: 900, end_line: 901, new_content: 'x' }
    ] }, ctx())
    expect(r.output).toContain('Änderung 1: old_text nicht in der Datei gefunden.')
    expect(r.output).toContain(`Änderung 2: ungültiger Bereich 900-901; Datei hat ${DATEI.length - 1} Zeilen.`)
    const s = await dispatchTool('multi_edit', { path: 'rechnen.ts', edits: [{ start_line: 0, end_line: 1, new_content: 'x' }, { start_line: 2, end_line: 2, new_content: 'y' }, { start_line: 500, end_line: 500, new_content: 'z' }] }, ctx())
    expect(s.output).toContain('Änderung 1: ungültiger Bereich 0-1')
    expect(s.output).toContain('Änderung 3: ungültiger Bereich 500-500')
  })

  it('w87: ein einzelner Fehler in multi_edit lautet wie bisher', async () => {
    await anlegen()
    const r = await dispatchTool('multi_edit', { path: 'rechnen.ts', edits: [{ start_line: 900, end_line: 901, new_content: 'x' }] }, ctx())
    expect(r.output).toBe(`multi_edit abgelehnt (nichts geschrieben): Änderung 1: ungültiger Bereich 900-901; Datei hat ${DATEI.length - 1} Zeilen.`)
  })

  for (const falsch of ['readfile', 'edit', 'bash', 'str_replace_editor']) {
    it(`w87: unbekannter Werkzeugname „${falsch}“ bekommt die erlaubten Namen`, async () => {
      const r = await dispatchTool(falsch, {}, ctx())
      expect(r.ok).toBe(false)
      expect(r.output.startsWith(`Unbekanntes Tool: ${falsch}`)).toBe(true)
      expect(r.output).toContain(`Erlaubte Namen: ${ALL_TOOLS.map((t) => t.name).join(', ')}`)
    })
  }
})
