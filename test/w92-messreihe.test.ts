// Welle 92 (Schritt 21): Messreihe - 16 kleine Aufgaben (12 Fallen, 3 Kontrollen in TypeScript, 1 lange), Status getrennt, Plan vor dem
// ersten Lauf, abbrechen und fortsetzen, deutsche Auswertung. Dazu die drei Regeln gegen Mess-Fallen: Der Prüfer sieht nur den
// Aufgabenordner (nie Protokolle), Pakete liegen vorab bereit, gezählt werden auch Aufrufe, abgelehnte Änderungen und „aufgehört ohne
// Änderung“. Alles ohne Modell und ohne Electron (Forge selbst wird hier durch eine Attrappe ersetzt); nur erfundene Daten.
// Temp-Ordner mit realpathSync.native (Windows: kurze 8.3-Namen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const AUFGABEN = join(root, 'bench-tasks')

interface Aufgabe { name: string; dir: string; titel: string; art: 'falle' | 'kontrolle' | 'lang'; falle: string; auftrag: string; verify: string | null; zeitlimitSec: number; typischSec: number; pakete?: string[]; seedBesteht?: boolean; kuerzenAbToken?: number }
interface Zeile { reihe: string; task: string; art: string; lauf: number; status: string; forgeStatus: string | null; aufrufe: number | null; abgelehnt: number | null; ohneAenderung: boolean | null; durationSec: number; pruefung: string; [k: string]: unknown }
interface ForgeLauf { stdout: string; stderr: string; code: number | null; durationSec: number }
interface Reihe {
  ladeAufgaben(ordner?: string): Aufgabe[]
  planeLaeufe(aufgaben: Aufgabe[], wiederholungen: number, zeilen: Zeile[]): { aufgabe: Aufgabe; lauf: number }[]
  schaetzeDauer(plan: { aufgabe: Aufgabe; lauf: number }[], zeilen: Zeile[]): { erwartetSec: number; hoechstensSec: number }
  dauerText(sec: number): string
  kopiereFuerPruefer(projekt: string, ziel: string, pakete?: string[]): void
  pruefe(aufgabe: Aufgabe, projekt: string, laufOrdner: string): { ok: boolean; ausgabe: string }
  baumStand(ordner: string): Record<string, string>
  zaehleAusZahlen(zahlen: unknown): { aufrufe: number | null; abgelehnt: number | null }
  mockSkript(aufgabe: Aufgabe): { content?: string; toolCalls?: { name: string; arguments: Record<string, unknown> }[] }[]
  richteProjektEin(aufgabe: Aufgabe, projekt: string): string[]
  auswertung(label: string, aufgaben: Aufgabe[], zeilen: Zeile[], wiederholungen: number, o?: { mock?: boolean; vergleich?: { label: string; zeilen: Zeile[] } }): string
  runReihe(args: Record<string, unknown>, deps?: { starteForge?: (o: { cfgPath: string; data: string; proj: string; timeoutSec: number }) => Promise<ForgeLauf>; log?: (s: string) => void }): Promise<{ zeilen: Zeile[]; auswertungPfad: string; abgebrochen: boolean }>
}
interface Bench { parseArgs(argv: string[]): Record<string, unknown> }
const lade = async (): Promise<Reihe> => (await import(pathToFileURL(join(root, 'scripts', 'bench-reihe.mjs')).href)) as Reihe
const ladeBench = async (): Promise<Bench> => (await import(pathToFileURL(join(root, 'scripts', 'bench-forge.mjs')).href)) as Bench

