// Welle 12a Baustein 2: Erst reproduzieren, dann fixen (Bugfix-Disziplin).
// Bei Fehler-Absicht (RULES fix/broken/debug) verlangt der Harness einen ROTEN Nachweis (verify target=<befehl> oder das volle
// verify rot VOR der ersten Aenderung), dann den Fix und denselben Nachweis GRUEN. Ohne rot->gruen wird der Abschluss
// abgelehnt (hoechstens REPRO_MAX_REJECTIONS mal, dann Abschluss mit Warnung). Rein, ohne Datei-/Prozesszugriff.
import { HARNESS_REPRO_PREFIX, REPRO_INTENTS } from '../types'

/** Fehler-Absicht erkannt (fix/broken/debug)? */
export function isFixIntent(intents: readonly string[] | undefined): boolean {
  return !!intents?.some((i) => (REPRO_INTENTS as readonly string[]).includes(i))
}

/** Hinweis im Harness-Block der Nutzer-Nachricht (unsichtbar, nur bei Fehler-Absicht). */
export const REPRO_NOTE = `${HARNESS_REPRO_PREFIX}: Das ist eine Fehlerbehebung. (1) Zeige den Fehler ZUERST mit verify und target="<Befehl, der genau diesen Fehler zeigt, z. B. ein einzelner Test oder ein kleines Skript>" – das Ergebnis muss ROT sein (fehlt ein Test, schreibe zuerst einen, der den Fehler zeigt). Ist das normale verify schon rot, reicht das. (2) Behebe die Ursache. (3) Führe denselben Nachweis erneut aus (muss GRÜN sein), dann verify. Ohne rot→grün-Nachweis nimmt der Harness den Abschluss nicht an.`

/** Ablehnung ohne Nachweis. */
export function reproRejectNote(state: string): string {
  return `${HARNESS_REPRO_PREFIX}: Abschluss nicht akzeptiert – es fehlt der rot→grün-Nachweis (${state}). Führe verify mit target="<Befehl, der den ursprünglichen Fehler zeigt>" aus: vor dem Fix rot, nach dem Fix grün. Ist der Fehler nicht per Befehl zeigbar, nenne in EINEM Satz warum und schließe dann mit ## Fertig ab.`
}

const norm = (cmd: string): string => cmd.trim().replace(/\s+/g, ' ')

interface TargetState { red: boolean; changedSinceRed: boolean; fixed: boolean }

/** Verfolgt Nachweise eines Laufs (ueber Etappen hinweg). */
export class ReproTracker {
  private targets = new Map<string, TargetState>()
  private suiteRedBeforeChange = false
  private suiteFixed = false
  private changedSinceSuiteRed = false

  /** Ergebnis von verify target=<cmd>. */
  onTarget(cmd: string, ok: boolean): void {
    const k = norm(cmd)
    const t = this.targets.get(k) ?? { red: false, changedSinceRed: false, fixed: false }
    if (!ok) { t.red = true; t.changedSinceRed = false; t.fixed = false }
    else if (t.red && t.changedSinceRed) t.fixed = true
    this.targets.set(k, t)
  }

  /** Volles verify. `changedBefore` = im Lauf wurde schon etwas geaendert. */
  onFullVerify(ok: boolean, changedBefore: boolean): void {
    if (!ok && !changedBefore) { this.suiteRedBeforeChange = true; this.changedSinceSuiteRed = false }
    else if (ok && this.suiteRedBeforeChange && this.changedSinceSuiteRed) this.suiteFixed = true
  }

  /** Datei geaendert. */
  onChange(): void {
    for (const t of this.targets.values()) if (t.red) t.changedSinceRed = true
    if (this.suiteRedBeforeChange) this.changedSinceSuiteRed = true
  }

  /** rot -> Aenderung -> gruen fuer mindestens einen Nachweis? */
  satisfied(): boolean {
    return this.suiteFixed || [...this.targets.values()].some((t) => t.fixed)
  }

  /** Kurzer Stand fuer die Ablehnung/den Waechter-Hinweis. */
  state(): string {
    const ts = [...this.targets.entries()]
    if (this.satisfied()) return 'rot→grün belegt'
    if (!ts.length && !this.suiteRedBeforeChange) return 'kein roter Nachweis vor dem Fix'
    const red = ts.filter(([, t]) => t.red)
    if (red.length) return `rot gesehen (${red.map(([k]) => k).join(', ').slice(0, 120)}), aber danach nicht grün nach einer Änderung`
    if (this.suiteRedBeforeChange) return 'verify war vor dem Fix rot, aber noch nicht wieder grün'
    return 'Nachweis war nie rot'
  }
}
