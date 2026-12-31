// Welle 92 (Fahrplan Schritt 25): Tests, die schon VOR dem Auftrag rot waren, zaehlen nicht gegen den Auftrag.
//
// War ein Projekt schon vor dem Auftrag rot, erreichte das Modell den Abschluss nie und reparierte fremde Tests. Jetzt vergleicht
// Forge am Abschluss mit dem Stand vor dem Auftrag - sparsam und vorsichtig:
//   1. Gratis-Fall: Beginnt der Auftrag auf genau dem Dateibaum, auf dem der letzte endete, ist der Stand ohne Prueflauf bekannt.
//   2. Sonst erst bei der ERSTEN ABLEHNUNG am Abschluss: der Stand vor dem Auftrag wird in eine Wegwerf-Kopie ausgepackt und dort
//      einmal geprueft. Auf gruenen Projekten und bei Auftraegen, die gruen enden, laeuft nichts zusaetzlich.
//   3. Schutz gegen falsches Gruen: Ein Test gilt nur als „schon vorher rot“, wenn er in beiden Laeufen mit derselben ersten
//      Fehlerzeile scheitert. Nennt die Kopie keine Tests beim Namen oder sind dort ueber die Haelfte rot (Umgebung fehlt,
//      ignorierte Dateien wie .env), gilt das alte Verhalten: rot bleibt rot. Dazu darf im Lauf jetzt KEINE Fehlerzeile stehen,
//      die es vorher nicht gab, die Zusammenfassung muss genau die genannten Tests zaehlen und kein gruener Test darf fehlen.
// Im Zweifel also immer: rot bleibt rot.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync, unlinkSync, rmdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { GitRunInfo, RotBild, VorherRotQuelle } from '../types'
import { standAuspacken, standBaum } from '../git/checkpoint'
import { SANDBOX_LINK_DIRS } from '../git/sandbox'
import { normPathForCompare } from '../platform'
import { runShell } from '../tools/run_command'
import { UI_FULL_MAX_CHARS } from '../tools/output'
import { stripAnsi } from './baseline'
import { parseTestCount } from './testguard'
import { verschwiegeneRote } from './verschluckt'

/** Beginn des sichtbaren Vermerks, wenn ein Auftrag endet, obwohl der Pruefbefehl rot ist (nur schon vorher rote Tests). */
export const VORHER_ROT_VERMERK = 'Prüfbefehl:'
/** So viele Testnamen nennt Forge hoechstens beim Namen (der Rest als Zahl). */
const NENNEN = 5

/** Text des Vermerks (fuer den Benutzer, anfaengerverstaendlich). */
export function vorherRotVermerk(namen: string[]): string {
  const n = namen.length
  const liste = namen.slice(0, NENNEN).join(', ') + (n > NENNEN ? ` und ${n - NENNEN} weitere` : '')
  return `${VORHER_ROT_VERMERK} ${n === 1 ? '1 Test war' : `${n} Tests waren`} schon vor diesem Auftrag rot und ${n === 1 ? 'ist' : 'sind'} es noch (${liste}). Das zählt nicht gegen diesen Auftrag – alles andere ist grün.`
}
/** Zusatz an einer Ablehnung: was schon vorher rot war (eine Tatsache, damit das Modell keine fremden Fehler jagt). */
export function vorherRotZusatz(namen: string[]): string {
  const n = namen.length
  return ` Schon vor diesem Auftrag rot (zählt nicht gegen den Auftrag): ${namen.slice(0, NENNEN).join(', ')}${n > NENNEN ? ` und ${n - NENNEN} weitere` : ''}.`
}

