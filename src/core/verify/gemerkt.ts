// Welle 74: Der Pruefbefehl, den Forge sich selbst merkt - ohne Karte und ohne Nachfrage (docs/design/DESIGN.md, "Prüfen (verify) und Plaudern").
// Reihenfolge: vom Benutzer eingetragen (forge.json, Einstellungen), dann im Projekt erkannt, dann ein Vorschlag des Modells. Ein Vorschlag zaehlt
// nur, wenn noch keiner gilt und genau dieser Befehl in diesem Projekt schon einmal regulaer lief und durchlief; sonst verfaellt er still.
// Er gibt keine zusaetzlichen Rechte: ausgefuehrt wird er nach Modus und Befehlsregeln wie jeder andere Befehl (agent.ts).
// Ablage: <Datenordner>/pruefbefehle.json - nie im Projekt selbst. Von gelaufenen Befehlen steht dort nur eine Pruefsumme. Ohne Electron.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../fs-atomic'
import { isReadOnlyCommand, normalizeCommand } from '../permissions'
import { pathStyleKey } from '../platform'

export const GEMERKT_FILE = 'pruefbefehle.json'
const LIEFEN_MAX = 60

interface Eintrag { cwd: string; befehl?: string; seit?: number; liefen: string[] }
export interface GemerkterPruefbefehl { cwd: string; command: string; at: number }

/** Was ein Lauf davon braucht (RunOptions.pruefbefehl), auf sein Projekt festgelegt. */
export interface PruefbefehlApi {
  gemerkt(): string | null
  /** Dieser Befehl ist gerade regulaer gelaufen und durchgelaufen. */
  gelaufen(command: string): void
  /** Vorschlag des Modells: true = still uebernommen, false = verfallen. */
  vorschlag(command: string): boolean
}

/** Beweist dieser Befehl etwas? Nur Anzeigen, Ausgeben, Aufraeumen, Installieren und Git zaehlen nicht als Pruefung. */
const taugt = (command: string): boolean => {
  const c = normalizeCommand(command)
  return !!c && c.length <= 500 && !c.includes('\n') && !isReadOnlyCommand(c) && !/^(?:echo|true|exit|rem|::|cd|sleep|timeout|mkdir|md|touch|rm|del|rd|rmdir|cp|copy|mv|move|git|curl|wget|start|open)\b|^(?:npm|pnpm|yarn|bun|pip3?|cargo|dotnet)\s+(?:i|install|ci|add|remove|uninstall|fetch|restore)\b/i.test(c)
}

const summe = (command: string): string => createHash('sha256').update(normalizeCommand(command)).digest('hex').slice(0, 16)

export class GemerktePruefbefehle {
  constructor(private readonly datei: () => string) {}

  private lies(): Record<string, Eintrag> {
    try {
      const j = JSON.parse(readFileSync(this.datei(), 'utf8')) as { projekte?: Record<string, Eintrag> }
      return j.projekte && typeof j.projekte === 'object' ? j.projekte : {}
    } catch { return {} }
  }
  private aendern(cwd: string, f: (e: Eintrag) => void): void {
    const alle = this.lies()
    const k = pathStyleKey(cwd)
    const alt = alle[k]
    const e: Eintrag = { ...alt, cwd: alt?.cwd ?? cwd, liefen: Array.isArray(alt?.liefen) ? alt.liefen : [] }
    f(e)
    alle[k] = e
    try { writeFileAtomicSync(this.datei(), JSON.stringify({ v: 1, projekte: alle }, null, 2)) } catch { /* nur Komfort: beim naechsten Mal */ }
  }

  gemerkt(cwd: string): string | null { return this.lies()[pathStyleKey(cwd)]?.befehl?.trim() || null }
  lief(cwd: string, command: string): boolean { return this.lies()[pathStyleKey(cwd)]?.liefen?.includes(summe(command)) === true }
  gelaufen(cwd: string, command: string): void {
    if (!taugt(command) || this.lief(cwd, command)) return
    this.aendern(cwd, (e) => { e.liefen = [...e.liefen, summe(command)].slice(-LIEFEN_MAX) })
  }
  /** Vorschlag annehmen oder verfallen lassen. */
  vorschlag(cwd: string, command: string): boolean {
    const c = normalizeCommand(command)
    if (!taugt(c) || !this.lief(cwd, c)) return false
    this.aendern(cwd, (e) => { e.befehl = c; e.seit = Date.now() })
    return true
  }
  /** Vom Benutzer am Handy geaendert: gilt ohne frueheren Lauf, bleibt aber ein gemerkter - er laeuft nur nach Modus und Befehlsregeln und gibt
   *  keine zusaetzlichen Rechte (anders als forge.json, die nur am PC geschrieben wird). */
  eintragen(cwd: string, command: string): boolean {
    const c = normalizeCommand(command)
    if (!c || c.length > 500 || c.includes('\n')) throw new Error('Bitte einen einzeiligen Befehl (höchstens 500 Zeichen).')
    this.aendern(cwd, (e) => { e.befehl = c; e.seit = Date.now() })
    return true
  }
  vergessen(cwd: string): boolean {
    if (!this.gemerkt(cwd)) return false
    this.aendern(cwd, (e) => { delete e.befehl; delete e.seit })
    return true
  }
  liste(): GemerkterPruefbefehl[] {
    return Object.values(this.lies()).filter((e) => e.befehl).map((e) => ({ cwd: e.cwd, command: e.befehl!, at: e.seit ?? 0 }))
  }
  fuer(cwd: string): PruefbefehlApi {
    return { gemerkt: () => this.gemerkt(cwd), gelaufen: (c) => this.gelaufen(cwd, c), vorschlag: (c) => this.vorschlag(cwd, c) }
  }
}
