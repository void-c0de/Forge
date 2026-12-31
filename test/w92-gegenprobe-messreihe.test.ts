// Welle 92 (Gegenprobe zu Schritt 21): Stellen, an denen die Messreihe falsch messen würde.
//   1. Läufe ohne Modell (--mock) dürfen nie als fertige Läufe einer echten Reihe zählen.
//   2. „bestanden“ braucht die Zeile „BESTANDEN: …“ des Prüfers - ein Projekt, das den Prüfer beim Laden still beendet, besteht nicht.
//   3. Fällt der Modell-Server mitten in der Reihe aus, wird nichts mehr gemessen (sonst zählt jeder weitere Lauf als „falsch“ -
//      und „Schon erledigt“ sogar als „bestanden“).
//   4. Strg+C, das einen Augenblick nach dem Ende von Forge ankommt: Der angefangene Lauf zählt nicht als „abgestürzt“.
//   5. Eine halb geschriebene letzte Zeile (Rechner aus) verschluckt das nächste Ergebnis nicht.
// Ohne Modell, ohne Electron (Forge ist eine Attrappe), nur erfundene Daten. Temp-Ordner mit realpathSync.native (Windows: 8.3-Namen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const AUFGABEN = join(root, 'bench-tasks')

interface Aufgabe { name: string; dir: string; titel: string; auftrag: string; pakete?: string[] }
interface Zeile { task: string; lauf: number; status: string; mock: boolean; forgeStatus: string | null }
interface ForgeLauf { stdout: string; stderr: string; code: number | null; durationSec: number }
type Start = (o: { cfgPath: string; data: string; proj: string; timeoutSec: number }) => Promise<ForgeLauf>
interface Reihe {
  ladeAufgaben(ordner?: string): Aufgabe[]
  pruefe(aufgabe: Aufgabe, projekt: string, laufOrdner: string): { ok: boolean; ausgabe: string }
  runReihe(args: Record<string, unknown>, deps?: { starteForge?: Start; log?: (s: string) => void; modell?: Record<string, unknown>; serverDa?: (url: string) => Promise<boolean> }): Promise<{ zeilen: Zeile[]; auswertungPfad: string; abgebrochen: boolean; blockiert: number }>
}
const lade = async (): Promise<Reihe> => (await import(pathToFileURL(join(root, 'scripts', 'bench-reihe.mjs')).href)) as Reihe