const FEHLERZEILE = /error|fehler|fail|exception|traceback|panic|unhandled|not ok|[×✕✖✗]/i
const GEKUERZT = /… \(\d+ Zeilen ausgelassen\) …|gekürzt –|\(Anti-Rausch-Filter: \d+ /

// Gegenprobe: Lagen, in denen ein roter Test verhindert, dass der Rest ueberhaupt laeuft - dann beweist der Vergleich nichts.
/** Schalter, mit denen ein Testprogramm beim ersten roten Test aufhoert (pytest -x/--maxfail, jest/vitest --bail, go -failfast). */
const HALT_SCHALTER = /(?:^|\s)(?:-x|--exitfirst|--maxfail(?:=|\s+)\d+|--bail(?:=\S+)?|-b|--?fail-?fast)(?=\s|$)/
const HALT_AUSGABE = /stopping after \d+ failures?|^Bail out!/im
/** Sieht ein Befehlsteil nach einem Testlauf aus? (npm test, vitest, jest, pytest, cargo/go test, mocha …) */
const TESTLAUF = /test|jest|mocha|spec/i

/**
 * Laesst sich dieser Prueflauf ueberhaupt mit dem Stand vor dem Auftrag vergleichen? Nein, wenn der Befehl beim ersten roten Test
 * aufhoert oder wenn in einer Kette „a && b“ nach den Tests noch etwas kaeme (das lief wegen der roten Tests nie). Geprueft werden
 * der Befehl und die Befehlszeilen, die npm in der Ausgabe nennt („> vitest run && eslint .“). Im Zweifel: nein.
 */
export function vergleichbar(befehl: string, ausgabe: string): boolean {
  const text = stripAnsi(ausgabe).replace(/\r/g, '')
  if (HALT_AUSGABE.test(text)) return false
  const befehle = [befehl, ...text.split('\n').map((z) => /^> (.+)$/.exec(z)?.[1] ?? '').filter(Boolean)]
  for (const b of befehle) {
    if (HALT_SCHALTER.test(b)) return false
    const teile = b.split('&&')
    if (teile.length > 1 && !TESTLAUF.test(teile[teile.length - 1]!)) return false
  }
  return true
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Bild eines Prueflaufs. gruen = der Befehl endete gruen. ersetze: der Pfad der Wegwerf-Kopie wird durch den Projektpfad ersetzt
 * (sonst unterschieden sich Fehlerzeilen mit Pfaden nur wegen der Kopie). Gekuerzte Ausgaben bekommen keine Zahl - ohne Zahl
 * gibt es nie ein Urteil „nur vorher rot“.
 */
export function rotBild(ausgabe: string, gruen: boolean, ersetze?: { von: string; nach: string }): RotBild {
  let text = stripAnsi(ausgabe).replace(/\r/g, '')
  if (ersetze?.von) {
    // beide Schreibweisen (Windows: C:\\ordner und C:/ordner) - jede wird durch dieselbe Schreibweise des Projektpfads ersetzt
    const vor = (p: string): string => p.replace(/\\/g, '/')
    const rueck = (p: string): string => p.replace(/\//g, '\\')
    for (const [von, nach] of new Map([[ersetze.von, ersetze.nach], [vor(ersetze.von), vor(ersetze.nach)], [rueck(ersetze.von), rueck(ersetze.nach)]])) {
      text = text.replace(new RegExp(escapeRe(von), process.platform === 'win32' ? 'gi' : 'g'), () => nach)
    }
  }
  const zeilen = text.split('\n')
  const rot: Record<string, string> = {}
  const naechste = (i: number): string => {
    for (let k = i + 1; k < zeilen.length && k <= i + 3; k++) if (zeilen[k]!.trim()) return zeilen[k]!.trim()
    return ''
  }
  const start = text.trimStart()
  let json = false
  if (start.startsWith('{')) {
    try {
      const j = JSON.parse(start) as { testResults?: { assertionResults?: { status?: string; fullName?: string; title?: string; failureMessages?: string[] }[] }[] }
      if (Array.isArray(j.testResults)) {
        json = true
        for (const s of j.testResults) for (const a of s.assertionResults ?? []) {
          if (a.status === 'failed') rot[a.fullName ?? a.title ?? '(ohne Namen)'] = (a.failureMessages?.[0] ?? '').split('\n')[0]!.trim()
        }
      }
    } catch { /* kein JSON */ }
  }
  if (!json) {
    zeilen.forEach((z, i) => {
      const py = /^FAILED\s+(\S+)(?:\s+-\s+(.*))?$/.exec(z) // pytest
      if (py) { rot[py[1]!] = (py[2] ?? '').trim(); return }
      const vt = /^\s*FAIL\s+(\S+\s+>\s+.+?)\s*$/.exec(z) // vitest: „FAIL datei > test“, Fehler direkt in der naechsten Zeile
      if (vt) { rot[vt[1]!.replace(/\\/g, '/')] = (zeilen[i + 1] ?? '').trim(); return }
      const je = /^\s*●\s+(.+ › .+?)\s*$/.exec(z) // jest
      if (je) rot[je[1]!] = naechste(i)
    })
  }
  const ganz = !GEKUERZT.test(text) && text.length < UI_FULL_MAX_CHARS - 1
  // „::error file=C%3A/…“ (GitHub-Meldung) wiederholt nur, was darueber steht, und verschluesselt den Pfad anders als oben ersetzt
  const fehler = zeilen.filter((z) => FEHLERZEILE.test(z) && !z.startsWith('::')).map((z) => z.replace(/\d+(?:[.,]\d+)?/g, 'N').replace(/\s+/g, ' ').trim())
  return { gruen, rot, zahl: ganz ? parseTestCount(text) : null, zeilen: fehler }
}

/** Taugt der Stand vor dem Auftrag als Vergleich? Nein, wenn er keine Tests beim Namen nennt, ungezaehlt ist oder ueber die Haelfte rot war. */
function brauchbar(v: RotBild): boolean {
  const namen = Object.keys(v.rot)
  return !v.gruen && namen.length > 0 && !!v.zahl && v.zahl.failed === namen.length && v.zahl.total > 0 && v.zahl.failed * 2 <= v.zahl.total
}

/**
 * Sind im Lauf jetzt NUR Tests rot, die es schon vorher waren? bekannt = diese Tests (auch wenn daneben Neues rot ist - dann
 * nurVorher false). Jede Unsicherheit ergibt nurVorher false.
 */
export function nurVorherRot(vorher: RotBild | null, jetzt: RotBild): { nurVorher: boolean; bekannt: string[] } {
  if (!vorher || !brauchbar(vorher) || jetzt.gruen) return { nurVorher: false, bekannt: [] }
  const namen = Object.keys(jetzt.rot)
  const bekannt = namen.filter((n) => !!jetzt.rot[n] && vorher.rot[n] === jetzt.rot[n])
  if (!namen.length || bekannt.length !== namen.length) return { nurVorher: false, bekannt }
  // Zusammenfassung zaehlt genau die genannten Tests, und kein gruener Test ist verschwunden
  if (!jetzt.zahl || jetzt.zahl.failed !== namen.length || jetzt.zahl.passed < vorher.zahl!.passed) return { nurVorher: false, bekannt }
  // Keine Fehlerzeile, die es vorher nicht (so oft) gab - z. B. eine Datei, die sich nicht mehr laden laesst
  const frei = new Map<string, number>()
  for (const z of vorher.zeilen) frei.set(z, (frei.get(z) ?? 0) + 1)
  for (const z of jetzt.zeilen) {
    const n = frei.get(z) ?? 0
    if (!n) return { nurVorher: false, bekannt }
    frei.set(z, n - 1)
  }
  return { nurVorher: true, bekannt }
}

/** Was vom Stand eines Auftrags gebraucht wird (GitRunInfo aus core/git/checkpoint.ts). */
type Stand = Pick<GitRunInfo, 'root' | 'before' | 'after' | 'ablage'>

interface Gemerkt { runId: string; befehl: string; bild: RotBild }

/**
 * Haelt je Projektordner fest, wie der letzte Auftrag endete (nur im Arbeitsspeicher, nichts im Projekt), und prueft bei Bedarf
 * den Stand vor einem Auftrag in einer Wegwerf-Kopie. stand = Stand eines Auftrags (wartet, bis der Stand danach fertig ist).
 * kopienOrt = Ordner fuer die Wegwerf-Kopien (Standard: Temp-Ordner des Systems).
 */
export class VorherRot {
  private gemerkt = new Map<string, Gemerkt>()
  /** Ordner, in denen ein Auftrag mit eigenen Aenderungen nicht sauber endete: was dort rot ist, kann von Forge stammen - kein Vergleich, bis ein Auftrag dort gruen endet. */
  private gesperrt = new Set<string>()

  constructor(private readonly stand: (runId: string) => Promise<Stand | undefined>, private readonly kopienOrt: string = tmpdir()) {}

  fuer(runId: string, cwd: string): VorherRotQuelle {
    const ort = normPathForCompare(resolve(cwd))
    return {
      ermitteln: async (befehl, o) => {
        try {
          if (this.gesperrt.has(ort)) return null
          const info = await this.stand(runId)
          if (!info) return null
          const g = this.gemerkt.get(ort)
          if (g && g.befehl === befehl && g.runId !== runId) {
            const davor = await this.stand(g.runId)
            const a = davor?.after ? await standBaum(davor, davor.after) : null
            if (a && a === (await standBaum(info, info.before))) return g.bild // Gratis-Fall: derselbe Dateibaum
          }
          return await pruefeInKopie(info, cwd, befehl, this.kopienOrt, o)
        } catch {
          return null
        }
      },
      merken: (s, geaendert) => {
        if (s) {
          if (s.bild.gruen) this.gesperrt.delete(ort)
          else if (this.gesperrt.has(ort)) return
          this.gemerkt.set(ort, { runId, befehl: s.befehl, bild: s.bild })
        } else if (geaendert) {
          this.gemerkt.delete(ort)
          this.gesperrt.add(ort)
        }
      }
    }
  }
}

/** Verknuepfungen entfernen, ohne ihnen zu folgen (node_modules des Projekts darf dabei nie geleert werden). */
function loeseLink(p: string): void {
  try { unlinkSync(p) } catch { try { rmdirSync(p) } catch { /* bleibt: rmSync unten folgt Verknuepfungen nicht */ } }
}

/** Den Stand vor dem Auftrag in eine Wegwerf-Kopie auspacken, dort den Pruefbefehl EINMAL ausfuehren, Kopie wegraeumen. null = ging nicht. */
async function pruefeInKopie(info: Stand, cwd: string, befehl: string, ort: string, o: { timeoutSec: number; signal?: AbortSignal }): Promise<RotBild | null> {
  const echt = (p: string): string => { try { return realpathSync.native(p) } catch { return resolve(p) } }
  const root = echt(info.root)
  const sub = relative(root, echt(cwd))
  if (isAbsolute(sub) || sub === '..' || sub.startsWith('..' + sep)) return null
  // Gegenprobe: Nennt der Befehl den Projektordner mit festem Pfad, liefe er auch in der Kopie gegen den Stand von JETZT -
  // dann waere alles, was jetzt rot ist, „schon vorher rot“. Kein Vergleich.
  const gleich = (p: string): string => { const q = p.replace(/\\/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? q.toLowerCase() : q }
  if ([root, info.root, resolve(info.root)].some((r) => gleich(befehl).includes(gleich(r)))) return null
  mkdirSync(ort, { recursive: true })
  const kopie = echt(mkdtempSync(join(ort, 'forge-vorher-')))
  const links: string[] = []
  try {
    if (!(await standAuspacken(info, info.before, kopie)) || o.signal?.aborted) return null
    const hier = join(kopie, sub)
    if (!existsSync(hier)) return null
    // Abhaengigkeiten des Projekts einhaengen (wie beim Arbeiten in einer Kopie) - sonst liefe dort kein Test
    for (const s of sub ? ['', sub] : ['']) {
      for (const name of SANDBOX_LINK_DIRS) {
        const von = join(root, s, name)
        const nach = join(kopie, s, name)
        try {
          if (!statSync(von).isDirectory() || existsSync(nach)) continue
          mkdirSync(dirname(nach), { recursive: true })
          symlinkSync(von, nach, process.platform === 'win32' ? 'junction' : 'dir')
          links.push(nach)
        } catch { /* ohne Verknuepfung weiter */ }
      }
    }
    const r = await runShell(befehl, hier, o.timeoutSec, o.signal)
    if (r.timedOut || o.signal?.aborted || r.code === null) return null
    const gruen = r.code === 0 && !verschwiegeneRote(befehl, r.output)
    return rotBild(r.output, gruen, { von: kopie, nach: root })
  } finally {
    for (const l of links) loeseLink(l)
    try {
      // Sicherheit: haengt noch eine Verknuepfung, nichts rekursiv loeschen (lieber ein Ordner im Temp als ein geleertes node_modules)
      // nicht blockierend loeschen: eine grosse Kopie darf das Fenster nicht einfrieren
      if (!links.some((l) => { try { return lstatSync(l).isSymbolicLink() } catch { return false } })) await rm(kopie, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch { /* Windows haelt den Ordner manchmal noch kurz - er liegt im Temp-Ordner */ }
  }
}