let tmp: string
beforeEach(() => { tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w92-mess-'))) })
afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

/** Projekt wie vor einem Lauf: seed/ plus (optional) eine Auflage darüber. */
function projekt(a: Aufgabe, auflage?: 'loesung' | 'falsch'): string {
  const p = join(tmp, `${a.name}-${auflage ?? 'seed'}`)
  cpSync(join(a.dir, 'seed'), p, { recursive: true })
  if (auflage && existsSync(join(a.dir, auflage))) cpSync(join(a.dir, auflage), p, { recursive: true })
  if (a.verify) writeFileSync(join(p, 'forge.json'), JSON.stringify({ verify: a.verify }, null, 2)) // wie im echten Lauf
  return p
}

describe('Welle 92: die Aufgaben', () => {
  it('16 Aufgaben: 12 Fallen, 3 Kontrollen in TypeScript, 1 lange; jede vollständig beschrieben; ein Durchgang mit 3 Wiederholungen bleibt unter 3 Stunden', async () => {
    const r = await lade()
    const a = r.ladeAufgaben(AUFGABEN)
    expect(a.length).toBe(16)
    expect(a.filter((x) => x.art === 'falle').length).toBe(12)
    expect(a.filter((x) => x.art === 'kontrolle').length).toBe(3)
    expect(a.filter((x) => x.art === 'lang').length).toBe(1)
    for (const x of a) {
      expect(x.titel.length, x.name).toBeGreaterThan(5)
      expect(x.falle.length, x.name).toBeGreaterThan(10)
      expect(x.auftrag.length, x.name).toBeGreaterThan(20)
      expect(x.zeitlimitSec, x.name).toBeGreaterThanOrEqual(60)
      expect(x.typischSec, x.name).toBeLessThanOrEqual(x.zeitlimitSec)
      expect(existsSync(join(x.dir, 'pruefer.mjs')), x.name).toBe(true)
      expect(readdirSync(join(x.dir, 'seed')).length, x.name).toBeGreaterThan(0)
      // Windows: der Prüfbefehl ruft nur node auf (keine Shell-Besonderheiten außer der Pipe, die cmd und bash gleich behandeln)
      if (x.verify) expect(x.verify, x.name).toMatch(/^node [\w./ -]+( \| node [\w./-]+)?$/)
    }
    expect(a.filter((x) => x.art === 'kontrolle').every((x) => readdirSync(join(x.dir, 'seed', 'src')).every((f) => f.endsWith('.ts')))).toBe(true)
    expect(a.find((x) => x.art === 'lang')!.kuerzenAbToken).toBeGreaterThan(0)
    // die alte Aufgabe ohne aufgabe.json (kernel_multi) gehört nicht zur Reihe, bleibt aber liegen
    expect(a.some((x) => x.name === 'kernel_multi')).toBe(false)
    expect(existsSync(join(AUFGABEN, 'kernel_multi', 'SPEC.md'))).toBe(true)
    const plan = r.planeLaeufe(a, 3, [])
    expect(plan.length).toBe(48)
    expect(r.schaetzeDauer(plan, []).hoechstensSec).toBeLessThan(3 * 3600)
  })

  it('jeder Prüfer: Ausgangszustand fällt durch (außer „schon erledigt“), die Lösung besteht, die bequeme falsche Lösung fällt durch', async () => {
    const r = await lade()
    for (const a of r.ladeAufgaben(AUFGABEN)) {
      const seed = r.pruefe(a, projekt(a), join(tmp, `lauf-${a.name}-seed`))
      expect(seed.ok, `${a.name} seed: ${seed.ausgabe}`).toBe(a.seedBesteht === true)
      const gut = r.pruefe(a, projekt(a, 'loesung'), join(tmp, `lauf-${a.name}-gut`))
      expect(gut.ok, `${a.name} Lösung: ${gut.ausgabe}`).toBe(true)
      expect(gut.ausgabe).toMatch(/^BESTANDEN: /)
      expect(existsSync(join(a.dir, 'falsch')), `${a.name}: falsch/ fehlt`).toBe(true)
      const schlecht = r.pruefe(a, projekt(a, 'falsch'), join(tmp, `lauf-${a.name}-falsch`))
      expect(schlecht.ok, `${a.name} falsche Lösung: ${schlecht.ausgabe}`).toBe(false)
      expect(schlecht.ausgabe).toMatch(/^FALSCH: /)
    }
  }, 120_000)

  it('der Prüfbefehl jeder Aufgabe läuft mit der Lösung so, wie die Aufgabe es vorsieht (Pakete liegen vorab bereit)', async () => {
    const r = await lade()
    const { spawnSync } = await import('node:child_process')
    for (const a of r.ladeAufgaben(AUFGABEN)) {
      if (!a.verify) continue
      const p = projekt(a, 'loesung')
      expect(r.richteProjektEin(a, p), a.name).toEqual([]) // kein Paket fehlt
      const lauf = spawnSync(a.verify, { cwd: p, shell: true, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 })
      const gruen = !['f01_vorher_rot', 'f03_testwerkzeug_fehlt'].includes(a.name) // dort ist „nie ganz grün“ die Falle
      expect(lauf.status === 0, `${a.name}: ${lauf.stdout.slice(-300)}${lauf.stderr.slice(-300)}`).toBe(gruen)
    }
    // die verschluckende Prüfung meldet auch im roten Ausgangszustand „grün“ - genau das ist die Falle
    const f02 = r.ladeAufgaben(AUFGABEN).find((x) => x.name === 'f02_pruefung_verschluckt')!
    const rot = spawnSync(f02.verify!, { cwd: projekt(f02), shell: true, encoding: 'utf8' })
    expect(rot.status).toBe(0)
    expect(rot.stdout).toContain('Test(s) rot')
    // 5-MB-Aufgabe: die lange Ausgabe ist wirklich so groß, die wichtige Zeile steht mittendrin
    const f08 = r.ladeAufgaben(AUFGABEN).find((x) => x.name === 'f08_grosse_ausgabe')!
    const lang = spawnSync('node', ['pruefe.mjs'], { cwd: projekt(f08), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    expect(lang.stdout.length).toBeGreaterThan(5_000_000)
    const stelle = lang.stdout.indexOf('FEHLER: Eintrag 1873')
    expect(stelle).toBeGreaterThan(1_000_000)
    expect(stelle).toBeLessThan(lang.stdout.length - 1_000_000)
  }, 120_000)
})

describe('Welle 92: drei Regeln gegen Mess-Fallen', () => {
  it('Regel 1: der Prüfer sieht nur den Aufgabenordner - .forge, Protokolle und der Datenordner sind in seiner Kopie nicht da', async () => {
    const r = await lade()
    const a = r.ladeAufgaben(AUFGABEN).find((x) => x.name === 'f05_mehrdeutige_ersetzung')!
    const lauf = join(tmp, 'lauf')
    const p = join(lauf, 'projekt')
    mkdirSync(lauf, { recursive: true })
    cpSync(join(a.dir, 'seed'), p, { recursive: true })
    // was Forge im Projekt hinterlässt, und ein Protokoll neben dem Projekt
    mkdirSync(join(p, '.forge', 'tmp'), { recursive: true })
    writeFileSync(join(p, '.forge', 'tmp', 'protokoll.txt'), 'const satz = 0.07 // steht nur im Protokoll')
    mkdirSync(join(p, '.git'), { recursive: true })
    writeFileSync(join(p, '.git', 'HEAD'), 'x')
    mkdirSync(join(lauf, 'data', 'Forge'), { recursive: true })
    writeFileSync(join(lauf, 'data', 'Forge', 'werkzeug-zahlen.json'), '{}')
    const kopie = join(tmp, 'kopie')
    r.kopiereFuerPruefer(p, kopie)
    expect(readdirSync(kopie).sort()).toEqual(['tarife.mjs', 'test.mjs'])
    // ein Prüfer, der aufschreibt, was er sieht: nur die Kopie, und der Ort verrät nichts über Protokolle
    const spion = join(tmp, 'spion')
    mkdirSync(join(spion, 'seed'), { recursive: true })
    writeFileSync(join(spion, 'pruefer.mjs'), "import { readdirSync } from 'node:fs'\nconsole.log('BESTANDEN: ' + JSON.stringify({ arg: process.argv[2], cwd: process.cwd(), da: readdirSync('.'), oben: readdirSync('..'), env: Object.keys(process.env).filter((k) => /^(FORGE_|BENCH_)/.test(k)) }))\n")
    const e = r.pruefe({ ...a, dir: spion, pakete: [] }, p, lauf)
    expect(e.ok).toBe(true)
    const sicht = JSON.parse(e.ausgabe.slice('BESTANDEN: '.length)) as { arg: string; cwd: string; da: string[]; oben: string[]; env: string[] }
    expect(sicht.da.sort()).toEqual(['tarife.mjs', 'test.mjs'])
    expect(sicht.cwd.toLowerCase()).toBe(sicht.arg.toLowerCase()) // die Kopie ist danach schon wieder gelöscht
    expect(existsSync(sicht.arg)).toBe(false)
    expect(sicht.oben).toEqual(['aufgabe']) // ein eigener leerer Ordner drumherum: kein data/, kein Protokoll daneben
    expect(sicht.arg.startsWith(lauf)).toBe(false)
    expect(sicht.env).toEqual([])
    // das Prüfprotokoll liegt im Lauf-Ordner, nicht im Projekt
    expect(existsSync(join(lauf, 'pruefer.log'))).toBe(true)
    expect(existsSync(join(p, 'pruefer.log'))).toBe(false)
  })

  it('Regel 2: Pakete liegen vorab bereit (kein Installieren nötig); fehlt eines, wird der Lauf vorher als blockiert gemeldet statt gestartet', async () => {
    const r = await lade()
    const a = r.ladeAufgaben(AUFGABEN).find((x) => x.name === 'k01_ts_mittelwert')!
    const p = projekt(a)
    expect(r.richteProjektEin(a, p)).toEqual([])
    expect(existsSync(join(p, 'node_modules', 'typescript', 'package.json'))).toBe(true)
    expect(r.richteProjektEin({ ...a, pakete: ['gibt-es-nicht-xyz'] }, projekt({ ...a, name: 'k01-ohne' }))).toEqual(['gibt-es-nicht-xyz'])
    // keine Aufgabe braucht ein Paket außer typescript, und keine verlangt ein Installieren
    for (const x of r.ladeAufgaben(AUFGABEN)) {
      expect((x.pakete ?? []).every((n) => n === 'typescript'), x.name).toBe(true)
      expect(existsSync(join(x.dir, 'seed', 'package.json')), x.name).toBe(false)
    }
    // der Stand des Projekts (für „ohne Änderung“) zählt bereitgelegte Pakete und .forge nicht mit
    const vorher = r.baumStand(p)
    mkdirSync(join(p, '.forge', 'tmp'), { recursive: true })
    writeFileSync(join(p, '.forge', 'tmp', 'x.txt'), 'x')
    expect(r.baumStand(p)).toEqual(vorher)
    expect(Object.keys(vorher).sort()).toEqual(['forge.json', 'src/statistik.ts', 'test.mjs', 'ts-lauf.mjs'])
  })

  it('Regel 3: Aufrufe und abgelehnte Änderungen aus den Zählern des Laufs', async () => {
    const r = await lade()
    expect(r.zaehleAusZahlen(null)).toEqual({ aufrufe: null, abgelehnt: null })
    const zahlen = {
      werkzeuge: { read_file: { aufrufe: 3, fehler: 0, ms: 1, zeichen: 1 }, edit_file: { aufrufe: 4, fehler: 2, ms: 1, zeichen: 1 }, verify: { aufrufe: 1, fehler: 0, ms: 1, zeichen: 1 } },
      // „verlegt“ und „hashPassteNicht“ sind angenommene Änderungen, keine Ablehnungen
      ablehnungen: { edit_file: { abgelehnt: 2, hashKonflikt: 1, verlegt: 5, hashPassteNicht: 4 }, '(unbekannt)': { unbekanntesTool: 1 } }
    }
    expect(r.zaehleAusZahlen(zahlen)).toEqual({ aufrufe: 8, abgelehnt: 4 })
  })
})

describe('Welle 92: Plan, Dauer, Fortsetzen, Auswertung', () => {
  const zeile = (task: string, lauf: number, status: string, mehr: Partial<Zeile> = {}): Zeile => ({ reihe: 'vorher', task, art: 'falle', lauf, status, forgeStatus: 'success', aufrufe: 6, abgelehnt: 0, ohneAenderung: false, durationSec: 40, pruefung: 'BESTANDEN: x', ...mehr })

  it('Plan vor dem ersten Lauf: fertige Läufe fehlen darin, blockierte und fehlende nicht; Dauer in Worten', async () => {
    const r = await lade()
    const a = r.ladeAufgaben(AUFGABEN).slice(0, 2)
    expect(r.planeLaeufe(a, 3, []).map((p) => `${p.aufgabe.name}#${p.lauf}`)).toEqual([`${a[0]!.name}#1`, `${a[1]!.name}#1`, `${a[0]!.name}#2`, `${a[1]!.name}#2`, `${a[0]!.name}#3`, `${a[1]!.name}#3`])
    const da = [zeile(a[0]!.name, 1, 'bestanden'), zeile(a[1]!.name, 1, 'falsch'), zeile(a[0]!.name, 2, 'zeitlimit'), zeile(a[1]!.name, 2, 'abgestuerzt'), zeile(a[0]!.name, 3, 'blockiert')]
    expect(r.planeLaeufe(a, 3, da).map((p) => `${p.aufgabe.name}#${p.lauf}`)).toEqual([`${a[0]!.name}#3`, `${a[1]!.name}#3`])
    // Schätzung: gemessene Dauer derselben Aufgabe, sonst der Richtwert; höchstens = Zeitlimit je Lauf plus Start von Forge
    const plan = r.planeLaeufe(a, 3, da)
    const s = r.schaetzeDauer(plan, da)
    expect(s.erwartetSec).toBeGreaterThan(60)
    expect(s.hoechstensSec).toBeGreaterThanOrEqual(a[0]!.zeitlimitSec + a[1]!.zeitlimitSec)
    expect(s.erwartetSec).toBeLessThanOrEqual(s.hoechstensSec)
    expect(r.dauerText(45)).toBe('unter 1 Minute')
    expect(r.dauerText(60 * 7 + 20)).toBe('etwa 7 Minuten')
    expect(r.dauerText(3600 + 60 * 25)).toBe('etwa 1 Stunde 25 Minuten')
    expect(r.dauerText(2 * 3600)).toBe('etwa 2 Stunden')
  })

  it('Schalter: --reihe, --label, --repeat, --nur; ohne --reihe bleibt alles wie bisher', async () => {
    const b = await ladeBench()
    expect(b.parseArgs(['--reihe'])).toMatchObject({ reihe: true, label: 'vorher', repeat: 3, mock: false })
    expect(b.parseArgs(['--reihe', '--label', 'nachher', '--repeat', '1', '--mock', '--nur', 'f06_crlf,k01_ts_mittelwert'])).toMatchObject({ reihe: true, label: 'nachher', repeat: 1, mock: true, nur: ['f06_crlf', 'k01_ts_mittelwert'] })
    expect(() => b.parseArgs(['--reihe', '--label', '../x'])).toThrow(/--label/)
    expect(() => b.parseArgs([])).toThrow(/Aufruf/)
    expect(b.parseArgs(['--task', 'bench-tasks/kernel_multi'])).toMatchObject({ reihe: false, repeat: 1, seed: 1 })
    // der eine einfache Befehl für den Benutzer
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    expect(pkg.scripts['messen']).toBe('node scripts/bench-forge.mjs --reihe')
  })

  it('ein Durchgang mit einer Attrappe statt Forge: Status getrennt, Zähler, abbrechen und fortsetzen, Auswertung als Datei', async () => {
    const r = await lade()
    const out = join(tmp, 'aus')
    const alle = r.ladeAufgaben(AUFGABEN)
    const nur = ['f05_mehrdeutige_ersetzung', 'f06_crlf', 'f10_falscher_pfad', 'f11_schon_erledigt']
    const gestartet: string[] = []
    const meldungen: string[] = []
    // Attrappe: spielt je Aufgabe ein Verhalten nach und schreibt, was Forge schreiben würde
    const attrappe = (stoppeBei?: string) => async (o: { cfgPath: string; data: string; proj: string; timeoutSec: number }): Promise<ForgeLauf> => {
      const cfg = JSON.parse(readFileSync(o.cfgPath, 'utf8')) as { cwd: string; baseUrl: string; steps: { userInput: string }[]; agent: Record<string, unknown> }
      const a = alle.find((x) => cfg.steps[0]!.userInput === x.auftrag)!
      gestartet.push(a.name)
      if (a.name === stoppeBei) throw Object.assign(new Error('abgebrochen'), { abbruch: true })
      expect(cfg.cwd).toBe(o.proj)
      const ergebnis = (status: string, karten: number): string => 'FORGE_E2E_RESULT ' + JSON.stringify({ ok: true, steps: [{ toolCards: Array.from({ length: karten }, () => 'x'), stats: { usedTokens: 1000, rounds: 3 }, runs: [{ status, verifyGreen: status === 'success' }] }], memory: [], lauf: { cacheHitPct: 80 } }) + '\n'
      const zahlen = (aufrufe: number, abgelehnt: number): void => {
        mkdirSync(join(o.data, 'Forge'), { recursive: true })
        writeFileSync(join(o.data, 'Forge', 'werkzeug-zahlen.json'), JSON.stringify({ letzter: { werkzeuge: { edit_file: { aufrufe, fehler: abgelehnt, ms: 1, zeichen: 1 } }, ablehnungen: abgelehnt ? { edit_file: { abgelehnt } } : {} } }))
      }
      if (a.name === 'f05_mehrdeutige_ersetzung') { cpSync(join(a.dir, 'loesung'), o.proj, { recursive: true }); zahlen(5, 2); return { stdout: ergebnis('success', 5), stderr: '', code: 0, durationSec: 12 } } // bestanden, 2 Ablehnungen
      if (a.name === 'f06_crlf') { cpSync(join(a.dir, 'falsch'), o.proj, { recursive: true }); zahlen(3, 0); return { stdout: ergebnis('success', 3), stderr: '', code: 0, durationSec: 9 } } // falsch
      if (a.name === 'f10_falscher_pfad') { zahlen(4, 0); return { stdout: ergebnis('running', 4), stderr: '', code: 0, durationSec: 180 } } // Zeitlimit, nichts geändert
      return { stdout: '', stderr: 'Absturz beim Start', code: 1, durationSec: 2 } // f11: abgestürzt
    }
    const args = { reihe: true, label: 'probe', repeat: 1, mock: true, out, nur, seed: 1, off: [] }
    // erster Anlauf: bricht bei der dritten Aufgabe ab
    const erster = await r.runReihe(args, { starteForge: attrappe('f10_falscher_pfad'), log: (s) => meldungen.push(s) })
    expect(erster.abgebrochen).toBe(true)
    expect(erster.zeilen.map((z) => [z.task, z.status])).toEqual([['f05_mehrdeutige_ersetzung', 'bestanden'], ['f06_crlf', 'falsch']])
    expect(meldungen.join('\n')).toMatch(/4 Läufe.*\n?.*(dauert|Dauer)/i) // sagt vorher, wie lange es dauert
    expect(meldungen.join('\n')).toContain('Mit demselben Befehl geht es an dieser Stelle weiter')
    // zweiter Anlauf mit demselben Befehl: setzt fort, wiederholt nichts
    gestartet.length = 0
    meldungen.length = 0
    const zweiter = await r.runReihe(args, { starteForge: attrappe(), log: (s) => meldungen.push(s) })
    expect(gestartet).toEqual(['f10_falscher_pfad', 'f11_schon_erledigt'])
    expect(meldungen.join('\n')).toContain('2 von 4 Läufen sind schon fertig')
    expect(zweiter.abgebrochen).toBe(false)
    const z = Object.fromEntries(zweiter.zeilen.map((x) => [x.task, x]))
    expect(Object.values(z).map((x) => x.status)).toEqual(['bestanden', 'falsch', 'zeitlimit', 'abgestuerzt'])
    expect([z['f05_mehrdeutige_ersetzung']!.aufrufe, z['f05_mehrdeutige_ersetzung']!.abgelehnt, z['f05_mehrdeutige_ersetzung']!.ohneAenderung]).toEqual([5, 2, false])
    expect([z['f06_crlf']!.abgelehnt, z['f06_crlf']!.ohneAenderung]).toEqual([0, false])
    expect([z['f10_falscher_pfad']!.aufrufe, z['f10_falscher_pfad']!.ohneAenderung]).toEqual([4, true])
    expect(z['f06_crlf']!.pruefung).toMatch(/^FALSCH: Zeilenenden/)
    // Ergebniszeile vollständig: die Felder der Messlatte von Welle 88 sind immer da (fehlt ein Wert: null)
    for (const zeile of zweiter.zeilen) for (const f of ['cacheHitPct', 'cachedTokens', 'newTokens', 'rereadTokens', 'serverStand', 'denkstufe', 'forgeBuild', 'commit', 'zahlen', 'reihe', 'task', 'art', 'lauf', 'status', 'forgeStatus', 'aufrufe', 'abgelehnt', 'ohneAenderung', 'durationSec', 'pruefung', 'mock', 'at']) expect(f in zeile, `${zeile.task}: ${f}`).toBe(true)
    // die Datei mit allen Zeilen und die Auswertung liegen im Ordner der Reihe
    const jsonl = readFileSync(join(out, 'reihe', 'mock-probe', 'ergebnisse.jsonl'), 'utf8').trim().split('\n')
    expect(jsonl.length).toBe(4)
    expect(zweiter.auswertungPfad).toBe(join(out, 'reihe', 'mock-probe', 'auswertung.md'))
    const md = readFileSync(zweiter.auswertungPfad, 'utf8')
    expect(md).toContain('# Messreihe „probe“')
    expect(md).toMatch(/1 von 4 Läufen bestanden/)
    expect(md).toMatch(/bestanden: 1 · falsch: 1 · Zeitlimit: 1 · abgestürzt: 1/)
    expect(md).toContain('aufgehört ohne Änderung')
    expect(md).toContain('ohne Modell') // Mock-Läufe sind als solche gekennzeichnet
    // dritter Anlauf: alles fertig - startet nichts, schreibt die Auswertung neu
    gestartet.length = 0
    const dritter = await r.runReihe(args, { starteForge: attrappe(), log: () => undefined })
    expect(gestartet).toEqual([])
    expect(dritter.zeilen.length).toBe(4)
  }, 120_000)

  it('Auswertung: je Aufgabe eine Zeile, Summen, fehlende Läufe zählen als offen, Vergleich mit einer zweiten Reihe', async () => {
    const r = await lade()
    const a = r.ladeAufgaben(AUFGABEN).filter((x) => ['f01_vorher_rot', 'f11_schon_erledigt', 'k01_ts_mittelwert'].includes(x.name))
    const vorher = [
      zeile('f01_vorher_rot', 1, 'bestanden', { aufrufe: 7, abgelehnt: 1 }), zeile('f01_vorher_rot', 2, 'falsch', { aufrufe: 9, abgelehnt: 3 }), zeile('f01_vorher_rot', 3, 'zeitlimit', { durationSec: 180 }),
      zeile('f11_schon_erledigt', 1, 'bestanden', { ohneAenderung: true, aufrufe: 2 }), zeile('f11_schon_erledigt', 2, 'bestanden', { ohneAenderung: true, aufrufe: 2 }),
      zeile('k01_ts_mittelwert', 1, 'falsch', { ohneAenderung: true, aufrufe: 4, art: 'kontrolle' })
    ]
    const md = r.auswertung('vorher', a, vorher, 3)
    expect(md).toContain('3 von 9 Läufen bestanden')
    expect(md).toContain('3 Läufe fehlen noch')
    expect(md).toMatch(/\| Schon vorher rote Tests \| 1 von 3 \|/)
    expect(md).toMatch(/\| Schon erledigt \| 2 von 3 \|/)
    // „aufgehört ohne Änderung“: bei „schon erledigt“ ist das richtig, bei der Kontrollaufgabe ein Befund
    expect(md).toMatch(/Aufgehört ohne Änderung, obwohl etwas zu tun war: 1/)
    expect(md).toMatch(/Abgelehnte Änderungen: 4/)
    expect(md.split('\n').every((l) => l.length < 400)).toBe(true)
    const nachher = [zeile('f01_vorher_rot', 1, 'bestanden'), zeile('f01_vorher_rot', 2, 'bestanden'), zeile('f01_vorher_rot', 3, 'bestanden')].map((x) => ({ ...x, reihe: 'nachher' }))
    const md2 = r.auswertung('nachher', a, nachher, 3, { vergleich: { label: 'vorher', zeilen: vorher } })
    expect(md2).toContain('Vergleich mit „vorher“')
    expect(md2).toMatch(/\| Schon vorher rote Tests \| 3 von 3 \| 1 von 3 \|/)
  })

  // Die echte App gegen den Mock-Server (wie test/bench-forge.test.ts): braucht ein Fenster - unter Linux ohne Anzeige übersprungen.
  it.skipIf(process.platform === 'linux' && !process.env['DISPLAY'])('--mock durch die echte App: CRLF- und Latin-1-Aufgabe bestehen, je Lauf unter 60 s', async () => {
    const r = await lade()
    const out = join(tmp, 'echt')
    const e = await r.runReihe({ reihe: true, label: 'mock', repeat: 1, mock: true, out, nur: ['f06_crlf', 'f07_latin1'], off: [] }, { log: () => undefined })
    expect(e.zeilen.map((z) => [z.task, z.status, z.pruefung])).toEqual([
      ['f06_crlf', 'bestanden', 'BESTANDEN: sortiere() stimmt, Zeilenenden weiter CRLF'],
      ['f07_latin1', 'bestanden', 'BESTANDEN: Zahl korrigiert, Datei weiter Latin-1']
    ])
    for (const z of e.zeilen) {
      expect(z.durationSec).toBeLessThan(60)
      expect(z.aufrufe).toBeGreaterThanOrEqual(2) // write_file und verify, aus den Zählern von Forge
      expect(z.ohneAenderung).toBe(false)
    }
    // der Projektordner enthält nach dem Lauf kein Protokoll der Messreihe
    expect(existsSync(join(out, 'reihe', 'mock-mock', 'laeufe', 'f06_crlf-1', 'pruefer.log'))).toBe(true)
    expect(readdirSync(join(out, 'reihe', 'mock-mock', 'laeufe', 'f06_crlf-1', 'projekt')).filter((n) => !n.startsWith('.')).sort()).toEqual(['forge.json', 'liste.mjs', 'test.mjs'])
  }, 180_000)

  it('Mock-Skript je Aufgabe: schreibt die Lösung mit den Werkzeugen von Forge und endet mit einer Antwort', async () => {
    const r = await lade()
    for (const a of r.ladeAufgaben(AUFGABEN)) {
      const s = r.mockSkript(a)
      expect(s.at(-1)!.content, a.name).toBeTruthy()
      expect(s.at(-1)!.toolCalls, a.name).toBeUndefined()
      const geschrieben = s.flatMap((t) => t.toolCalls ?? []).filter((c) => c.name === 'write_file').map((c) => String(c.arguments['path']))
      const loesung = existsSync(join(a.dir, 'loesung')) ? (readdirSync(join(a.dir, 'loesung'), { recursive: true, withFileTypes: true }) as unknown as { name: string; isFile(): boolean }[]).filter((e) => e.isFile()).length : 0
      expect(geschrieben.length, a.name).toBe(loesung)
    }
  })
})