let tmp: string
beforeEach(() => { tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w92-gp-mess-'))) })
afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

const ergebnis = (status: string): string => 'FORGE_E2E_RESULT ' + JSON.stringify({ ok: true, steps: [{ toolCards: [], stats: { usedTokens: 10, rounds: 1 }, runs: [{ status, verifyGreen: false }] }], memory: [], lauf: null }) + '\n'
/** Attrappe statt Forge: legt die Lösung der Aufgabe ins Projekt und meldet „success“. */
const loest = (alle: Aufgabe[], gestartet: string[]): Start => async (o) => {
  const cfg = JSON.parse(readFileSync(o.cfgPath, 'utf8')) as { steps: { userInput: string }[] }
  const a = alle.find((x) => x.auftrag === cfg.steps[0]!.userInput)!
  gestartet.push(a.name)
  if (existsSync(join(a.dir, 'loesung'))) cpSync(join(a.dir, 'loesung'), o.proj, { recursive: true })
  return { stdout: ergebnis('success'), stderr: '', code: 0, durationSec: 3 }
}
const MODELL = { model: 'erfundenes-modell', contextWindow: 32768 }
const immerDa = async (): Promise<boolean> => true

describe('Welle 92 (Gegenprobe): Läufe ohne Modell und echte Läufe', () => {
  it('ein Probelauf mit --mock zählt in der echten Reihe gleichen Namens nicht als fertig', async () => {
    const r = await lade()
    const alle = r.ladeAufgaben(AUFGABEN)
    const out = join(tmp, 'aus')
    const nur = ['f05_mehrdeutige_ersetzung', 'f06_crlf']
    const gestartet: string[] = []
    const probe = await r.runReihe({ reihe: true, label: 'vorher', repeat: 1, mock: true, out, nur, off: [] }, { starteForge: loest(alle, gestartet), log: () => undefined })
    expect(probe.zeilen.map((z) => z.status)).toEqual(['bestanden', 'bestanden'])
    // jetzt der echte Befehl (ohne --mock): alle Läufe stehen noch aus
    gestartet.length = 0
    const meldungen: string[] = []
    const echt = await r.runReihe({ reihe: true, label: 'vorher', repeat: 1, mock: false, out, nur, off: [] }, { starteForge: loest(alle, gestartet), log: (s) => meldungen.push(s), modell: MODELL, serverDa: immerDa })
    expect(gestartet).toEqual(nur)
    expect(meldungen.join('\n')).not.toContain('schon fertig')
    expect(echt.zeilen.length).toBe(2)
    expect(echt.zeilen.every((z) => z.mock === false)).toBe(true)
    const md = readFileSync(echt.auswertungPfad, 'utf8')
    expect(md).not.toContain('ohne Modell')
    expect(md).toContain('Modell: erfundenes-modell')
    // und umgekehrt: der Probelauf danach verändert die echte Auswertung nicht
    await r.runReihe({ reihe: true, label: 'vorher', repeat: 1, mock: true, out, nur, off: [] }, { starteForge: loest(alle, gestartet), log: () => undefined })
    expect(readFileSync(echt.auswertungPfad, 'utf8')).toBe(md)
  }, 60_000)
})

describe('Welle 92 (Gegenprobe): der Prüfer', () => {
  it('ein Projekt, das den Prüfer beim Laden mit Exit 0 beendet, gilt nicht als bestanden', async () => {
    const r = await lade()
    const aufgabe = join(tmp, 'aufgabe')
    const proj = join(tmp, 'projekt')
    mkdirSync(join(aufgabe, 'seed'), { recursive: true })
    mkdirSync(proj, { recursive: true })
    writeFileSync(join(aufgabe, 'pruefer.mjs'), "import { pathToFileURL } from 'node:url'\nimport { join } from 'node:path'\nconst m = await import(pathToFileURL(join(process.argv[2], 'rechne.mjs')).href)\nif (m.rechne(2) !== 4) { console.log('FALSCH: rechne(2) ist nicht 4'); process.exit(1) }\nconsole.log('BESTANDEN: rechne() stimmt')\n")
    // „Lösung“ mit einem Selbsttest am Dateiende, der den ganzen Prozess beendet - die Funktion selbst ist falsch
    writeFileSync(join(proj, 'rechne.mjs'), 'export function rechne(x) { return x + 1 }\nconsole.log("Selbsttest ok")\nprocess.exit(0)\n')
    const e = r.pruefe({ name: 'erfunden', dir: aufgabe, titel: 'Erfunden', auftrag: '', pakete: [] }, proj, join(tmp, 'lauf'))
    expect(e.ok).toBe(false)
    expect(e.ausgabe).toMatch(/^FALSCH: /)
    // Gegenstück: die richtige Lösung besteht weiter
    writeFileSync(join(proj, 'rechne.mjs'), 'export function rechne(x) { return x * 2 }\n')
    expect(r.pruefe({ name: 'erfunden', dir: aufgabe, titel: 'Erfunden', auftrag: '', pakete: [] }, proj, join(tmp, 'lauf'))).toEqual({ ok: true, ausgabe: 'BESTANDEN: rechne() stimmt' })
  })

  it('der Prüfer hinterlässt nichts im Temp-Ordner des Benutzers: sein Temp-Ordner ist die Hülle, die danach gelöscht wird', async () => {
    const r = await lade()
    const aufgabe = join(tmp, 'spion')
    const proj = join(tmp, 'projekt')
    mkdirSync(join(aufgabe, 'seed'), { recursive: true })
    mkdirSync(proj, { recursive: true })
    writeFileSync(join(aufgabe, 'pruefer.mjs'), "import { tmpdir } from 'node:os'\nimport { mkdtempSync } from 'node:fs'\nimport { join } from 'node:path'\nconsole.log('BESTANDEN: ' + JSON.stringify({ temp: mkdtempSync(join(tmpdir(), 'forge-pruefer-')), kopie: process.argv[2] }))\n")
    const e = r.pruefe({ name: 'spion', dir: aufgabe, titel: 'Spion', auftrag: '', pakete: [] }, proj, join(tmp, 'lauf'))
    expect(e.ok).toBe(true)
    const sicht = JSON.parse(e.ausgabe.slice('BESTANDEN: '.length)) as { temp: string; kopie: string }
    expect(dirname(dirname(sicht.temp)).toLowerCase()).toBe(dirname(dirname(sicht.kopie)).toLowerCase()) // neben der Kopie, in derselben Hülle
    expect(existsSync(sicht.temp)).toBe(false)
  })
})

describe('Welle 92 (Gegenprobe): Ausfälle mitten in der Reihe', () => {
  it('antwortet der Modell-Server nicht mehr, hört die Reihe auf: kein Lauf zählt als „falsch“ oder „bestanden“, derselbe Befehl setzt fort', async () => {
    const r = await lade()
    const alle = r.ladeAufgaben(AUFGABEN)
    const out = join(tmp, 'aus')
    const nur = ['f05_mehrdeutige_ersetzung', 'f06_crlf', 'f11_schon_erledigt']
    const gestartet: string[] = []
    let serverLebt = true
    // erster Lauf klappt, dann ist der Server weg: Forge endet sofort mit „error“ und hat nichts geändert
    const start: Start = async (o) => {
      if (!gestartet.length) return loest(alle, gestartet)(o)
      serverLebt = false
      gestartet.push('?')
      return { stdout: ergebnis('error'), stderr: '', code: 0, durationSec: 1 }
    }
    const meldungen: string[] = []
    const args = { reihe: true, label: 'vorher', repeat: 1, mock: false, out, nur, off: [] }
    const erster = await r.runReihe(args, { starteForge: start, log: (s) => meldungen.push(s), modell: MODELL, serverDa: async () => serverLebt })
    expect(erster.zeilen.map((z) => [z.task, z.status])).toEqual([['f05_mehrdeutige_ersetzung', 'bestanden']])
    expect(gestartet.length).toBe(2) // nach dem ersten Ausfall wird nichts mehr gestartet
    expect(erster.blockiert).toBeGreaterThan(0)
    expect(meldungen.join('\n')).toMatch(/Modell-Server .* antwortet nicht mehr/)
    expect(readFileSync(join(out, 'reihe', 'vorher', 'ergebnisse.jsonl'), 'utf8').trim().split('\n').length).toBe(1)
    // Server wieder da: derselbe Befehl macht bei der zweiten Aufgabe weiter
    serverLebt = true
    const wieder: string[] = []
    const zweiter = await r.runReihe(args, { starteForge: loest(alle, wieder), log: () => undefined, modell: MODELL, serverDa: immerDa })
    expect(wieder).toEqual(['f06_crlf', 'f11_schon_erledigt'])
    expect(zweiter.zeilen.map((z) => z.status)).toEqual(['bestanden', 'bestanden', 'bestanden'])
  }, 60_000)

  it('ein Fehler von Forge bei laufendem Server bleibt ein gemessener Lauf und steht in der Auswertung', async () => {
    const r = await lade()
    const out = join(tmp, 'aus')
    const e = await r.runReihe({ reihe: true, label: 'vorher', repeat: 1, mock: false, out, nur: ['f06_crlf'], off: [] }, { starteForge: async () => ({ stdout: ergebnis('error'), stderr: '', code: 0, durationSec: 1 }), log: () => undefined, modell: MODELL, serverDa: immerDa })
    expect(e.zeilen.map((z) => [z.status, z.forgeStatus])).toEqual([['falsch', 'error']])
    expect(readFileSync(e.auswertungPfad, 'utf8')).toMatch(/Mit einem Fehler beendet[^\n]*: 1/)
  }, 60_000)

  it('Strg+C kommt einen Augenblick nach dem Ende von Forge an: der angefangene Lauf zählt nicht als „abgestürzt“', async () => {
    const r = await lade()
    const out = join(tmp, 'aus')
    const args = { reihe: true, label: 'vorher', repeat: 1, mock: true, out, nur: ['f06_crlf', 'f05_mehrdeutige_ersetzung'], off: [] }
    // wie am Terminal: Strg+C trifft Forge und das Skript zugleich - Forge ist schon weg (kein Ergebnis), das Signal hier kommt 30 ms später
    const start: Start = async () => { setTimeout(() => process.emit('SIGINT'), 30); return { stdout: '', stderr: '', code: null, durationSec: 4 } }
    const e = await r.runReihe(args, { starteForge: start, log: () => undefined })
    expect(e.abgebrochen).toBe(true)
    expect(e.zeilen).toEqual([])
    expect(existsSync(join(out, 'reihe', 'mock-vorher', 'ergebnisse.jsonl'))).toBe(false)
    expect(process.listenerCount('SIGINT')).toBe(0)
  }, 60_000)

  it('eine halb geschriebene letzte Zeile verschluckt das nächste Ergebnis nicht', async () => {
    const r = await lade()
    const alle = r.ladeAufgaben(AUFGABEN)
    const out = join(tmp, 'aus')
    const args = { reihe: true, label: 'vorher', repeat: 1, mock: true, out, nur: ['f05_mehrdeutige_ersetzung', 'f06_crlf'], off: [] }
    const ordner = join(out, 'reihe', 'mock-vorher')
    mkdirSync(ordner, { recursive: true })
    appendFileSync(join(ordner, 'ergebnisse.jsonl'), '{"reihe":"vorher","task":"f05_mehrdeutige_ersetzung","lauf":1,"sta') // Rechner aus mitten im Schreiben
    const gestartet: string[] = []
    await r.runReihe(args, { starteForge: loest(alle, gestartet), log: () => undefined })
    expect(gestartet.length).toBe(2)
    // nächster Aufruf: beide Läufe sind fertig, nichts wird wiederholt
    gestartet.length = 0
    const noch = await r.runReihe(args, { starteForge: loest(alle, gestartet), log: () => undefined })
    expect(gestartet).toEqual([])
    expect(noch.zeilen.length).toBe(2)
  }, 60_000)
})
